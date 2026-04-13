import Anthropic from "@anthropic-ai/sdk";

// ── Provider config ───────────────────────────────────────────────────────────

export type ProviderType = "anthropic" | "openai" | "gemini" | "openai-compatible" | "ollama";

export interface ProviderConfig {
  provider: ProviderType;
  apiKey?: string;   // API key (optional for Ollama / open servers)
  baseUrl?: string;  // Override base URL (required for openai-compatible / ollama)
  model: string;
}

export function resolveBaseUrl(config: ProviderConfig): string {
  if (config.baseUrl) return config.baseUrl.replace(/\/$/, "");
  if (config.provider === "ollama") return "http://localhost:11434/v1";
  if (config.provider === "openai") return "https://api.openai.com/v1";
  // Gemini exposes an OpenAI-compatible endpoint under /v1beta/openai
  if (config.provider === "gemini") return "https://generativelanguage.googleapis.com/v1beta/openai";
  return "";
}

// ── Normalized tool definition ────────────────────────────────────────────────

export interface ToolDef {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

// ── Agentic loop callbacks ────────────────────────────────────────────────────

export interface AgenticLoopParams {
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  tools: ToolDef[];
  maxTurns?: number;
  maxTokens?: number;
  onText: (text: string) => void;
  onToolCall: (name: string, input: Record<string, string>) => void;
  onToolResult: (name: string, output: unknown, error?: string) => void;
  executeTool: (name: string, input: Record<string, string>) => Promise<string>;
}

// ── Abstract adapter ──────────────────────────────────────────────────────────

export abstract class LLMAdapter {
  abstract runAgenticLoop(params: AgenticLoopParams): Promise<void>;
}

// ── Factory ───────────────────────────────────────────────────────────────────

export function createAdapter(config: ProviderConfig): LLMAdapter {
  if (config.provider === "anthropic") return new AnthropicAdapter(config);
  return new OpenAICompatibleAdapter(config);
}

// ── Anthropic adapter ─────────────────────────────────────────────────────────

class AnthropicAdapter extends LLMAdapter {
  private client: Anthropic;
  private model: string;

  constructor(config: ProviderConfig) {
    super();
    this.client = new Anthropic({
      apiKey: config.apiKey || process.env.ANTHROPIC_API_KEY,
      ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
    });
    this.model = config.model;
  }

  private toAnthropicTools(tools: ToolDef[]): Anthropic.Tool[] {
    return tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters as Anthropic.Tool["input_schema"],
    }));
  }

  async runAgenticLoop(params: AgenticLoopParams): Promise<void> {
    const {
      system, messages, tools,
      maxTurns = 6, maxTokens = 4096,
      onText, onToolCall, onToolResult, executeTool,
    } = params;

    const history: Anthropic.MessageParam[] = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    let textWasEmitted = false;

    for (let turn = 0; turn < maxTurns; turn++) {
      const response = await this.client.messages.create({
        model: this.model,
        max_tokens: maxTokens,
        system,
        tools: this.toAnthropicTools(tools),
        messages: history,
      });

      const toolUseBlocks = response.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
      );

      for (const block of response.content) {
        if (block.type === "text" && block.text) {
          textWasEmitted = true;
          onText(block.text);
        }
      }

      if (response.stop_reason !== "tool_use" || toolUseBlocks.length === 0) break;

      history.push({ role: "assistant", content: response.content });

      const toolResults: Anthropic.ToolResultBlockParam[] = [];

      for (const block of toolUseBlocks) {
        const input = block.input as Record<string, string>;
        onToolCall(block.name, input);
        const rawOutput = await executeTool(block.name, input);
        const parsed = tryParseJson(rawOutput);
        const errMsg = extractError(parsed);
        onToolResult(block.name, parsed, errMsg);
        toolResults.push({ type: "tool_result", tool_use_id: block.id, content: rawOutput });
      }

      history.push({ role: "user", content: toolResults });
    }

    if (!textWasEmitted) {
      const conclusion = await this.client.messages.create({
        model: this.model,
        max_tokens: maxTokens,
        system: system + "\n\nIMPORTANT: Do NOT call any more tools. Write your full answer NOW using the required format.",
        tools: this.toAnthropicTools(tools),
        tool_choice: { type: "none" },
        messages: history,
      });
      for (const block of conclusion.content) {
        if (block.type === "text" && block.text) onText(block.text);
      }
    }
  }
}

// ── OpenAI-compatible adapter ─────────────────────────────────────────────────
// Works with: OpenAI API, Ollama, LM Studio, llama.cpp server, vLLM, etc.

interface OAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  name?: string;
  tool_calls?: OAIToolCall[];
  tool_call_id?: string;
}

interface OAIToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface OAIResponse {
  choices: Array<{
    message: {
      role: "assistant";
      content: string | null;
      tool_calls?: OAIToolCall[];
    };
    finish_reason: string;
  }>;
  error?: { message: string };
}

class OpenAICompatibleAdapter extends LLMAdapter {
  private baseUrl: string;
  private apiKey: string;
  private model: string;

  constructor(config: ProviderConfig) {
    super();
    this.baseUrl = resolveBaseUrl(config);
    this.apiKey = config.apiKey ?? "";
    this.model = config.model;
  }

  private toOAITools(tools: ToolDef[]) {
    return tools.map((t) => ({
      type: "function" as const,
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }

  private async callAPI(messages: OAIMessage[], tools: ToolDef[], maxTokens: number, noTools = false): Promise<OAIResponse> {
    const body: Record<string, unknown> = { model: this.model, max_tokens: maxTokens, messages };

    if (tools.length > 0 && !noTools) {
      body.tools = this.toOAITools(tools);
      body.tool_choice = "auto";
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers["Authorization"] = `Bearer ${this.apiKey}`;

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Provider error ${res.status}: ${errText.slice(0, 400)}`);
    }

    return res.json() as Promise<OAIResponse>;
  }

  async runAgenticLoop(params: AgenticLoopParams): Promise<void> {
    const {
      system, messages, tools,
      maxTurns = 6, maxTokens = 4096,
      onText, onToolCall, onToolResult, executeTool,
    } = params;

    const history: OAIMessage[] = [
      { role: "system", content: system },
      ...messages.map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
    ];

    let textWasEmitted = false;

    for (let turn = 0; turn < maxTurns; turn++) {
      const response = await this.callAPI(history, tools, maxTokens);
      const choice = response.choices?.[0];
      if (!choice) break;

      const { message } = choice;
      const toolCalls = message.tool_calls ?? [];

      if (message.content) {
        textWasEmitted = true;
        onText(message.content);
      }

      if (choice.finish_reason !== "tool_calls" || toolCalls.length === 0) break;

      history.push({ role: "assistant", content: message.content, tool_calls: toolCalls });

      for (const tc of toolCalls) {
        let input: Record<string, string>;
        try { input = JSON.parse(tc.function.arguments) as Record<string, string>; }
        catch { input = {}; }

        onToolCall(tc.function.name, input);
        const rawOutput = await executeTool(tc.function.name, input);
        const parsed = tryParseJson(rawOutput);
        const errMsg = extractError(parsed);
        onToolResult(tc.function.name, parsed, errMsg);

        history.push({
          role: "tool",
          tool_call_id: tc.id,
          name: tc.function.name,
          content: rawOutput,
        });
      }
    }

    if (!textWasEmitted) {
      const resp = await this.callAPI(
        [...history, { role: "user", content: "Based on all the data above, write your full answer now." }],
        tools, maxTokens, true,
      );
      const content = resp.choices?.[0]?.message.content;
      if (content) onText(content);
    }
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function tryParseJson(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return raw; }
}

function extractError(parsed: unknown): string | undefined {
  if (typeof parsed === "object" && parsed !== null && "error" in parsed) {
    return (parsed as { error: string }).error;
  }
  return undefined;
}
