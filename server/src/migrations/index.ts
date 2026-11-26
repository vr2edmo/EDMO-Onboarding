import mongoose from 'mongoose';
import { consoleRoles } from './0001_console_roles.js';
import type { Migration } from './types.js';

/** Every migration, in the order they apply. Add new ones at the end. */
export const MIGRATIONS: Migration[] = [consoleRoles];

export interface MigrationRunResult {
  applied: string[];
  skipped: string[];
}

/**
 * Applies every migration not yet recorded in the `migrations` collection. With `dryRun`,
 * runs each pending migration's counting step and records nothing.
 */
export async function runMigrations(options: {
  dryRun?: boolean;
  log?: (message: string) => void;
  migrations?: Migration[];
}): Promise<MigrationRunResult> {
  const dryRun = options.dryRun ?? false;
  const log = options.log ?? (() => {});
  const migrations = options.migrations ?? MIGRATIONS;
  const db = mongoose.connection.db;
  if (!db) throw new Error('Not connected to MongoDB');
  const applied = db.collection<{ _id: string; appliedAt: Date }>('migrations');
  const done = new Set(
    (await applied.find({}, { projection: { _id: 1 } }).toArray()).map((d) => d._id),
  );

  const result: MigrationRunResult = { applied: [], skipped: [] };
  for (const m of migrations) {
    if (done.has(m.id)) {
      result.skipped.push(m.id);
      continue;
    }
    log(`${dryRun ? 'Would apply' : 'Applying'} ${m.id}: ${m.description}`);
    await m.up({ db, dryRun, log: (msg) => log(`  ${msg}`) });
    if (!dryRun) await applied.insertOne({ _id: m.id, appliedAt: new Date() });
    result.applied.push(m.id);
  }
  return result;
}
