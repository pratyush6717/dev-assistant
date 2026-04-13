# Dev Assistant

An AI-powered developer assistant for the engineering team. Built with Next.js and Claude Sonnet, it connects directly to your PostgreSQL databases, Nomad service logs, GitLab source code, web portal, and FSD/LAM XML documents to give precise bug diagnoses and code fixes — not generic advice.

---

## Screenshot

![Dev Assistant](./public/screencapture-localhost-4000-2026-04-10-19_49_20.png)

> Claude autonomously queries the database, searches GitLab source code, and produces a full root cause analysis with a corrected code fix.

---

## How it works

When you describe a bug or paste a stack trace, Claude:

1. **Searches documents** — checks FSD and LAM XML specs for intended behaviour and business rules
2. **Searches GitLab** — finds the exact Java/TypeScript class and method causing the error
3. **Reads the source file** — understands the current implementation
4. **Queries PostgreSQL** — checks actual data records (does the entity exist? is the config correct? did the batch fail?)
5. **Calls the portal** — fetches live data from the web portal UI layer if needed
6. **Takes a screenshot** — captures the portal UI to diagnose visual issues
7. **Writes the fix** — produces a precise answer with a corrected code snippet

Every tool call is shown in a collapsible panel so you can see exactly what Claude looked at.

---

## Features

- **Streaming responses** — answer appears word-by-word as Claude writes it
- **Nomad log fetching** — select any running service from a dropdown, fetch its `stderr` logs and attach them as context
- **Database queries** — read-only access to all microservice schemas (`tid001_*`, `stft01_*`, `batch_repo`, `config-engine`)
- **GitLab code search** — search and read across all 90+ repos or target a specific service
- **Portal API access** — authenticated GET-only calls to the web portal (loan details, customer info, dashboard data)
- **Portal screenshots** — headless browser navigates and screenshots any portal page for visual debugging
- **Document RAG** — BM25 search over FSD and LAM XML files for specs, field mappings, and business rules
- **Collapsible tool panels** — see every query and its results, expand/collapse as needed
- **Example prompts** — one-click starters for common debug scenarios

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15, React 19, TypeScript, CSS Modules |
| AI | Claude Sonnet 4.6 (`claude-sonnet-4-6`) via Anthropic SDK |
| Database | PostgreSQL via `pg` (read-only) |
| Source code | GitLab REST API (`read_api` token) |
| Logs | Nomad HTTP API |
| Portal | Puppeteer (headless Chromium, cookie-based session) |
| Document search | BM25 over XML / PDF / Markdown (no embedding API needed) |

---

## Project structure

```
src/
├── app/
│   ├── api/
│   │   ├── claude-chat/route.ts   # SSE streaming + agentic tool-use loop
│   │   ├── nomad-logs/route.ts    # Nomad logs proxy (list jobs + fetch stderr)
│   │   └── ingest-docs/route.ts  # POST → re-index documents/ folder
│   ├── layout.tsx
│   ├── page.tsx
│   └── globals.css
├── components/
│   └── Chat/
│       ├── Chat.tsx               # Full-page chat UI with tool call rendering
│       └── Chat.module.css
└── lib/
    ├── db.ts                      # PostgreSQL connection pool + read-only guard
    ├── gitlab.ts                  # GitLab API helper (search, read, list)
    ├── portal-auth.ts             # Puppeteer login → cached session cookies
    ├── portal.ts                  # Portal GET-only API helper
    ├── portal-screenshot.ts       # Puppeteer screenshot helper
    ├── rag.ts                     # Document parser + BM25 indexer + search
    └── llm-adapter.ts             # Multi-provider LLM adapter (Anthropic / OpenAI-compat)

documents/                         # Drop FSD and LAM XML files here
├── .index.json                    # Auto-generated BM25 index (git-ignored)
└── your-fsd.xml / lam-config.xml  # Your spec files
```

---

## Setup

### 1. Prerequisites

- Node.js 18+
- Access to the internal network (PostgreSQL, Nomad, GitLab, Portal)
- An [Anthropic API key](https://console.anthropic.com)

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment

Create `.env.local` at the project root:

```env
# Anthropic
ANTHROPIC_API_KEY=sk-ant-...

# PostgreSQL — read-only credentials
DB_HOST=10.2.0.189
DB_PORT=5432
DB_USER=dev
DB_PASSWORD=...

# Nomad
NOMAD_URL=http://nomad.dev.rahi.co
NOMAD_TOKEN=                        # leave empty if ACL is disabled

# GitLab
GITLAB_URL=https://gitlab.rahi.co
GITLAB_TOKEN=glpat-...              # read_api scope

# Portal (read-only GET access + UI screenshots)
PORTAL_URL=https://portal.dev.rahi.cloud
PORTAL_USERNAME=...
PORTAL_PASSWORD=...
```

### 4. Add documents (optional)

Drop `.xml`, `.pdf`, `.txt`, or `.md` files into the `documents/` folder, then index them:

```bash
curl -X POST http://localhost:4000/api/ingest-docs
# → { "ok": true, "files": 3, "chunks": 142 }
```

Re-run this command whenever you add or update files. The index persists across restarts at `documents/.index.json`.

### 5. Run

```bash
npm run dev
# → http://localhost:4000
```

---

## Usage

### Basic bug report

Type a description or paste a stack trace directly into the input box and press **Enter**. Claude will search GitLab and the DB automatically.

```
NullPointerException in LoanAccountProcessorImpl — loan account TID001-L123 not found
```

### With Nomad logs

1. Type a service name in the **Nomad Service Logs** sidebar field (e.g. `loanaccount-management`)
2. Click **Fetch error logs**
3. The last 50 KB of `stderr` is attached to your next message automatically

### Spec / design questions

Ask about intended behaviour — Claude will search FSD and LAM XML docs before touching the code:

```
What is the expected approval flow for loan disbursement according to the FSD?
What rounding rule should apply to EMI calculation in the LAM config?
```

### Portal queries

```
Fetch the current loan details for account LA-001 from the portal.
Take a screenshot of the disbursement dashboard.
```

### Example prompts

```
Why is the data-transformer failing? Check the logs and DB.
Loan account TID001-123 is not found — look it up and explain why.
Batch job failed overnight — check batch_repo and show the fix.
Business date change is stuck IN_PROGRESS for TID001 — why?
```

---

## Data sources at a glance

| Source | Access | Scope |
|--------|--------|-------|
| PostgreSQL | Read-only SELECT | All microservice schemas, batch_repo, config-engine |
| GitLab | `read_api` token | Search + read across 90+ repos |
| Nomad | HTTP API | `stderr` log streaming |
| Portal | Cookie session (GET only) | Loan, customer, dashboard endpoints |
| Documents | Local file index | FSD + LAM XML + any PDF/Markdown |

Write operations are blocked at the application level for all sources.

---

## Security notes

- `.env.local` is git-ignored — never commit it
- The PostgreSQL user is read-only at the DB level
- The GitLab token has `read_api` scope only
- The Nomad token (if set) is passed server-side only — never exposed to the browser
- Portal session cookies are cached in server memory only — never sent to the browser
- `documents/.index.json` is git-ignored — it contains extracted document text
- Rotate any credential that has been shared in a chat or exposed outside this machine

---

## API cost

The assistant uses **Claude Sonnet 4.6** from the Anthropic API (billed per token, separate from claude.ai subscriptions).

| Tier | Approx. cost |
|---|---|
| Light use (a few queries/day) | ~$2–5 / month |
| Active team use | ~$10–20 / month |

To reduce cost, swap the model in [src/app/api/claude-chat/route.ts](src/app/api/claude-chat/route.ts) to `claude-haiku-4-5-20251001`.
