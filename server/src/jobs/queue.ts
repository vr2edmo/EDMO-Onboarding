import type { Agenda } from 'agenda';
import { createAgenda, JOB_NAMES, type ExtractJobData, type IngestJobData } from './agenda.js';

/**
 * Enqueue-only access to the job queue for the API process. The worker process runs jobs;
 * this instance is never started, it just writes job documents.
 */
let queue: Agenda | null = null;

function getQueue(): Agenda {
  queue ??= createAgenda();
  return queue;
}

export async function enqueueIngest(data: IngestJobData): Promise<void> {
  await getQueue().now(JOB_NAMES.ingest, data);
}

export async function enqueueExtract(data: ExtractJobData): Promise<void> {
  await getQueue().now(JOB_NAMES.extract, data);
}

/** Removes queued (not yet running) ingest entries for a source. Returns how many. */
export async function dequeueIngest(sourceId: string): Promise<number> {
  return getQueue().cancel({ name: JOB_NAMES.ingest, data: { sourceId } });
}

export async function dequeueExtract(sourceId: string): Promise<number> {
  return getQueue().cancel({ name: JOB_NAMES.extract, data: { sourceId } });
}

/** Removes every queued entry for a source, of either kind. */
export async function dequeueAll(sourceId: string): Promise<number> {
  return (await dequeueIngest(sourceId)) + (await dequeueExtract(sourceId));
}
