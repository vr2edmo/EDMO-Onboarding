import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repository root: this file lives at server/src/config (dev) or server/dist/config (build). */
export const REPO_ROOT = path.resolve(here, '../../..');

// Values already in process.env win over .env, so tests and deployments can override.
dotenv.config({ path: path.join(REPO_ROOT, '.env'), quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/tce_onboarding'),
  CLIENT_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters (openssl rand -hex 32)')
    .refine((s) => !s.startsWith('replace-with'), 'JWT_SECRET still has the placeholder value'),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(168),
  /** AES-256-GCM key for credentials at rest, 64 hex characters; see .env.example. */
  SECRETS_KEY: z.string().default(''),
  /** Login rate limiting: failed attempts allowed per email and per address in the window. */
  LOGIN_MAX_FAILURES: z.coerce.number().int().positive().default(5),
  LOGIN_MAX_FAILURES_PER_IP: z.coerce.number().int().positive().default(30),
  LOGIN_WINDOW_MINUTES: z.coerce.number().positive().default(15),
  /** Outbound webhooks (entitlement changes, CRM forwarding): per-request timeout. */
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  /** The stub product service: where it listens and how often it polls entitlements. */
  STUB_PRODUCT_URL: z.string().default('http://localhost:4100'),
  STUB_PORT: z.coerce.number().int().positive().default(4100),
  STUB_POLL_MS: z.coerce.number().int().positive().default(15_000),
  /** Where the stub reaches the console API. */
  CONSOLE_API_URL: z.string().default('http://localhost:4000'),
  /** How often the stub emits usage events for active entitlements; 0 disables. */
  STUB_USAGE_MS: z.coerce.number().int().nonnegative().default(60_000),
  /** How long a delegate's set-password link works. */
  INVITE_TTL_HOURS: z.coerce.number().positive().default(72),
  /** Where links in emails point. */
  CONSOLE_URL: z.string().default('http://localhost:5173'),
  /** Email: "smtp" sends to SMTP_HOST (Mailpit in development); "log" only logs. */
  MAIL_TRANSPORT: z.enum(['smtp', 'log']).default('smtp'),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: z.stringbool().default(false),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  MAIL_FROM: z.string().default('EDMO Admin Console <console@edmo.local>'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  STORAGE_DIR: z.string().min(1).default('storage'),

  // Any OpenAI-compatible endpoint: OpenAI, Ollama, Groq, vLLM. See .env.example.
  LLM_BASE_URL: z.url().default('http://localhost:11434/v1'),
  LLM_API_KEY: z.string().default(''),
  LLM_MODEL_CLASSIFY: z.string().default(''),
  LLM_MODEL_EXTRACT: z.string().default(''),
  /** Whether the configured models accept image input (needed for scanned pages). */
  LLM_IMAGE_INPUT: z.stringbool().default(true),
  /** Sent as `reasoning_effort`; "none" keeps Qwen/gpt-6 from thinking. Empty = not sent. */
  LLM_REASONING_EFFORT: z.enum(['', 'none', 'minimal', 'low', 'medium', 'high']).default('none'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),
  /** USD per 1M tokens; 0 for local models. Used for the estimate and the running cost. */
  LLM_PRICE_CLASSIFY_INPUT: z.coerce.number().nonnegative().default(0),
  LLM_PRICE_CLASSIFY_OUTPUT: z.coerce.number().nonnegative().default(0),
  LLM_PRICE_EXTRACT_INPUT: z.coerce.number().nonnegative().default(0),
  LLM_PRICE_EXTRACT_OUTPUT: z.coerce.number().nonnegative().default(0),
  /** Rough wall-clock estimate shown before a run starts. */
  LLM_EST_SECONDS_PER_PAGE: z.coerce.number().positive().default(1.5),
  CLASSIFY_BATCH_PAGES: z.coerce.number().int().min(1).max(20).default(6),
  /** Classification batches in flight at once. 1 labels the pages in order. */
  CLASSIFY_CONCURRENCY: z.coerce.number().int().positive().default(1),
  CHUNK_PAGES: z.coerce.number().int().min(1).max(20).default(10),
  MAX_JOB_COST_USD: z.coerce.number().nonnegative().default(10),
  EXTRACT_CONCURRENCY: z.coerce.number().int().positive().default(4),

  /** Crawler: minimum ms between requests to one host, per-page timeout, and the UA string. */
  CRAWL_DELAY_MS: z.coerce.number().int().nonnegative().default(1000),
  CRAWL_PAGE_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  CRAWL_USER_AGENT: z.string().default('TCE-Catalog-Onboarding/0.1 (+https://goedmo.com)'),

  SEED_SUPER_ADMIN_EMAIL: z.string().default('superadmin@example.com'),
  SEED_SUPER_ADMIN_PASSWORD: z.string().default(''),
  SEED_SUPER_ADMIN_NAME: z.string().default('EDMO Super Admin'),
  SEED_INSTITUTION_NAME: z.string().default('Demo State University'),
  SEED_INSTITUTION_CATALOG_YEAR: z.string().default('2026-2027'),
  SEED_INSTITUTION_TERM_SYSTEM: z.enum(['semester', 'quarter', 'other']).default('semester'),
  SEED_INSTITUTION_STATE: z.string().default(''),
  SEED_ADMIN_EMAIL: z.string().default('registrar@example.edu'),
  SEED_ADMIN_PASSWORD: z.string().default(''),
  SEED_ADMIN_NAME: z.string().default('Demo Registrar'),
  SEED_STAFF_EMAIL: z.string().default('csm@example.com'),
  SEED_STAFF_PASSWORD: z.string().default(''),
  SEED_STAFF_NAME: z.string().default('EDMO Admin'),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    // Deliberately console.error: the logger depends on env.
    console.error(
      `Invalid environment. Fix these in .env (see .env.example):\n${lines.join('\n')}`,
    );
    process.exit(1);
  }
  return result.data;
}

export const env: Env = loadEnv();
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

/** Absolute path of the upload/storage directory. */
export const STORAGE_ROOT = path.isAbsolute(env.STORAGE_DIR)
  ? env.STORAGE_DIR
  : path.join(REPO_ROOT, env.STORAGE_DIR);
