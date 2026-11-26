import { Agenda } from 'agenda';
import { MongoBackend } from '@agendajs/mongo-backend';
import mongoose from 'mongoose';
import { logger } from '../lib/logger.js';
import { runIngestJob } from './ingestJob.js';
import { runExtractJob } from '../pipeline/runExtract.js';
import { runDueConnectors } from '../services/connectors.js';
import { notifyStuckSteps } from '../services/onboarding.js';

/** Agenda's own collection. Separate from `jobs`, which holds pipeline runs with progress. */
export const AGENDA_COLLECTION = 'agendaJobs';

/**
 * Creates the Mongo-backed job queue on the existing Mongoose connection. Jobs persist in
 * MongoDB, so a worker restart picks up where it left off. Call connectDb() first. The API
 * process creates one too, only to enqueue; it never calls start().
 */
export function createAgenda(): Agenda {
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('createAgenda() called before the database connection was established');
  }
  const agenda = new Agenda({
    backend: new MongoBackend({ mongo: db, collection: AGENDA_COLLECTION }),
    processEvery: '5 seconds',
    defaultLockLifetime: 10 * 60 * 1000,
  });
  agenda.on('error', (err: Error) => {
    logger.error({ err }, 'Agenda error');
  });
  agenda.on('fail', (err: Error, job) => {
    logger.error({ err, job: job.attrs.name, jobId: job.attrs._id }, 'Job failed');
  });
  return agenda;
}

/** Job names. Each pipeline stage registers its own in defineJobs(). */
export const JOB_NAMES = {
  heartbeat: 'system.heartbeat',
  connectorSchedule: 'connector.schedule',
  onboardingStuck: 'onboarding.stuck',
  ingest: 'source.ingest',
  extract: 'source.extract',
} as const;

export interface IngestJobData {
  sourceId: string;
  jobId: string;
}

export interface ExtractJobData {
  sourceId: string;
  jobId: string;
  /** Only these chunks (a retry of failed chunks). */
  chunkIds?: string[];
}

/** Registers job handlers. Extraction jobs (classify → merge) are added in Phase 2. */
export function defineJobs(agenda: Agenda): void {
  agenda.define(JOB_NAMES.heartbeat, async () => {
    logger.debug('Worker heartbeat');
  });

  // Once a day: tell the assigned EDMO Admins about checklist steps that have gone quiet.
  agenda.define(JOB_NAMES.onboardingStuck, async () => {
    const sent = await notifyStuckSteps();
    if (sent > 0) logger.info({ sent }, 'Stuck-step reminders sent');
  });

  // Scheduled connector runs: every few minutes, run whatever is due.
  agenda.define(JOB_NAMES.connectorSchedule, async () => {
    const ran = await runDueConnectors();
    if (ran > 0) logger.info({ ran }, 'Scheduled connector runs finished');
  });

  // CPU-bound (pdf.js in-process): one source at a time. The handler touches the job every
  // few seconds, so the lock outlives any single page but a dead worker frees it in 15 min.
  agenda.define<IngestJobData>(
    JOB_NAMES.ingest,
    async (job) => {
      await runIngestJob(job.attrs.data, () => job.touch());
    },
    { concurrency: 1, lockLifetime: 15 * 60 * 1000 },
  );

  // Model-bound; parallelism happens inside the run (EXTRACT_CONCURRENCY). The lock is long
  // because a local model can take minutes per chunk; keepAlive touches it after each call.
  agenda.define<ExtractJobData>(
    JOB_NAMES.extract,
    async (job) => {
      const { jobId, chunkIds } = job.attrs.data;
      logger.info({ job: JOB_NAMES.extract, jobId, chunkIds }, 'Extraction started');
      // One model call can outlast the lock on a slow local model, so touch on a timer too.
      const heartbeat = setInterval(() => void job.touch().catch(() => undefined), 30_000);
      try {
        const status = await runExtractJob(jobId, { keepAlive: () => job.touch(), chunkIds });
        logger.info({ job: JOB_NAMES.extract, jobId, status }, 'Extraction job finished');
      } finally {
        clearInterval(heartbeat);
      }
    },
    { concurrency: 1, lockLifetime: 60 * 60 * 1000 },
  );
}
