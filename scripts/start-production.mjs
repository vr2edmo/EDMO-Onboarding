#!/usr/bin/env node
/**
 * Runs the production processes in one container, so a single small host can serve the demo:
 *   api     server/dist/index.js        REST API, SSE, and the built client (client/dist)
 *   worker  server/dist/worker.js       Agenda job runner (ingestion, extraction, connectors)
 *   stub    server/dist/stub-product/index.js  plays EDMO's products (optional)
 *
 * PROCESSES selects which to run: "api,worker,stub" (default "api,worker"), so the same image
 * can later be split into one service per process. PORT (set by most hosts) becomes API_PORT.
 * If any child exits, the others are stopped and this process exits with the same code, so the
 * host restarts the container; the worker re-queues interrupted jobs when it comes back.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wanted = (process.env.PROCESSES ?? 'api,worker')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const entries = {
  api: 'server/dist/index.js',
  worker: 'server/dist/worker.js',
  stub: 'server/dist/stub-product/index.js',
};

const env = { ...process.env };
// Hosts tell the app where to listen through PORT; the API reads API_PORT.
if (env.PORT) env.API_PORT = env.PORT;
if (!env.STUB_PRODUCT_URL) env.STUB_PRODUCT_URL = `http://127.0.0.1:${env.STUB_PORT ?? 4100}`;
if (!env.CONSOLE_API_URL) env.CONSOLE_API_URL = `http://127.0.0.1:${env.API_PORT ?? 4000}`;

const children = new Map();
let shuttingDown = false;

function stopAll(signal = 'SIGTERM') {
  shuttingDown = true;
  for (const child of children.values()) child.kill(signal);
}

for (const name of wanted) {
  const entry = entries[name];
  if (!entry) {
    console.error(
      `[start] unknown process "${name}" (choose from ${Object.keys(entries).join(', ')})`,
    );
    process.exit(2);
  }
  const child = spawn(process.execPath, [path.join(root, entry)], { env, stdio: 'inherit' });
  children.set(name, child);
  console.log(`[start] ${name} -> ${entry} (pid ${child.pid})`);
  child.on('exit', (code, sig) => {
    children.delete(name);
    console.error(`[start] ${name} exited (${sig ?? `code ${code}`})`);
    if (!shuttingDown) {
      stopAll();
      // Give the siblings a moment to close their connections, then exit non-zero.
      setTimeout(() => process.exit(code ?? 1), 3000).unref();
    } else if (children.size === 0) {
      process.exit(code ?? 0);
    }
  });
}

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`[start] ${sig} received, stopping ${[...children.keys()].join(', ')}`);
    stopAll(sig);
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
