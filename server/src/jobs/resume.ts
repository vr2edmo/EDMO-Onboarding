import type { Agenda } from 'agenda';
import { logger } from '../lib/logger.js';
import { Job } from '../models/Job.js';
import { ingestJobData } from '../pipeline/ingest/ingestSource.js';
import { JOB_NAMES } from './agenda.js';

/**
 * Re-queues ingest jobs that were queued or running when the worker last stopped. The
 * `jobs` collection is the source of truth; ingest itself skips pages already read, so a
 * resumed job continues rather than starting over.
 *
 * Order matters: queue entries are removed first, then re-created from `jobs`, so an upload
 * that lands in between is neither lost nor duplicated. Assumes a single worker process.
 */
export async function resumeInterruptedJobs(agenda: Agenda): Promise<number> {
  await agenda.cancel({ names: [JOB_NAMES.ingest, JOB_NAMES.extract] });
  const stale = await Job.find({ status: { $in: ['queued', 'running'] } });
  for (const job of stale) {
    const name = job.kind === 'extract' ? JOB_NAMES.extract : JOB_NAMES.ingest;
    await agenda.now(name, ingestJobData(job.sourceId, job._id));
    if (job.status === 'running') {
      await Job.updateOne(
        { _id: job._id },
        {
          $set: { status: 'queued', 'chunks.$[c].status': 'pending' },
        },
        { arrayFilters: [{ 'c.status': 'running' }] },
      ).catch(async () => Job.updateOne({ _id: job._id }, { $set: { status: 'queued' } }));
    }
    logger.info(
      { jobId: job._id, sourceId: job.sourceId, kind: job.kind, was: job.status },
      'Re-queued interrupted job',
    );
  }
  return stale.length;
}
