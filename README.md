# TCE Catalog Onboarding Tool

Proof of concept for EDMO's Transfer Credit Evaluator onboarding: a university admin uploads
catalog PDFs or catalog URLs, the system extracts courses, program requirements, transfer
policies, credit-by-exam tables and equivalencies, and the admin verifies every value against
its source before exporting JSON.

The full specification is in [docs/BUILD_PROMPT.md](docs/BUILD_PROMPT.md); how it is built is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), the export format in [docs/SCHEMA.md](docs/SCHEMA.md)
and the trade-offs in [docs/DECISIONS.md](docs/DECISIONS.md). The scripted leadership demo is
in [docs/DEMO_RUNBOOK.md](docs/DEMO_RUNBOOK.md). All six phases are built; see **Status** below.

## Stack

TypeScript everywhere. React 19 + Vite + Tailwind v4 (EDMO theme) on the client; Node 22 +
Express 5 + Mongoose on the server; MongoDB via Docker; Agenda for Mongo-backed background jobs;
Zod schemas shared between client and server.

```
client/   React app (Vite)
server/   Express API (src/index.ts) and worker (src/worker.ts)
shared/   Types, constants and Zod schemas used by both
docs/     BUILD_PROMPT.md, ARCHITECTURE.md, DECISIONS.md, SCHEMA.md
scripts/  ensure-env.mjs (creates .env on first run)
```

## Prerequisites

- Node 22 (see `.nvmrc`)
- Docker Desktop, for MongoDB. Without Docker, any local MongoDB 7+ on port 27017 works
  (`brew install mongodb-community && brew services start mongodb-community`).
- For URL sources, a Chromium build for Playwright: `npx playwright install chromium` (once).
- An LLM endpoint: Ollama with the two `q4_K_M` models for local work, or a hosted key (see
  **Environment**).

## Run it

```bash
docker compose up -d
npm install
npm run seed
npm run dev
```

`docker compose up -d` starts MongoDB, Mailpit (a local mail catcher: every email the
console sends lands at http://localhost:8025) and an SFTP server on port 2222 for the SFTP
connector (user `edmo`, password `edmo-sftp-dev`, files in `./sftp-data`). Without Docker, `brew install
mailpit && brew services start mailpit` does the same, or set `MAIL_TRANSPORT=log` in `.env`
to only log emails.

`npm run dev` creates `.env` from `.env.example` on first run (with a random `JWT_SECRET`),
builds the shared package, and starts five processes: the shared type watcher, the API on
http://localhost:4000, the worker, the stub product service on http://localhost:4100 (see
[docs/PRODUCT_APIS.md](docs/PRODUCT_APIS.md)), and the client on http://localhost:5173. The client proxies
`/api` to the API, so the browser only ever talks to port 5173.

`npm run seed` creates one Super Admin, one EDMO Admin (assigned to the demo institution) and
one demo institution with its Client Admin, from the `SEED_*` values in `.env`. It also loads
the five products, gives each an API key and webhook for the stub product service, and enters
a demo contract (TCE and GPA) for the demo institution. It is safe to
re-run; it resets those accounts' passwords to the values in `.env`.

Sign in at http://localhost:5173 with any seeded account. What each role sees is in
[docs/PERMISSIONS.md](docs/PERMISSIONS.md).

**Upgrading a database from the catalog tool:** run `npm run migrate` once (or
`npm run migrate -- --dry-run` first to see what changes). It renames `institution_admin`
accounts to `client_admin` and adds the console's fields; until then those accounts cannot
sign in and the API logs a warning at start-up.

## Scripts

| Command                                      | What it does                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                | Everything for local development (see above)                                                                           |
| `npm run seed`                               | Create or reset the seed accounts and demo institution                                                                 |
| `npm run migrate`                            | Apply pending data migrations (`-- --dry-run` to preview)                                                              |
| `npm run seed:demo`                          | Three demo institutions with a year of usage, invoices and alerts (re-runnable)                                        |
| `npm run sftp:dev`                           | A local SFTP server on port 2222 serving `./sftp-data`, for the SFTP connector without Docker                          |
| `npm run demo:usage`                         | Push usage for one institution's product up to a share of its volume (`-- --institution … --product tce --percent 85`) |
| `npm run demo:reset`                         | Remove the institution the scripted demo created by hand (see [docs/DEMO_RUNBOOK.md](docs/DEMO_RUNBOOK.md))            |
| `npm test`                                   | Server tests, including the upload-to-export journey, against an in-memory MongoDB                                     |
| `npm run typecheck`                          | TypeScript across all three packages                                                                                   |
| `npm run lint` / `npm run format`            | ESLint / Prettier                                                                                                      |
| `npm run build`                              | Production build: `shared/dist`, `server/dist`, `client/dist`                                                          |
| `npm run start:api` / `npm run start:worker` | Run the production build (the API serves `client/dist`)                                                                |
| `node scripts/start-production.mjs`          | Run API, worker and (with `PROCESSES=api,worker,stub`) the stub in one process group; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |

Tests use `mongodb-memory-server`, which downloads a MongoDB binary the first time. To reuse a
locally installed `mongod` instead, set `MONGOMS_SYSTEM_BINARY` in `.env`.

## Environment

Everything is in `.env.example` with comments. The LLM settings are read only by the server and
are never sent to the client. Login rate limiting is tuned with `LOGIN_MAX_FAILURES` (per
email), `LOGIN_MAX_FAILURES_PER_IP` and `LOGIN_WINDOW_MINUTES`.

The extraction pipeline talks to any OpenAI-compatible chat endpoint. `LLM_BASE_URL` and
`LLM_API_KEY` pick the provider; `LLM_MODEL_CLASSIFY` (fast, cheap) and `LLM_MODEL_EXTRACT`
(stronger) pick the models; `LLM_IMAGE_INPUT` says whether those models accept images (needed
for scanned pages). `.env.example` has ready-made values for three setups:

| Setup            | Cost        | Notes                                                                                                       |
| ---------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| Ollama (default) | free, local | `qwen3.5:4b-q4_K_M` + `qwen3.5:9b-q4_K_M`; fits a 16 GB laptop; thinking off; raise `OLLAMA_CONTEXT_LENGTH` |
| Groq             | free tier   | `openai/gpt-oss-20b` + `openai/gpt-oss-120b`; fast; text-only; daily token cap                              |
| OpenAI           | paid        | `gpt-6-luna` + `gpt-6.2-sol`; use for the demo                                                              |

## Sources and ingest

Add a catalog website with **Add URL**: seed URLs plus a depth and page limit (defaults 2 and 200) and optional include/exclude path patterns. The crawler uses a real browser, so
JavaScript-rendered catalogs work; it stays on the site's domain, follows catalog-looking links
first, respects `robots.txt`, keeps `CRAWL_DELAY_MS` between requests, saves each page's text
and an HTML snapshot, and turns a linked PDF into a PDF source. The first run downloads a
Chromium build once (`npx playwright install chromium`, about 170 MB).

Upload catalog PDFs on the workspace's Sources page (drag and drop, or Upload PDF). Each file is
checked, hashed and read page by page by the worker as soon as it lands; the card shows live
progress, and Open pages shows any page that has been read, with its text or, for scanned pages,
the rendered image. Limits: 10 files per upload, 200 MB and 2,000 pages per file. Uploading the
same file twice reuses the first copy.

- Files and rendered page images live under `STORAGE_DIR` (default `storage/`, gitignored).
- Progress streams over Server-Sent Events from `/api/institutions/:id/jobs/events`.
- Cancel stops after the current page and keeps what was read; Retry continues from there.
- If the worker is restarted mid-job it re-queues the job on start-up and resumes it.
- The dev watcher does not restart a worker that crashed; rerun `npm run dev` in that case.

## Extraction

On a source that has finished reading, **Start extraction** shows an estimate (pages, models,
tokens, cost, time, budget cap) and starts the run on confirmation. The worker classifies every
page in the source's page range, groups the relevant pages into overlapping chunks, sends each
chunk to the extraction model with a strict JSON schema, checks every quote against the page
text, and merges the result into the workspace's records. The source card shows the stage, the
label counts, chunks done, new records, tokens and cost as they happen; Cancel stops at the
next chunk; Retry re-runs failed chunks only. The run stops by itself at `MAX_JOB_COST_USD`.

**Review** lists the records per bucket in a virtualized table (search, status, confidence,
conflict, "source not found" and source filters). When two sources disagree on a value the
record keeps the first value and shows a Conflict badge; the detail pane names the other
source, its value and page. Click a row for every field with its
confidence, checks and a page link; the link opens the viewer with the quote highlighted. A
program's requirement groups show as cards whose course codes link to the course records;
a code the inventory does not have is shown in red.

Models and prices come from `.env` (see the table above and `.env.example`). Prompts are
versioned in `server/src/llm/prompts`; its README says how to change them safely. Every model
call is logged with model, tokens and latency; the API key is never logged or sent to the
browser.

With the local Ollama models expect about 10 minutes per page of dense course descriptions on
an M1 with 16 GB, so test on a page range of a few pages (`.env` ships with `CHUNK_PAGES=1`,
`EXTRACT_CONCURRENCY=1` and a 15-minute `LLM_TIMEOUT_MS` for that). A hosted model does a
whole catalog in minutes; `CLASSIFY_CONCURRENCY=4` lets it label a thousand pages in a minute
or two. Extraction does not wait for classification to finish: a run of same-label pages is
chunked and extracted as soon as the pages around it are labelled, so records reach Review
within the first minutes of a hosted run. Editing a server file while a run is going restarts
the worker; the job resumes, but the chunk in flight starts over.

## Review

The Review screen is where an admin checks the extraction. Each bucket has a virtualized table
(filters for status, confidence, conflicts, quote not found and source; text search; sorting)
and a detail pane with three tabs: **Fields** (every value with its confidence, checks and
source link; edit with the pencil or `E`, verify with the check or `F`; conflicts list each
source's value with Keep / Use buttons or "type a different value"), **Source** (the page the
value came from, with the quote highlighted, one tab per source) and **History** (the record's
audit log: who changed what, when, from what to what).

- Keyboard: `J` / `K` next and previous record, `↑` / `↓` next and previous field, `E` edit,
  `F` verify the field, `V` verify the record, `Esc` cancel or close, `?` the shortcut list.
- Bulk: tick rows and "Verify selected", or "Verify all high-confidence" (with a confirmation
  that says how many records it touches).
- "Add record" creates an item the extraction missed; it is marked as added by hand.
- Delete is soft and offers Undo for a few seconds; a deleted record leaves every list and
  count until restored.
- Double-click a text or number cell in the table to edit it in place.

Every edit, verification, conflict resolution, add, delete and restore is logged with the user
and time, and a later extraction run never changes a field the admin edited or verified.

## Metrics and export

The workspace overview's metrics card reads `GET /api/institutions/:id/metrics`: per bucket
and in total, items extracted (records, with the ones added by hand counted separately), the
share whose lowest field confidence is high, the share reviewed (touched by an admin) and
verified, open conflicts, and the correction rate (fields the admin changed, over the fields
the model gave a value for), plus extraction runs, total job time, LLM cost and tokens. The
figures come from two aggregations over the records and one over the jobs; `npm test` checks
them against a hand count, and the workspaces list shows each institution's record and
verified counts from the same source.

The Export screen downloads one JSON file per workspace, every bucket or a selection, all
records or verified only. The format is documented with an example in
[docs/SCHEMA.md](docs/SCHEMA.md) and enforced by `exportDocumentSchema` in the shared package,
which a consumer can import to validate a file. The file is streamed one record at a time, so a
large workspace does not have to fit in memory.

## Running a demo

1. `npm run seed` once, then `npm run dev`, and sign in as the seeded super-admin
   (`SEED_SUPER_ADMIN_EMAIL` in `.env`).
2. On Workspaces, create the institution (name, catalog year, term system, state) and add its
   admin; sign in as that admin to see what the registrar sees.
3. On Sources, drop the catalog PDF (or Add URL for a catalog site). Reading a 650-page PDF
   takes a few seconds; the card shows the page count and scanned pages.
4. Set a page range on the source card unless a hosted model is configured: a few course pages
   is enough to show the flow. Start extraction, accept the estimate, and watch the chunks land
   on the Review screen as they finish.
5. On Review, walk the records with `J` / `K`, open the Source tab to see the quote on the
   page, edit a value, resolve a conflict if two sources disagree, and verify with `V`. The
   History tab shows the audit log. "Verify all high-confidence" clears the easy ones.
6. The overview's metrics card now has real numbers; Export downloads the JSON (tick "Verified
   items only" for the file the Transfer Credit Evaluator would load).

A full run of a whole catalog needs a hosted model (`.env.example` lists OpenAI and Groq
settings); the local Ollama models are for development and take minutes per page.
`server/src/e2e.test.ts` runs the same journey through the API against a synthetic catalog.

## Status

| Phase | Scope                                                                              | State |
| ----- | ---------------------------------------------------------------------------------- | ----- |
| 0     | Scaffold: monorepo, Docker Mongo, auth with two roles, seed, EDMO theme, app shell | Done  |
| 1     | PDF ingestion, job queue, SSE progress, source viewer                              | Done  |
| 2     | Classification and course extraction                                               | Done  |
| 3     | Programs, transfer policies, credit by exam, equivalencies                         | Done  |
| 4     | URL crawling and cross-source conflicts                                            | Done  |
| 5     | Review workflow                                                                    | Done  |
| 6     | Metrics, export, docs, demo readiness                                              | Done  |

The EDMO Admin Console builds on the catalog tool ([docs/CONSOLE_BUILD_PROMPT.md](docs/CONSOLE_BUILD_PROMPT.md)):

| Console phase | Scope                                                                                                                                                                         | State |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 0             | Four roles on named permissions, EDMO staff assignment, permission-aware navigation, audit log for console actions, login rate limiting, data migration                       | Done  |
| 1             | Product catalog, subscriptions with on/off, contracts with versions and SOW upload, requests and the EDMO inbox, entitlements API with product API keys, stub product service | Done  |
| 2             | Usage API with idempotency and daily totals, Usage and Billing screens, invoices, 80% and 100% alerts in-app and by email, demo seed generator                                | Done  |
| 3             | Team: delegates with scoped grants and expiry, invitations, standalone product users synced by webhook, deployment modes                                                      | Done  |
| 4             | Connector framework with a generated settings form, secret store, wizard, health, scheduled runs; the real Generic SFTP / CSV connector                                       | Done  |
| 5             | Simulated OnBase, Anthology, Banner and TES with scenarios; go-live guardrails (dry run, four-eyes approval), kill switch, two-way rule sync with the conflict queue          | Done  |
| 6             | Onboarding checklist and post-go-live home, EDMO portfolio with stuck flags, view-as with audit, notifications by email, demo scripts and runbook, end-to-end demo test       | Done  |

## Branding

All design tokens live in [client/src/theme/edmo.css](client/src/theme/edmo.css), taken from
the Figma file EDMO Design System Core. The logo is a placeholder in
[client/src/components/ui/Logo.tsx](client/src/components/ui/Logo.tsx).
