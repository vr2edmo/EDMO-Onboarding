# EDMO Admin Console — Claude Code Build Prompt

Nov 22, 2026 · @EDMO

## How to use this prompt

This prompt extends the existing TCE Catalog Onboarding Tool repo into the EDMO Admin Console; give it to Claude Code in that same repo, one phase at a time. Everything from **Context and goal** down is written to Claude Code; this section is for you.

1. Before starting, make sure the earlier fixes are done and committed: git initialized, conflict-resolution trace resolved, job counts split into created, merged and conflicting, and the OpenAI switch tested.
2. Export this doc as Markdown into the repo as `docs/CONSOLE_BUILD_PROMPT.md`. Keep `docs/BUILD_PROMPT.md` (the catalog tool prompt) beside it; Claude Code needs both.
3. First message to Claude Code: *"Read docs/CONSOLE\_BUILD\_PROMPT.md and docs/BUILD\_PROMPT.md in full, plus the existing ARCHITECTURE.md and DECISIONS.md. Ask me anything that blocks you, then plan and build Phase 0 only. Stop when its acceptance criteria pass and tell me how to verify them."*
4. Test each phase yourself against its acceptance criteria, then say *"Continue to Phase N."* Commit after every phase.

---

## Context and goal

You are turning the existing TCE Catalog Onboarding Tool into the **EDMO Admin Console**: the admin-only platform where an institution's business stakeholders onboard to EDMO and run their account. Catalog extraction stays, as one module inside it.

**What EDMO sells.** Five products: Transfer Credit Evaluator (TCE), GPA Calculator, ID Verification, Interview Analyzer and Application Evaluator. Each has its own platform and integrations. Most clients use them embedded in their CRM (Slate, Salesforce, Dynamics); some use a standalone version. EDMO sells on Statements of Work (SOWs), not self-serve plans. Transcript-based processing is billed per transcript, at a rate that varies by contract.

**What the console does.**

- Guides a new institution through onboarding with a go-live checklist.
- Lets Client Admins turn contracted products on or off and request new ones.
- Lets them set up connectors to campus systems (OnBase, Anthology Student, Ellucian Banner, CollegeSource TES, SFTP), or delegate that setup to their IT staff.
- Shows usage against contracted volumes, contract terms, rates and invoices.
- For standalone clients only, lets Client Admins manage the registrar and processor accounts of the standalone products.
- Gives EDMO staff a portfolio view of every institution.

**What it does not do.** No one evaluates transcripts, calculates GPAs or processes anything here. Processors and registrars work in the products themselves. Client Admins are business stakeholders, not operators.

**The bar.** This is a working prototype for an EDMO leadership demo; EDMO's developers take it over if approved. The production target is GCP + MongoDB, with a shared database for small institutions and dedicated databases for large or isolation-sensitive ones. Build so that move is a configuration change, not a rewrite.

**Honesty rule for connectors.** EDMO has no sandbox access to OnBase, Anthology, Banner or TES yet, so those connectors are simulated. Every simulated connector must be clearly labelled "Simulated" in the UI. The console must never imply a live connection to a system it cannot reach.

## Tenancy, roles and permissions

The console has three EDMO-to-client tiers plus scoped delegates, all built on named permissions rather than hardcoded role checks. Roles are bundles of permissions; every API route checks a permission and the institution.

| Role | Who | Scope | Can do |
| --- | --- | --- | --- |
| Super Admin | EDMO leadership and ops | All institutions | Everything an Admin can, plus manage EDMO staff accounts, the product catalog, product API keys and global settings |
| Admin | EDMO staff (CSM, implementation) | Institutions assigned to them | Create institutions; enter contracts, rate cards and invoices; provision Client Admins; handle requests; help verify catalog data; "view as" the client |
| Client Admin | Institution business stakeholder | Their own institution | Products on/off, requests, connectors, usage and billing, invite delegates, manage standalone product users (standalone only) |
| Delegate | Anyone a Client Admin invites (IT staff, a registrar) | Their institution, limited to granted permissions | Only the tasks granted, e.g. set up one connector or verify catalog data |

**Migrate the existing roles.** Today's `super_admin` becomes Super Admin and `institution_admin` becomes Client Admin. Write a migration script and test it on the current dev database.

**Permissions.** Define them in one shared file, for example `products.manage`, `requests.create`, `connectors.manage`, `connectors.approve`, `catalog.verify`, `usage.view`, `billing.view`, `team.manage`, `productUsers.manage`, `audit.view`. Permissions can be scoped to one resource, e.g. `connectors.manage` on the Banner connector only.

**Delegates.**

- Every Client Admin can invite delegates, whatever the institution's plan.
- The inviter picks permissions from a checklist and can set an expiry date; a delegate can never receive a permission the inviter lacks, and never `team.manage`.
- Invites go by email with a set-password link that expires. In development, catch email with a local mail catcher (e.g. Mailpit in docker-compose) instead of sending.
- The Client Admin can edit or revoke a delegate at any time; revocation takes effect immediately.

**Standalone product users.** Each product subscription has a deployment mode: `crm_embedded` (with the CRM name) or `standalone`.

- For a standalone product, the Client Admin sees a **Product users** section to add, edit, deactivate and assign roles (Registrar, Processor) to that product's users. These are product accounts, not console accounts; they never log in to the console.
- The console pushes changes to the product through the provisioning API (see Console-to-product APIs). In this prototype, a stub product service receives and logs them.
- For a CRM-embedded product, the section is replaced by one line: users are managed in their CRM.

**"View as".** An Admin can view the console as a client sees it, read-only. Every session is recorded in the institution's audit log, which the client can see.

**Audit log.** Extend the existing audit log to every console action: logins, invites, permission changes, product toggles, requests, connector changes and runs, contract and invoice changes, and view-as sessions. Each entry records the actor, institution, action, target, before and after values, and time.

**Session security.** Keep the existing JWT cookie auth. Add login rate limiting and password rules. Design the user model so SSO and MFA can be added later without migration pain.

## Products, subscriptions and requests

Products in the institution's contract can be switched on or off instantly; anything outside the contract becomes a request to EDMO.

**Product catalog** (managed by Super Admin): the five products, each with a name, short description, billable unit (default "transcript" for transcript-based processing), available deployment modes, and an optional list of sub-features with the same on/off behaviour. Keep it data-driven so a sixth product is a catalog entry, not code.

**Subscription** (one per institution per product):

| Field | Values |
| --- | --- |
| Status | `not_contracted`, `active`, `paused`, `ended` |
| Deployment mode | `crm_embedded` (+ CRM name) or `standalone` |
| Contract line | The contract line that covers it, if any |
| Changed by / at | Last toggle actor and time |

**Turning a product on or off.**

- **In the contract, currently paused** → "Turn on" is instant after a confirmation.
- **In the contract, active** → "Turn off" is instant after a confirmation that says what stops working and asks for a reason.
- **Not in the contract** → the action reads "Request" and opens the request form; nothing turns on.
- Every toggle is audited, notifies the institution's assigned EDMO Admin, and is pushed to the product through the entitlements API.

**Requests.** Types: new product, more volume (top-up), sub-feature, other. The Client Admin adds quantity or notes. Statuses: `submitted`, `in_discussion`, `quoted`, `approved`, `declined`, with an EDMO comment on each change that the client sees.

- EDMO Admins work requests from a **Requests inbox** across their institutions.
- Approving a request does not change access by itself: the Admin updates the contract (a SOW amendment), which then enables the product. This keeps the contract the single source of truth.
- Add a disabled "Forward to CRM" setting and a webhook interface for it, so EDMO's CRM can receive requests later.

## Contracts, usage and billing

EDMO Admins enter each institution's contract and invoices by hand; products report usage through an API; the console compares the two. No payment processing or accounting integration in v1.

**Contract** (one per SOW, versioned on each amendment): SOW reference, start and end dates, the uploaded SOW PDF, notes, and one line per product:

| Line field | Notes |
| --- | --- |
| Product | From the catalog |
| Billable unit | Default "transcript" |
| Contracted volume | Units per contract term |
| Rate per unit | Varies by institution; there is no global price list |
| Overage rate | Defaults to the rate per unit |
| Line dates | Default to the contract dates |

**Usage ingestion.** Products send usage events to the console's usage API (see Console-to-product APIs): institution, product, unit, quantity, time, and an idempotency key so retries never double-count. No student data: at most a hashed reference. Aggregate into daily totals per institution and product.

**Usage view** (Client Admin, Admin):

- Per product: units used against contracted volume, a trend chart, and a projected run-out date from the trailing 30 days.
- Usage keeps flowing past the entitlement. Overage is shown in its own colour, with its estimated cost at the overage rate.
- Alerts at 80% and 100% of contracted volume: in-app and by email, to Client Admins and the assigned EDMO Admin.
- Usage is always shown in business units (transcripts, calculations, checks), never AI tokens.

**Billing view** (Client Admin with `billing.view`, Admin):

- Contract summary and rate card.
- Invoices uploaded by EDMO Admins as PDFs with number, period, amount and status (`issued`, `paid`, `overdue`).
- An estimate of current-period charges (usage × rate, plus overage), labelled as an estimate; the invoice is authoritative.

**Demo data.** A seed generator creates three institutions of different sizes with 12 months of realistic usage: seasonal peaks around application deadlines, one institution near its 80% alert, one in overage. Re-runnable and clearly separate from real data.

## Connector framework

Build one connector framework that every connector plugs into; the five connectors are definitions on top of it. A sixth system should need a new definition and nothing else.

### Connector definition (code, in `server/src/connectors/<name>`)

- **Identity:** id, name, vendor, logo slot, `simulated: boolean`.
- **Capabilities:** any of `fetch_transcripts`, `write_results`, `sync_rules`.
- **Integration patterns supported:** `api`, `sftp_file`, `onprem_agent`.
- **Settings schema** in Zod, from which the setup form is generated. Secret fields are marked as secret.
- **Field mapping schema:** the external system's fields and the EDMO fields they map to, with sensible defaults.
- **Methods:** `testConnection()`, `dryRun()`, `run()`, each returning a structured result with counts, records and errors.

### The five connectors

| Connector | Capability | Patterns | Status |
| --- | --- | --- | --- |
| Hyland OnBase | Fetch transcripts (by document type and student ID) | API; OnBase Workflow pushing to an EDMO webhook; SFTP | Simulated |
| Anthology Student | Write evaluation results (transfer credit records) | API | Simulated |
| Ellucian Banner | Two-way articulation rule sync | API (credentials the institution provisions); SFTP file exchange | Simulated |
| CollegeSource TES | Two-way equivalency rule sync | API; CSV import/export | Simulated |
| Generic SFTP/CSV | Fetch transcript files; import and export rule files | SFTP | **Real** |

Simulated connectors must behave realistically: plausible latency, realistic sample records, and the real failure modes (bad credentials, timeout, field mismatch, partial failure). An EDMO-only "simulation scenario" setting picks which outcome a run produces, so demos are deterministic. Every simulated connector shows a "Simulated" badge on every screen where it appears.

The SFTP connector is real: test it against a local SFTP server container in docker-compose.

The `onprem_agent` pattern appears as an option with a short explanation that it needs an EDMO agent installed on campus, and a simulated agent status. Do not build the agent.

### Setup wizard

1. Choose the connector.
2. Choose the environment: sandbox or production. New connectors start in sandbox.
3. Choose the integration pattern.
4. Enter settings and credentials.
5. Test the connection; show the result in plain language.
6. Map fields; defaults pre-filled, unmapped required fields block saving.
7. Set the schedule (manual, hourly, daily, or on event).
8. Review and save.

A Client Admin can do this themselves or **assign the setup** to a delegate: the wizard offers "Invite someone to set this up", which creates a delegate with `connectors.manage` scoped to this connector only.

### Secrets

Encrypt credentials at rest (AES-256-GCM, key from env) behind a `SecretStore` interface so GCP Secret Manager or KMS can replace it later. Secrets are write-only: masked after saving, never returned by the API. Each secret records when it was set, with a rotation reminder.

### Write guardrails

Anything that writes to a campus system (`write_results`, outbound `sync_rules`) goes live only through these steps, in order:

1. Configure and test in **sandbox**.
2. Run a **dry run** in production mode: it shows exactly what would be written, record by record, and writes nothing.
3. A user with `connectors.approve` **approves go-live**. Where the institution has more than one eligible user, the approver must differ from the person who configured the connector.
4. The connector runs live. A **kill switch** stops it immediately; any change to its settings or mapping returns it to step 2.

### Two-way rule sync conflicts

Each rule-sync connector has a source-of-truth setting: EDMO, the external system, or manual review (default). With manual review, a rule that differs between EDMO and Banner or TES goes to a conflict queue showing both versions; nothing is overwritten silently. Reuse the catalog tool's conflict model and UI.

### Runs and health

Every run is logged with start, end, counts read, written, skipped and failed, and the errors. Each connector shows a status (not configured, healthy, degraded, failing, paused), last and next run, and recent error rate. Failing connectors alert the Client Admin and the assigned EDMO Admin.

## Onboarding checklist and screens

The go-live checklist is the Client Admin's home screen until the institution is live; after go-live, home becomes an account overview.

### Checklist steps

1. **Institution profile:** name, catalog year, term system, state, main contacts.
2. **Contract review:** the products and volumes EDMO entered, read-only, with a "Something's wrong" link that creates a request.
3. **Catalog and policies:** the existing catalog extraction module. Usually assigned to a delegate (e.g. a registrar) with `catalog.verify`; EDMO Admins can help.
4. **Connectors:** each connector the institution needs, with its own status.
5. **Product users:** shown only when a product is standalone.
6. **Test and go-live:** an EDMO Admin confirms sample transcripts processed correctly (a simulated check in the prototype) and marks the institution live.

Each step shows a status (not started, in progress, blocked, done), an owner (who it's assigned to), an optional due date and what's left. Steps that don't apply are hidden, not greyed out. Steps can be done in any order except go-live, which needs the others done.

### Screens

| Screen | Who | Contents |
| --- | --- | --- |
| Home | Client Admin | Checklist (before go-live) or account overview: product status, usage vs. contract, open alerts and requests |
| Products | Client Admin | One card per product: status, deployment mode, on/off or Request |
| Connectors | Client Admin, delegates | Connector list with health, setup wizard, run log, conflict queue |
| Catalog | Client Admin, delegates | The existing catalog module, unchanged except for the new roles |
| Usage | Client Admin | Per-product usage, trend, run-out projection, overage, alerts |
| Billing | Client Admin with `billing.view` | Contract, rate card, invoices, current estimate |
| Requests | Client Admin | Their requests and status history |
| Team | Client Admin | Delegates; plus Product users for standalone products |
| Audit log | Client Admin | Everything that happened in their account, filterable |
| Portfolio | Admin, Super Admin | Every assigned institution: checklist progress, go-live date, usage %, alerts, open requests, connector health, "stuck" flag for steps idle over 14 days |
| Institution detail | Admin, Super Admin | Profile, contract editor, invoices, checklist, requests, view-as |
| Requests inbox | Admin, Super Admin | Requests across institutions |
| Product catalog, EDMO staff, API keys | Super Admin | Catalog editor, staff accounts and institution assignment, product API keys |

Navigation only shows what the signed-in user has permission for. Keep the EDMO design-system styling from the catalog tool; use EDMO's brand purple (#5b2b74) as the primary colour if the tokens don't already set it.

## Console-to-product APIs

The console and EDMO's five products talk through three versioned REST APIs (`/api/v1/...`). Products authenticate with per-product API keys that Super Admins create, rotate and revoke; keys are hashed at rest. Document all three in OpenAPI so the product teams can integrate after handoff.

| API | Direction | Purpose |
| --- | --- | --- |
| Entitlements | Product reads from console; console also sends a webhook on change | Which institutions have the product active, its deployment mode and enabled sub-features |
| Usage | Product sends to console | Usage events (see Contracts, usage and billing), batched, idempotent |
| Provisioning | Console sends to product | Create, update, deactivate standalone product users and their roles (SCIM-like) |

In the prototype, build a small **stub product service** that plays all five products: it reads entitlements, emits realistic usage events on a timer, and receives provisioning calls, logging everything. The demo then shows end to end that turning a product off stops its usage and that adding a standalone user reaches the product.

## Phased build plan

Build in seven phases. At the end of each, stop, list what was built, tell me how to verify each acceptance criterion, and commit. Do not start the next phase until I say so. Ask before deviating from this document. The catalog module and its tests must keep passing throughout.

### Phase 0: Roles and app shell

Permission model, the four roles, migration of existing users, EDMO staff assignment to institutions, permission-aware navigation, extended audit log, login rate limiting.

- [ ] The migration converts existing users and the catalog module still works for the converted Client Admin
- [ ] An Admin sees only assigned institutions; a Client Admin only their own; tested at the API level
- [ ] Navigation hides everything a user lacks permission for

### Phase 1: Products, contracts and requests

Product catalog, subscriptions, contracts with lines and versions, SOW upload, on/off toggles, request flow, Requests inbox, entitlements API with the stub product service.

- [ ] Turning off a contracted product shows the confirmation, records the reason, and the stub product sees the change
- [ ] A product outside the contract can only be requested, never turned on
- [ ] Approving a request and amending the contract enables the product; the request history shows every status change

### Phase 2: Usage and billing

Usage API with idempotency, daily aggregation, usage and billing screens, invoice upload, 80% and 100% alerts, the demo seed generator.

- [ ] Sending the same usage event twice counts it once
- [ ] Seeded data shows one institution near 80% and one in overage, with correct overage cost
- [ ] Alerts fire once per threshold per term, in-app and to the mail catcher
- [ ] Usage totals match a hand count for one product and month

### Phase 3: Team, delegates and product users

Invites with expiry, permission checklist, delegate edit and revoke, scoped permissions, standalone product users with the provisioning API.

- [ ] A delegate cannot be granted a permission the inviter lacks, or `team.manage`
- [ ] Revoking a delegate ends their access on the next request
- [ ] Product users appear only for standalone products, and changes reach the stub product

### Phase 4: Connector framework and SFTP

Connector definition interface, setup wizard, generated settings forms, field mapping, SecretStore, schedules, run log, health, the real SFTP connector with a local SFTP container.

- [ ] The SFTP connector fetches transcript files from the local SFTP server and imports a rules CSV
- [ ] Secrets never appear in API responses, logs or the UI after saving
- [ ] A delegate invited from the wizard can configure only that connector

### Phase 5: Simulated connectors and guardrails

OnBase, Anthology Student, Banner and TES simulated connectors with scenarios, sandbox/production, dry run, approval with the four-eyes rule, kill switch, two-way rule sync with the conflict queue.

- [ ] Each simulated connector shows the "Simulated" badge everywhere it appears
- [ ] A write connector cannot go live without a dry run and an approval; changing its mapping sends it back to dry run
- [ ] The kill switch stops a running sync
- [ ] A Banner rule that differs from EDMO's lands in the conflict queue and nothing is overwritten

### Phase 6: Checklist, portfolio and demo readiness

Onboarding checklist and post-go-live home, Portfolio with "stuck" flags, view-as with audit, notifications, empty and error states, docs, tests, demo runbook.

- [ ] A brand-new institution can go from creation to go-live using only the console
- [ ] View-as sessions appear in the client's audit log
- [ ] A scripted demo covers: EDMO creates an institution and contract → Client Admin logs in, delegates catalog review and Banner setup → turns a product off and requests another → sees usage near its limit

## Requirements, scope and handoff

### Non-functional requirements

- **Tenant isolation:** all institution data goes through one tenant-scoped data access layer, so a large institution can later move to its own database by configuration. Test that no query can cross institutions.
- **Security:** permissions enforced server-side on every route; secrets encrypted and write-only; product API keys hashed; no student data stored by the console.
- **Auditability:** every change a person or product makes is in the audit log; nothing is hard-deleted.
- **Honesty:** simulated connectors and estimated charges are always labelled as such.
- **Code quality:** TypeScript strict, the existing lint and test setup, unit tests for permissions, entitlements, usage aggregation, alerts and connector guardrails, and an end-to-end test of the demo script.

### Out of scope for v1

Live connections to OnBase, Anthology, Banner or TES; building the on-campus agent; payment processing or self-checkout; accounting or CRM integrations (beyond the disabled webhook); SSO and MFA (design for them); any processor or registrar workflow; changes to the products themselves beyond the stub service.

### Handoff documentation

Update the existing README, ARCHITECTURE.md and DECISIONS.md, and add:

- `docs/PERMISSIONS.md`: every role, permission and what each route requires.
- `docs/CONNECTORS.md`: the connector interface, how to add a connector, and what each simulated connector needs to become real (the vendor access and credentials an institution must provide).
- `docs/PRODUCT_APIS.md` plus the OpenAPI files for the entitlements, usage and provisioning APIs.
- A demo runbook for the scripted demo in Phase 6, including how to reset demo data.
