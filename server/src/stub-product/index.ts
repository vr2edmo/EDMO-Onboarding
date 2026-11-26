/**
 * The stub product service: one process that plays all five EDMO products for the demo.
 *
 * - Reads its API keys and webhook secrets from `storage/stub-product-keys.json`, which
 *   `npm run seed` writes (the console stores only hashes, so the secrets live here).
 * - Polls GET /api/v1/entitlements for every product and logs each change.
 * - Receives the console's entitlement webhooks at POST /webhooks/:productKey, verifies the
 *   signature and logs them.
 * - Shows what it knows at GET /state and GET /log, so a demo can prove a toggle arrived.
 *
 * - Emits usage events for every active entitlement every STUB_USAGE_MS (a few units with
 *   fresh idempotency keys), so the demo shows usage flowing and stopping with the toggle.
 *
 * - Receives transcript files from connectors at POST /intake/:productKey/transcripts (raw
 *   bytes, signed), keeping only file metadata in memory.
 * - Receives provisioning calls for standalone product users at /provisioning/:productKey/users
 *   (create) and /provisioning/:productKey/users/:id (update, deactivate), verifies the
 *   signature, keeps the users in memory and logs every call.
 */
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Entitlement } from '@tce/shared';
import { env, STORAGE_ROOT } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { verifyWebhookSignature } from '../services/webhooks.js';

export const STUB_KEYS_FILE = path.join(STORAGE_ROOT, 'stub-product-keys.json');

export interface StubKeysFile {
  writtenAt: string;
  products: { key: string; name: string; apiKey: string; webhookSecret: string }[];
}

interface StubProductUser {
  id: string;
  consoleUserId: string;
  institutionId: string;
  email: string;
  name: string;
  roles: string[];
  status: string;
  updatedAt: string;
}

interface StubTranscript {
  filename: string;
  institutionId: string;
  bytes: number;
  sha256: string;
  receivedAt: string;
}

interface ProductState {
  name: string;
  apiKey: string;
  webhookSecret: string;
  entitlements: Map<string, Entitlement>;
  users: Map<string, StubProductUser>;
  transcripts: StubTranscript[];
  lastPolledAt: string | null;
  lastError: string | null;
}

interface LogEntry {
  at: string;
  product: string;
  source: 'poll' | 'webhook' | 'usage' | 'provisioning' | 'intake';
  message: string;
  entitlement?: Entitlement;
}

const products = new Map<string, ProductState>();
const log: LogEntry[] = [];

function record(entry: LogEntry): void {
  log.unshift(entry);
  if (log.length > 500) log.length = 500;
  logger.info({ product: entry.product, source: entry.source }, `[stub] ${entry.message}`);
}

function describe(e: Entitlement): string {
  const mode = e.deploymentMode ? ` (${e.deploymentMode}${e.crmName ? `: ${e.crmName}` : ''})` : '';
  const features = e.enabledSubFeatures.length
    ? ` features: ${e.enabledSubFeatures.join(', ')}`
    : '';
  return `${e.institutionName}: ${e.status}${mode}${features}`;
}

/** Loads (or reloads) the keys file; products without a key are simply not played. */
function loadKeys(): void {
  if (!fs.existsSync(STUB_KEYS_FILE)) {
    if (products.size === 0) logger.warn(`[stub] ${STUB_KEYS_FILE} not found: run "npm run seed"`);
    return;
  }
  const file = JSON.parse(fs.readFileSync(STUB_KEYS_FILE, 'utf8')) as StubKeysFile;
  for (const p of file.products) {
    const existing = products.get(p.key);
    if (existing && existing.apiKey === p.apiKey) continue;
    products.set(p.key, {
      name: p.name,
      apiKey: p.apiKey,
      webhookSecret: p.webhookSecret,
      entitlements: existing?.entitlements ?? new Map(),
      users: existing?.users ?? new Map(),
      transcripts: existing?.transcripts ?? [],
      lastPolledAt: null,
      lastError: null,
    });
    logger.info({ product: p.key }, '[stub] API key loaded');
  }
}

function applyEntitlement(
  key: string,
  state: ProductState,
  e: Entitlement,
  source: 'poll' | 'webhook',
): void {
  const prev = state.entitlements.get(e.institutionId);
  state.entitlements.set(e.institutionId, e);
  const same =
    prev &&
    prev.status === e.status &&
    prev.deploymentMode === e.deploymentMode &&
    prev.crmName === e.crmName &&
    prev.enabledSubFeatures.join() === e.enabledSubFeatures.join();
  if (same && source === 'poll') return;
  record({
    at: new Date().toISOString(),
    product: key,
    source,
    message: `${prev ? 'changed' : 'seen'}: ${describe(e)}`,
    entitlement: e,
  });
}

async function pollOnce(): Promise<void> {
  loadKeys();
  for (const [key, state] of products) {
    try {
      const res = await fetch(`${env.CONSOLE_API_URL}/api/v1/entitlements`, {
        headers: { Authorization: `Bearer ${state.apiKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { items: Entitlement[] };
      for (const e of body.items) applyEntitlement(key, state, e, 'poll');
      state.lastPolledAt = new Date().toISOString();
      state.lastError = null;
    } catch (err) {
      state.lastError = err instanceof Error ? err.message : String(err);
      logger.warn({ product: key, err: state.lastError }, '[stub] entitlements poll failed');
    }
  }
}

/** Sends a small batch of usage events for each institution where the product is active. */
async function emitUsage(): Promise<void> {
  for (const [key, state] of products) {
    const active = [...state.entitlements.values()].filter((e) => e.active);
    if (active.length === 0) continue;
    const now = Date.now();
    const events = active.flatMap((e) =>
      Array.from({ length: 1 + Math.floor(Math.random() * 2) }, (_, i) => ({
        idempotencyKey: `stub:${key}:${e.institutionId}:${now}:${i}`,
        institutionId: e.institutionId,
        quantity: 1 + Math.floor(Math.random() * 4),
        occurredAt: new Date(now - i * 1000).toISOString(),
        reference: `stub-${now.toString(36)}-${i}`,
      })),
    );
    try {
      const res = await fetch(`${env.CONSOLE_API_URL}/api/v1/usage/events`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${state.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ events }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json()) as {
        accepted?: number;
        duplicates?: number;
        rejected?: unknown[];
      };
      record({
        at: new Date().toISOString(),
        product: key,
        source: 'usage',
        message: `sent ${events.length} usage event(s) for ${active.length} institution(s): accepted ${body.accepted ?? 0}, duplicates ${body.duplicates ?? 0}, rejected ${body.rejected?.length ?? 0}`,
      });
    } catch (err) {
      logger.warn(
        { product: key, err: err instanceof Error ? err.message : String(err) },
        '[stub] usage send failed',
      );
    }
  }
}

export function createStubApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');

  app.get('/', (_req, res) => {
    res.json({
      service: 'EDMO stub product service',
      products: [...products.keys()],
      endpoints: [
        '/state',
        '/log',
        'POST /webhooks/:productKey',
        'POST /provisioning/:productKey/users',
        'PATCH /provisioning/:productKey/users/:id',
      ],
      usageEveryMs: env.STUB_USAGE_MS,
    });
  });

  /** Everything the stub believes right now, per product and institution. */
  app.get('/state', (_req, res) => {
    const out: Record<string, unknown> = {};
    for (const [key, state] of products) {
      out[key] = {
        name: state.name,
        lastPolledAt: state.lastPolledAt,
        lastError: state.lastError,
        institutions: [...state.entitlements.values()],
        users: [...state.users.values()],
        transcripts: state.transcripts,
      };
    }
    res.json(out);
  });

  app.get('/log', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    res.json({ items: log.slice(0, limit) });
  });

  // The webhook body is read raw so the signature can be checked over the exact bytes.
  app.post('/webhooks/:productKey', express.raw({ type: '*/*', limit: '256kb' }), (req, res) => {
    const key = String(req.params.productKey);
    const state = products.get(key);
    if (!state) {
      res.status(404).json({ error: `Unknown product "${key}"` });
      return;
    }
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!verifyWebhookSignature(state.webhookSecret, raw, req.get('x-edmo-signature'))) {
      record({
        at: new Date().toISOString(),
        product: key,
        source: 'webhook',
        message: 'rejected: bad signature',
      });
      res.status(401).json({ error: 'Bad signature' });
      return;
    }
    const body = JSON.parse(raw) as { event: string; data: Entitlement };
    if (body.event === 'entitlement.changed') applyEntitlement(key, state, body.data, 'webhook');
    else
      record({
        at: new Date().toISOString(),
        product: key,
        source: 'webhook',
        message: `event ${body.event}`,
      });
    res.status(202).json({ received: true });
  });

  // Intake: a connector hands a fetched transcript file over. Only metadata is kept.
  app.post(
    '/intake/:productKey/transcripts',
    express.raw({ type: '*/*', limit: '50mb' }),
    (req, res) => {
      const key = String(req.params.productKey);
      const state = products.get(key);
      if (!state) {
        res.status(404).json({ error: `Unknown product "${key}"` });
        return;
      }
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const signature = req.get('x-edmo-signature');
      if (
        signature &&
        !verifyWebhookSignature(state.webhookSecret, body.toString('latin1'), signature)
      ) {
        // The signature is over the raw bytes; compare using the same bytes.
        const expected = `sha256=${createHmac('sha256', state.webhookSecret).update(body).digest('hex')}`;
        if (expected !== signature) {
          record({
            at: new Date().toISOString(),
            product: key,
            source: 'intake',
            message: 'rejected transcript: bad signature',
          });
          res.status(401).json({ error: 'Bad signature' });
          return;
        }
      }
      const filename = decodeURIComponent(req.get('x-edmo-filename') ?? 'unknown');
      const entry: StubTranscript = {
        filename,
        institutionId: req.get('x-edmo-institution') ?? '',
        bytes: body.length,
        sha256: createHash('sha256').update(body).digest('hex'),
        receivedAt: new Date().toISOString(),
      };
      state.transcripts.unshift(entry);
      if (state.transcripts.length > 200) state.transcripts.length = 200;
      record({
        at: entry.receivedAt,
        product: key,
        source: 'intake',
        message: `received transcript ${filename} (${entry.bytes} bytes)`,
      });
      res.status(202).json({ received: true, sha256: entry.sha256 });
    },
  );

  // Provisioning: the console creates and updates standalone product users here.
  const rawJson = express.raw({ type: '*/*', limit: '64kb' });
  const verified = (
    req: express.Request,
    res: express.Response,
  ): { state: ProductState; body: Record<string, unknown> } | null => {
    const key = String(req.params.productKey);
    const state = products.get(key);
    if (!state) {
      res.status(404).json({ error: `Unknown product "${key}"` });
      return null;
    }
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!verifyWebhookSignature(state.webhookSecret, raw, req.get('x-edmo-signature'))) {
      record({
        at: new Date().toISOString(),
        product: key,
        source: 'provisioning',
        message: 'rejected: bad signature',
      });
      res.status(401).json({ error: 'Bad signature' });
      return null;
    }
    return { state, body: JSON.parse(raw) as Record<string, unknown> };
  };

  app.post('/provisioning/:productKey/users', rawJson, (req, res) => {
    const v = verified(req, res);
    if (!v) return;
    const key = String(req.params.productKey);
    const id = `${key}-u-${(v.state.users.size + 1).toString().padStart(4, '0')}`;
    const user: StubProductUser = {
      id,
      consoleUserId: String(v.body.consoleUserId ?? ''),
      institutionId: String(v.body.institutionId ?? ''),
      email: String(v.body.email ?? ''),
      name: String(v.body.name ?? ''),
      roles: Array.isArray(v.body.roles) ? v.body.roles.map(String) : [],
      status: String(v.body.status ?? 'active'),
      updatedAt: new Date().toISOString(),
    };
    v.state.users.set(id, user);
    record({
      at: user.updatedAt,
      product: key,
      source: 'provisioning',
      message: `created user ${user.email} (${user.roles.join(', ')}) as ${id}`,
    });
    res.status(201).json({ id });
  });

  app.patch('/provisioning/:productKey/users/:id', rawJson, (req, res) => {
    const v = verified(req, res);
    if (!v) return;
    const key = String(req.params.productKey);
    const id = String(req.params.id);
    const user = v.state.users.get(id);
    if (!user) {
      res.status(404).json({ error: `Unknown user ${id}` });
      return;
    }
    const before = `${user.name} (${user.roles.join(', ')}) ${user.status}`;
    if (typeof v.body.name === 'string') user.name = v.body.name;
    if (Array.isArray(v.body.roles)) user.roles = v.body.roles.map(String);
    if (typeof v.body.status === 'string') user.status = v.body.status;
    user.updatedAt = new Date().toISOString();
    record({
      at: user.updatedAt,
      product: key,
      source: 'provisioning',
      message: `updated user ${user.email}: ${before} → ${user.name} (${user.roles.join(', ')}) ${user.status}`,
    });
    res.json({ id });
  });

  return app;
}

async function main(): Promise<void> {
  loadKeys();
  const app = createStubApp();
  app.listen(env.STUB_PORT, () => {
    logger.info(`[stub] Stub product service on http://localhost:${env.STUB_PORT}`);
  });
  await pollOnce();
  setInterval(() => void pollOnce(), env.STUB_POLL_MS);
  if (env.STUB_USAGE_MS > 0) setInterval(() => void emitUsage(), env.STUB_USAGE_MS);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  main().catch((err: unknown) => {
    logger.fatal({ err }, '[stub] failed to start');
    process.exit(1);
  });
}
