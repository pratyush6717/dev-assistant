"use client";

import {
  useState,
  useRef,
  useEffect,
  useCallback,
  KeyboardEvent,
  ChangeEvent,
} from "react";
import styles from "./Chat.module.css";
import type { ProviderConfig, ProviderType } from "@/lib/llm-adapter";

// ── Types ─────────────────────────────────────────────────────────────────────

interface TextBlock { kind: "text"; content: string }
interface ToolCallBlock {
  kind: "tool_call";
  name: string;
  input: Record<string, string>;
  result?: unknown;
  error?: string;
}
type Block = TextBlock | ToolCallBlock;

interface Message {
  role: "user" | "assistant";
  blocks: Block[];
}

interface NomadJob {
  id: string;
  name: string;
  status: string;
}

// ── Provider settings ─────────────────────────────────────────────────────────

interface ProviderSettings {
  provider: ProviderType;
  apiKey: string;
  baseUrl: string;
  model: string;
}

const DEFAULT_SETTINGS: ProviderSettings = {
  provider: "anthropic",
  apiKey: "",
  baseUrl: "",
  model: "claude-sonnet-4-6",
};

const STORAGE_KEY = "dev-assistant-provider";

const PROVIDER_LABELS: Record<ProviderType, string> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  gemini: "Google Gemini",
  "openai-compatible": "OpenAI-compatible",
  ollama: "Ollama (local)",
};

const QUICK_MODELS: Record<ProviderType, string[]> = {
  anthropic: ["claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5-20251001"],
  openai: ["gpt-4o", "gpt-4o-mini", "o1", "gpt-4-turbo"],
  gemini: ["gemini-2.0-flash", "gemini-2.5-pro", "gemini-1.5-pro", "gemini-1.5-flash"],
  ollama: ["llama3.2", "mistral", "qwen2.5-coder", "codellama", "phi4", "gemma3"],
  "openai-compatible": [],
};

const DEFAULT_MODELS: Record<ProviderType, string> = {
  anthropic: "claude-sonnet-4-6",
  openai: "gpt-4o",
  gemini: "gemini-2.0-flash",
  ollama: "llama3.2",
  "openai-compatible": "",
};

function loadSettings(): ProviderSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } as ProviderSettings;
  } catch { /* ignore */ }
  return DEFAULT_SETTINGS;
}

function saveSettings(s: ProviderSettings) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

function toProviderConfig(s: ProviderSettings): ProviderConfig {
  return {
    provider: s.provider,
    ...(s.apiKey.trim() ? { apiKey: s.apiKey.trim() } : {}),
    ...(s.baseUrl.trim() ? { baseUrl: s.baseUrl.trim() } : {}),
    model: s.model.trim() || DEFAULT_MODELS[s.provider],
  };
}

// ── Provider settings panel ───────────────────────────────────────────────────

function ProviderPanel({
  settings,
  onChange,
}: {
  settings: ProviderSettings;
  onChange: (s: ProviderSettings) => void;
}) {
  const set = (patch: Partial<ProviderSettings>) => onChange({ ...settings, ...patch });

  const needsKey = settings.provider !== "ollama";
  const needsUrl = settings.provider === "openai-compatible" || settings.provider === "ollama";
  const quickModels = QUICK_MODELS[settings.provider];

  return (
    <div className={styles.providerPanel}>
      {/* Provider select */}
      <div className={styles.providerField}>
        <label className={styles.providerLabel}>Provider</label>
        <select
          className={styles.providerSelect}
          value={settings.provider}
          onChange={(e) => {
            const p = e.target.value as ProviderType;
            set({ provider: p, model: DEFAULT_MODELS[p], baseUrl: "" });
          }}
        >
          {(Object.keys(PROVIDER_LABELS) as ProviderType[]).map((p) => (
            <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>
          ))}
        </select>
      </div>

      {/* Model */}
      <div className={styles.providerField}>
        <label className={styles.providerLabel}>Model</label>
        <input
          className={styles.providerInput}
          placeholder={DEFAULT_MODELS[settings.provider] || "model name"}
          value={settings.model}
          onChange={(e) => set({ model: e.target.value })}
        />
        {quickModels.length > 0 && (
          <div className={styles.quickModels}>
            {quickModels.map((m) => (
              <button
                key={m}
                className={`${styles.quickModelBtn} ${settings.model === m ? styles.quickModelActive : ""}`}
                onClick={() => set({ model: m })}
              >
                {m}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* API Key */}
      {needsKey && (
        <div className={styles.providerField}>
          <label className={styles.providerLabel}>
            API Key
            {settings.provider === "anthropic" && (
              <span className={styles.providerHint}> (blank = server env)</span>
            )}
          </label>
          <input
            className={styles.providerInput}
            type="password"
            placeholder={settings.provider === "anthropic" ? "sk-ant-... (optional)" : "sk-..."}
            value={settings.apiKey}
            onChange={(e) => set({ apiKey: e.target.value })}
          />
        </div>
      )}

      {/* Base URL */}
      {needsUrl && (
        <div className={styles.providerField}>
          <label className={styles.providerLabel}>Base URL</label>
          <input
            className={styles.providerInput}
            placeholder={
              settings.provider === "ollama"
                ? "http://localhost:11434/v1"
                : "http://localhost:1234/v1"
            }
            value={settings.baseUrl}
            onChange={(e) => set({ baseUrl: e.target.value })}
          />
        </div>
      )}
    </div>
  );
}

// ── Markdown-lite renderer ────────────────────────────────────────────────────

function renderText(text: string) {
  const segments = text.split(/(```[\w]*\n?[\s\S]*?```)/g);
  return segments.map((seg, i) => {
    if (seg.startsWith("```")) {
      const nl = seg.indexOf("\n");
      const lang = seg.slice(3, nl).trim();
      const code = seg.slice(nl + 1).replace(/```$/, "");
      return (
        <div key={i} className={styles.codeWrap}>
          {lang && <span className={styles.codeLang}>{lang}</span>}
          <pre className={styles.codeBlock}><code>{code}</code></pre>
        </div>
      );
    }
    return (
      <span key={i}>
        {seg.split("\n").map((line, li, arr) => {
          if (line.startsWith("## "))
            return <strong key={li} className={styles.h2}>{line.slice(3)}{li < arr.length - 1 && <br />}</strong>;
          if (line.startsWith("### "))
            return <strong key={li} className={styles.h3}>{line.slice(4)}{li < arr.length - 1 && <br />}</strong>;
          const parts = line.split(/(\*\*[\s\S]*?\*\*)/g);
          return (
            <span key={li}>
              {parts.map((p, pi) =>
                p.startsWith("**") ? <strong key={pi}>{p.slice(2, -2)}</strong> : p,
              )}
              {li < arr.length - 1 && <br />}
            </span>
          );
        })}
      </span>
    );
  });
}

// ── Tool call UI block ────────────────────────────────────────────────────────

const TOOL_ICONS: Record<string, string> = {
  query_database: "🗄",
  list_tables: "📋",
  list_schemas: "📁",
};

const TOOL_LABELS: Record<string, string> = {
  query_database: "Querying database",
  list_tables: "Listing tables",
  list_schemas: "Listing schemas",
};

function ToolBlock({ block }: { block: ToolCallBlock }) {
  const [open, setOpen] = useState(false);
  const icon = TOOL_ICONS[block.name] ?? "🔧";
  const label = TOOL_LABELS[block.name] ?? block.name;
  const done = block.result !== undefined || block.error !== undefined;

  const preview = block.input.query
    ? block.input.query.length > 80
      ? block.input.query.slice(0, 80) + "…"
      : block.input.query
    : block.input.schema ?? block.input.database ?? "";

  return (
    <div className={`${styles.toolBlock} ${done ? styles.toolDone : styles.toolPending}`}>
      <button className={styles.toolHeader} onClick={() => setOpen((o) => !o)}>
        <span className={styles.toolIcon}>{icon}</span>
        <span className={styles.toolLabel}>{label}</span>
        {!done && <span className={styles.toolSpinner} />}
        {done && !block.error && <span className={styles.toolCheck}>✓</span>}
        {block.error && <span className={styles.toolErr}>✗</span>}
        <span className={styles.toolToggle}>{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className={styles.toolBody}>
          <div className={styles.toolSection}>
            <div className={styles.toolSectionLabel}>Input</div>
            <pre className={styles.toolPre}>{JSON.stringify(block.input, null, 2)}</pre>
          </div>
          {block.result !== undefined && (
            <div className={styles.toolSection}>
              <div className={styles.toolSectionLabel}>
                Result
                {typeof block.result === "object" &&
                  block.result !== null &&
                  "rowCount" in block.result &&
                  ` — ${(block.result as { rowCount: number }).rowCount} row(s)`}
              </div>
              <pre className={styles.toolPre}>
                {JSON.stringify(block.result, null, 2).slice(0, 2000)}
              </pre>
            </div>
          )}
          {block.error && (
            <div className={styles.toolSection}>
              <div className={styles.toolSectionLabel}>Error</div>
              <pre className={`${styles.toolPre} ${styles.toolPreErr}`}>{block.error}</pre>
            </div>
          )}
        </div>
      )}

      {!open && preview && (
        <div className={styles.toolPreview}>{preview}</div>
      )}
    </div>
  );
}

// ── Message renderer ──────────────────────────────────────────────────────────

function MessageBubble({ msg }: { msg: Message }) {
  if (msg.role === "user") {
    const text = msg.blocks.map((b) => (b.kind === "text" ? b.content : "")).join("");
    return (
      <div className={`${styles.msgRow} ${styles.user}`}>
        <div className={styles.avatar}>U</div>
        <div className={`${styles.bubble} ${styles.userBubble}`} style={{ whiteSpace: "pre-wrap" }}>{text}</div>
      </div>
    );
  }

  return (
    <div className={`${styles.msgRow} ${styles.assistant}`}>
      <div className={styles.avatar}>A</div>
      <div className={styles.assistantContent}>
        {msg.blocks.map((block, i) => {
          if (block.kind === "text") {
            if (!block.content) return null;
            return (
              <div key={i} className={styles.bubble}>
                {renderText(block.content)}
              </div>
            );
          }
          return <ToolBlock key={i} block={block} />;
        })}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);

  // Provider settings
  const [providerSettings, setProviderSettings] = useState<ProviderSettings>(DEFAULT_SETTINGS);
  const [showProviderPanel, setShowProviderPanel] = useState(false);

  // Load settings from localStorage once on mount
  useEffect(() => {
    setProviderSettings(loadSettings());
  }, []);

  const handleProviderChange = (s: ProviderSettings) => {
    setProviderSettings(s);
    saveSettings(s);
  };

  // Nomad
  const [jobs, setJobs] = useState<NomadJob[]>([]);
  const [jobSearch, setJobSearch] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedJob, setSelectedJob] = useState<NomadJob | null>(null);
  const [nomadLogs, setNomadLogs] = useState<string | null>(null);
  const [fetchingLogs, setFetchingLogs] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    fetch("/api/nomad-logs?action=list")
      .then((r) => r.json())
      .then((data) => Array.isArray(data) && setJobs(data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node))
        setShowDropdown(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const filteredJobs = jobs.filter((j) =>
    j.name.toLowerCase().includes(jobSearch.toLowerCase()),
  );

  const selectJob = useCallback((job: NomadJob) => {
    setSelectedJob(job);
    setJobSearch(job.name);
    setShowDropdown(false);
    setNomadLogs(null);
    setLogsError(null);
  }, []);

  const fetchLogs = useCallback(async () => {
    if (!selectedJob) return;
    setFetchingLogs(true);
    setNomadLogs(null);
    setLogsError(null);
    try {
      const res = await fetch(`/api/nomad-logs?service=${encodeURIComponent(selectedJob.id)}`);
      const data = await res.json();
      data.error ? setLogsError(data.error) : setNomadLogs(data.logs);
    } catch (e) {
      setLogsError(String(e));
    } finally {
      setFetchingLogs(false);
    }
  }, [selectedJob]);

  const clearLogs = () => {
    setNomadLogs(null);
    setLogsError(null);
    setSelectedJob(null);
    setJobSearch("");
  };

  // ── Send ────────────────────────────────────────────────────────────────────

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || streaming) return;

    const apiHistory = messages.map((m) => ({
      role: m.role,
      content: m.blocks.filter((b) => b.kind === "text").map((b) => (b as TextBlock).content).join(""),
    }));
    apiHistory.push({ role: "user", content: text });

    const userMsg: Message = { role: "user", blocks: [{ kind: "text", content: text }] };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setStreaming(true);

    const assistantMsg: Message = { role: "assistant", blocks: [{ kind: "text", content: "" }] };
    setMessages((prev) => [...prev, assistantMsg]);

    try {
      const res = await fetch("/api/claude-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: apiHistory,
          nomadLogs: nomadLogs ?? undefined,
          provider: toProviderConfig(providerSettings),
        }),
      });

      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const payload = line.slice(6);
          if (payload === '{"type":"done"}') break;

          let event: { type: string; text?: string; name?: string; input?: Record<string, string>; output?: unknown; error?: string };
          try { event = JSON.parse(payload); } catch { continue; }

          setMessages((prev) => {
            const copy = prev.map((m) => ({ ...m, blocks: [...m.blocks] }));
            const last = copy[copy.length - 1];

            if (event.type === "text" && event.text) {
              const lastBlock = last.blocks[last.blocks.length - 1];
              if (lastBlock?.kind === "text") {
                last.blocks[last.blocks.length - 1] = { kind: "text", content: lastBlock.content + event.text };
              } else {
                last.blocks.push({ kind: "text", content: event.text });
              }
            }

            if (event.type === "tool_call" && event.name && event.input) {
              last.blocks.push({ kind: "tool_call", name: event.name, input: event.input });
              last.blocks.push({ kind: "text", content: "" });
            }

            if (event.type === "tool_result" && event.name) {
              for (let i = last.blocks.length - 1; i >= 0; i--) {
                const b = last.blocks[i];
                if (b.kind === "tool_call" && b.name === event.name && b.result === undefined) {
                  last.blocks[i] = { ...b, result: event.output, error: event.error };
                  break;
                }
              }
            }

            return copy;
          });
        }
      }
    } catch (e) {
      setMessages((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { role: "assistant", blocks: [{ kind: "text", content: `⚠ Error: ${String(e)}` }] };
        return copy;
      });
    } finally {
      setStreaming(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [input, messages, nomadLogs, providerSettings, streaming]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  };

  const handleInputChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    e.target.style.height = "auto";
    e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
  };

  const activeModel = providerSettings.model || DEFAULT_MODELS[providerSettings.provider];
  const activeProviderLabel = PROVIDER_LABELS[providerSettings.provider];

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className={styles.shell}>
      {/* Sidebar */}
      <aside className={styles.sidebar}>
        <div className={styles.logo}>
          <div className={styles.logoIcon}>R</div>
          <div>
            <div className={styles.logoTitle}>Dev Assistant</div>
            <div className={styles.logoSub}>Platform</div>
          </div>
        </div>

        {/* AI Model section */}
        <div className={styles.sideSection}>
          <button
            className={styles.providerToggle}
            onClick={() => setShowProviderPanel((v) => !v)}
          >
            <span className={styles.sideLabel} style={{ margin: 0 }}>AI Model</span>
            <span className={styles.providerSummary}>{activeProviderLabel}</span>
            <span className={styles.providerChevron}>{showProviderPanel ? "▲" : "▼"}</span>
          </button>
          {!showProviderPanel && (
            <div className={styles.providerActiveLine}>
              <span className={styles.providerDot} />
              <span>{activeModel}</span>
            </div>
          )}
          {showProviderPanel && (
            <ProviderPanel settings={providerSettings} onChange={handleProviderChange} />
          )}
        </div>

        {/* Nomad Logs section */}
        <div className={styles.sideSection}>
          <div className={styles.sideLabel}>Nomad Service Logs</div>
          <div className={styles.jobPickerWrap} ref={dropdownRef}>
            <input
              className={styles.jobInput}
              placeholder="Search service…"
              value={jobSearch}
              onChange={(e) => { setJobSearch(e.target.value); setShowDropdown(true); }}
              onFocus={() => setShowDropdown(true)}
            />
            {showDropdown && filteredJobs.length > 0 && (
              <ul className={styles.dropdown}>
                {filteredJobs.slice(0, 12).map((j) => (
                  <li key={j.id} className={styles.dropdownItem} onClick={() => selectJob(j)}>
                    <span className={styles.jobName}>{j.name}</span>
                    <span className={`${styles.jobStatus} ${j.status === "running" ? styles.running : styles.stopped}`}>
                      {j.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button className={styles.fetchBtn} onClick={fetchLogs} disabled={!selectedJob || fetchingLogs}>
            {fetchingLogs ? <span className={styles.spinner} /> : "Fetch error logs"}
          </button>
          {nomadLogs && (
            <div className={styles.logsLoaded}>
              <span>✓ {selectedJob?.name}</span>
              <button className={styles.clearLogsBtn} onClick={clearLogs}>Remove</button>
            </div>
          )}
          {logsError && <div className={styles.logsError}>{logsError}</div>}
        </div>

        {/* Database section */}
        <div className={styles.sideSection}>
          <div className={styles.sideLabel}>Database</div>
          <div className={styles.dbBadge}>
            <span className={styles.dbDot} />
            <span>postgres · config-engine</span>
          </div>
          <div className={styles.dbNote}>
            Queried automatically when needed to diagnose issues.
          </div>
        </div>

        <div className={styles.sideSection}>
          <button className={styles.clearChatBtn} onClick={() => setMessages([])}>
            Clear conversation
          </button>
        </div>

        <div className={styles.sideFooter}>
          {activeProviderLabel} · {activeModel}
        </div>
      </aside>

      {/* Main */}
      <main className={styles.main}>
        <div className={styles.messages}>
          {messages.length === 0 && (
            <div className={styles.empty}>
              <div className={styles.emptyIcon}>⚡</div>
              <div className={styles.emptyTitle}>Ask about any bug or error</div>
              <div className={styles.emptyHint}>
                The assistant can read your actual DB data, Nomad logs, and platform code context<br />
                to give you precise root causes and fixes.
              </div>
              <div className={styles.examples}>
                {[
                  "Why is the data-transformer failing? Check the logs and DB.",
                  "Loan account TID001-123 is not found — look it up and explain why.",
                  "Batch job failed overnight — check batch_repo and show the fix.",
                  "I'm getting a NullPointerException in loanaccount-management.",
                ].map((ex) => (
                  <button key={ex} className={styles.exampleBtn} onClick={() => setInput(ex)}>
                    {ex}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => <MessageBubble key={i} msg={m} />)}

          {streaming && (
            <div className={`${styles.msgRow} ${styles.assistant}`} style={{ opacity: 0.5 }}>
              <div className={styles.avatar}>A</div>
              <div className={styles.bubble}>
                <span className={styles.typingDots}><span /><span /><span /></span>
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className={styles.inputArea}>
          {nomadLogs && (
            <div className={styles.logsTag}>
              <span>📋 {selectedJob?.name} logs attached</span>
              <button onClick={clearLogs}>✕</button>
            </div>
          )}
          <div className={styles.inputRow}>
            <textarea
              ref={inputRef}
              className={styles.input}
              placeholder="Describe the bug, paste a stack trace, or ask the assistant to look something up… (Enter to send)"
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              rows={1}
              disabled={streaming}
            />
            <button className={styles.sendBtn} onClick={send} disabled={!input.trim() || streaming}>
              {streaming ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="5" y="5" width="14" height="14" rx="3" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="22" y1="2" x2="11" y2="13" />
                  <polygon points="22 2 15 22 11 13 2 9 22 2" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
