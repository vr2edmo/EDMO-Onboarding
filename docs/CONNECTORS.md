# Connectors

How the console talks to an institution's campus systems. One framework, many definitions:
a sixth system needs a new definition folder and nothing else.

## The framework

```
server/src/connectors/
  types.ts        ConnectorDefinition, ConnectorContext, ConnectorResult, ConnectorServices
  settings.ts     builds the Zod schema for a definition's settings form; required secrets
  index.ts        the registry (CONNECTOR_DEFINITIONS)
  sftp/index.ts   Generic SFTP / CSV (real)
server/src/services/connectors.ts         the wizard, secrets, runs, health, schedules
server/src/services/connectorServices.ts  what a run may do: import/export rules, hand off transcripts
server/src/secrets/SecretStore.ts         credentials at rest (AES-256-GCM in MongoDB)
server/src/lib/redact.ts                  secrets never reach logs, run records or responses
```

A **definition** is a plain object:

| Member                                        | What it is                                                                                                                                                                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `name`, `vendor`, `description`, `logo` | Identity. `logo` is a slot for an asset path.                                                                                                                                                                                                           |
| `simulated`                                   | `true` for connectors with no sandbox access. Every screen shows a "Simulated" badge for them.                                                                                                                                                          |
| `capabilities`                                | Any of `fetch_transcripts`, `write_results`, `sync_rules`.                                                                                                                                                                                              |
| `patterns`                                    | Any of `api`, `sftp_file`, `onprem_agent`. The wizard offers only these.                                                                                                                                                                                |
| `settingsFields`                              | The settings form: key, label, type (`text`, `number`, `secret`, `select`, `boolean`), required, help, default, and optionally which patterns it applies to. The form is generated from this list; the server validates against a schema built from it. |
| `mapping`                                     | The external system's fields, the EDMO fields, and the default mapping between them.                                                                                                                                                                    |
| `scenarios`                                   | Simulated connectors only: outcomes a run can be made to produce (chosen on the schedule step).                                                                                                                                                         |
| `testConnection`, `dryRun`, `run`             | The three methods. Each gets a `ConnectorContext` and returns a `ConnectorResult`.                                                                                                                                                                      |

The **context** carries the decrypted settings (plain and secret together), the mapping, the
environment and pattern, the scenario, a `state` object the definition may keep between runs
(the SFTP connector remembers which files it fetched), `log()`, and `services`:
`importRules(rows)` (mapped rows into the catalog as `imported` equivalency records; existing
keys are skipped), `exportRules()` (EDMO's equivalency rules), and `sendTranscript(file)`
(hands the bytes to the product's intake; the console keeps no copy, since transcripts are
student data).

The **result** is `ok`, a one-line `summary`, `counts` (read, written, skipped, failed), sample
`records` (at most 50 are kept) and `errors`. The service turns it into a `connectorRuns`
document with the log, redacts every secret value from all of it, and updates the
connector's health.

## Adding a connector

1. Create `server/src/connectors/<id>/index.ts` exporting a `ConnectorDefinition`. Use
   `field()` for settings and `emptyResult()` for results. Mark credentials `type: 'secret'`.
2. Add it to `CONNECTOR_DEFINITIONS` in `server/src/connectors/index.ts`.
3. Write a test against it (the SFTP one uses an in-process SFTP server,
   `server/src/test/sftpServer.ts`).

No client code changes: the wizard renders the settings form and mapping from the definition
the API returns.

## Setup wizard

Eight steps, saved one at a time on the connector (`setupStep` is the first step not done):

1. Choose the connector (and name it). New connectors start in **sandbox**.
2. Environment: sandbox or production.
3. Integration pattern. `onprem_agent` shows an explanation and a simulated agent status.
4. Settings and credentials. Secrets go to the SecretStore; the form shows "set on" and a
   Clear button, never the value. An empty secret field keeps the stored one.
5. Test the connection: the result is shown in plain language. Any change to settings, the
   environment or the pattern sends the setup back here.
6. Map fields: defaults pre-filled; unmapped required EDMO fields block saving.
7. Schedule: manual, hourly, daily, or on event.
8. Review and save. From then on it runs on its schedule (the worker checks every five
   minutes) and can be tested, dry-run, run by hand, paused (the kill switch) and edited.

**Invite someone to set this up** (any step, needs `team.manage`) creates a delegate with
`connectors.manage` scoped to that one connector: they see only it in the list, can configure
and test it, and cannot create connectors, invite others or reach anything else.

## Secrets

- Stored by `EncryptedMongoSecretStore` under `SECRETS_KEY` (64 hex characters; the dev `.env`
  gets a generated one). Each value is AES-256-GCM with its own IV and auth tag, in the
  `secrets` collection keyed `connector:<id>:<field>`. Losing the key means re-entering every
  credential.
- Write-only: API responses carry `secrets.<field>` = `{ set, setAt, rotateDueAt,
rotationDue }` and never a value; the connector document holds only `secretsSet`.
- Every log line, error, sample record and summary from a run passes through `redactSecrets`
  with the run's secret values, so a library error that echoed a password would still read
  `[redacted]`.
- A credential set more than `SECRET_ROTATION_DAYS` (90) ago shows a rotation reminder.
- To use GCP Secret Manager or KMS, implement `SecretStore` and swap the instance in
  `SecretStore.ts`; nothing else changes.

## Runs and health

Every test, dry run and run is a `connectorRuns` document: kind, environment, start and end,
counts, summary, sample records, errors and the log. Health is derived: `not_configured`
until the wizard is saved, `paused` while the kill switch is on, `failing` after two failed
runs in a row (the Client Admins and the assigned EDMO Admins are notified once),
`degraded` when the last run was partial or more than 30% of the last ten runs were not
clean, else `healthy`. The list shows last and next run and the recent error rate.

## The connectors

| Connector          | Status        | Capabilities                  | Patterns                     | What it needs to be real                                                                                                                                                       |
| ------------------ | ------------- | ----------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Generic SFTP / CSV | **Real**      | fetch_transcripts, sync_rules | sftp_file                    | Nothing more: host, port, username and a password or private key; a transcripts folder, a rules CSV and an export path.                                                        |
| Hyland OnBase      | **Simulated** | fetch_transcripts             | api, sftp_file, onprem_agent | An OnBase sandbox (or a customer's test instance) with the REST API enabled, an API key with document-query and export rights, and the document type and keyword names in use. |
| Anthology Student  | **Simulated** | write_results                 | api                          | An Anthology Student sandbox tenant, an OAuth client id and secret with transfer-credit write scope, and the term and program codes the institution posts to.                  |
| Ellucian Banner    | **Simulated** | sync_rules (two-way)          | api, sftp_file               | Ethos Integration credentials for a Banner test environment (or an SFTP drop for file exchange), the articulation resources enabled, and the institution's Banner code.        |
| CollegeSource TES  | **Simulated** | sync_rules (two-way)          | api, sftp_file               | A TES API key for the institution (TES institution id) or a CSV import/export folder, and agreement on which TES fields map to EDMO's.                                         |

A simulated connector behaves like the real thing from the outside (settings, test, dry run,
run, mapping, schedule, health, runs with logs) but reaches nothing. Its sample data is
deterministic per connector, so a demo repeats. The "Simulated" badge appears everywhere the
connector does: the chooser, the list, its page, and the conflict queue. Each definition
lives in `server/src/connectors/simulated/`; making one real means replacing its three
methods, as with SFTP, and setting `simulated: false`.

### Scenarios (EDMO only)

Each simulated connector offers scenarios, chosen on the wizard's schedule step by EDMO staff
only (institutions never see the dial): **Success**, **Bad credentials** (the test and every
run fail with a 401-style message), **Timeout** (no answer within the timeout), **Field
mismatch** (a mapped external field the system does not have; the run fails and names it),
**Partial failure** (about one record in five is rejected; the run is `partial` and lists the
failures) and **Slow** (forty records with stretched latency, so the kill switch can be
demonstrated).

### Generic SFTP / CSV

- **Fetch transcripts:** lists the transcripts folder, takes files whose name ends with the
  configured pattern, downloads each new one (by name and modification time) and POSTs its
  bytes to the Transfer Credit Evaluator's intake URL (`X-EDMO-Filename`, `X-EDMO-Institution`,
  `X-EDMO-Sha256`, signed with `X-EDMO-Signature`). The stub product keeps the metadata.
- **Import rules:** reads the rules CSV, maps its columns through the field mapping, and
  creates `equivalency` records (`origin: imported`) in the catalog, visible under Review.
  Rows whose key already exists are skipped (one-way import; the two-way sync below is for
  Banner and TES).
- **Export rules:** writes EDMO's equivalency rules as CSV to the export path.
- A dry run lists what it would fetch, import and write, and touches nothing.

Local testing: `docker compose up -d` starts an SFTP server on port 2222 (user `edmo`,
password `edmo-sftp-dev`) serving `./sftp-data`, which ships with two placeholder transcript
PDFs and a rules CSV. In the wizard use host `localhost`, port `2222`, folders `/transcripts`
and `/rules/equivalencies.csv`. Without Docker, `npm run sftp:dev` serves the same folder
from an in-process SFTP server on the same port and credentials. The test suite runs the
same flow against that server.

### Hyland OnBase (simulated)

Fetches transcript documents by document type and student-id keyword, by API, by SFTP, or
through the on-premises agent. Each run reads a batch (`batchSize`, default 8), and hands
each document to the product's intake as the SFTP connector does; the console keeps the
document handle, a hashed student reference and the page count, never the file.

### Anthology Student (simulated)

Writes evaluation results as transfer credit records into a term. A **write connector**, so
the go-live guardrails below apply. A dry run lists the records it would post, mapped to the
Anthology field names, and writes nothing.

### Ellucian Banner and CollegeSource TES (simulated)

Two-way articulation-rule sync, by API or by file exchange over SFTP (TES as CSV). Both share
one implementation (`simulated/ruleSystem.ts`) and one extra setting, **Source of truth for
rules**:

| Setting    | Meaning                                                                                                                          |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `manual`   | Default. A rule that differs goes to the conflict queue. Nothing is overwritten.                                                 |
| `edmo`     | EDMO's rules win: the differing rule is pushed to the campus system (simulated). EDMO's record is untouched.                     |
| `external` | The campus system's rules win: EDMO's record is updated, except fields a person has **verified**, which go to the queue instead. |

In every mode a rule the campus system has and EDMO does not is imported (`origin: imported`),
an identical rule is skipped, and a blank EDMO field is filled in from the system (nothing is
lost). Sync happens through `ConnectorServices.syncRules`, implemented in
`services/ruleSync.ts`, so a real Banner or TES connector reuses it unchanged.

## Two-way sync and the conflict queue

A conflict reuses the catalog's own conflict model: the campus system's value is added to the
record field's `conflicts` list, attributed to a `Source` of type `connector` named after the
connector (one per connector; not shown among catalog sources). The Review screen therefore
shows both values with their origin and lets the reviewer pick either or type a third, through
the existing resolve endpoint; resolving marks the field `verified`. The queue itself is
`GET /api/institutions/:id/connectors/conflicts` (every open conflict whose source is a
connector), shown at the bottom of the Connectors screen with a link into Review. Running the
sync again does not duplicate a queued conflict.

## Go-live guardrails for write connectors

A connector with `write_results` or `sync_rules` can change a campus system, so in
**production** it only runs once all of these hold (the connector page shows the checklist):

1. **Tested in the sandbox**: a successful test or run while the environment was `sandbox`.
2. **Dry run of this configuration**: a successful dry run (`POST .../run { kind: 'dry_run' }`)
   after the last change to settings, pattern, environment or mapping.
3. **Approved** (`POST .../connectors/:cid/approve`, needs `connectors.approve`). The
   **four-eyes rule**: where the institution has more than one eligible approver, the person
   who last configured the connector cannot be the approver (`409 four_eyes`). With a single
   eligible approver the rule cannot apply, the same person may approve, and the audit entry
   records `soleApprover: true`.

A production run before that answers `409 go_live_required`. Any change to settings,
pattern, environment or mapping clears the dry run and the approval (`goLive.live` becomes
false) and records who made the change, so the checklist starts over. Sandbox runs need no
approval. Approval and cancellation are audited (`connector_approve`, `connector_cancel`).

## Kill switch

**Pause** on a connector is the kill switch. Besides stopping scheduled runs, pausing while
a run is in progress sets `cancelRequested` on the connector; every connector calls
`ctx.checkCancelled()` between records, which reads that flag and throws. The run ends with
status `cancelled` and the summary "Stopped by the kill switch", the records already handled
stay handled, and the flag is cleared. Resume lifts the pause; the next run starts clean.
