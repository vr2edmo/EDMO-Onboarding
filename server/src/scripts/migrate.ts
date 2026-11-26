/**
 * Applies pending data migrations: `npm run migrate`, or `npm run migrate -- --dry-run` to
 * see what would change without changing anything. Safe to re-run.
 */
import { connectDb, disconnectDb } from '../config/db.js';
import { runMigrations } from '../migrations/index.js';

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  await connectDb();
  const result = await runMigrations({ dryRun, log: (m) => console.log(m) });
  if (result.applied.length === 0) console.log('Nothing to migrate.');
  else if (dryRun) console.log(`Dry run: ${result.applied.length} migration(s) would apply.`);
  else console.log(`Applied ${result.applied.length} migration(s).`);
  if (result.skipped.length) console.log(`Already applied: ${result.skipped.join(', ')}`);
  await disconnectDb();
}

main().catch((err: unknown) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
