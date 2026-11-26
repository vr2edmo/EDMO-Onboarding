import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
    // Each test file gets its own in-memory MongoDB; keep files sequential to bound memory.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      JWT_SECRET: 'vitest-only-secret-do-not-use-anywhere-else',
      STORAGE_DIR: path.join(os.tmpdir(), 'tce-test-storage'),
      // Pipeline sizes the tests assert on; the developer's .env tuning must not leak in.
      CHUNK_PAGES: '10',
      CLASSIFY_BATCH_PAGES: '6',
      EXTRACT_CONCURRENCY: '4',
      CLASSIFY_CONCURRENCY: '1',
      MAX_JOB_COST_USD: '10',
      // No mail server and no stub timers in tests; the alert test wires its own SMTP server.
      MAIL_TRANSPORT: 'log',
      STUB_USAGE_MS: '0',
    },
  },
});
