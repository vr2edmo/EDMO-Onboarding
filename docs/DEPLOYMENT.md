# Deployment

How to run the EDMO Admin Console on the public internet for demos, on the cheapest setup that
can run the whole system: one small always-on container (API + worker + stub product service),
a free MongoDB Atlas cluster, and a persistent volume for uploaded catalogs and page images.

The repository already contains everything the host needs: a [`Dockerfile`](../Dockerfile)
(Node 22 plus Chromium for crawled catalogs), [`scripts/start-production.mjs`](../scripts/start-production.mjs)
(runs the processes in one container) and [`railway.json`](../railway.json) (build and health-check
settings for Railway). The API serves the built client from the same origin, so there is no
CORS or cross-site cookie setup.

## Why this shape

| Piece                              | Needs                                                                                                                | Where it runs                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Client (Vite SPA)                  | Static files                                                                                                         | Served by the API from `client/dist` |
| API (`server/dist/index.js`)       | Always-on Node, cookies, SSE progress streams, file uploads up to 200 MB                                             | The container                        |
| Worker (`server/dist/worker.js`)   | Always-on Node for hours (ingestion and extraction jobs run 30 min to 3 h), 1 GB+ RAM for PDF rendering and Chromium | The same container (`PROCESSES`)     |
| Stub product service (optional)    | Node, reachable from the API and able to reach the API                                                               | The same container, loopback only    |
| MongoDB                            | ~90 MB of data today                                                                                                 | MongoDB Atlas Free (M0)              |
| `STORAGE_DIR` (uploads, page PNGs) | ~315 MB today, must survive restarts                                                                                 | A persistent volume at `/data`       |
| Email (usage alerts, invitations)  | Nothing for a demo                                                                                                   | `MAIL_TRANSPORT=log`                 |
| Local SFTP dev server              | Development only                                                                                                     | Not deployed                         |

**Vercel's free plan does not fit the API or the worker.** It hosts static files and
functions capped at 300 seconds, with no process that stays alive between requests, so the
Agenda worker cannot run there and SSE job progress and large uploads are awkward. Hosting only
the client on Vercel would also put it on a different origin from the API; the session cookie is
`SameSite=Lax`, so that needs a Vercel rewrite proxy for `/api` or a cookie change, for no gain
over the API serving the client itself.

**Host comparison (checked November 2026; prices change, confirm on each pricing page).**

| Host          | Always-on Node, worker included                                                                                                                     | Disk                         | Cost for this app                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------- |
| Railway Hobby | Yes; one service can run all processes; RAM up to 8 GB on demand                                                                                    | Volumes, $0.15/GB/month      | $5/month flat, includes $5 of usage; roughly $5–10/month |
| Render        | Free tier sleeps after 15 min, ephemeral disk, no free workers; Starter $7 has 512 MB RAM (too small for Chromium + PDF rendering), Standard is $25 | Paid disks on paid instances | $7–25/month plus disk                                    |
| Fly.io        | Yes, per-second billing; shared-cpu-1x 1 GB ≈ $6.70/month; no free allowance                                                                        | Volumes ≈ $0.15/GB/month     | ≈ $7/month; CLI-driven (`flyctl`)                        |
| Koyeb free    | One web service, 512 MB, sleeps after 1 h, no volume, no worker type                                                                                | None                         | Free but unusable for the worker                         |
| Vercel Hobby  | No long-running process; functions ≤ 300 s                                                                                                          | None                         | Free, client only                                        |

Railway is the pick: always on, one container for everything, a volume for storage, memory that
grows during an extraction instead of a fixed 512 MB, and the lowest floor. The same image works
on Render (one Web Service with a disk, Standard instance) or Fly.io (one Machine with a volume)
without changes.

## One-time setup

### 1. MongoDB Atlas (free cluster)

1. Create an Atlas account and a project at https://cloud.mongodb.com, then **Create a cluster →
   Free (M0)** in a region near the Railway region you will choose (US East for both is fine).
2. **Database Access**: add a database user with the _Read and write to any database_ role. Use
   a generated password; you will paste it only into the connection string below.
3. **Network Access**: add `0.0.0.0/0` (Railway Hobby services have no fixed egress address).
4. **Connect → Drivers**: copy the `mongodb+srv://` connection string and put the database name
   in the path: `mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/tce_onboarding?retryWrites=true&w=majority`.
   This is the value of `MONGODB_URI`. Keep it out of the repository and the chat.

### 2. Copy the demo data up (optional but recommended)

From this machine, with the local MongoDB running. `mongodump` and `mongorestore` are installed
(`brew install mongodb-database-tools` otherwise). Put the Atlas URI in a shell variable so it
never lands in the command history as plain text:

```bash
read -s ATLAS_URI
```

```bash
mongodump --uri mongodb://127.0.0.1:27017/tce_onboarding --gzip --archive=/tmp/tce_onboarding.archive
```

```bash
mongorestore --uri "$ATLAS_URI" --gzip --archive=/tmp/tce_onboarding.archive --drop
```

`--drop` replaces collections of the same name in the target database. The dump is about
90 MB today, well inside the Free cluster's 512 MB. Skip this step and run the seeds instead
(step 6) if you want a clean demo database.

### 3. GitHub repository

Railway deploys from GitHub. Create an empty **private** repository (no README, no .gitignore),
then from the repository root:

```bash
git remote add origin https://github.com/OWNER/tce-catalog-onboarding.git
```

```bash
git push -u origin main
```

Before the first commit, check that nothing secret or bulky is tracked: `.env`, `storage/`,
`sftp-data/`, `node_modules/`, `dist/` and `.claude/` (except `launch.json`) are in
[`.gitignore`](../.gitignore); `git status --short` must not list them.

### 4. Railway service

1. Create a Railway account (https://railway.com), choose the **Hobby** plan ($5/month) so the
   service never sleeps and can use more than the trial's memory.
2. **New Project → Deploy from GitHub repo**, pick the repository. Railway detects the
   `Dockerfile` and `railway.json` (health check on `/api/health`).
3. **Settings → Networking → Generate Domain** (port 4000, or leave it to `PORT`). Note the
   `https://….up.railway.app` URL: it is `CLIENT_ORIGIN` and `CONSOLE_URL`.
4. **Volumes → Add volume**, mount path `/data`. The image stores files under `/data/storage`
   (`STORAGE_DIR`). Start with 1 GB; today's data is 315 MB.
5. **Variables**: enter everything in the checklist below, then **Deploy**. The first build
   takes 5–10 minutes (Chromium download). Watch the deploy logs for `API listening` and
   `Worker ready (Agenda queue started)`.

### 5. Copy the uploaded files up (optional)

Review pages work without the original PDFs and page images (text and records are in MongoDB),
but the page viewer and PDF download need the files. Two ways to get `storage/` onto the volume:

- **Through the Railway CLI** (`npm i -g @railway/cli`, `railway login`, `railway link`):
  ```bash
  tar -C storage -czf /tmp/tce-storage.tgz institutions stub-product-keys.json
  ```
  ```bash
  railway ssh -- sh -c 'cat > /data/tce-storage.tgz && tar -C /data/storage -xzf /data/tce-storage.tgz && rm /data/tce-storage.tgz' < /tmp/tce-storage.tgz
  ```
  If piping into `railway ssh` is not supported by your CLI version, upload the tarball to a
  file share you control, open a shell with `railway ssh`, and `curl -o` it inside the container.
- **Re-upload** the catalogs through the UI (New source). This re-runs ingestion and extraction
  and spends LLM budget (the 968-page Northside catalog cost about $14), so prefer the copy.

### 6. Seed instead of copying (clean database only)

With the service deployed, open a shell (`railway ssh`) and run the compiled seed scripts:

```bash
node server/dist/scripts/seed.js
```

```bash
node server/dist/scripts/seedDemo.js
```

They read `SEED_*` from the service variables, so set `SEED_SUPER_ADMIN_PASSWORD`,
`SEED_ADMIN_PASSWORD` and `SEED_STAFF_PASSWORD` first and remove them afterwards.

## Environment variable checklist

Enter these in the host's Variables panel. Never commit them. Values marked **secret** are
yours to type; everything else is shown.

| Variable                                   | Value                                              | Notes                                                                                                                                         |
| ------------------------------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                 | `production`                                       | Secure cookies, JSON logs, serves `client/dist`                                                                                               |
| `PROCESSES`                                | `api,worker,stub` (or `api,worker`)                | What the container runs; drop `stub` to skip the stub product service                                                                         |
| `MONGODB_URI`                              | **secret** (`mongodb+srv://…/tce_onboarding?…`)    | From Atlas                                                                                                                                    |
| `JWT_SECRET`                               | **secret**, `openssl rand -hex 32`                 | New value for production; signs session cookies                                                                                               |
| `SECRETS_KEY`                              | **secret**, `openssl rand -hex 32` (64 hex chars)  | Encrypts connector credentials. If you restore the local database, reuse the local value, or stored connector credentials cannot be decrypted |
| `CLIENT_ORIGIN`                            | `https://<your-domain>`                            | CORS allow-list; same origin as the API here                                                                                                  |
| `CONSOLE_URL`                              | `https://<your-domain>`                            | Links in emails and invitations                                                                                                               |
| `STORAGE_DIR`                              | `/data/storage`                                    | Already the image default; must be on the mounted volume                                                                                      |
| `MAIL_TRANSPORT`                           | `log`                                              | No SMTP server; alerts and invites are written to the log                                                                                     |
| `LOG_LEVEL`                                | `info`                                             |                                                                                                                                               |
| `SESSION_TTL_HOURS`                        | `168`                                              |                                                                                                                                               |
| `LLM_BASE_URL`                             | `https://api.openai.com/v1`                        |                                                                                                                                               |
| `LLM_API_KEY`                              | **secret**                                         | The OpenAI key; set a spend limit on the OpenAI side too                                                                                      |
| `LLM_MODEL_CLASSIFY`                       | `gpt-6-luna`                                       |                                                                                                                                               |
| `LLM_MODEL_EXTRACT`                        | `gpt-6.2-sol`                                      |                                                                                                                                               |
| `LLM_IMAGE_INPUT`                          | `true`                                             |                                                                                                                                               |
| `LLM_REASONING_EFFORT`                     | `none`                                             | Models that refuse it fall back automatically                                                                                                 |
| `LLM_TIMEOUT_MS`                           | `300000`                                           |                                                                                                                                               |
| `LLM_PRICE_CLASSIFY_INPUT` / `_OUTPUT`     | `0.10` / `0.50`                                    | USD per 1M tokens, for the estimate and the running cost                                                                                      |
| `LLM_PRICE_EXTRACT_INPUT` / `_OUTPUT`      | `2` / `10`                                         |                                                                                                                                               |
| `LLM_EST_SECONDS_PER_PAGE`                 | `1.5`                                              |                                                                                                                                               |
| `CLASSIFY_BATCH_PAGES`                     | `6`                                                |                                                                                                                                               |
| `CHUNK_PAGES`                              | `10`                                               |                                                                                                                                               |
| `CLASSIFY_CONCURRENCY`                     | `4`                                                |                                                                                                                                               |
| `EXTRACT_CONCURRENCY`                      | `4`                                                |                                                                                                                                               |
| `MAX_JOB_COST_USD`                         | `20`                                               | Hard cap per extraction job. Keep it.                                                                                                         |
| `CRAWL_DELAY_MS` / `CRAWL_PAGE_TIMEOUT_MS` | `1000` / `30000`                                   |                                                                                                                                               |
| `CRAWL_USER_AGENT`                         | `TCE-Catalog-Onboarding/0.1 (+https://goedmo.com)` |                                                                                                                                               |
| `STUB_PORT`                                | `4100`                                             | Only with `stub` in `PROCESSES`; stays inside the container                                                                                   |
| `STUB_POLL_MS` / `STUB_USAGE_MS`           | `15000` / `60000`                                  | Set `STUB_USAGE_MS=0` to stop synthetic usage beats                                                                                           |
| `SEED_*`                                   | only for step 6                                    | Remove the passwords after seeding                                                                                                            |

Not needed: `API_PORT` (the start script maps the host's `PORT`), `VITE_API_PROXY_TARGET`
(development proxy only), `SMTP_*` (with `MAIL_TRANSPORT=log`), `STUB_PRODUCT_URL` and
`CONSOLE_API_URL` (the start script points them at loopback).

## Checks after a deploy

- `https://<your-domain>/api/health` returns `{"ok":true,"db":"connected","worker":"running",…}`.
  `worker` is `running` when the worker's one-minute heartbeat has finished in the last three
  minutes, `stale` when it has not, `unknown` before the first heartbeat.
- Sign in with a seeded account (`csm@example.com` or `superadmin@example.com`, passwords as in
  your local `.env` if you restored the database) and open a workspace's **Review** page.
- Upload a small PDF to confirm the volume is writable and the worker picks up the ingest job.

## Operations

- **Redeploy**: push to `main`; Railway rebuilds and swaps containers once `/api/health` passes.
  A running extraction job is interrupted and re-queued by the new worker (progress is kept).
- **Logs**: JSON lines from both processes in the Railway service log. Secrets are never logged.
- **Memory**: a PDF ingest renders pages with `@napi-rs/canvas` and a crawl launches Chromium;
  expect 1–2 GB peaks. Railway bills memory per second, so idle cost stays low.
- **Spending guard**: `MAX_JOB_COST_USD` stops a job when its running cost reaches the cap, and
  the OpenAI dashboard's own monthly limit backs it up.
- **Splitting processes**: run two Railway services from the same repository with
  `PROCESSES=api` and `PROCESSES=worker` if you want the worker isolated. Both need the same
  variables and the volume stays with the API (uploads land there); then move to object storage
  (`StorageService` is the seam) before doing that.

## Running the image elsewhere

- **Render**: New Web Service from the repository, runtime Docker, instance Standard (2 GB),
  add a Disk mounted at `/data`, health check path `/api/health`, same variables.
- **Fly.io**: `fly launch` (uses the Dockerfile), `fly volumes create data --size 1`, mount it at
  `/data` in `fly.toml`, `fly secrets set` for the secrets, and `fly scale memory 2048`.
- **Any VM with Docker**: `docker build -t tce-console .` then `docker run -d -p 80:4000
--env-file prod.env -v tce-storage:/data tce-console` behind a TLS proxy (cookies are `Secure`).
