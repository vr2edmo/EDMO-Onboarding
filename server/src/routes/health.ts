import { Router } from 'express';
import mongoose from 'mongoose';
import type { HealthResponse } from '@tce/shared';
import { dbState } from '../config/db.js';
import { AGENDA_COLLECTION, JOB_NAMES } from '../jobs/agenda.js';

export const healthRouter = Router();

/** The worker's heartbeat job runs every minute; after this long without one it is "stale". */
const WORKER_STALE_MS = 3 * 60 * 1000;

interface HeartbeatDoc {
  lastFinishedAt?: Date | null;
  lastRunAt?: Date | null;
}

/** When the worker last completed its heartbeat, read from Agenda's own collection. */
async function workerLastSeen(): Promise<Date | null> {
  const db = mongoose.connection.db;
  if (!db || dbState() !== 'connected') return null;
  try {
    const doc = await db
      .collection<HeartbeatDoc>(AGENDA_COLLECTION)
      .findOne({ name: JOB_NAMES.heartbeat }, { projection: { lastFinishedAt: 1, lastRunAt: 1 } });
    return doc?.lastFinishedAt ?? doc?.lastRunAt ?? null;
  } catch {
    return null;
  }
}

healthRouter.get('/', async (_req, res) => {
  const lastSeen = await workerLastSeen();
  const worker: HealthResponse['worker'] = !lastSeen
    ? 'unknown'
    : Date.now() - lastSeen.getTime() < WORKER_STALE_MS
      ? 'running'
      : 'stale';
  // `ok` follows the database only: a worker restart must not take the API out of rotation.
  const body: HealthResponse = {
    ok: dbState() === 'connected',
    db: dbState(),
    worker,
    workerLastSeenAt: lastSeen ? lastSeen.toISOString() : null,
    uptimeSeconds: Math.round(process.uptime()),
    version: process.env.npm_package_version ?? '0.1.0',
  };
  res.status(body.ok ? 200 : 503).json(body);
});
