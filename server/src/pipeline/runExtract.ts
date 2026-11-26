import type { Bucket, JobChunk, JobStatus, PageLabel } from '@tce/shared';
import { BUCKET_FOR_LABEL } from '@tce/shared';
import { env } from '../config/env.js';
import { getLLMProvider } from '../llm/index.js';
import { logger } from '../lib/logger.js';
import { Job } from '../models/Job.js';
import { Source } from '../models/Source.js';
import { closedChunks, type ClassifiedPage } from './chunk.js';
import { classifyStage } from './classify.js';
import {
  BudgetExceededError,
  CancelledError,
  WorkQueue,
  drainQueue,
  pushJobError,
  throwIfCancelled,
  type RunContext,
} from './context.js';
import { pageRangeOf } from './estimate.js';
import { extractCourseChunk } from './extract/courses.js';
import { BUCKET_CONFIGS, type BucketConfig, type ConfiguredBucket } from './extract/buckets.js';
import { runBucketChunk } from './extract/runBucketChunk.js';

/**
 * Buckets in priority order among the chunks waiting to run. Courses first: they are what
 * the audience waits for. A preference, not a phase: a program chunk whose pages are
 * classified runs before a course chunk whose pages are not.
 */
const BUCKET_ORDER: Bucket[] = [
  'course',
  'program',
  'transfer_policy',
  'credit_by_exam',
  'equivalency',
];

const LABEL_FOR_BUCKET = new Map<Bucket, PageLabel>(
  (Object.entries(BUCKET_FOR_LABEL) as [PageLabel, Bucket][]).map(([label, bucket]) => [
    bucket,
    label,
  ]),
);

/** Earlier buckets first, then lower pages first. */
function byPriority(a: JobChunk, b: JobChunk): number {
  return BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket) || a.from - b.from;
}

interface PageRange {
  from: number;
  to: number;
}

export interface RunExtractOptions {
  keepAlive?: () => Promise<void>;
  /** Only these chunk ids (a retry); classification is skipped. */
  chunkIds?: string[];
}

/**
 * The extraction run for one source. Pages are classified in order and, as soon as a run of
 * same-label pages is closed on both sides, its chunks are appended to the job and queued, so
 * extraction (verify and merge inline, `EXTRACT_CONCURRENCY` chunks at a time) overlaps
 * classification and the first records reach Review long before the last page is labelled.
 * Progress, tokens and cost land on the job document after every call. Stops at the budget
 * cap, on cancel, or when chunks run out.
 */
export async function runExtractJob(
  jobId: string,
  opts: RunExtractOptions = {},
): Promise<JobStatus> {
  const job = await Job.findById(jobId);
  if (!job || job.kind !== 'extract') {
    logger.warn({ jobId }, 'Extract job missing');
    return 'failed';
  }
  const source = await Source.findById(job.sourceId);
  const log = logger.child({ jobId, sourceId: job.sourceId.toString() });
  const finish = async (status: JobStatus, error?: string) => {
    await Job.updateOne(
      { _id: job._id },
      {
        $set: { status, finishedAt: new Date() },
        ...(error ? { $push: { errorLog: { at: new Date(), message: error } } } : {}),
      },
    );
    log.info({ status, error }, 'Extraction finished');
    return status;
  };
  if (!source || source.status !== 'ready') return finish('failed', 'Source is not ready');

  const ctx: RunContext = {
    jobId: job._id,
    sourceId: job.sourceId,
    institutionId: job.institutionId,
    provider: getLLMProvider(),
    budgetUsd: job.budgetUsd ?? env.MAX_JOB_COST_USD,
    concurrency: env.EXTRACT_CONCURRENCY,
    log,
    keepAlive: opts.keepAlive ?? (async () => undefined),
  };
  const range = pageRangeOf(source);
  await Job.updateOne(
    { _id: job._id },
    {
      $set: {
        status: 'running',
        startedAt: job.startedAt ?? new Date(),
        'counts.pagesTotal': range.to - range.from + 1,
      },
    },
  );

  try {
    const queue = new WorkQueue<JobChunk>(byPriority);
    let stop: Error | null = null;
    // The chunk workers start now and take chunks as they are queued. The queue is closed once
    // every chunk is known, and the workers return once it is empty.
    const extraction = drainQueue(queue, ctx.concurrency, async (chunk) => {
      if (stop) return;
      try {
        await throwIfCancelled(ctx);
        await setChunk(ctx, chunk.id, { status: 'running' });
        const started = Date.now();
        const outcome = await runChunk(ctx, chunk);
        await setChunk(ctx, chunk.id, {
          status: 'done',
          records: outcome.created + outcome.updated,
          ms: Date.now() - started,
          error: null,
        });
        await Job.updateOne(
          { _id: job._id },
          {
            $inc: {
              'counts.chunksDone': 1,
              [`counts.recordsByBucket.${chunk.bucket}`]: outcome.created,
            },
          },
        );
        for (const reason of outcome.dropped)
          await pushJobError(ctx, reason, { chunkId: chunk.id });
      } catch (err) {
        if (err instanceof CancelledError || err instanceof BudgetExceededError) {
          stop = err;
          await setChunk(ctx, chunk.id, { status: 'pending' });
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        log.warn({ err, chunkId: chunk.id }, 'Chunk failed');
        await setChunk(ctx, chunk.id, { status: 'failed', error: message });
        await Job.updateOne({ _id: job._id }, { $inc: { 'counts.chunksFailed': 1 } });
        await pushJobError(ctx, `Chunk ${chunk.id} failed: ${message}`, { chunkId: chunk.id });
      }
    });

    const existing = job.chunks.map(plainChunk);
    let planningError: unknown = null;
    try {
      if (opts.chunkIds?.length) await queueRetry(ctx, existing, opts.chunkIds, queue);
      else await classifyAndPlan(ctx, existing, range, queue, () => stop);
    } catch (err) {
      // Nothing more will be queued; the workers finish the chunk in hand and stop.
      planningError = err;
      stop ??= err instanceof Error ? err : new Error(String(err));
    } finally {
      queue.close();
    }
    await extraction;
    if (planningError) throw planningError;
    if (stop) throw stop;
    return finish('succeeded');
  } catch (err) {
    if (err instanceof CancelledError) return finish('cancelled');
    if (err instanceof BudgetExceededError) {
      await Job.updateOne(
        { _id: job._id },
        { $set: { 'chunks.$[c].status': 'skipped', 'chunks.$[c].error': 'Budget exceeded' } },
        { arrayFilters: [{ 'c.status': 'pending' }] },
      );
      return finish('failed', err.message);
    }
    log.error({ err }, 'Extraction run failed');
    return finish('failed', err instanceof Error ? err.message : String(err));
  }
}

/**
 * A retry of named chunks; classification is kept. Ones that finished since (an earlier
 * attempt of the same retry that the queue re-ran) are kept too, so their model calls are not
 * paid twice.
 */
async function queueRetry(
  ctx: RunContext,
  existing: JobChunk[],
  chunkIds: string[],
  queue: WorkQueue<JobChunk>,
): Promise<void> {
  const wanted = new Set(chunkIds);
  const chunks = existing
    .filter((c) => wanted.has(c.id) && c.status !== 'done')
    .map((c) => ({ ...c, status: 'pending' as const, error: null }));
  await Job.updateOne(
    { _id: ctx.jobId },
    { $set: { 'chunks.$[c].status': 'pending', 'chunks.$[c].error': null, stage: 'extract' } },
    { arrayFilters: [{ 'c.id': { $in: chunks.map((c) => c.id) } }] },
  );
  queue.push(...chunks);
}

/**
 * Classifies the pages still unlabelled and, after every batch, appends chunks for the runs
 * of same-label pages that are now closed on both sides, queueing them at once. Chunks already
 * on the job (a resumed run) are kept: pending ones are queued, finished ones never re-run.
 * The job is in the `classify` stage until the last page is labelled and the last chunks are
 * planned, even though chunks run throughout.
 */
async function classifyAndPlan(
  ctx: RunContext,
  existing: JobChunk[],
  range: PageRange,
  queue: WorkQueue<JobChunk>,
  stopped: () => Error | null,
): Promise<void> {
  const planned = new Set(existing.map((c) => c.id));
  queue.push(...existing.filter((c) => c.status === 'pending'));
  await Job.updateOne({ _id: ctx.jobId }, { $set: { stage: 'classify' } });

  const plan = async (pages: ClassifiedPage[]) => {
    const fresh = newChunks(ctx, pages, planned);
    if (fresh.length === 0) return;
    await Job.updateOne(
      { _id: ctx.jobId },
      { $push: { chunks: { $each: fresh } }, $inc: { 'counts.chunksTotal': fresh.length } },
    );
    queue.push(...fresh.filter((c) => c.status === 'pending'));
  };

  const pages = await classifyStage(ctx, {
    from: range.from,
    to: range.to,
    batchPages: env.CLASSIFY_BATCH_PAGES,
    concurrency: env.CLASSIFY_CONCURRENCY,
    stopped,
    onProgress: plan,
  });
  await throwIfCancelled(ctx);
  // Every page is settled now; one whose batch failed stays unlabelled and ends the runs
  // beside it, exactly as a plan of the finished classification would.
  await plan(pages.map((p) => ({ ...p, labels: p.labels ?? [] })));
  await Job.updateOne({ _id: ctx.jobId }, { $set: { stage: 'extract' } });
}

/**
 * Chunks for the closed runs that are not on the job yet, in bucket priority order. The ids
 * are deterministic (bucket and page span), so `planned` is all the memory this needs; it is
 * updated in place.
 */
function newChunks(ctx: RunContext, pages: ClassifiedPage[], planned: Set<string>): JobChunk[] {
  const fresh: JobChunk[] = [];
  for (const bucket of BUCKET_ORDER) {
    const label = LABEL_FOR_BUCKET.get(bucket);
    if (!label) continue;
    const chunks = closedChunks(pages, {
      bucket,
      label,
      chunkPages: env.CHUNK_PAGES,
      images: ctx.provider.supportsImages,
    });
    for (const chunk of chunks) {
      if (planned.has(chunk.id)) continue;
      planned.add(chunk.id);
      fresh.push(chunk);
    }
  }
  return fresh;
}

async function runChunk(ctx: RunContext, chunk: JobChunk) {
  if (chunk.bucket === 'course') return extractCourseChunk(ctx, chunk);
  const cfg = BUCKET_CONFIGS[chunk.bucket as ConfiguredBucket] as
    BucketConfig<unknown, unknown> | undefined;
  if (!cfg) throw new Error(`Bucket ${chunk.bucket} is not extracted yet`);
  return runBucketChunk(ctx, chunk, cfg);
}

/** Explicit key copies: spreading a Mongoose subdocument would leak its internals. */
function plainChunk(c: JobChunk): JobChunk {
  return {
    id: c.id,
    bucket: c.bucket,
    from: c.from,
    to: c.to,
    image: c.image,
    status: c.status,
    records: c.records,
    error: c.error ?? null,
    ms: c.ms ?? null,
  };
}

async function setChunk(ctx: RunContext, chunkId: string, patch: Partial<JobChunk>): Promise<void> {
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) set[`chunks.$[c].${k}`] = v;
  await Job.updateOne({ _id: ctx.jobId }, { $set: set }, { arrayFilters: [{ 'c.id': chunkId }] });
}
