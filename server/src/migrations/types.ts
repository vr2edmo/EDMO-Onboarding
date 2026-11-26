import type { Db } from 'mongodb';

export interface MigrationContext {
  db: Db;
  dryRun: boolean;
  log: (message: string) => void;
}

/**
 * A one-off change to existing data. Migrations are applied in id order and recorded in the
 * `migrations` collection, so `npm run migrate` is safe to run on every deploy. Each must be
 * idempotent anyway: a dry run only counts, and a re-run finds nothing left to change.
 */
export interface Migration {
  id: string;
  description: string;
  up(ctx: MigrationContext): Promise<void>;
}
