// ── GitLab API helper ─────────────────────────────────────────────────────────

const GITLAB_URL = process.env.GITLAB_URL ?? "https://gitlab.rahi.co";
const GITLAB_TOKEN = process.env.GITLAB_TOKEN ?? "";

function glHeaders(): HeadersInit {
  return { "PRIVATE-TOKEN": GITLAB_TOKEN };
}

// ── Project registry ──────────────────────────────────────────────────────────
// Maps service names → GitLab project IDs for fast lookup

export const PROJECT_MAP: Record<string, number> = {
  // LMS
  "loanaccount-management-module": 215,
  "loanaccount-management-persistence": 405,
  "loanaccount-management": 214,
  "loanaccount-management-db": 243,
  "loanaccount-setup-module": 240,
  "loanaccount-setup-persistence": 406,
  "loanaccount-setup-db": 251,
  "loanaccount-servicing": 273,
  "loanaccount-domain-models": 309,
  "customer-management-module": 237,
  "customer-management-persistence": 403,
  "customer-management-db": 254,
  "schedule-management": 238,
  "transaction-management": 255,
  "disbursement-management": 226,
  "agreement-management": 217,
  // LOS
  "loan-origination-module": 269,
  "loan-origination-persistence": 407,
  "loan-origination-db": 270,
  "los-execution-module": 283,
  "los-execution-persistence": 408,
  // Collect
  "collect-module": 326,
  "collect-execution-module": 325,
  "collect-persistence": 400,
  "collect-execution-persistence": 399,
  "collect-db": 327,
  // Common services
  "data-transformer-module": 436,
  "data-loader-module": 388,
  "data-loader-lib": 387,
  "configuration-module": 312,
  "configuration-persistence": 402,
  "communication-module": 289,
  "communication-persistence": 401,
  "batch-module": 267,
  "batch-persistence": 398,
  "user-management-module": 274,
  "user-management-persistence": 433,
  "master-management-module": 236,
  "master-management-persistence": 395,
  "accounting-module": 228,
  "accounting-persistence": 396,
  "payment-module": 267,
  "payment-persistence": 411,
  "organization-module": 267,
  "organization-persistence": 410,
  // Frameworks
  "amortization-engine": 277,
  "amort-module": 197,
  "amort-persistence": 397,
  "fee-lib": 323,
  "financial-lib": 314,
  "product-management-module": 218,
  "dedupe-engine": 412,
  "rule-engine": 300,
  // Frontend
  "unified-web-portal": 439,
  "config-studio": 381,
  // AI
  "ai-agent-tools": 451,
  "ai-agent-lib": 450,
  "ai-mcp-module": 422,
};

// ── Types ─────────────────────────────────────────────────────────────────────

export interface FileResult {
  projectPath: string;
  filePath: string;
  ref: string;
  content: string;
}

export interface SearchResult {
  projectPath: string;
  projectId: number;
  filePath: string;
  ref: string;
  startline: number;
  data: string;
}

// ── Resolve project ID from name or numeric ID ────────────────────────────────

async function resolveProject(nameOrId: string | number): Promise<{ id: number; path: string }> {
  if (typeof nameOrId === "number") {
    const res = await fetch(`${GITLAB_URL}/api/v4/projects/${nameOrId}`, { headers: glHeaders() });
    const p = await res.json();
    return { id: p.id, path: p.path_with_namespace };
  }

  // Try exact match in registry
  const mapped = PROJECT_MAP[nameOrId];
  if (mapped) {
    const res = await fetch(`${GITLAB_URL}/api/v4/projects/${mapped}`, { headers: glHeaders() });
    const p = await res.json();
    return { id: p.id, path: p.path_with_namespace };
  }

  // Fuzzy search across all projects
  const res = await fetch(
    `${GITLAB_URL}/api/v4/projects?search=${encodeURIComponent(nameOrId)}&per_page=5`,
    { headers: glHeaders() },
  );
  const projects = await res.json();
  if (!projects.length) throw new Error(`No project found matching "${nameOrId}"`);
  return { id: projects[0].id, path: projects[0].path_with_namespace };
}

// ── Read a file ───────────────────────────────────────────────────────────────

export async function readFile(
  projectNameOrId: string | number,
  filePath: string,
  ref = "main",
): Promise<FileResult> {
  const { id, path } = await resolveProject(projectNameOrId);
  const encodedPath = encodeURIComponent(filePath);
  const url = `${GITLAB_URL}/api/v4/projects/${id}/repository/files/${encodedPath}/raw?ref=${ref}`;
  const res = await fetch(url, { headers: glHeaders() });
  if (!res.ok) throw new Error(`File not found: ${filePath} in ${path} (${res.status})`);
  const content = await res.text();
  return { projectPath: path, filePath, ref, content: content.slice(0, 12000) };
}

// ── List directory ────────────────────────────────────────────────────────────

export async function listDirectory(
  projectNameOrId: string | number,
  dirPath = "",
  ref = "main",
): Promise<{ name: string; type: string; path: string }[]> {
  const { id } = await resolveProject(projectNameOrId);
  const params = new URLSearchParams({ ref, per_page: "80" });
  if (dirPath) params.set("path", dirPath);
  const url = `${GITLAB_URL}/api/v4/projects/${id}/repository/tree?${params}`;
  const res = await fetch(url, { headers: glHeaders() });
  if (!res.ok) throw new Error(`Cannot list directory: ${res.status}`);
  const items = await res.json();
  return items.map((i: { name: string; type: string; path: string }) => ({
    name: i.name,
    type: i.type,
    path: i.path,
  }));
}

// ── Search code across a project ──────────────────────────────────────────────

export async function searchCode(
  query: string,
  projectNameOrId?: string | number,
): Promise<SearchResult[]> {
  if (projectNameOrId !== undefined) {
    // Search in a specific project
    const { id, path } = await resolveProject(projectNameOrId);
    const url = `${GITLAB_URL}/api/v4/projects/${id}/search?scope=blobs&search=${encodeURIComponent(query)}&per_page=8`;
    const res = await fetch(url, { headers: glHeaders() });
    if (!res.ok) return [];
    const results = await res.json();
    return results.map((r: { path: string; ref: string; startline: number; data: string }) => ({
      projectPath: path,
      projectId: id,
      filePath: r.path,
      ref: r.ref,
      startline: r.startline,
      data: r.data,
    }));
  }

  // Global search across all projects
  const url = `${GITLAB_URL}/api/v4/search?scope=blobs&search=${encodeURIComponent(query)}&per_page=10`;
  const res = await fetch(url, { headers: glHeaders() });
  if (!res.ok) return [];
  const results = await res.json();
  return results.map((r: { project_id: number; path: string; ref: string; startline: number; data: string }) => ({
    projectPath: String(r.project_id),
    projectId: r.project_id,
    filePath: r.path,
    ref: r.ref,
    startline: r.startline,
    data: r.data,
  }));
}

// ── Find a class/file by name ─────────────────────────────────────────────────

export async function findFile(
  fileName: string,
  projectNameOrId?: string | number,
): Promise<SearchResult[]> {
  return searchCode(`filename:${fileName}`, projectNameOrId);
}
