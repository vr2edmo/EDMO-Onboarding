/**
 * A local SFTP server for development without Docker: serves ./sftp-data in memory on
 * SFTP_DEV_PORT (2222) with user "edmo" and password "edmo-sftp-dev", the same as the
 * docker-compose service. Files written by a connector (rule exports) stay in memory.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../config/env.js';
import { startSftpServer, type MemoryFs } from '../test/sftpServer.js';

const root = path.join(REPO_ROOT, 'sftp-data');
const port = Number(process.env.SFTP_DEV_PORT ?? 2222);

function loadDir(mem: MemoryFs, dir: string, prefix: string): void {
  mem.dirs.add(prefix || '/');
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) loadDir(mem, abs, rel);
    else if (entry.isFile() && entry.name !== 'README.md') mem.files.set(rel, fs.readFileSync(abs));
  }
}

async function main(): Promise<void> {
  const mem: MemoryFs = { files: new Map(), dirs: new Set(['/']) };
  if (fs.existsSync(root)) loadDir(mem, root, '');
  const server = await startSftpServer({
    username: 'edmo',
    password: 'edmo-sftp-dev',
    fs: mem,
    port,
  });
  console.log(`Dev SFTP server on sftp://edmo@localhost:${server.port} serving ${root}`);
  console.log(`  ${mem.files.size} file(s): ${[...mem.files.keys()].join(', ')}`);
  setInterval(() => {
    const line = server.log.splice(0, server.log.length).join(' | ');
    if (line) console.log(`  ${line}`);
  }, 1000);
}

main().catch((err: unknown) => {
  console.error('Dev SFTP server failed:', err);
  process.exit(1);
});
