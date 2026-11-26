# Demo runbook

The scripted leadership demo: EDMO creates an institution and its contract, the Client Admin
signs in and delegates catalog review and the Banner setup, turns a product off and requests
another, sees usage near its limit, and EDMO takes the institution live and views the console
as the client. Twenty minutes with the talking points; ten without. The same script runs as an
automated test in `server/src/routes/demoScript.test.ts`.

## Before the demo

1. Start everything: `npm run dev` (API, worker, stub product and client) with MongoDB
   running. Mailpit (docker compose) catches the emails the console sends; without it, set
   `MAIL_TRANSPORT=log` and skip the email beats.
2. Reset the data:

   ```bash
   npm run seed
   ```

   ```bash
   npm run seed:demo
   ```

   ```bash
   npm run demo:reset
   ```

   `seed` creates the EDMO accounts and Demo State University; `seed:demo` the three demo
   institutions with a year of usage (one at 84%, one at 87%, one in overage) and their alerts;
   `demo:reset` removes the institution a previous run of this script created by hand
   (`Northgate University` by default; `-- --name "Other U"` for another), so the demo starts
   from "New institution" again.

3. Accounts (passwords from `.env`, `SEED_*_PASSWORD`; the demo Client Admins use
   `SEED_ADMIN_PASSWORD`):

   | Who                      | Email                                         | Role         |
   | ------------------------ | --------------------------------------------- | ------------ |
   | EDMO leadership          | `superadmin@example.com`                      | Super Admin  |
   | EDMO CSM                 | `csm@example.com`                             | EDMO Admin   |
   | Demo State registrar     | `registrar@example.edu`                       | Client Admin |
   | Lakeshore registrar      | `demo-lakeshore@example.edu`                  | Client Admin |
   | Northgate (created live) | whatever you enter, e.g. `dana@northgate.edu` | Client Admin |

4. Two browsers, or one normal and one private window: EDMO on one, the client on the other.
   Keep http://localhost:8025 (Mailpit) in a tab if you want to show the emails.

## The script

### 1. EDMO creates the institution and contract (EDMO Admin, 3 min)

- Sign in as `csm@example.com`. The home screen is the **Portfolio**: every assigned
  institution with checklist progress, go-live date, usage, alerts, open requests, connector
  health and a **Stuck** flag for steps idle over two weeks. Filter by Onboarding / Live /
  Stuck. Point at Lakeshore (87%, one alert) and Metro (114%, overage).
- **New institution** → `Northgate University`, catalog year `2026-2027`, semester. The
  institution opens on its **go-live checklist**: five steps, nothing done.
- Scroll to **Team → Add Client Admin**: `Dana Whitfield`, `dana@northgate.edu`, a password
  (the rules refuse common ones; `Northgate-2026!` works). Say: EDMO provisions the Client
  Admin; everything else the client does themselves.
- **Contract** in the left nav → **Enter contract**: SOW `SOW-NORTHGATE-001`, this year,
  lines **Transfer Credit Evaluator** 1,000 transcripts at $4 (overage $5) and **GPA
  Calculator** 1,000 at $1. Back on Overview, the **Contract review** step is done and shows
  the lines read-only, with "Something's wrong with this?" for the client.

### 2. The Client Admin signs in and delegates (Client Admin, 5 min)

- In the other browser sign in as Dana. Home is the checklist; the bell already has nothing
  (it will). Fill the **Institution profile** card: state, and a main contact. Save: the
  profile step turns green.
- **Catalog and policies**: click **Invite a reviewer**, invite `pat@northgate.edu` with
  _Review and verify extracted catalog data_ (and _Add catalog sources_ if they should run
  extraction). The invitation email lands in Mailpit; the dialog also shows the link. Set the
  step's **Owner** to Pat and a **Due** date. Say: a delegate sees only what they were
  granted; Pat's console is Sources and Review and nothing else.
- If time allows, open the link in a third window, set a password, upload a catalog PDF and
  run extraction (see README → Sources). Otherwise click **Mark done** on the catalog step and
  say the registrar's office finishes it on their own time; the step is normally completed
  by verifying the records.
- **Connectors** → **Add connector → Ellucian Banner** (marked **Simulated**: EDMO has no
  Banner sandbox, and the console never pretends otherwise). On the wizard's first screen
  click **Invite someone to set this up**: `sam@northgate.edu`. Sam gets a link and a grant
  for this one connector. Either finish the wizard yourself (sandbox, API, any URL and key,
  **Test connection**, finish) or let Sam. Back on Overview the Connectors step lists Banner
  with its health.
- **Products**: **Turn off** GPA Calculator with a reason. The product is paused at once, the
  stub product service sees the entitlement change (its log on port 4100), the CSM gets a
  notification. Click **Request** on ID Verification: a request to EDMO. Switch to the EDMO
  window: the request is in the **Requests inbox**; move it to _In discussion_ with a
  comment and show it on Dana's Requests screen.

### 3. Usage near its limit (1 min)

Products report usage through the usage API as they process transcripts. For a brand-new
institution there is none yet, so push a term's worth in one command:

```bash
npm run demo:usage -- --institution "Northgate University" --product tce --percent 85
```

Dana's **Usage** screen shows Transfer Credit Evaluator at 85% with the run-out projection,
the bell has the 80% alert and Mailpit has the email. Lakeshore and Metro show the same with
a year of real-looking history if you want the chart.

### 4. Go-live and view-as (EDMO Admin, 3 min)

- As the CSM, open Northgate's Overview. Every step is done except **Test and go-live**.
  **Run the go-live check**: the console "sends" three sample transcripts to each product
  that is on and shows the answer. It is labelled **Simulated**: no transcript leaves the
  console in this prototype. Then **Mark live** → **Go live**.
- Dana's window (reload): home is now the **account overview**: products and their status,
  usage against the contract, open alerts and requests. The checklist is folded underneath
  as the record of how onboarding went. She has the "Northgate University is live"
  notification.
- Back as the CSM, **View as client** (on the Overview or the Portfolio row). The banner says
  it is read-only; try turning a product off: refused with the reason. **Exit view-as**.
  On Dana's **Audit log**, the view-as session's start and end are there with the CSM's name,
  beside the go-live check, the go-live and every other change.

### 5. Portfolio again (1 min)

The Portfolio now shows Northgate as **Live** with its go-live date, 85% usage and one alert.
To show the stuck flag, point at a demo institution: they were created by the seed, so their
untouched steps read as idle since then; after two weeks the **Stuck** badge appears on the
row and the daily worker job reminds the assigned EDMO Admin.

## Resetting between runs

```bash
npm run demo:reset
```

removes Northgate University and everything it owned (accounts, contract, usage, requests,
connectors, audit entries). `npm run seed:demo` recreates the three demo institutions from
scratch (it removes the previous ones first). `npm run seed` resets the EDMO and Demo State
accounts' passwords to the values in `.env`. None of these touch any other institution.

## If something goes wrong

- **"That password is too common"** when adding the Client Admin: pick a longer one with a
  word that is not in the common list.
- **A step does not update** after work on another screen: the checklist refetches when the
  Overview opens and every 30 seconds; reload if in doubt.
- **No email**: Mailpit is not running (docker compose) or `MAIL_TRANSPORT=log`; the console
  still shows the invitation link and the in-app notifications.
- **View as** is missing: only EDMO staff assigned to the institution have it; a Super Admin
  has it everywhere.
