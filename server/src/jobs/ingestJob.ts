import { logger } from '../lib/logger.js';
import { ingestSource } from '../pipeline/ingest/ingestSource.js';
import type { IngestJobData } from './agenda.js';

/** Agenda handler body for `source.ingest`. Outcomes are recorded on the job document. */
export async function runIngestJob(
  data: IngestJobData,
  keepAlive: () => Promise<void>,
): Promise<void> {
  const log = logger.child({ job: 'source.ingest', ...data });
  const started = Date.now();
  log.info('Ingest started');
  const outcome = await ingestSource(data.sourceId, data.jobId, { keepAlive });
  log.info({ outcome, ms: Date.now() - started }, 'Ingest finished');
}
