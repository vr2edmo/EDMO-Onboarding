import type { PageLabel } from '@tce/shared';
import { Job } from '../models/Job.js';
import { Page } from '../models/Page.js';
import { storage } from '../storage/StorageService.js';
import fsp from 'node:fs/promises';
import type { ClassifiedPage } from './chunk.js';
import {
  CancelledError,
  BudgetExceededError,
  pushJobError,
  recordUsage,
  runPool,
  throwIfCancelled,
  type RunContext,
} from './context.js';

export interface ClassifyOptions {
  from: number;
  to: number;
  batchPages: number;
  /** Batches in flight at once. 1 labels the pages in order, which closes runs earliest. */
  concurrency?: number;
  /** The error that already stopped the rest of the run (cancel, budget), if any. */
  stopped?: () => Error | null;
  /** Called after every batch lands, with the label state of every page in range. */
  onProgress?: (pages: ClassifiedPage[]) => Promise<void>;
}

interface PageRow {
  pageNumber: number;
  text: string;
  charCount: number;
  isScanned: boolean;
  imageKey: string | null;
  labels: PageLabel[];
}

/**
 * Labels every page in range that has no labels yet (so a resumed job continues). Text pages
 * go in batches; scanned pages go one per call as images, or are skipped when the model has
 * no image input. Counts on the job update after every batch, and `onProgress` sees the
 * labels of every page so far, so chunks can be planned before the last page is done. Returns
 * the final label state; pages whose batch failed stay unlabelled.
 */
export async function classifyStage(
  ctx: RunContext,
  opts: ClassifyOptions,
): Promise<ClassifiedPage[]> {
  const rows = (await Page.find(
    { sourceId: ctx.sourceId, pageNumber: { $gte: opts.from, $lte: opts.to } },
    { pageNumber: 1, text: 1, charCount: 1, isScanned: 1, imageKey: 1, labels: 1 },
  )
    .sort({ pageNumber: 1 })
    .lean()) as unknown as PageRow[];

  const pending = rows.filter((r) => r.labels.length === 0);
  const done = rows.length - pending.length;
  await Job.updateOne(
    { _id: ctx.jobId },
    { $set: { 'counts.pagesClassified': done, 'counts.pagesByLabel': countLabels(rows) } },
  );

  // The label state in memory: null until a page's labels are known.
  const state: ClassifiedPage[] = rows.map((r) => ({
    pageNumber: r.pageNumber,
    labels: r.labels.length > 0 ? r.labels : null,
    isScanned: r.isScanned,
    hasImage: Boolean(r.imageKey),
  }));
  const stateByPage = new Map(state.map((p) => [p.pageNumber, p]));
  const label = async (pageNumber: number, labels: PageLabel[]) => {
    const unique = await setLabels(ctx, pageNumber, labels);
    const entry = stateByPage.get(pageNumber);
    if (entry) entry.labels = unique;
  };

  // Blank pages need no model call.
  const blank = pending.filter((r) => !r.isScanned && r.charCount === 0);
  for (const r of blank) await label(r.pageNumber, ['irrelevant']);

  const text = pending.filter((r) => !r.isScanned && r.charCount > 0);
  const scanned = pending.filter((r) => r.isScanned);
  const skipped = scanned.filter((r) => !r.imageKey || !ctx.provider.supportsImages);
  if (skipped.length > 0) {
    await pushJobError(
      ctx,
      `${skipped.length} scanned page(s) not classified: ${ctx.provider.supportsImages ? 'no rendered image' : 'the model has no image input'}`,
    );
    // They will never be labelled, so the runs beside them can close now.
    for (const r of skipped) stateByPage.get(r.pageNumber)!.labels = [];
  }

  const batches: PageRow[][] = [];
  for (let i = 0; i < text.length; i += opts.batchPages)
    batches.push(text.slice(i, i + opts.batchPages));
  for (const r of scanned) if (!skipped.includes(r)) batches.push([r]);

  const results = await runPool(batches, opts.concurrency ?? 1, async (batch, i) => {
    const stop = opts.stopped?.();
    if (stop) throw stop;
    await throwIfCancelled(ctx);
    const inputs = await Promise.all(
      batch.map(async (r) => ({
        pageNumber: r.pageNumber,
        text: r.isScanned ? null : r.text,
        imagePng: r.isScanned && r.imageKey ? await readImage(r.imageKey) : null,
      })),
    );
    const out = await ctx.provider.classifyPages(inputs, {
      purpose: 'classify',
      jobId: ctx.jobId.toString(),
      chunkId: `classify:${i}`,
    });
    for (const page of out.pages) {
      const labels = page.labels.length > 0 ? page.labels : (['irrelevant'] as PageLabel[]);
      await label(page.pageNumber, labels);
    }
    await recordUsage(ctx, out.usage);
    await opts.onProgress?.(state);
  });

  for (const r of results) {
    if (r.status !== 'rejected') continue;
    if (r.reason instanceof CancelledError || r.reason instanceof BudgetExceededError)
      throw r.reason;
    ctx.log.warn({ err: r.reason }, 'Classification batch failed');
    await pushJobError(ctx, `Classification batch failed: ${(r.reason as Error).message}`);
  }
  return state;
}

async function readImage(key: string): Promise<Buffer | null> {
  const abs = storage.localPath(key);
  if (!abs) return null;
  try {
    return await fsp.readFile(abs);
  } catch {
    return null;
  }
}

async function setLabels(
  ctx: RunContext,
  pageNumber: number,
  labels: PageLabel[],
): Promise<PageLabel[]> {
  const unique = [...new Set(labels)];
  await Page.updateOne({ sourceId: ctx.sourceId, pageNumber }, { $set: { labels: unique } });
  const inc: Record<string, number> = { 'counts.pagesClassified': 1 };
  for (const l of unique) inc[`counts.pagesByLabel.${l}`] = 1;
  await Job.updateOne({ _id: ctx.jobId }, { $inc: inc });
  return unique;
}

function countLabels(rows: PageRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of rows) for (const l of r.labels) counts[l] = (counts[l] ?? 0) + 1;
  return counts;
}
