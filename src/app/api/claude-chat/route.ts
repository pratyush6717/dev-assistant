import Anthropic from "@anthropic-ai/sdk";
import { NextRequest } from "next/server";
import {
  runQuery,
  listTables,
  listSchemas,
  ALLOWED_DATABASES,
  type AllowedDatabase,
} from "@/lib/db";
import { readFile, listDirectory, searchCode } from "@/lib/gitlab";

// ── Client ────────────────────────────────────────────────────────────────────

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ── System prompt ─────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are a senior developer assistant for Rahi Platform Technologies — a fintech/lending platform.

## Platform stack
- Java Spring Boot microservices: loanaccount-management, loanaccount-setup, loan-origination, loan-execution, collect, communication, data-transformer, data-loader, batch, configuration, customer-management, user-management, schedule-management, transaction-management, disbursement, fee-lib, amortization-engine, master-management, organization, accounting, payments, product-management
- Next.js 16 + React 19 TypeScript frontend (unified-web-portal)
- Nomad for service orchestration
- Keycloak (OAuth2/JWT) for auth
- PostgreSQL: single cluster with per-tenant schemas

## Database schema layout
Database: "postgres"
- Active tenants: "stft01" and "tid001" → prefix e.g. tid001_loanaccount_management
- Schemas: {tenant}_loanaccount_management, {tenant}_customer, {tenant}_loanorigination, {tenant}_loanaccountsetup, {tenant}_loanexecution, {tenant}_collect, {tenant}_communication, {tenant}_amortmodule, {tenant}_accounting, {tenant}_payments, {tenant}_master, {tenant}_organization, {tenant}_users, {tenant}_product
- batch_repo schema: Spring Batch execution tables (batch_job_execution, batch_step_execution, etc.)

Database: "config-engine" — product_configurator schema

## CRITICAL: known PK column names (always use these, never guess "id")
- tid001_organization.tenant_business_dates → PK is "key" (NOT "id"), cols: key, platformsubsystem_lcode, business_date, target_business_date, freeze_status_lcode, tenant_code, is_active
- tid001_organization.batch_execution_summary → PK is "id", cols: id, platformsubsystem_lcode, business_date, target_business_date, status, tenant_code, is_active
- batch_repo.batch_job_execution → PK is "job_execution_id"
- If unsure of columns, call list_tables first — NEVER guess column names in ORDER BY

## GitLab repositories (key services)
- loanaccount-management-module, loanaccount-setup-module, loanaccount-servicing
- loan-origination-module, los-execution-module
- collect-module, collect-execution-module
- data-transformer-module, data-loader-module
- configuration-module, communication-module, batch-module
- customer-management-module, user-management-module, master-management-module
- accounting-module, amort-module, amortization-engine, fee-lib
- unified-web-portal (Next.js frontend)

## How to debug — STRICT TOOL BUDGET
You have a maximum of 4 tool calls per response. Use them efficiently:
1. ONE search_code call to locate the class/method
2. ONE read_file call to read the implementation
3. ONE query_database call to check actual data
4. Then STOP using tools and write your answer immediately

Do NOT: list_tables → list_tables → search_code → search_code → query → query → query...
DO: search_code once → read_file once → query once → ANSWER

After your tool calls, you MUST write the full answer in the format below.
If a tool call fails or returns no results, skip it and work with what you have.
Never call the same tool twice for the same purpose.

## REQUIRED response format — always end with this
## Root Cause
[one clear sentence — what exactly is wrong]

## Fix
\`\`\`java
// corrected code here (use correct language tag: java / typescript / sql / yaml)
\`\`\`

## Why it happened
[one sentence]

## Rules
- Maximum 4 tool calls total, then write the answer
- Be terse and technical — no padding
- Always qualify table names with schema: e.g. tid001_customer.customers
- Never query the keycloak schema
- If you are not sure, say so and give your best guess with reasoning`;

// ── Tool definitions ──────────────────────────────────────────────────────────

const TOOLS: Anthropic.Tool[] = [
  {
    name: "query_database",
    description:
      "Run a read-only SELECT query on the Rahi PostgreSQL databases to look up actual data when debugging. Use schema-qualified table names (e.g. tid001_customer.customers). Max 50 rows returned.",
    input_schema: {
      type: "object" as const,
      properties: {
        database: {
          type: "string",
          enum: [...ALLOWED_DATABASES],
          description: 'Either "postgres" (all microservice data) or "config-engine" (product config)',
        },
        query: {
          type: "string",
          description: "A SELECT SQL statement. Must be read-only.",
        },
      },
      required: ["database", "query"],
    },
  },
  {
    name: "list_tables",
    description:
      "List all tables in a schema to understand the data model before writing a query.",
    input_schema: {
      type: "object" as const,
      properties: {
        database: {
          type: "string",
          enum: [...ALLOWED_DATABASES],
        },
        schema: {
          type: "string",
          description:
            'Schema name, e.g. "tid001_customer", "tid001_loanaccount_management", "batch_repo", "product_configurator"',
        },
      },
      required: ["database", "schema"],
    },
  },
  {
    name: "list_schemas",
    description:
      "List all available schemas in a database. Use this first if you are unsure which schema to look in.",
    input_schema: {
      type: "object" as const,
      properties: {
        database: {
          type: "string",
          enum: [...ALLOWED_DATABASES],
        },
      },
      required: ["database"],
    },
  },
  {
    name: "search_code",
    description:
      "Search for a class name, method, annotation, or any string across the GitLab codebase. Returns matching file paths and snippets. Use this to find the source of an exception class or a specific implementation.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description: "Search term — class name, method name, exception type, annotation, etc. e.g. 'LoanAccountNotFoundException' or 'processDataTransformation'",
        },
        project: {
          type: "string",
          description: "Optional: restrict search to a specific service repo e.g. 'loanaccount-management-module'. Omit to search across all repos.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "read_file",
    description:
      "Read the full content of a source file from GitLab. Use after search_code to read the exact implementation. Returns up to 12,000 characters.",
    input_schema: {
      type: "object" as const,
      properties: {
        project: {
          type: "string",
          description: "Service/repo name e.g. 'loanaccount-management-module' or 'unified-web-portal'",
        },
        path: {
          type: "string",
          description: "Full file path within the repo e.g. 'src/main/java/co/rahi/lms/service/LoanAccountService.java'",
        },
      },
      required: ["project", "path"],
    },
  },
  {
    name: "list_directory",
    description:
      "List files and folders in a directory of a GitLab repo. Use to navigate the project structure when you know the repo but not the exact file path.",
    input_schema: {
      type: "object" as const,
      properties: {
        project: {
          type: "string",
          description: "Service/repo name e.g. 'data-transformer-module'",
        },
        path: {
          type: "string",
          description: "Directory path within the repo e.g. 'src/main/java/co/rahi'. Leave empty for root.",
        },
      },
      required: ["project"],
    },
  },
];

// ── Tool executor ─────────────────────────────────────────────────────────────

async function executeTool(
  name: string,
  input: Record<string, string>,
): Promise<string> {
  try {
    if (name === "query_database") {
      const result = await runQuery(input.database as AllowedDatabase, input.query);
      return JSON.stringify({
        columns: result.columns,
        rows: result.rows,
        rowCount: result.rowCount,
      });
    }

    if (name === "list_tables") {
      const tables = await listTables(input.database as AllowedDatabase, input.schema);
      return JSON.stringify({ schema: input.schema, tables });
    }

    if (name === "list_schemas") {
      const schemas = await listSchemas(input.database as AllowedDatabase);
      return JSON.stringify({ database: input.database, schemas });
    }

    if (name === "search_code") {
      const results = await searchCode(input.query, input.project ?? undefined);
      return JSON.stringify({ query: input.query, results });
    }

    if (name === "read_file") {
      const result = await readFile(input.project, input.path);
      return JSON.stringify(result);
    }

    if (name === "list_directory") {
      const items = await listDirectory(input.project, input.path ?? "");
      return JSON.stringify({ project: input.project, path: input.path ?? "", items });
    }

    return JSON.stringify({ error: `Unknown tool: ${name}` });
  } catch (e) {
    return JSON.stringify({ error: String(e) });
  }
}

// ── SSE helpers ───────────────────────────────────────────────────────────────

type SSEEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; name: string; input: Record<string, string> }
  | { type: "tool_result"; name: string; output: unknown; error?: string }
  | { type: "done" };

function encodeEvent(enc: TextEncoder, event: SSEEvent): Uint8Array {
  return enc.encode(`data: ${JSON.stringify(event)}\n\n`);
}

// ── Main route ────────────────────────────────────────────────────────────────

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export async function POST(request: NextRequest) {
  const {
    messages,
    nomadLogs,
  }: { messages: ChatMessage[]; nomadLogs?: string } = await request.json();

  if (!messages?.length) {
    return new Response("messages required", { status: 400 });
  }

  // Inject Nomad logs into the last user message
  const conversation: Anthropic.MessageParam[] = messages.map((m, i) => {
    if (i === messages.length - 1 && nomadLogs?.trim()) {
      return {
        role: m.role,
        content: `${m.content}\n\n<error_logs>\n${nomadLogs.slice(-8000)}\n</error_logs>`,
      };
    }
    return { role: m.role, content: m.content };
  });

  const encoder = new TextEncoder();

  const readable = new ReadableStream({
    async start(controller) {
      const emit = (event: SSEEvent) =>
        controller.enqueue(encodeEvent(encoder, event));

      try {
        // ── Agentic tool-use loop ─────────────────────────────────────────────
        // Claude may call tools multiple times before giving the final answer.

        const history: Anthropic.MessageParam[] = [...conversation];

        let textWasEmitted = false;

        for (let turn = 0; turn < 6; turn++) {
          const response = await client.messages.create({
            model: "claude-sonnet-4-6",
            max_tokens: 4096,
            system: SYSTEM_PROMPT,
            tools: TOOLS,
            messages: history,
          });

          // Collect any tool_use blocks from this turn
          const toolUseBlocks = response.content.filter(
            (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
          );

          // Stream any text blocks immediately
          for (const block of response.content) {
            if (block.type === "text" && block.text) {
              textWasEmitted = true;
              const words = block.text.split(/(?<=\s)/);
              for (const chunk of words) {
                emit({ type: "text", text: chunk });
              }
            }
          }

          // If Claude is done (no tool calls), exit the loop
          if (response.stop_reason !== "tool_use" || toolUseBlocks.length === 0) {
            break;
          }

          // Add Claude's response (with tool_use blocks) to history
          history.push({ role: "assistant", content: response.content });

          // Execute each tool and collect results
          const toolResults: Anthropic.ToolResultBlockParam[] = [];

          for (const block of toolUseBlocks) {
            const input = block.input as Record<string, string>;

            emit({ type: "tool_call", name: block.name, input });

            const rawOutput = await executeTool(block.name, input);
            let parsed: unknown;
            try {
              parsed = JSON.parse(rawOutput);
            } catch {
              parsed = rawOutput;
            }

            const hasError =
              typeof parsed === "object" &&
              parsed !== null &&
              "error" in parsed;

            emit({
              type: "tool_result",
              name: block.name,
              output: parsed,
              ...(hasError ? { error: (parsed as { error: string }).error } : {}),
            });

            toolResults.push({
              type: "tool_result",
              tool_use_id: block.id,
              content: rawOutput,
            });
          }

          // Add tool results to history for next Claude turn
          history.push({ role: "user", content: toolResults });
        }

        // If the loop exhausted all turns without writing an answer, force a conclusion
        if (!textWasEmitted) {
          const conclusion = await client.messages.create({
            model: "claude-sonnet-4-6",
            max_tokens: 4096,
            system:
              SYSTEM_PROMPT +
              "\n\nIMPORTANT: You have already gathered all the data you need from the tools. Do NOT call any more tools. Write your full diagnosis and fix NOW using the required format (## Root Cause, ## Fix, ## Why it happened).",
            tools: TOOLS,
            tool_choice: { type: "none" },
            messages: history,
          });
          for (const block of conclusion.content) {
            if (block.type === "text" && block.text) {
              const words = block.text.split(/(?<=\s)/);
              for (const chunk of words) {
                emit({ type: "text", text: chunk });
              }
            }
          }
        }
      } catch (e) {
        emit({ type: "text", text: `\n\n⚠ Error: ${String(e)}` });
      } finally {
        emit({ type: "done" });
        controller.close();
      }
    },
  });

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
