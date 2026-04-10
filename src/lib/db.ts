import { Pool, QueryResult } from "pg";

// ── Connection pools (one per database) ──────────────────────────────────────

const BASE_CONFIG = {
  host: process.env.DB_HOST ?? "10.2.0.189",
  port: parseInt(process.env.DB_PORT ?? "5432"),
  user: process.env.DB_USER ?? "dev",
  password: process.env.DB_PASSWORD ?? "read@dev123",
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  statement_timeout: 8000, // 8 s query limit
};

const pools: Record<string, Pool> = {};

function getPool(database: string): Pool {
  if (!pools[database]) {
    pools[database] = new Pool({ ...BASE_CONFIG, database });
  }
  return pools[database];
}

// ── Allowed databases & schemas ───────────────────────────────────────────────

export const ALLOWED_DATABASES = ["postgres", "config-engine"] as const;
export type AllowedDatabase = (typeof ALLOWED_DATABASES)[number];

const BLOCKED_SCHEMAS = ["keycloak"]; // never expose auth internals

// ── SQL safety guard ──────────────────────────────────────────────────────────

function assertSafeQuery(sql: string): void {
  const upper = sql.trim().toUpperCase().replace(/\s+/g, " ");

  if (!upper.startsWith("SELECT") && !upper.startsWith("WITH")) {
    throw new Error("Only SELECT / WITH queries are allowed.");
  }

  const dangerous = [
    "INSERT", "UPDATE", "DELETE", "DROP", "CREATE", "ALTER",
    "TRUNCATE", "GRANT", "REVOKE", "EXECUTE", "CALL", "DO",
  ];
  for (const kw of dangerous) {
    // Match as standalone word (not inside a string literal ideally — good enough for a dev tool)
    if (new RegExp(`\\b${kw}\\b`).test(upper)) {
      throw new Error(`Keyword "${kw}" is not allowed in read-only mode.`);
    }
  }

  for (const schema of BLOCKED_SCHEMAS) {
    if (upper.includes(schema.toUpperCase())) {
      throw new Error(`Access to schema "${schema}" is restricted.`);
    }
  }
}

// ── Public query function ─────────────────────────────────────────────────────

export interface QueryOutput {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
}

export async function runQuery(
  database: AllowedDatabase,
  sql: string,
  maxRows = 50,
): Promise<QueryOutput> {
  assertSafeQuery(sql);

  // Append LIMIT only if the query doesn't already have one.
  // Avoid subquery wrapping — it breaks when the inner query references
  // columns that don't exist, producing a confusing error.
  const upper = sql.trimEnd().toUpperCase();
  const limited = /\bLIMIT\s+\d+/.test(upper)
    ? sql
    : `${sql.trimEnd()} LIMIT ${maxRows}`;

  const pool = getPool(database);
  const result: QueryResult = await pool.query(limited);

  return {
    columns: result.fields.map((f) => f.name),
    rows: result.rows,
    rowCount: result.rowCount ?? result.rows.length,
  };
}

// ── Schema introspection ──────────────────────────────────────────────────────

export async function listTables(
  database: AllowedDatabase,
  schema: string,
): Promise<string[]> {
  if (BLOCKED_SCHEMAS.includes(schema.toLowerCase())) {
    throw new Error(`Access to schema "${schema}" is restricted.`);
  }
  const pool = getPool(database);
  const result = await pool.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = $1
       AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
    [schema],
  );
  return result.rows.map((r) => r.table_name);
}

export async function listSchemas(database: AllowedDatabase): Promise<string[]> {
  const pool = getPool(database);
  const result = await pool.query<{ schema_name: string }>(
    `SELECT schema_name
     FROM information_schema.schemata
     WHERE schema_name NOT IN ('pg_catalog','information_schema','keycloak')
     ORDER BY schema_name`,
  );
  return result.rows.map((r) => r.schema_name);
}
