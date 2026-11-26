# Architecture

This document describes the system as built: the catalog tool's six phases and the EDMO
Admin Console phases on top of it. The specifications are [BUILD_PROMPT.md](BUILD_PROMPT.md)
(catalog tool) and [CONSOLE_BUILD_PROMPT.md](CONSOLE_BUILD_PROMPT.md) (console); notable
trade-offs are in [DECISIONS.md](DECISIONS.md); roles, permissions and what each route
requires are in [PERMISSIONS.md](PERMISSIONS.md).

## Processes

`npm run dev` starts five processes from one codebase:

| Process        | Entry                              | Role                                                                                                  |
| -------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------- |
| API            | `server/src/index.ts`              | Express 5 REST API and SSE job progress. Serves `client/dist` in production.                          |
| Worker         | `server/src/worker.ts`             | Agenda job runner. Pipeline stages run here, never in the API process.                                |
| Stub product   | `server/src/stub-product/index.ts` | Plays EDMO's five products for the demo: reads entitlements, receives webhooks (see PRODUCT_APIS.md). |
| Client         | `client/`                          | React 19 + Vite. Proxies `/api` to the API in development.                                            |
| Shared watcher | `shared/`                          | `tsc --watch` so client and server see type changes immediately.                                      |

The API and worker share models, config and the Mongo connection code; only their entry points
differ. The API enqueues jobs (an Agenda instance that is never started); the worker runs them.
Both can be scaled independently later, with one caveat noted under "Resuming after a restart".

## Packages

- **shared** (`@tce/shared`): constants (roles, term systems, buckets, source/job/page enums,
  upload limits), the permission model (`permissions.ts`: every permission, the role bundles,
  `hasPermission`), API types and Zod schemas. Built to `shared/dist` and consumed by both client
  and server through the workspace symlink. Zod schemas here are the single source of truth for
  request validation on the server and form validation on the client.
- **server** (`@tce/server`): ESM TypeScript, strict. Layout:
  - `config/` env (Zod-validated, loaded from the repo-root `.env`) and the Mongo connection.
  - `models/` Mongoose models plus `toXxxDto()` mappers; API responses never expose documents
    directly.
  - `auth/` password hashing (bcrypt), JWT session cookie, login rate limiting (`rateLimit.ts`,
    counts in MongoDB) and the middleware `attachUser` → `requireAuth` →
    `requireInstitutionAccess` (tenant isolation) → `requirePermission` / `requireReadWrite`.
  - `routes/` one router per resource. Every router applies `requireAuth`; workspace routers
    apply `requireInstitutionAccess` and then a permission, so a user reaches only the
    `/api/institutions/:institutionId/...` routes of institutions in their scope and only
    what their permissions allow. `staff.ts` (EDMO staff accounts) and `audit.ts` (an
    institution's audit log) are the console's Phase 0 routers.
  - `migrations/` versioned data migrations and their runner (`npm run migrate`), recorded
    in the `migrations` collection.
  - `services/audit.ts` writes console audit entries; `services/review.ts` writes the record
    ones.
  - Console Phase 1: `models/` `Product`, `Contract`, `Subscription`, `ProductRequest`,
    `ApiKey`, `WebhookDelivery`, `Settings`, `Notification`; `services/` `productCatalog`
    (the five default products), `contracts` (versions, SOW file, `syncSubscriptions`),
    `subscriptions` (on/off, deployment mode, sub-features), `entitlements` (what a product
    may see; webhook push), `apiKeys` (hashed keys), `requests`, `notifications`, `settings`,
    `webhooks` (signed POST), `stubKeys` (seed-time keys for the stub); `routes/` `products`,
    `subscriptions`, `contracts`, `requests` (institution routes and the staff inbox),
    `settings`, `notifications`, `v1/entitlements` (API-key auth in `auth/apiKeyAuth.ts`).
  - `storage/` the `StorageService` interface and its local-disk implementation. Keys are built
    from ids only (`institutions/<id>/sources/<id>/original.pdf`, `.../pages/<n>.png`).
  - `pipeline/ingest/` `pdf.ts` (pdf.js primitives: open, page count, text with positions,
    scanned detection, PNG render) and `ingestSource.ts` (the resumable per-source loop).
  - `jobs/` `agenda.ts` (queue setup and job definitions), `queue.ts` (enqueue from the API),
    `resume.ts` (re-queue interrupted jobs at worker start), `jobEvents.ts` (the SSE fan-out).
  - `llm/` the `LLMProvider` interface, `OpenAIProvider` (OpenAI and any OpenAI-compatible
    server), the strict JSON-schema helper, and `prompts/` (versioned; see its README).
  - `schemas/` one Zod schema per bucket (`course`, `program`, `transferPolicy`,
    `creditByExam`, `equivalency`) with its dedupe key function; `common.ts` holds the key
    and course-code normalisers. Zod 4's `toJSONSchema` turns each into the strict response
    format.
  - `pipeline/` `classify.ts`, `chunk.ts`, `extract/` (`courses.ts`, plus `buckets.ts`, the
    config per bucket, run by `runBucketChunk.ts`), `verify/` (`quotes.ts` quote location,
    `generic.ts` the shared checks, `courses.ts` and `buckets.ts` per bucket), `merge.ts`,
    `estimate.ts` and `runExtract.ts`, the orchestrator.
  - `services/` the review workflow (`review.ts`), metrics and export, used by the routes.
  - `scripts/seed.ts` for `npm run seed`.
  - Tests live next to the code as `*.test.ts` and run with Vitest + Supertest against
    `mongodb-memory-server`. `test/fixtures/pdf.ts` generates PDFs (text, scanned, mixed) with
    pdf-lib; nothing in the fixtures resembles a real catalog.
- **client** (`@tce/client`):
  - `theme/edmo.css` is the only place visual tokens are defined (Tailwind v4 `@theme`).
  - `api/` fetch wrapper (`ApiError` carries status, code and field issues), TanStack Query
    hooks per resource, and `jobEvents.ts`, the SSE subscription that patches cached sources.
  - `lib/upload.ts` the one XMLHttpRequest in the app, for upload progress.
  - `auth/` `AuthProvider` (session from `GET /api/auth/me`) and route guards.
  - `components/ui/` EDMO-styled primitives (Button, Input, Field, Card, Badge, Alert, Dialog,
    Table, ProgressBar, EmptyState/ErrorState). `components/layout/` the app shell and workspace
    layout. `components/sources/` dropzone, upload queue and source card.
    `components/viewer/PdfPageView.tsx` wraps react-pdf.
  - `pages/` one component per screen; `router.tsx` wires them.

## Auth, roles and permissions

- Email + password. Passwords are bcrypt hashes and must pass `passwordSchema` (10+
  characters, a letter and a digit, not a common password). A successful login sets
  `tce_session`, an httpOnly, SameSite=Lax JWT cookie (Secure in production) that expires
  after `SESSION_TTL_HOURS`. Failed sign-ins are rate-limited per email and per address
  (`LOGIN_MAX_FAILURES`, `LOGIN_MAX_FAILURES_PER_IP`, `LOGIN_WINDOW_MINUTES`) with the counts
  in the `loginAttempts` collection, so every API process shares them.
- `attachUser` runs on every request: it verifies the JWT and loads the user, so a deleted,
  disabled or expired user, or a changed role, grant or assignment, takes effect on the next
  request.
- Four roles, each a bundle of named permissions (`shared/src/permissions.ts`, documented in
  [PERMISSIONS.md](PERMISSIONS.md)): `super_admin` (every institution plus staff and global
  settings), `admin` (EDMO staff; only the institutions in `assignedInstitutionIds`),
  `client_admin` (one `institutionId`) and `delegate` (one institution, only the permissions
  in `grants`, optionally until `expiresAt`). Routes check a permission with
  `requirePermission` after `requireInstitutionAccess` has checked the tenant; the client runs
  the same `hasPermission` to decide what to show.
- The user's `PublicUser` carries the expanded `permissions` list, the assignments and the
  grants, so the client needs no second request to build navigation.

## Data model

| Collection      | Fields                                                                                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `institutions`  | name, catalogYear, termSystem, state, createdBy, timestamps                                                                                                                                                                      |
| `users`         | email (unique), name, passwordHash (nullable, for SSO later), passwordUpdatedAt, role, status, institutionId (Client Admin, delegate), assignedInstitutionIds (EDMO Admin), grants (delegate), expiresAt, invitedBy, lastLoginAt |
| `sources`       | institutionId, type (`pdf` / `url`), filename, sizeBytes, fileHash (unique per workspace), storageKey, pageCount, scannedPageCount, pageRange, status, error, uploadedBy                                                         |
| `pages`         | institutionId, sourceId, pageNumber (unique per source), width, height, text, items (positioned text runs), charCount, hasImages, isScanned, imageKey, labels (Phase 2), error                                                   |
| `jobs`          | institutionId, sourceId, kind (`ingest` / `extract`), status, stage, counts (pages, labels, chunks, records per bucket), tokens, estimated and actual cost, budget, models, prompt versions, chunks, errorLog, cancelRequested   |
| `records`       | institutionId, bucket, key, fields (map of field → value, extractedValue, confidence, status, provenance[], conflicts[], flags[]), reviewStatus, origin, deleted, sourceIds, jobIds, rollup                                      |
| `auditLog`      | institutionId (null for EDMO staff management), action, target (type, id, label), recordId / bucket / key / field (record actions only), oldValue, newValue, userId, userName, userEmail, userRole, createdAt. Never deleted.    |
| `loginAttempts` | key (`email:` or `ip:`), failures, windowStart, expiresAt (TTL)                                                                                                                                                                  |
| `migrations`    | applied migration ids with their time                                                                                                                                                                                            |
| `agendaJobs`    | Agenda's internal queue. Distinct from `jobs`, which carries the progress the UI shows.                                                                                                                                          |

A record's `rollup` (lowest field
confidence, has conflict, source not found) is recomputed on every save so counts and table
filters are plain indexed queries.

## Ingest pipeline (Phase 1)

**Upload.** `POST /api/institutions/:id/sources` takes up to ten PDFs in the multipart field
`files` (200 MB and 2,000 pages each). For every file the API: checks the `%PDF-` header (the
browser's MIME type is only a hint), hashes it with SHA-256, reuses the existing source when the
same file was uploaded to this workspace before, opens it with pdf.js to count pages, moves it
into storage, creates a `sources` document and an `ingest` job, and enqueues `source.ingest`.
Per-file failures are reported in the response; one bad file does not fail the batch.

**Reading pages.** The worker's `ingestSource()` walks the PDF page by page and upserts one
`pages` document each: the page text, every text run with its box (PDF points, origin top-left
of the rotated page, ready for quote highlighting), and the character count. A page with fewer
than 25 non-whitespace characters that paints images is `isScanned`; it is rendered to a PNG
(capped at 1,600 px wide) and stored for vision extraction and the viewer. A page that fails to
parse is stored with `error` set and the job continues. Progress is written to the job document
at most every 250 ms. A 968-page text catalog ingests in about nine seconds on an M1.

**Progress.** `GET /api/institutions/:id/jobs/events` is a Server-Sent Events stream: it replays
every active job on connect, then sends each job document as it changes. The API learns about
changes by polling the `jobs` collection once a second while anyone is subscribed (change
streams need a replica set; polling needs nothing). The client folds events into its cached
source list, so cards update without refetching.

**Cancel and retry.** Cancel sets `cancelRequested` on the job; the worker checks it between
pages and stops, keeping the pages already read. A queued job is removed from the queue
immediately. Retry creates a new job for the source; because ingest skips pages that already
exist, it continues where the previous run stopped.

**Resuming after a restart.** Agenda alone would re-run a job whose lock expired, after
`lockLifetime` (15 minutes for ingest). The worker does not wait for that: at start-up
`resumeInterruptedJobs()` removes every queued `source.ingest` entry and re-creates one for each
`jobs` document still `queued` or `running`. The `jobs` collection is the source of truth, which
assumes a single worker process; with several workers, make this step cancel only entries whose
job the current worker owns.

**URL sources (Phase 4).** `POST .../sources/url` takes seed URLs and crawl settings (same
domain, max depth, max pages, include/exclude path patterns) and queues the same `source.ingest`
job; `ingestSource` hands URL sources to `crawlSource`. The crawler drives Playwright's Chromium
so JavaScript-rendered catalogs work, blocks images, fonts and media for speed, fetches and
honours each host's `robots.txt` (including its crawl delay, capped at 10 s), waits
`CRAWL_DELAY_MS` between requests to one host, and pulls links from a priority frontier: links
whose text or path mention catalog content (course, program, degree, transfer, credit, AP,
CLEP, articulation…) first, then shallower, then first seen. Each page stores its title, URL,
cleaned main text (navigation, headers, footers and scripts removed), one text run per line
so quote matching and provenance work unchanged, its out-links, and an HTML snapshot in
storage. A link that serves a PDF is downloaded and becomes a PDF source of its own through
the same importer the upload route uses. Pages already stored are not fetched again, so a
resumed crawl continues from its stored links. The snapshot route serves the HTML only as a
download with a sandboxing CSP, never rendered from the app's origin.

**Storage.** Files live under `STORAGE_DIR` (default `storage/`, gitignored) behind
`StorageService`. The PDF and page-image routes serve them with byte-range support through
`localPath()`; an S3 implementation would return null there and stream instead.

## Extraction pipeline (Phase 2)

**Estimate and start.** `GET .../sources/:id/estimate` sizes the run from the stored page text:
classification tokens for every page in range, extraction tokens assuming up to 60% of pages
are relevant, prices from `LLM_PRICE_*`, time from `LLM_EST_SECONDS_PER_PAGE`, the cap from
`MAX_JOB_COST_USD`. `POST .../extract` refuses to start when the models are not configured or
the estimate is over the cap; otherwise it creates an `extract` job that records the models,
prompt versions and budget it will run with, and enqueues `source.extract`.

**Classify.** `classifyStage` sends text pages to the classify model in batches of
`CLASSIFY_BATCH_PAGES` (the first 1,800 characters of each page), `CLASSIFY_CONCURRENCY`
batches at a time (1 by default, which labels the pages in order), scanned pages one per call
as images, and labels blank pages `irrelevant` without a call. Labels are written to `pages`
and counted on the job as they land; pages already labelled are skipped, so a resumed job does
not pay twice. After every batch the stage hands the orchestrator the label state of every
page in range, so chunks can be planned before the last page is done.

**Chunk.** `buildChunks` groups consecutive pages with the same label into chunks of
`CHUNK_PAGES` with a one-page overlap (so an item that straddles a page break is seen whole by
one of them); scanned pages become single-page image chunks. Chunks are planned while
classification is still running: `closedChunks` chunks only the runs that are closed on both
sides (the pages before and after are labelled with something else, or the range ends there).
No later label can change such a run, so its chunk ids (`course:12-13`: bucket and page span)
are the ones a plan of the finished classification would give, and a chunk is never planned
twice. New chunks are appended to the job document, where `counts.chunksTotal` grows during
the run, each with its own status, so a failed one can be retried alone.

**Buckets (Phase 3).** Chunks are planned per label and run in bucket order: courses, programs,
transfer policies, credit by exam, equivalencies. The four later buckets share one runner
(`runBucketChunk`) driven by a `BucketConfig`: schema, prompt, how to read items from the
output, and the verify function that yields the dedupe key. Programs carry `requirementGroups`
as a structured value (name, type, n, course codes, minimum grade, notes); the detail pane
renders them as cards with each code linked to its course record or flagged red when the
inventory has no such course (`GET .../records/keys?bucket=course`). Credit-by-exam yields one
record per table row (exam program + exam + minimum score); policies key on type + scope.

**Extract.** Each chunk goes to the extract model with the bucket's Zod schema as a strict
JSON-schema response format (`OpenAIProvider` falls back to JSON mode with the schema in the
prompt when a server rejects strict mode, and sends a malformed reply back once for repair).
Chunks are queued the moment they are planned and run `EXTRACT_CONCURRENCY` at a time while
classification continues, in bucket priority (courses first, then lower pages first) among
whatever is waiting; a catalog whose course descriptions come early shows records in Review
within its first minutes. Every call is logged with model, tokens, latency and chunk id; the
key is never logged.

**Verify (no model).** `verify/quotes.ts` locates each quote in the page's text runs,
tolerant of whitespace, hyphenation and small OCR noise (exact → start/end anchors → fuzzy
window at 85% similarity), and returns the runs' boxes merged per line for highlighting.
`verify/courses.ts` then checks the code pattern, re-derives credits from the credit quote
(filling a null, flagging a mismatch or an implausible range), requires the identity fields,
and caps every field's confidence at the lower of the model's self-assessment and the checks.
A quote that is not found drops the field to low with the `source_not_found` flag.

**Merge.** `mergeRecord` upserts by dedupe key (`ENGL 1301`). An existing record gains
provenance; an edited or verified field is never changed; a null fills in; the same source
re-extracting a different value keeps the existing one unless the new text extends it (a
description cut at a page end, now complete); a different source's different value becomes a
conflict for the admin: the record keeps its value and the field gains a `conflicts` entry with
the other source, page and quote, which the table flags and the detail pane lists by source
name with a link to that page. Two chunks producing the same key at once are serialised by the
unique index. Provenance carries the page URL for crawled pages, so the viewer opens the saved
text with the quote highlighted and offers the live page and the snapshot.

**Control.** Progress, tokens and cost update the job after every call; the API streams them
over the same SSE channel as ingest. The job's `stage` is `classify` until every page is
labelled and the last chunks are planned, then `extract`; chunks run during both, and the
client reads the stage to say whether it is still classifying while records land. The
time-left figure projects the final chunk count from the chunks found so far over the pages
still to classify, and takes the longer of the classification's remaining time and the chunk
throughput's, since the two overlap. `cancelRequested` is checked between batches and chunks;
the budget is checked after every call and stops both the batches and the chunk workers, with
the remaining chunks marked skipped. A worker restart re-queues the job; classification and
finished chunks are not repeated. A retry of a run cut short while still classifying resumes
the whole run (the API passes chunk ids only once the job reached the extract stage).

## Review workflow (Phase 5)

`server/src/services/review.ts` is the only place a record changes after extraction, and every
change it makes writes an `auditLog` entry with the user and time. The rules:

- **Edit** (`PATCH .../records/:rid/fields/:field`): the value is parsed with the bucket's own
  Zod field schema (`server/src/schemas/fields.ts`, derived from the extraction schemas so an
  edit is held to the same shape as the model), empty strings become null, lists drop empty
  entries. The field becomes `edited`, its check flags are cleared (they described the model's
  value), `extractedValue` and `confidence` stay. Editing an identity field re-derives the
  dedupe key; a key another record holds is refused with 409.
- **Verify** (`POST .../fields/:field/verify`, `POST .../:rid/verify`): status `verified`. An
  open conflict is resolved in favour of the current value and logged as `resolve_conflict`.
  Verifying a whole record logs one entry with `field: null`.
- **Resolve** (`POST .../fields/:field/resolve` with `sourceId` or `value`): takes one source's
  candidate (the current source counts) or a typed value, clears the conflict and marks the
  field verified. The log keeps every candidate in `oldValue`.
- **Bulk verify** (`POST .../records/verify` with `ids` or `{ bucket, confidence: 'high' }`):
  walks a cursor, verifies each unverified record, logs one entry per record.
- **Add** (`POST .../records`): a manual record, `origin: manual`, every field `edited` with
  no AI value; the key comes from the same functions extraction uses; duplicates are 409.
- **Delete / restore**: soft; deleted records leave lists, counts and the key map.
- `mergeRecord` never changes a field whose status is not `extracted`, so later runs add
  provenance but cannot undo a decision.

On the client, a saved record is folded into the cache in place (`applySavedRecord`): the
detail is replaced, every cached table row is patched, counts refetch and lists are marked
stale without a refetch, so verifying with the keyboard never moves the table. The page owns
record shortcuts (J/K walk the sorted rows, V verifies, Esc closes, ? help); the detail pane
owns field shortcuts in the capture phase (↑/↓ focus, E edit, F verify, Esc cancels an open
editor before it can close the pane). The table keeps its header inside the scroll container
and renders each row as a memoized component, so a scroll or a selection change re-renders
only the rows that changed.

## Metrics and export (Phase 6)

`services/metrics.ts` computes the overview card in three aggregations: records per bucket
(total, by hand, high confidence, reviewed, verified, open conflicts), fields per bucket (the
record's `fields` map turned into an array, kept where the model gave a value, counted and
compared with the current value for the correction rate) and jobs (extraction runs, wall-clock
seconds of every finished job, cost and tokens). The totals weight each bucket's percentages by
its record count. The same service gives the workspaces list its record and verified counts.

`services/export.ts` streams the export document: the header (schema version, institution,
options, every source so provenance ids resolve, counts) and then each bucket's records from a
cursor, so memory stays flat for a workspace of many thousand records. The shape is defined
once, as `exportDocumentSchema` in `shared/src/schemas/export.ts`, documented in
[SCHEMA.md](SCHEMA.md), and checked by `server/src/e2e.test.ts`, which runs upload, ingest,
extraction (with a scripted model), review, metrics and export through the HTTP API.

## Products, contracts and requests (console Phase 1)

**The contract is the source of truth.** EDMO staff enter one contract per SOW
(`POST .../contracts`); an amendment (`POST .../contracts/:id/amend`) writes the next version
and marks the previous one superseded, never editing it. After either, `syncSubscriptions`
walks the catalog: a product with a current line gets an `active` subscription when it had
none (keeping the client's on/off otherwise); a product whose line is gone becomes `ended`;
sub-features are clipped to what the line covers. Every change is pushed to the product.

**Toggles.** `enableProduct` and `disableProduct` (`services/subscriptions.ts`) only work on a
contracted product; anything else answers 409 `not_contracted`, which the client turns into
"Request it instead". Turning off requires a reason, which is stored on the subscription and
in the audit entry; both toggles notify the assigned EDMO Admins and push the entitlement.

**Requests** (`services/requests.ts`) are the client's asks outside the contract: new
product, more volume, sub-feature or other. EDMO works them from `/api/requests` (scoped to
the staff member's institutions) with a status and a comment per change, kept in `history`;
each change notifies the institution's Client Admins. Approving changes nothing by itself: the
Admin amends the contract, which enables the product. When the "Forward to CRM" setting is on,
new requests are also POSTed to the configured URL as a signed `request.created` webhook.

**Entitlements and keys.** `GET /api/v1/entitlements` (API-key auth) returns what a product
may know: status, deployment mode, sub-features, contracted volume and term, never rates.
Keys are `edmo_<product>_<secret>`, stored as SHA-256 hashes, shown once. Webhooks are signed
with HMAC-SHA256 (`X-EDMO-Signature`) and every attempt is recorded. The stub product service
plays all five products and is how the demo proves a toggle reached the product. Details and
the OpenAPI file: [PRODUCT_APIS.md](PRODUCT_APIS.md).

## Usage and billing (console Phase 2)

**Ingest** (`services/usage.ts`): a product POSTs events to `/api/v1/usage/events`. Each is
inserted into `usageEvents`, whose unique (product, idempotency key) index turns a retry into
a counted duplicate rather than a second row; the new events are added to `usageDaily` with
one `$inc` per institution and day, and `checkUsageAlerts` runs for every institution
touched. Events for an institution without a subscription to the product are rejected by
key, not by failing the batch.

**Reading** (`usageSummary`, `billingEstimate`): for each product with a current contract
line, the term is the line's dates (clipped to today); `used` is the sum of daily totals in
it, `remaining`, `percent`, `overage` and `overageCost` (overage × the line's overage rate)
follow, the trailing 30 days give a daily rate and a projected run-out date, and the daily
series is folded into months for the chart. The estimate is used-within-volume × rate plus
overage × overage rate, labelled an estimate; the invoice is authoritative.

**Alerts** (`services/usageAlerts.ts`): at 80% and 100% of a line's volume an alert document
is inserted under a unique (institution, product, line, threshold) index, which is the
"once per threshold per term" rule and also what stops two concurrent batches from both
firing. Each alert notifies the Client Admins and assigned EDMO Admins in-app and emails them
through `services/mailer.ts` (nodemailer to Mailpit in development; `MAIL_TRANSPORT=log` to
only log; a mail server being down never fails the request).

**Invoices** (`services/invoices.ts`): EDMO staff upload a PDF with number, period, amount
and status; the client lists and downloads them and is notified of each.

**Demo data** (`services/demoData.ts`, `npm run seed:demo`): three institutions flagged
`demo: true`, each with a Client Admin, a twelve-month contract ending this month, usage
shaped by a seasonal curve with weekday dips and a seeded random noise, invoices, and the
alerts that shape triggers. Re-running removes everything owned by demo institutions first.

## Team, delegates and product users (console Phase 3)

**Delegates** (`services/team.ts`): an invite creates the delegate's `User` immediately
(role `delegate`, no password, the grants and an optional `expiresAt`) and an `Invite` with
the hash of a random token; the link `/invite/<token>` is emailed. `assertGrantable` refuses
`team.manage` and anything in `refusedGrants` (not in the grantable list, or not held by the
inviter in that institution). The public `GET /api/invites/:token` previews the invitation
and `POST /api/invites/accept` sets the password, marks the invite accepted and signs the
delegate in. Revoke sets the user `disabled` and voids pending links; reinstate re-enables;
re-send issues a new token and revokes the old one. Because `attachUser` reloads the user on
every request, revocation, expiry and grant edits take effect on the next request.

**Product users** (`services/productUsers.ts`): only for a product whose subscription is
`standalone` (409 `not_standalone` otherwise; the Team screen shows the CRM line instead).
Create, edit, deactivate and reactivate write the record, audit it, then push it to the
product's `provisioningUrl` with `signedRequest` (`POST .../users` returns the product's id,
kept as `externalId`; `PATCH .../users/:id` afterwards). The sync outcome is stored on the
record and shown; a failed push can be retried. The stub implements the endpoint.

## Connectors (console Phase 4)

One framework ([CONNECTORS.md](CONNECTORS.md)): a definition declares identity, capabilities,
patterns, a settings-form spec, a field mapping and three methods; `services/connectors.ts`
runs the wizard (one step per save, validated against the definition), keeps credentials in
the `SecretStore`, runs tests, dry runs and runs with secrets redacted from everything that is
stored, derives health from recent runs and schedules the next run; the worker runs due
connectors every five minutes. The Generic SFTP / CSV connector is real (`ssh2-sftp-client`):
it hands transcript files to the product's intake without storing them and imports rules
into the catalog as `imported` equivalency records.

Phase 5 adds four simulated connectors (`server/src/connectors/simulated/`: OnBase,
Anthology Student, Banner, TES) with EDMO-only scenarios, the go-live guardrails for write
connectors (`goLive` on the connector: sandbox tested, dry run of the current configuration,
approval by a second person, cleared by any configuration change), the cooperative kill
switch (`cancelRequested`, read between records) and two-way rule sync
(`services/ruleSync.ts`): a differing campus rule becomes a conflict on the record field,
attributed to a `connector` source, and the conflict queue lists them for Review.

## Onboarding checklist, portfolio and view-as (console Phase 6)

`services/onboarding.ts` computes the go-live checklist from the institution's data on every
read: profile (state and a main contact), contract (a current contract with lines), catalog
(sources and records; done when every record is verified), connectors (each configured, not
awaiting go-live, not failing), product users (only for standalone products) and go-live. A
person sets an owner, a due date, a blocked reason, or marks connectors or the catalog done by
hand; EDMO runs the simulated go-live check and marks the institution live (`onboarding` on
the Institution document). Each step carries its last activity and a `stuck` flag after
`STUCK_AFTER_DAYS` idle; the worker's daily `onboarding.stuck` job reminds the assigned EDMO
Admins once a week. `portfolioRows` adds usage, alerts, open requests and connector health for
the EDMO portfolio. The client's home is the checklist until go-live and the account overview
afterwards (`OverviewPage`, `components/onboarding/Checklist.tsx`,
`components/overview/AccountOverview.tsx`); `InstitutionsPage` is the portfolio.

View-as: `POST /api/institutions/:id/view-as` re-signs the staff member's session with a
`viewAs` claim; `attachUser` recasts them as a Client Admin of that institution and
`viewAsReadOnly` refuses every write with 403 `view_as_read_only` (except ending the session
and signing out). Both ends are audited in the institution's log.

## Routing (client)

```
/login
/                                 → /institutions (EDMO staff) or /w/:institutionId (Client Admin, delegate)
/institutions                     EDMO staff: the portfolio, all institutions (Super Admin) or assigned ones (Admin)
/requests                         EDMO staff: the requests inbox (requests.manage)
/products                         Super Admin: product catalog, API keys, webhook deliveries
/settings                         Super Admin: global settings
/staff                            Super Admin: EDMO staff accounts and institution assignments
/invite/:token                    public: preview the invitation and set a password
/w/:institutionId/products        products.view · /usage usage.view · /billing and /contract billing.view · /requests requests.view · /team team.view
/w/:institutionId/connectors      connectors.view · /connectors/:connectorId the wizard, then health and runs
/w/:institutionId                 home: the checklist until go-live, then the account overview (institution.view)
/w/:institutionId/sources|review  catalog.view · /export catalog.manage · /audit audit.view
/w/:institutionId/sources/:id     source viewer (PDF page or crawled text); ?page=N&highlight=<recordId>:<field>
/w/:institutionId/review          ?bucket=course&record=<id>&q=&status=&confidence=&conflict=1&notFound=1&source=
```

`WorkspaceLayout` loads the institution and builds the navigation from the user's
permissions (`workspaceNav`); a 403 or 404 from the API renders a dedicated "not your
institution" screen rather than a blank page.

## API routes

```
POST   /api/auth/login (rate-limited) · POST /api/auth/logout · GET /api/auth/me (user + viewAs) · POST /api/auth/view-as/end
GET    /api/institutions (filtered to the user's scope) · POST /api/institutions (institutions.create)
GET    /api/institutions/portfolio (portfolio.view)       checklist progress, usage, alerts, requests, connectors, stuck steps
GET    /api/institutions/:id · PATCH /api/institutions/:id (institution.manage; profile and contacts)
POST   /api/institutions/:id/view-as (institution.viewAs)  a read-only session as the client, audited
GET    /api/institutions/:id/onboarding · PATCH .../onboarding/steps/:key (institution.manage) · POST .../onboarding/check | /go-live (institution.goLive)
GET    /api/institutions/:id/users (team.view) · POST /api/institutions/:id/users (clientAdmins.manage)
GET    /api/institutions/:id/staff                        the EDMO Admins assigned to it
GET    /api/institutions/:id/audit?action=&userId=&before=&limit=   the audit log (audit.view)
GET    /api/staff · POST /api/staff · PATCH /api/staff/:userId      EDMO staff (staff.manage)
GET    /api/institutions/:id/subscriptions                 every product with its status and contract line
POST   /api/institutions/:id/subscriptions/:pid/enable · /disable { reason } · PATCH .../:pid { deploymentMode, crmName, enabledSubFeatures }
GET    /api/institutions/:id/contracts · POST .../contracts · POST .../contracts/:cid/amend · POST/GET .../contracts/:cid/sow
GET    /api/institutions/:id/requests · POST .../requests · GET .../requests/:rid
GET    /api/requests?status=&open=1&institutionId= · PATCH /api/requests/:rid { status, comment }   the EDMO inbox
GET    /api/products · POST /api/products · PATCH /api/products/:pid · GET/POST .../keys · DELETE .../keys/:kid · GET .../deliveries
GET    /api/settings · PUT /api/settings
GET    /api/notifications · POST /api/notifications/:nid/read · POST /api/notifications/read-all
GET    /api/institutions/:id/usage (usage.view) · GET .../usage/estimate (billing.view)
GET    /api/institutions/:id/invoices · POST .../invoices (multipart, invoices.manage) · PATCH .../invoices/:iid · GET .../invoices/:iid/file
GET    /api/institutions/:id/team/delegates · POST .../delegates · PATCH .../delegates/:uid · POST .../delegates/:uid/revoke | /reinstate | /resend
GET    /api/invites/:token · POST /api/invites/accept                    public (the link is the credential)
GET    /api/institutions/:id/products/:pid/users · POST · PATCH .../:uid · POST .../:uid/deactivate | /reactivate | /sync
GET    /api/institutions/:id/connectors · GET .../connectors/definitions · POST .../connectors
GET    .../connectors/:cid · PATCH .../:cid (wizard steps) · POST .../:cid/complete | /test | /run { kind } | /invite · DELETE .../:cid · DELETE .../:cid/secrets/:key
GET    .../connectors/:cid/runs · GET .../runs/:rid
POST   .../connectors/:cid/approve (connectors.approve; four-eyes) · GET .../connectors/conflicts
GET    /api/v1/entitlements · GET /api/v1/entitlements/:institutionId   product API key (Bearer)
POST   /api/v1/usage/events                                               product API key (Bearer)
GET    /api/institutions/:id/metrics                      the overview card's figures
GET    /api/institutions/:id/export?verifiedOnly=1&buckets=course,program   JSON download (SCHEMA.md)
GET    /api/institutions/:id/sources · POST /api/institutions/:id/sources (multipart "files")
POST   /api/institutions/:id/sources/url                  seed URLs + crawl settings
GET    /api/institutions/:id/sources/:sid/pages/:n/snapshot  HTML snapshot of a crawled page (download)
GET    /api/institutions/:id/sources/:sid · PATCH .../:sid (pageRange) · DELETE .../:sid
GET    /api/institutions/:id/sources/:sid/file            the PDF, with byte ranges
GET    /api/institutions/:id/sources/:sid/pages           one summary per page read
GET    /api/institutions/:id/sources/:sid/pages/:n        text and positions
GET    /api/institutions/:id/sources/:sid/pages/:n/image  rendered PNG (scanned pages)
GET    /api/institutions/:id/sources/:sid/estimate        cost and time before a run
POST   /api/institutions/:id/sources/:sid/extract         start extraction (after the estimate)
POST   /api/institutions/:id/sources/:sid/cancel · POST .../:sid/retry (resumes ingest or failed chunks)
GET    /api/institutions/:id/jobs · GET /api/institutions/:id/jobs/events (SSE)
GET    /api/institutions/:id/records/counts               per-bucket totals, verified, conflicts
GET    /api/institutions/:id/records?bucket=&q=&status=&confidence=&conflict=1&notFound=1&sourceId=
GET    /api/institutions/:id/records/:rid                 full record with provenance boxes
GET    /api/institutions/:id/records/:rid/history         audit log, newest first
POST   /api/institutions/:id/records                      add a manual record { bucket, values }
POST   /api/institutions/:id/records/verify               bulk verify { ids } or { bucket, confidence: 'high' }
PATCH  /api/institutions/:id/records/:rid/fields/:field   edit { value }
POST   /api/institutions/:id/records/:rid/fields/:field/verify
POST   /api/institutions/:id/records/:rid/fields/:field/resolve   { sourceId } or { value }
POST   /api/institutions/:id/records/:rid/verify          verify every field
DELETE /api/institutions/:id/records/:rid · POST .../:rid/restore   soft delete and undo
```

## Adding a bucket or an LLM provider

**A bucket** (the four Phase 3 buckets were added this way):

1. `server/src/schemas/<bucket>.ts`: the Zod output schema (every field nullable, plus
   `pageNumber`, `quote`, `fieldQuotes`, `confidence`) and the dedupe key function.
2. `server/src/llm/prompts/<bucket>.v1.ts`: the system prompt, with the three invariants.
3. `server/src/pipeline/verify/buckets.ts`: a `verify<Bucket>` that calls `verifyGeneric` with
   the field list, numeric ranges and code fields, adds identity checks and returns the key.
4. `server/src/pipeline/extract/buckets.ts`: a `BucketConfig` entry (schema, prompt, items,
   verify); `BUCKET_ORDER` in `runExtract.ts` decides its priority among queued chunks.
5. `shared`: add the label → bucket mapping in `BUCKET_FOR_LABEL`, the enums and labels, and
   fill `BUCKET_FIELDS`, `BUCKET_SUMMARY_FIELDS` and `FIELD_LABELS` so the table and detail
   pane show it.

**An LLM provider**: implement `LLMProvider` (`classifyPages`, `extract`, `extractFromImage`)
in `server/src/llm`, return `LLMUsage` per call, and construct it in `getLLMProvider()` based
on env. The pipeline never imports a concrete provider.
