// ── RAG: document ingestion + BM25 search ─────────────────────────────────────
// Supports: .xml (FSD / LAM XML), .pdf, .txt, .md
// Drop files in <project-root>/documents/ then POST /api/ingest-docs to re-index.

import { readdir, readFile, writeFile, mkdir } from "fs/promises";
import { join, extname } from "path";

export const DOCS_DIR = join(process.cwd(), "documents");
const INDEX_FILE = join(DOCS_DIR, ".index.json");
const CHUNK_SIZE = 400;    // words per chunk
const CHUNK_OVERLAP = 50;  // word overlap between chunks

// ── Types ─────────────────────────────────────────────────────────────────────

interface Chunk {
  id: string;
  source: string;   // filename
  section: string;  // tag path or heading
  text: string;
  tokens: string[];
}

interface DocIndex {
  chunks: Chunk[];
  df: Record<string, number>; // document frequency for IDF
  indexedAt: string;
}

export interface SearchHit {
  source: string;
  section: string;
  text: string;
  score: number;
}

let _index: DocIndex | null = null;

// ── Text helpers ──────────────────────────────────────────────────────────────

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2);
}

function splitIntoChunks(text: string, section: string): { section: string; text: string }[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= CHUNK_SIZE) return [{ section, text: text.trim() }];

  const result: { section: string; text: string }[] = [];
  let i = 0;
  let part = 1;
  while (i < words.length) {
    result.push({ section: `${section} [${part}]`, text: words.slice(i, i + CHUNK_SIZE).join(" ") });
    i += CHUNK_SIZE - CHUNK_OVERLAP;
    part++;
  }
  return result;
}

// ── XML parser ────────────────────────────────────────────────────────────────
// Extracts meaningful text nodes with their parent tag path as section label.

function extractXmlSections(xml: string): { section: string; text: string }[] {
  const sections: { section: string; text: string }[] = [];
  const stack: string[] = [];

  // Walk through open tags and text nodes
  const tokenRe = /<\/?([a-zA-Z][a-zA-Z0-9_-]*)(?:\s[^>]*)?>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(xml)) !== null) {
    const [full, tagName, textNode] = match;

    if (tagName) {
      if (full.startsWith("</")) {
        stack.pop();
      } else if (!full.endsWith("/>")) {
        stack.push(tagName);
      }
    } else if (textNode) {
      const text = textNode.trim();
      if (text.length > 20) {
        sections.push({ section: stack.join(" > ") || "root", text });
      }
    }
  }

  // If nothing extracted (e.g. attribute-heavy XML), strip all tags
  if (sections.length === 0) {
    const flat = xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (flat.length > 0) sections.push({ section: "content", text: flat });
  }

  return sections;
}

// ── File parsers ──────────────────────────────────────────────────────────────

async function parseFile(filePath: string): Promise<{ section: string; text: string }[]> {
  const ext = extname(filePath).toLowerCase();

  if (ext === ".xml") {
    const content = await readFile(filePath, "utf-8");
    return extractXmlSections(content);
  }

  if (ext === ".txt" || ext === ".md") {
    const content = await readFile(filePath, "utf-8");
    // Split markdown/txt by headings or double newlines
    const blocks = content.split(/\n#{1,3} |\n\n+/).filter((b) => b.trim().length > 20);
    return blocks.map((b, i) => ({ section: `block-${i + 1}`, text: b.trim() }));
  }

  if (ext === ".pdf") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfParse = require("pdf-parse") as (buf: Buffer) => Promise<{ text: string }>;
    const buf = await readFile(filePath);
    const data = await pdfParse(buf);
    // Split on double newlines as rough paragraph breaks
    const blocks = data.text.split(/\n{2,}/).filter((b: string) => b.trim().length > 20);
    return blocks.map((b: string, i: number) => ({ section: `page-${i + 1}`, text: b.trim() }));
  }

  return [];
}

// ── Ingestion ─────────────────────────────────────────────────────────────────

export async function ingestDocuments(): Promise<{ files: number; chunks: number }> {
  await mkdir(DOCS_DIR, { recursive: true });

  const files = (await readdir(DOCS_DIR)).filter(
    (f) => !f.startsWith(".") && [".xml", ".pdf", ".txt", ".md"].includes(extname(f).toLowerCase()),
  );

  const chunks: Chunk[] = [];

  for (const file of files) {
    const sections = await parseFile(join(DOCS_DIR, file));
    for (const { section, text } of sections) {
      for (const chunk of splitIntoChunks(text, section)) {
        chunks.push({
          id: `${file}::${chunk.section}`,
          source: file,
          section: chunk.section,
          text: chunk.text,
          tokens: tokenize(chunk.text),
        });
      }
    }
  }

  // Build document-frequency map for BM25 IDF
  const df: Record<string, number> = {};
  for (const chunk of chunks) {
    for (const term of new Set(chunk.tokens)) {
      df[term] = (df[term] ?? 0) + 1;
    }
  }

  _index = { chunks, df, indexedAt: new Date().toISOString() };
  await writeFile(INDEX_FILE, JSON.stringify(_index));

  return { files: files.length, chunks: chunks.length };
}

// ── BM25 search ───────────────────────────────────────────────────────────────

function bm25(
  queryTokens: string[],
  chunk: Chunk,
  df: Record<string, number>,
  N: number,
  avgdl: number,
  k1 = 1.5,
  b = 0.75,
): number {
  const dl = chunk.tokens.length;
  const tf: Record<string, number> = {};
  for (const t of chunk.tokens) tf[t] = (tf[t] ?? 0) + 1;

  let score = 0;
  for (const term of queryTokens) {
    const f = tf[term] ?? 0;
    if (f === 0) continue;
    const idf = Math.log((N - (df[term] ?? 0) + 0.5) / ((df[term] ?? 0) + 0.5) + 1);
    score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (dl / avgdl))));
  }
  return score;
}

async function loadIndex(): Promise<DocIndex> {
  if (_index) return _index;
  try {
    const raw = await readFile(INDEX_FILE, "utf-8");
    _index = JSON.parse(raw) as DocIndex;
  } catch {
    // No index yet — build it on first search
    await ingestDocuments();
  }
  return _index!;
}

export async function searchDocuments(query: string, topK = 5): Promise<SearchHit[]> {
  const index = await loadIndex();
  if (!index.chunks.length) return [];

  const queryTokens = tokenize(query);
  const N = index.chunks.length;
  const avgdl = index.chunks.reduce((s, c) => s + c.tokens.length, 0) / N;

  return index.chunks
    .map((chunk) => ({
      source: chunk.source,
      section: chunk.section,
      text: chunk.text,
      score: bm25(queryTokens, chunk, index.df, N, avgdl),
    }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
