# Rahi Dev Assistant

An AI-powered developer assistant for the **Rahi Platform Technologies** engineering team. Built with Next.js and Claude Sonnet, it connects directly to your PostgreSQL databases, Nomad service logs, and GitLab source code to give precise bug diagnoses and code fixes — not generic advice.

---

## Screenshot

![Rahi Dev Assistant](./public/screencapture-localhost-4000-2026-04-10-19_49_20.png)

> Claude autonomously queries the database, searches GitLab source code, and produces a full root cause analysis with a corrected code fix.

---

## How it works

When you describe a bug or paste a stack trace, Claude:

1. **Searches GitLab** — finds the exact Java/TypeScript class and method causing the error
2. **Reads the source file** — understands the current implementation
3. **Queries PostgreSQL** — checks actual data records (does the entity exist? is the config correct? did the batch fail?)
4. **Writes the fix** — produces a precise answer with a corrected code snippet

Every tool call is shown in a collapsible panel so you can see exactly what Claude looked at.

---

## Features

- **Streaming responses** — answer appears word-by-word as Claude writes it
- **Nomad log fetching** — select any running service from a dropdown, fetch its `stderr` logs and attach them as context
- **Database queries** — read-only access to all microservice schemas (`tid001_*`, `stft01_*`, `batch_repo`, `config-engine`)
- **GitLab code search** — search across all 90+ repos or target a specific service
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

---

## Project structure

```
src/
├── app/
│   ├── api/
│   │   ├── claude-chat/route.ts   # SSE streaming + agentic tool-use loop
│   │   └── nomad-logs/route.ts    # Nomad logs proxy (list jobs + fetch stderr)
│   ├── layout.tsx
│   ├── page.tsx
│   └── globals.css
├── components/
│   └── Chat/
│       ├── Chat.tsx               # Full-page chat UI with tool call rendering
│       └── Chat.module.css
└── lib/
    ├── db.ts                      # PostgreSQL connection pool + read-only guard
    └── gitlab.ts                  # GitLab API helper (search, read, list)
```

---

## Setup

### 1. Prerequisites

- Node.js 18+
- Access to the internal network (PostgreSQL at `10.2.0.189`, Nomad at `nomad.dev.rahi.co`, GitLab at `gitlab.rahi.co`)
- An [Anthropic API key](https://console.anthropic.com)

### 2. Install dependencies

```bash
cd D:\dev-assistant
npm install
```

### 3. Configure environment

Copy `.env.example` to `.env.local` and fill in the values:

```bash
cp .env.example .env.local
```

```env
# Required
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
```

### 4. Run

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

### Example prompts

```
Why is the data-transformer failing? Check the logs and DB.
Loan account TID001-123 is not found — look it up and explain why.
Batch job failed overnight — check batch_repo and show the fix.
Business date change is stuck IN_PROGRESS for TID001 — why?
```

---

## Database access

The assistant has **read-only** access to:

| Database | Schemas |
|---|---|
| `postgres` | `tid001_*` and `stft01_*` — all microservice tenant schemas |
| `postgres` | `batch_repo` — Spring Batch execution history |
| `config-engine` | `product_configurator` — product/config definitions |

Write operations (`INSERT`, `UPDATE`, `DELETE`, `DROP`, etc.) are blocked at the application level regardless of DB credentials.

---

## GitLab access

The assistant can search and read code across all 90+ repositories in `gitlab.rahi.co` using a `read_api` token. It cannot write, push, or create branches.

---

## Security notes

- `.env.local` is git-ignored — never commit it
- The PostgreSQL user is read-only at the DB level
- The GitLab token has `read_api` scope only
- The Nomad token (if set) is passed server-side only — never exposed to the browser
- Rotate any credential that has been shared in a chat or exposed outside this machine

---

## API cost

The assistant uses **Claude Sonnet 4.6** from the Anthropic API (billed per token, separate from claude.ai subscriptions).

| Tier | Approx. cost |
|---|---|
| Light use (a few queries/day) | ~$2–5 / month |
| Active team use | ~$10–20 / month |

To reduce cost, swap the model in [src/app/api/claude-chat/route.ts](src/app/api/claude-chat/route.ts) to `claude-haiku-4-5-20251001`.
