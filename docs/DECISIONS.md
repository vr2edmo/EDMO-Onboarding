# Decisions

Notable choices and trade-offs, newest last. Each entry says what was chosen and why, so a
developer can revisit it with the context intact.

## Phase 0

**ESM with NodeNext module resolution on the server.** Node 22, Express 5, Mongoose 9 and
Agenda 6 are all ESM-friendly, and Agenda 6 is ESM-only. Relative imports therefore carry
`.js` extensions, which is the standard tsc + Node ESM convention. `tsx` runs it in development
with no build step.

**`shared` is built to `dist` rather than imported as source.** Pointing the package at
`src/index.ts` works with Vite and tsx but breaks a plain `node dist/index.js` production run.
Building it (`predev`, `pretest` and `build` do this automatically, and `npm run dev` keeps a
watcher) keeps the production path boring.

**Express 5.** Async handlers can simply `throw`; rejected promises reach the error handler
without wrapper utilities.

**bcryptjs instead of native bcrypt.** Pure JS, so `npm install` never needs a compiler. Cost
factor 10 keeps login well under 100 ms.

**Session is a JWT in an httpOnly cookie, SameSite=Lax, and the user is loaded on every
request.** The spec asks for a JWT cookie. Loading the user per request costs one indexed query
and means revocation (delete the user, change the role) is immediate, which a pure stateless JWT
cannot do. Lax rather than Strict so a link into the app from elsewhere still lands signed in.

**Workspace access failures return 403, not 404.** Clearer for the institution admin ("this is
not your workspace") and easier to test. Institution ids are not secret.

**Agenda runs on the Mongoose connection.** One connection per process, one place to configure
the URI. Agenda's collection is `agendaJobs`; the spec's `jobs` collection (extraction runs with
counts and cost) stays separate.

**Tailwind v4 with the default colour, radius, shadow and type-size scales cleared.** Only EDMO
tokens exist as utilities, so an off-system colour cannot slip in. Spacing keeps Tailwind's 4px
base because it reproduces EDMO's base-8 ramp exactly (including the 2/4/6 optical steps).
Heading, body and data styles are single `type-*` utilities that set family, size and
line height together, so a heading is never accidentally set in Inter.

**Fonts are bundled (`@fontsource`) rather than loaded from Google Fonts.** The demo may run on
a conference network; the UI must look right offline.

**TypeScript pinned to 5.9.** TypeScript 7 (the Go port) was current at build time but the
surrounding tooling had not all caught up. Nothing in the code depends on the version.

**Local `mongod` when Docker is absent.** The spec asks for `docker-compose.yml`, which is
included and is the documented path. The machine this was first built on has no Docker, so
verification ran against a Homebrew MongoDB 8 on the same port; the app does not know the
difference.

**Page titles use Heading/H1 (Sora 36/44)** as the design system prescribes ("one per page"),
even though a denser admin tool might prefer H2. The Figma file is the authority; change the
`PageHeader` component if EDMO's designers decide otherwise.

**Helmet with CSP disabled.** The API returns JSON only and the client is served by Vite in
development. Revisit when the production bundle is served from Express and pdf.js workers are in
play (Phase 1).

**The API port variable is `API_PORT`, not `PORT`.** Dev tooling (the Claude desktop preview,
some hosting platforms) injects `PORT` for whichever process it launches; with `PORT` the API
once bound to the client's port and the Vite proxy failed. A namespaced name cannot collide.

**The LLM endpoint is configurable, not OpenAI-only.** `LLM_BASE_URL` plus `LLM_API_KEY` point
the `OpenAIProvider` at OpenAI, Ollama, Groq or any OpenAI-compatible server, so development can
run on free open-weight models (Qwen 3.5 locally, gpt-oss on Groq) and the demo on OpenAI
without code changes. `LLM_IMAGE_INPUT` exists because gpt-oss is text-only: when false, scanned
pages are skipped with a warning rather than sent as images. The provider must also fall back
from strict JSON-schema mode on servers that lack it. Chosen on 2026-11-19 after comparing
OpenAI's current pricing with local and hosted open-weight options.

**Local Ollama models use the `q4_K_M` tags, not the default `nvfp4` ones.** On Apple Silicon
the Homebrew Ollama build (0.40.16) serves Qwen 3.5's default tags on its MLX runner, which
ships without the xgrammar library; every schema-constrained request fails with "structured
output is unavailable". The GGUF `q4_K_M` tags run on the llama.cpp runner, whose grammar
engine is built in, and were verified to return schema-valid JSON. Keep this in mind when
`ollama pull` tags change: `ollama ps` shows the runner in use.

**Local Qwen runs with thinking disabled.** Measured on 2026-11-20 with `qwen3.5:4b-q4_K_M` on an
M1 (16 GB): a two-course page took 132 s with thinking on (about 1,400 reasoning tokens) and
13 s with it off, on both the native API (`think: false`) and the OpenAI-compatible endpoint.
With thinking off the 4b model returned `creditsMax: 0` for a 3-credit course, so the verify
stage must check `creditsMin <= creditsMax` and plausibility rather than trust the model.
Measured the same day with `qwen3.5:9b-q4_K_M`: 21 s warm with thinking off; with thinking on it
reasoned for 451 s, hit Ollama's default 4096-token context (`truncated = 1` in the server log)
and returned empty content, so thinking stays off for both models.

**Strict schemas for local models use non-null numbers for credits.** With thinking off, the 9b
model answered `null` for every credit field whenever the schema typed them `["number", "null"]`,
even with field descriptions and "3 Credit Hours" in the text; typed as plain `number` it
returned 3 correctly and `0` for a course whose credits were removed from the page. The 4b
model returned `creditsMin: 3, creditsMax: 0` either way. Without a grammar (`json_object`) the
9b got credits right but leaked "(3-0) 3 Credit Hours" into titles. So Phase 2 should type credit
fields as numbers, treat 0 as "not stated" unless the quote says otherwise, and have the verify
stage re-derive credits from the quoted span deterministically rather than trust either field.
`gemma4` also produces schema-valid output on this machine but merges the subject code and
course number into one field, so it is a fallback for scanned pages, not the default.

**Raise Ollama's context window before Phase 2.** The Homebrew service defaults to 4,096 tokens
(`n_ctx = 4096` in `/opt/homebrew/var/log/ollama.log`), which a catalog page plus a multi-course
answer can exceed. Set `OLLAMA_CONTEXT_LENGTH=16384` on the service (the OpenAI-compatible
endpoint cannot pass `num_ctx` per request); `.env.example` documents this.

## Phase 1

**Job progress reaches the API by polling the `jobs` collection, not by change streams.**
The worker writes progress to the job document (throttled to one write per 250 ms); while any
SSE client is connected, the API polls `jobs` once a second for every subscribed workspace in
one query and fans the changed documents out. MongoDB change streams would be push-based but
require a replica set, which neither the Docker compose file nor a default `mongod` provides.
One second of latency is invisible next to a progress bar, and the design needs no Redis or
extra process. Swap `JobEventHub.poll()` for a change stream later if the deployment has one.

**Interrupted jobs are resumed from the `jobs` collection, not from Agenda's locks.** Agenda
re-runs a job only once its lock expires (15 minutes for ingest). Instead, at start-up the
worker removes every queued `source.ingest` entry and re-creates one for each job document
still `queued` or `running`; ingest skips pages that already exist, so the job continues rather
than restarts. Verified by SIGKILLing the worker at page 150 of 652 and starting it again: it
logged "Resuming ingest" at 150 and finished with 652 unique pages. This assumes one worker
process; the queue removal must become owner-aware before running several.

**Scanned detection is "almost no text, but images".** A page with fewer than 25 non-whitespace
characters is checked for image-painting operators in its operator list; only then is it marked
scanned and rendered. Pages with neither are blank (covers, separators) and are not sent to a
vision model. OCR'd scans carry a text layer and are treated as text pages, which is right: the
text is what extraction needs. The real catalogs tested (968 and 652 pages) flagged 11 and 0
pages, all image-only calendars or forms.

**Text positions are stored per run, in PDF points with a top-left origin.** pdf.js returns
each text run with a transform in user space (origin bottom-left). The viewport transform at
scale 1 is applied at ingest time so the stored `items` can be drawn over any render by
multiplying by the viewer's scale. Storing runs rather than words keeps a 1,000-page catalog's
positions under 50 MB and is enough for Phase 2's quote highlighting.

**Identical files are deduplicated per workspace, by SHA-256.** Re-uploading a file returns the
existing source instead of reading it again, as the specification asks. Reuse is scoped to the
workspace rather than global so one institution's upload never reveals that another has the same
document.

**pdf.js runs in-process in the worker from the `legacy` build, with `@napi-rs/canvas`.** pdf.js
6 loads the Node canvas itself and takes the canvas object in `render()`. A 200 MB catalog is
streamed from disk by pdf.js's Node file reader rather than read into memory. Ingest is CPU-bound
and runs one source at a time (Agenda `concurrency: 1`); the handler touches the job every ten
seconds so the lock outlives slow pages.

**`tsx watch` does not respawn a worker that was killed.** During the restart test the dev
watcher kept running but left no child after a SIGKILL, even after a file change. In
development, restart `npm run dev` if the worker dies; in production a process manager restarts
it and the resume logic above takes over. This is a dev-tooling limit, not an application one.

**The page range is stored now and used in Phase 2.** The Sources screen lets an admin limit a
PDF to a page range; ingest always reads every page (it is cheap and local), and the range will
bound classification and extraction, which is where the cost is.

## Phase 2

**Thinking is switched off with `reasoning_effort: "none"`, a standard parameter.** On Ollama,
`reasoning_effort: "none"` alone disabled Qwen's thinking (13 s, 85 output tokens for the test
page); Ollama's own `think: false` alone did not (254 s, 3,700 reasoning tokens). OpenAI's
gpt-6 models accept the same parameter. So the provider sends `LLM_REASONING_EFFORT` and
nothing endpoint-specific; a server that rejects the parameter gets one retry without it.

**Strict JSON schema first, JSON mode as the fallback, Zod as the judge.** The Zod schema for
each bucket is converted with Zod 4's `toJSONSchema` (already in OpenAI's strict shape: every
property required, `additionalProperties: false`, nullable as `["type", "null"]`) and sent as
the `json_schema` response format. If a server answers 400 to that, the provider switches to
`json_object` with the schema pasted into the system prompt for the rest of its life. Either
way the reply is parsed and validated with Zod, and one invalid reply is sent back for repair
with the validation message. `toStrictJsonSchema` asserts the strict invariants so a schema
edit that adds an optional field fails in tests, not against a paid model.

**Numeric fields stay nullable, and the verify stage re-derives credits.** The specification
says every field is null when absent, and that is right for hosted models. Phase 1 found that
local Qwen answers null for nullable numbers; rather than bend the schema, the verify stage
reads credits from the model's own credit quote with a units-aware pattern ("(3-0) 3 Credit
Hours", "1-3 units", "4.5 quarter units"), fills a null with the `credits_derived` flag at
medium confidence, and flags a mismatch or an implausible range at low. The model's quote is
the evidence either way.

**Quotes are matched on a whitespace-free, de-hyphenated string with a map back to text runs.**
Removing all whitespace and joining "require-ments" makes line breaks and PDF spacing
irrelevant; an exact `indexOf` then succeeds for most quotes. Long quotes fall back to matching
their first and last 24 characters, and short mismatches to an 85% Levenshtein window. Every
kept character remembers its text run, so a match yields one box per line for the viewer.
Quotes under six characters are never matched: too easy to find by accident.

**Same-source re-extractions never conflict; a longer text wins.** Conflicts are for differing
values from other sources, as specified. Within one source, chunk overlap means the same course
can arrive twice, once with a description cut at a page end: when the new text starts with the
old one, it replaces it; any other difference keeps the first value. Fields the admin edited or
verified are never touched by a merge, only given new provenance.

**Chunks live on the job document.** Up to a few hundred small subdocuments per run, updated
with `arrayFilters`; that keeps per-chunk status, timing and errors in one place the SSE stream
already sends, and lets Retry re-run only the failed ones without a second collection.

**Records carry a `rollup`.** Lowest field confidence, has-conflict and source-not-found are
recomputed in a pre-save hook, so bucket counts and table filters are indexed queries instead of
scans over the field map. The review table receives summaries (key fields only); the detail
pane fetches one full record.

**The estimate assumes up to 60% of pages are relevant.** Before classification the share is
unknown. Showing an upper bound keeps the budget check honest; real cost is lower because the
irrelevant pages are dropped after the (cheap) classification pass. Classification itself sends
only the first 1,800 characters of a page, enough to recognise its type.

**Ollama's context was raised to 16k for development.** `launchctl setenv
OLLAMA_CONTEXT_LENGTH 16384` plus a service restart; a four-page chunk with the course schema
needs about 4,000 input tokens plus the verbatim descriptions in the answer, which the 4,096
default truncated.

**Node's fetch cuts a non-streaming completion at five minutes unless told otherwise.** The
first live run against the local 9B model died at exactly 5m00s on every attempt even after
`LLM_TIMEOUT_MS` was raised: undici's default `headersTimeout` is 300 s and a non-streaming
chat completion sends its headers only when generation ends. `OpenAIProvider` now hands the SDK
a fetch bound to an undici `Agent` whose `headersTimeout` and `bodyTimeout` follow
`LLM_TIMEOUT_MS`. Hosted models answer in seconds and never notice; local ones need it.

**Short field quotes are anchored next to the record quote.** On the first live run the 9B
model quoted credits as the bare value printed at the end of the heading line ("4.50"), four
characters, under the matcher's six-character floor, so every course was flagged "source not
found" on credits and dropped to low confidence although code, title and credits were all
right. A field quote shorter than the floor is now searched only in the window right after the
record quote's match (the heading line and what follows it); found there, it is treated as
located, with the heading's boxes for highlighting. The floor stays for free-standing matches,
where a four-character quote would match almost anywhere.

**Measured on the first live run (2026-11-20, Catalog-88 pages 400–405, local Qwen).**
Classification of six pages: one call, 3,043 input and 277 output tokens, 41 s on the 4B.
Extraction of page 400 (a programme page listing 16 courses with prerequisites): one call,
4,239 input and 5,048 output tokens, 608 s on the 9B, all 16 courses present with the right
code, title and credits, every record quote found exactly on the page. That is about 8 output
tokens per second on an M1 with 16 GB: fine for proving the pipeline, far too slow for a demo,
which is why the spec names OpenAI and `.env.example` lists Groq's free tier.

**Second live run, after the fixes (pages 403–404, one page per chunk, 8k context).** Page 403:
7 courses in 181 s; page 404: 17 courses in 496 s; 3,081 input and 5,303 output tokens in all,
no errors, every record at high confidence with its heading and credit quotes located on the
page, and all nine headings the spot-check pattern can see present with the right title and
credits (the other 15 are listed in formats the pattern does not parse; the model read them).
Two things from the first run became rules: `runExtractJob` never re-runs a chunk already
`done` even when the queue re-delivers a retry, and the queue lock is kept alive by a 30-second
heartbeat because one local model call can outlast it. `CHUNK_PAGES=1` is allowed for exactly
this situation (no overlap, so a course cut at a page end is the one case it misses); keep 2
or more with a hosted model.

## Phase 3

**One generic verify, four thin bucket modules.** `verifyGeneric` does what every bucket needs:
locate the record quote, locate each field quote next to it, cap confidence by what was found,
range-check numbers (`value_implausible`) and normalise course codes (`code_pattern`). A
bucket module adds only its identity rule and its dedupe key, so the four Phase 3 buckets are
about 30 lines each. The course verifier keeps its own implementation because credits need the
re-derivation logic and it is already covered by tests.

**Requirement groups are one structured field, not many records.** A program record's
`requirementGroups` value is the list of groups as the model returned it (with course codes
normalised), compared as a whole on merge. Splitting groups into records would multiply keys
and make a program's review a scattered affair; the detail pane renders the list as cards, and
linking the codes to course records is a lookup in the client against the bucket's keys.

**Program keys include the concentration.** The specification keys programs on name, degree
type and concentration. The schema has `concentration` (the one the record's requirements are
for) separate from `concentrations` (the ones offered), so "BBA" and "BBA | Accounting" are
distinct records and a concentration's requirement groups do not overwrite the parent's.

**Credit-by-exam rows key on the minimum score.** The same exam often has several rows with
different scores and credit; keying on exam program + exam + score keeps them apart, as the
specification asks, and a general "we accept CLEP" statement keys with the exam name `general`.

**Measured on the Phase 3 live runs (2026-11-20, Catalog-88, local Qwen 9B, one page per
chunk).** Transfer policies, page 263: 7 records in 157 s (1,999 input, 1,139 output tokens),
every quote found at high confidence; five types were right, two debatable (an 18-unit cap on
credit from a prior master's came back as `max_two_year_credits`, a unit-equivalence sentence
as `quarter_semester_conversion`; both belong in `other` or `max_transfer_credits` with an
`appliesTo`). Programs, page 405: the concentration record with name, award level, 27 units
and an `all_of` group of 6 whose course list is empty at low confidence; the PDF's text layer
ends at that heading and never lists the courses, so the empty list is the right answer and the
confidence says so. A hosted model would not type the two policies differently for lack of
context; it would for lack of care, which is what the review screen is for.

**Programs, pages 403–404 as one two-page chunk (local 9B, 161 s for the program call).** The
BBA came back with name, degree type, 180 units, 45 residency units, 76.5 upper-division units
and four requirement groups: the 7-course preparation block and the 10-course major block as
`all_of` with every code as printed, an elective `credit_bucket`, and a `choose_n_courses`
group of seven PSYC courses that actually belongs to the Sport Psychology programme whose
heading sits two pages earlier; the model also lent that programme's 3.00 GPA rule to the BBA.
Both are the orphan-text case: a block whose programme heading is outside the chunk. The
chunk overlap covers it in a full run (the heading page is in the previous chunk, which returns
the programme), and the merge keys the two apart; on a one-off two-page range there is no
previous chunk. All 17 codes in the two real groups exist in the course inventory, so the detail
pane links every chip; a code the inventory lacks renders red (`CourseCodeChips`).

## Phase 4

**Playwright Chromium for every URL, with assets blocked.** Many catalogs render their content
with JavaScript (the test site injects its links with a script and a plain fetch sees none of
them), so the crawler loads each page in a headless browser and extracts text from the live
DOM. Images, fonts and media are aborted at the network layer, which makes a catalog page load
in well under a second. The browser is launched once per crawl and closed in a `finally`.

**Main text comes from a DOM walk, not `innerText` or a readability library.** The extractor
prefers `main`, `[role=main]` or `article`, skips navigation, header, footer, aside, forms,
buttons and scripts, and walks the remaining text nodes itself, inserting a line break at every
block element and a space between table cells. `innerText` was the first attempt and silently
dropped the requirement lists on the live catalog site, because they sit in collapsed
accordions (`display: none`) that `innerText` treats as invisible. Readability-style libraries
optimise for articles and tend to drop tables and lists, which is exactly what a catalog is made
of.

**Crawled text is stored as one text run per line.** The verify stage and provenance work on
text runs with boxes; a crawled page has no glyph geometry, so each line becomes a run with its
line index as `y`. Quote location, confidence and the "source not found" check work unchanged;
the viewer highlights the quote by text instead of by box.

**Relevance-first frontier, same domain, robots.txt obeyed.** Catalog sites are large and the
page cap is small, so links whose text or path mention courses, programs, transfer, credit and
the like are visited before the rest, shallow before deep, first seen before later. Scope is
the seed's registrable host (www and subdomains included). `robots.txt` is fetched per origin
and its disallow rules and crawl delay are honoured; an unreachable robots file means "crawl,
politely". The user agent names the tool and EDMO's site.

**A linked PDF becomes its own source.** The crawler downloads it and hands it to the same
importer the upload route uses (header check, hash dedupe, page count, storage, ingest job), so
a catalog site that links its PDF catalog yields both sources with no special casing downstream.

**Snapshots are served as downloads with a sandboxing CSP.** Rendering crawled HTML from the
app's origin would run the catalog site's scripts with the admin's session. The snapshot is the
provenance record; the viewer shows the stored text with the quote highlighted and links to the
live page, and the HTML is available as a file.

**Conflicts surface by source name.** The merge already recorded a `conflict` when a second
source disagreed; the detail pane now names that source (file name or seed URL), shows its
value and links to its page, and the table's Conflict badge and filter pick the record out.
Nothing is overwritten: the first value stays until the admin resolves it (Phase 5).

**Measured on the real catalog with the local 9B model (2026-11-20).** Crawling the catalog
site at depth 1 took about 80 s for 12 pages with no errors, program pages first. For the
cross-source check, the PDF page that describes the Minor in Business Law took 3 min 5 s to
yield two program records, and the crawled page for the same minor took 5 min 9 s for its
classify, course and program chunks. That run included one worker restart in the middle of the
program chunk (a `shared` rebuild under `tsx watch`); the job was re-queued on start-up, kept
its finished course chunk and only re-ran the interrupted one. The merge produced a single
record listing both sources, with conflicts on total credits (27 quarter units in the PDF
against 21 semester credit hours on the site), requirement groups and notes; the PDF values
stayed in place. The site's credits quote was assembled by the model from the course list and
is not on the page, so that conflict links to the page without a highlight, while quotes that
are on the page (the program name) highlight in the crawled-text viewer.

## Phase 5

**The audit log is its own collection, with the user copied in.** Each change is one document
(record, field, action, old and new value, user id, name and email, time). Copying the name
and email means a record's history still reads well after a user is removed, and indexing by
record and by institution keeps the History tab and a future workspace-wide log cheap.
Whole-record actions (verify record, add, delete, restore) log one entry with `field: null`
instead of one per field, so bulk-verifying 5,000 records writes 5,000 entries, not 100,000.

**Verifying resolves conflicts; resolving verifies.** A verified field with an open conflict
would be a contradiction, so verifying keeps the current value and logs a `resolve_conflict`
entry that records every candidate. Picking a candidate or typing a value is a human decision
taken with both sources in view, so it ends in `verified`, not `edited`. A plain edit marks the
field `edited`, clears the check flags (they described the model's value) and leaves
`confidence` alone: confidence measures the extraction, which is what the metrics card reports.

**Edits are validated with the extraction schemas.** `fieldValueSchema` takes each field's Zod
type from the bucket's extraction schema, so an admin cannot store a value the model could not
have produced (a credit as text, an unknown policy type). Editing an identity field re-derives
the dedupe key with the same functions extraction uses; a collision is a 409, never a silent
merge. Manual records go through the same key functions, with every field `edited` and no AI
value, so the metrics can tell them apart.

**Soft delete with undo.** Delete sets a flag and offers Undo for eight seconds; deleted
records leave lists, counts and the course-code map but keep their history. A later run that
produces the same key merges into the deleted record rather than resurrecting it: the admin
removed it on purpose.

**The cache is patched, not refetched, after each change.** A keyboard reviewer verifies a
record every second or two; refetching 5,000 rows each time would cost 2 MB and a table
re-render per keypress. The saved record replaces the detail, patches its own table row in
every cached list, refetches the counts and marks the lists stale for the next visit. J then V
in quick succession must verify the record J moved to, so the page keeps the pending
selection in a ref and V reads it rather than the URL, which lags a render behind.

**Field shortcuts run in the capture phase.** The page and the detail pane both listen for
keys; an open editor must swallow Escape before the page closes the pane. The pane's listener
is registered on the capture phase and stops propagation only while an editor is open, so one
Escape cancels the edit and the next closes the record.

**The table header lives inside the scroll container and rows are memoized.** With a 480 px
detail pane the fixed-width header overflowed the page at 1440 px; moving it into the
scroller (sticky, with the virtualizer's `scrollMargin`) made wide buckets scroll instead of
widening the page. Rows became a memoized component behind a stable actions object because
the React Compiler skips the table component (`useVirtualizer` is not memoizable), so every
scroll frame re-rendered all visible rows. Each row is its own CSS grid, so the columns are
fixed pixels shared by every row and the header: a flexible `fr` track sized itself to each
row's content and the columns drifted out of line. The container is measured once with a
resize observer; the title-like columns get the spare width in proportion to their minimums,
and a narrow window scrolls the table sideways under the sticky header.

**The source sits beside the fields.** A Source tab in the detail pane renders the page a field
came from (pdf.js with the quote boxes, or the crawled text with the quote marked), one tab per
source, with a link to the full viewer. A row's source is one click away without leaving the
Review screen, which is what the spec asks of the split view.

**Measured (2026-11-20, dev build, 5,040 courses incl. 5,000 synthetic rows).** The course
list fetch takes about 1.2 s for 2 MB; a 120 px scroll step with the detail pane open renders
in 18 ms median, 20 ms at the 90th percentile and 67 ms at worst (two long tasks in 100 steps),
measured with a timer loop because the embedded browser throttles `requestAnimationFrame`.
Fifty J-then-V cycles took 6 s and verified 50 of 50 records (46 of 50 before the pending
selection fix), each with an audit entry. Editing, conflict resolution (the Minor in Business
Law credits, 27 kept over 21), the History tab, the embedded source page, Add record and
delete with undo were exercised live in the browser.

## Phase 6

**Metrics are aggregations, not stored counters.** Every figure on the card is computed from
the records and jobs when asked, in three Mongo aggregations that take a few milliseconds on a
workspace of a few thousand records. Stored counters would have to be kept right by every path
that touches a record (merge, edit, verify, resolve, add, delete, restore, cascade on source
delete); a query cannot drift. The correction rate counts fields the model gave a value for and
how many the admin changed, so a manual record (no AI value) neither inflates nor dilutes it.

**The export is streamed and its shape lives in one Zod schema.** The document is written
header first and then one record at a time from a cursor, so a 5,000-course workspace never
becomes one string in memory. The schema sits in the shared package so the server, the test
suite and any consumer validate the same thing; `schemaVersion` is a literal in that schema,
and SCHEMA.md is written from it. Provenance in the export keeps source, page, url and quote
but drops the glyph boxes, which only the viewer needs.

**The export carries both the current value and, when changed, the model's value.** A
consumer that trusts verified data reads `values`; one that studies extraction quality reads
`fields[].extractedValue` where it is present. Open conflicts are exported too, so a file made
before review is honest about what is unsettled.

**Measured (2026-11-20).** On the demo workspace (56 records, 417 AI values, 8 extraction
runs) every metric matched an independent hand count written against the raw collections with
the plain driver. The end-to-end test (upload, ingest, scripted extraction of three courses,
an edit, a verification, metrics against a hand count, full and verified-only export validated
with the schema) runs in about three seconds. A fresh workspace with the second real catalog
(652 pages, read in seconds) ran two course pages through the local model in 7 min 51 s
(one worker restart included): 14 course headings on the pages, 14 records, all 14 titles and
credit values matching the page text, 13 high and 1 low confidence, every quote found. Five
were verified with J and V, the metrics card showed 14 / 93% / 36% / 36% / 0, and the
verified-only export held exactly those five with their page-500 quotes.

## Interleaved classification and extraction

**Chunks are planned from closed runs while classification is still running.** Before this,
nothing reached Review until every page was labelled: 5 to 10 minutes on a 968-page catalog
with a hosted model and hours with the local models, against the spec's two minutes to first
results. Now the classify stage reports the label state of every page after each batch, and
the orchestrator chunks the runs of same-label pages that are closed on both sides (the
neighbouring pages carry another label, or the range ends). No later label can change a closed
run, so its chunk ids are exactly the ones a plan of the finished classification would
produce: ids stay deterministic (bucket plus page span), the chunk list on the job only grows,
and a resumed run recognises what it already has. Chunks go into a queue that the
`EXTRACT_CONCURRENCY` workers drain as it fills; bucket order became a priority within that
queue (a waiting course chunk before a waiting program chunk) rather than a phase boundary.
Budget, cancel, chunk retry and resume keep their meaning: the cap and a cancel stop both the
batches and the workers, finished chunks are never re-run, and a retry of a run that was cut
short during classification resumes the whole run (the API passes chunk ids only when the
job had reached the extract stage, which is now what `stage` records). Trade-offs: the chunk
total is unknown until classification ends, so the progress bar projects it from the share of
pages classified and can step back when a dense section arrives late; a catalog whose
relevant pages are all at the end gains nothing until the classifier reaches them; and on a
laptop the first chunks share one Ollama server with the classifier, so each slows the other
(the run as a whole is no slower, the work is the same).

**`CLASSIFY_CONCURRENCY` is its own setting and defaults to 1.** Classification used to run
`EXTRACT_CONCURRENCY` batches at a time. Labelling in order closes runs earliest (a run is
closed by the page after it), so one batch at a time is the right default for the local
models; a hosted model can take 4 and label a 1,000-page catalog in a minute or two. Batches
that finish out of order are handled: a run is closed only when both its neighbours are known.

**Time left comes from chunk throughput, not per-chunk duration.** Mean chunk duration times
pending chunks ignored the parallel workers (four times too long at concurrency 4) and had
nothing to say about chunks not yet discovered. Chunks finished per elapsed second already
reflects both the workers and how fast classification feeds them, so remaining time is the
projected chunks left divided by that rate, and the banner shows the longer of this and the
classification's own remaining time, since the two run side by side. The pre-run estimate
seeds the figure until the first chunk finishes.

## Model request options are learned per model

The provider sends `temperature: 0` and the configured `reasoning_effort` with every call and
drops an option when the server answers 400 for it. That memory used to be one flag for the
whole provider, which is wrong with two models: on OpenAI, `gpt-6.2-sol` refuses
`reasoning_effort: none` and `temperature: 0`, and once the first extraction call had cleared
`reasoning_effort` for everyone, the classifier `gpt-6-luna` started refusing `temperature: 0`
as well (it takes it only alongside `reasoning_effort: none`), so every later classification
batch failed. Each model now keeps its own record of what it accepts, learned from its first
refusal and remembered for the process, and concurrent calls that fail the same way downgrade
it once. A model that refuses `none` is sent `low` before the option is dropped altogether, so
a reasoning-only extraction model runs at its cheapest effort rather than its default.
`server/src/llm/OpenAIProvider.test.ts` scripts the server's refusals and checks the sequence
of requests, including that the classifier's calls keep their options.

## Review page layout: the editor gets the window

**The bucket list is a tab strip, the navigation folds to a rail, and Review opts out of the
1440 px column.** With 1,300 records open in a 1,920 px window, three fixed columns (the
248 px app navigation, the 224 px bucket column and the 480 px record editor) plus the 1,440 px
content cap left the table 622 px, and 214 px at 1,280 px; the editor stacked one field per
block, so a course's eight short values took a screenful. Measured after the change, with a
record open: at 1,920 px the table has 1,310 px (1,190 px with the editor dragged to 600 px),
and at 1,280 px it has 670 px. The buckets sit above the filters as `role="tablist"` tabs (name,
count, and the verified and conflict figures underneath; below a 768 px card the figures move
to the tooltip and the tabs tighten, wrapping before they clip), with `?bucket=` and arrow-key
access unchanged. The navigation folds to a 64 px icon rail with tooltips, by its toggle or
`[`, remembered in localStorage; Review folds it on its own while a record is open and puts
back the user's own choice when the record closes, so someone who folded it themselves never
sees it spring open. `AppShell` takes `wide` for Review alone (chosen from the route in
`WorkspaceLayout`, so there is no narrow first paint), with 24 px side padding instead of 40.

**The editor is the user's to size.** Its left edge drags between 420 px and half the window
(16 px steps with the arrow keys on the handle), the width is remembered per browser, and an
Expand toggle gives it the table's space with a 56 px switcher left over (position in the
bucket, previous, next); Esc first restores the table, then closes the record, so the Esc
ladder reads edit → table → record. Fields that read as one figure or word (numbers, booleans,
enums, and the short text fields listed in `fieldKinds.ts`, unless the value runs past 40
characters) sit two to a row from 448 px of panel width, a container query rather than a
viewport one so the rule follows the drag; titles, descriptions, prerequisites, lists and
requirement groups keep the full width. Confidence and status badges stay beside their labels;
in a compact cell the source, edit and verify actions move to the end of the value line, since
the label line has no room for them at 232 px. Rejected: hiding the table behind a drawer
(J and K would lose their context), and keeping the bucket column collapsible (the tab strip
costs 36 px of height and no width, and the counts stay visible).

## Console Phase 0: roles and app shell

**Permissions are the unit of authorisation; roles are bundles.** Every route checks
`requirePermission('x')` (or `requireReadWrite` for a whole router) after
`requireInstitutionAccess` has checked the tenant. The bundles, the implication table
(managing implies viewing) and `hasPermission` live once in `shared/src/permissions.ts`, so
the client builds navigation with the same function the server enforces with. The full
permission list is defined now, including the ones later phases use, so no phase has to
migrate users; the list also doubles as the delegate checklist in Phase 3.

**Assignments live on the EDMO Admin, not on the institution.** `assignedInstitutionIds` on
the user is one indexed array and makes "which institutions can this admin see" a single
`$in`. "The institution's assigned EDMO Admin(s)" is the reverse query, which the
`GET .../staff` route answers for the client's contacts card. A separate assignments
collection would only pay off with per-assignment metadata, which the spec does not ask for.

**`GET /api/institutions/:id` needs tenant access only.** Every workspace screen's shell shows
the institution's name and year, including for a delegate whose only grant is
`catalog.verify`. Gating it on `institution.view` would make such a delegate's shell fail;
`institution.view` gates the overview screen instead.

**Unknown roles are refused, not guessed.** Until `npm run migrate` has run, a user whose
role is `institution_admin` gets 503 `migration_required` at sign-in and the API logs a
warning at start-up. Mapping the legacy role on the fly would hide the migration and leave
the database inconsistent with the code.

**Migrations are versioned and recorded.** `server/src/migrations` plus a `migrations`
collection, applied in order by `npm run migrate`, with `--dry-run` to count. One-off scripts
would not survive the handoff; this gives EDMO's developers the same tool for every later
schema change. Migrations work on raw collections so model validation of the new shape cannot
block converting the old one.

**Login rate limiting counts in MongoDB.** The production target runs several API processes;
an in-memory limiter would give each its own budget. A TTL-indexed `loginAttempts` collection
costs one query per sign-in and needs no Redis. Failed sign-ins for an unknown email are
counted (per email and per address) but not audited: there is no account to attribute them to
and logging them would let anyone fill the log.

**The audit log stayed one collection.** Console actions reuse the catalog tool's `auditLog`
with the record fields made nullable and a `target` (type, id, label) added, rather than a
second collection. One log means one screen, one query and one retention rule; the record's
History tab still filters on `recordId`.

**Password rules are modest.** Ten characters with a letter and a digit, and not on a short
list of well-known passwords, enforced by one shared schema. Stronger policies belong with
SSO and MFA, which the user model is shaped for (nullable `passwordHash`) but which the spec
leaves out of v1.

## Console Phase 1: products, contracts and requests

**Subscriptions are derived from the contract, then toggled.** A contract line is what makes a
product "contracted"; `syncSubscriptions` runs after every contract version and sets or ends
subscriptions accordingly. The client's on/off lives on the subscription and survives
amendments that keep the line. This keeps one source of truth (the contract) while letting a
toggle be instant and cheap. The alternative, computing status from the contract on every
read, would have nowhere to keep "off" and its reason.

**A product outside the contract answers 409 `not_contracted`, not 403.** The user is allowed
to try; the state does not allow it. The client maps the code to "Request it instead", which
is what the spec wants the action to read as.

**Contract versions are whole documents.** An amendment copies the full contract (dates,
notes, every line) into a new version instead of storing a diff. Reading the current terms is
one query, history is a sort, and the audit entry carries a summary of before and after. The
SOW file reference is inherited by later versions; replacing the file updates the version it
was uploaded to.

**Entitlement webhooks are best effort, with the GET as the truth.** The console POSTs once,
records the outcome and moves on; a product that is down must never block a Client Admin's
toggle (a test covers it). Products poll the entitlements API on a schedule and treat the
webhook as a nudge; the stub does both. Retries with backoff would belong in the worker and
are a small addition when a real product needs them.

**API keys are hashed with SHA-256, not bcrypt.** Keys are long random secrets, not
passwords: brute force is not a concern, and a product calls the API often enough that a
slow hash would cost real latency. The prefix (`edmo_<product>_` plus a few characters) is
kept in clear so a key can be recognised in the list and in logs.

**Rates never leave the console.** The entitlements payload carries the contracted volume
and term so a product can warn about limits, but not the rate per unit or the overage rate.
Prices are between EDMO and the institution.

**Notifications are in-app only for now.** The spec's "notifies the assigned EDMO Admin" is
met with a `notifications` collection and a bell in the shell; email arrives with the mail
catcher in Phase 2/3, through the same `notifyUsers` call.

**The stub keeps its secrets in a gitignored file.** The console stores only key hashes, so
the stub needs the secrets from somewhere; `npm run seed` writes them to
`storage/stub-product-keys.json`. Re-running the seed keeps a key that is still valid and
replaces one that was revoked.

## Console Phase 2: usage and billing

**Idempotency is a unique index, not a lookup.** `usageEvents` is unique on (product,
idempotency key); an insert either lands or fails with a duplicate-key error, which the
ingest counts as a duplicate. There is no check-then-insert window, so two concurrent retries
of the same batch cannot both count. Events are inserted one by one (a batch is at most
1,000) rather than with `insertMany`, because per-event outcomes are what the response
reports.

**Daily totals are maintained on write, not computed on read.** The Usage screen reads a
few hundred `usageDaily` rows per product instead of scanning events; a term's total is a
sum over those. The events stay as the audit trail and could rebuild the totals.

**"Once per threshold per term" means once per contract line.** The alert's unique index
includes the line id. A renewal or an amendment that re-enters the product creates a new
line and so a new term; an amendment that only changes volume keeps the line only if the
whole line is unchanged (lines are rebuilt per version), so a volume change also resets the
alerts, which is the honest outcome: the thresholds moved.

**Alerts are emailed from the request that crossed the threshold.** The mailer has short
timeouts and never throws, so a product's usage POST does not wait long on, or fail because
of, the mail server. For production, moving alert delivery to the worker queue is a small
change behind the same `sendMail`.

**The estimate charges used-within-volume at the rate plus overage at the overage rate.**
The spec's "usage × rate, plus overage" is ambiguous about whether the contracted volume is
prepaid; the estimate shows the arithmetic beside the number so a reader can see what it
assumes, and the invoice remains authoritative.

**Demo institutions are flagged, not namespaced.** `institution.demo = true` lets the
generator find and remove everything it made (the one place the console deletes data), while
the names carry a "Demo ·" prefix so nobody mistakes them in a list. Real institutions never
get the flag.

**The monthly chart is a single-series column chart in the brand hue.** One series needs no
legend; the peak month gets the only direct label; overage lives on the meter above the
chart in the warning colour with an icon and a label, never colour alone.

## Console Phase 3: team, delegates and product users

**The delegate account exists from the moment of the invitation.** Creating the `User` at
invite time (with no password) means "edit or revoke a delegate at any time" needs no
special pending-invite path: the same list, the same edit and revoke actions, before and
after acceptance. The invitation itself is a separate document holding only the token's
hash, so a re-send is a new document and the old link is dead.

**Grant validation is one shared function.** `refusedGrants` in the shared package is what
the server enforces and what the checklist in the client greys out, so the UI never offers
what the API would refuse. It is written against `PermissionActor`, not against roles, so a
future inviter with fewer permissions (a delegate allowed to delegate, say) would be capped
the same way without new code.

**Provisioning is push-with-receipt, not fire-and-forget.** Unlike entitlement webhooks, a
product user needs the product's id back (for later updates), so the console calls the
product synchronously inside the request and stores the outcome. A failed push is visible on
the record with a Retry button rather than queued invisibly; the demo should show what the
product saw. Moving the push to the worker with retries is a contained change behind
`syncProductUser`.

**Deactivation is a PATCH, not a DELETE.** The product keeps the account (its work history
stays attributable) and the console never hard-deletes; `status: deactivated` is the
reversible state both sides understand.

## Console Phase 4: connector framework and SFTP

**Definitions declare their settings form as data, and the schema is derived from it.** The
client renders the form from the list the API returns and the server validates against a
Zod schema built from the same list, so a new connector needs no client code and the two
sides cannot drift. Introspecting a hand-written Zod schema to build a form would have been
the other way round and harder to extend with help text, patterns and secret marking.

**Secrets are a separate store, keyed per connector and field.** The connector document only
knows that a credential is set and when. Runs get the decrypted values through one function
(`fullSettings`) that also returns the list of secret strings, and every log line, error,
record and summary is redacted against that list before it is stored. This is belt and
braces: a library that echoed a password into an error message would still not leak it.

**Transcripts are handed to the product, not stored.** The spec forbids student data in the
console. The SFTP connector streams each file to the product's intake endpoint and keeps only
the name, size and hash in the run record. The stub product plays the receiver.

**Imported rules become ordinary catalog records with `origin: imported`.** They show up in
Review beside extracted and manual records, can be verified and exported, and carry no
page provenance. A rule whose key already exists is skipped in Phase 4; two-way sync and the
conflict queue arrive with Banner and TES in Phase 5.

**Scheduled runs are polled, not timed per connector.** One Agenda job every five minutes
runs whatever `nextRunAt` says is due. Hourly and daily are the only automatic schedules;
"on event" is recorded for the connectors that will support inbound notifications and
otherwise behaves like manual.

## Console Phase 5: simulated connectors and guardrails

**Simulated connectors are full definitions, not stubs.** OnBase, Anthology, Banner and TES
implement the same three methods as SFTP against deterministic sample data, with latency and
the real failure modes behind a scenario dial. Swapping one for a real integration touches
only its file. The alternative, a single "fake" connector, would not have exercised the
mapping, the settings forms, the guardrails or the conflict queue the way a demo needs.

**Scenarios are a setting EDMO staff see and institutions do not.** The dial lives on the
connector document and the wizard shows it only to EDMO roles, so a Client Admin's screens
look like production while an EDMO Admin can make the demo fail on cue.

**Rule conflicts reuse the catalog's conflict model.** A campus system's differing rule is one
more `conflicts` entry on the record field, attributed to a `Source` of type `connector`.
That gave the Review screen's existing side-by-side resolution, provenance naming and
verified-field protection for free, instead of a second conflict model with its own UI. The
cost is a synthetic source document per connector, hidden from the Sources page.

**Go-live state is cleared by any configuration change, and `configuredBy` is recorded.**
The four-eyes rule needs to know who set the connector up; recording it on every settings or
mapping change (rather than at creation) means a second person who later changes the mapping
becomes the one who cannot approve. The rule is skipped, and the audit entry says so, where
an institution has only one eligible approver: an unmeetable rule would just push people to
share accounts.

**Blank EDMO fields are filled from the campus system, not queued.** Nothing is lost when a
null becomes a value, so treating it as a conflict would have flooded the queue with noise
on the first sync of a thin catalog; only a value on both sides that differs is a conflict.
Verified fields are never overwritten, even when the campus system is the source of truth.

**The kill switch is cooperative.** Connectors call `checkCancelled()` between records
rather than being killed mid-request, so a half-written record never happens and the run
record says exactly how far it got. The flag is read from the database each time so the
pause works across processes (the worker runs scheduled syncs).

**The in-process SFTP server exists for tests, not as a product feature.** The test suite
must run on a laptop without Docker, so `server/src/test/sftpServer.ts` implements the
handful of SFTP operations the connector uses over `ssh2`'s server API; docker-compose's
`atmoz/sftp` is the documented manual path.

## Console Phase 6: checklist, portfolio and demo readiness

**Checklist status is computed, not stored.** Each step reads the data it is about (the
profile, the current contract, sources and records, connectors and their runs, product users)
on every request; people only set owners, due dates, blockers and the two manual completions.
A stored status would drift the moment someone verified a record or finished a connector on
another screen, and the checklist would need a hook in every service. The cost is a handful of
queries per read, which the home screen and the portfolio can afford.

**Two steps can be ticked by hand; the rest cannot.** "Connectors" and "Catalog and
policies" have a legitimate "none needed" or "good enough" answer that the data cannot
express, so a Client Admin may mark them done, by name and date, audited. Profile, contract
and product users are completed only by doing the work, and go-live only by EDMO.

**Blank in EDMO means not started, not stuck-free.** Idle time is measured from the last
activity on the step or, failing that, from the institution's creation, so a brand-new
institution that nobody touched for two weeks is stuck on every step. The portfolio's point is
to surface exactly that.

**The go-live check is simulated and says so.** The spec asks for EDMO to confirm sample
transcripts processed correctly; no product can be reached from the prototype, so the check
reports what it would do per product that is on and carries `simulated: true` into the
response, the screen and the audit entry. The honest alternative, no check at all, would have
left the go-live gate with nothing to gate on.

**View-as is a different session cookie, not a client flag.** The staff member's token gains
a `viewAs` claim; `attachUser` then recasts them as a Client Admin of that institution for
every permission check, and a middleware refuses every non-GET request with
`view_as_read_only`. The client renders what the client would see (the buttons included)
because that is what "see the console as the client" means; the server is where read-only is
enforced. Both ends are audited in the institution's log with the staff member's name, so the
client can see who looked.

**Notifications email only when asked.** Usage alerts already send their own email and the
rest of the bell traffic is not worth an inbox; the checklist assignment, go-live and
stuck-step reminders pass `email: true` explicitly.

**Demo data gets scripts, not UI.** `demo:usage` pushes usage for an institution created
minutes ago, and `demo:reset` removes it; both are command lines in the runbook rather than
buttons, so the console never grows a "fake data" feature that could be mistaken for real.
