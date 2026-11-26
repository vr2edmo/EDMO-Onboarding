// Creates .env from .env.example on first run and fills in a random JWT secret.
// Safe to run repeatedly: an existing .env is never modified.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(root, '.env');
const examplePath = resolve(root, '.env.example');

if (existsSync(envPath)) {
  process.exit(0);
}

const example = readFileSync(examplePath, 'utf8');
const secret = randomBytes(32).toString('hex');
const secretsKey = randomBytes(32).toString('hex');
const contents = example
  .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret}`)
  .replace(/^SECRETS_KEY=.*$/m, `SECRETS_KEY=${secretsKey}`);
writeFileSync(envPath, contents);
console.log(
  `Created .env from .env.example (JWT_SECRET and SECRETS_KEY generated). Edit it to add your OpenAI key.`,
);
