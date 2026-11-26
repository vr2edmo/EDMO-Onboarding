import type { Types } from 'mongoose';
import { logger } from '../../lib/logger.js';
import { Job } from '../../models/Job.js';
import { Page } from '../../models/Page.js';
import { Source } from '../../models/Source.js';
import { storage, storageKeys } from '../../storage/StorageService.js';
import { extractPage, openPdf, renderPageToPng } from './pdf.js';

export interface IngestHooks {
  /** Called every few seconds so the queue can extend its lock on the job. */
  keepAlive?: () => Promise<void>;
  /** Minimum ms between progress writes to the job document. */
  progressIntervalMs?: number;
}

export type IngestOutcome = 'succeeded' | 'cancelled' | 'failed';

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Reads every page of a PDF source into the `pages` collection: text with positions, and a
 * rendered PNG for scanned pages. Pages that already exist are skipped, so a job that was
 * interrupted (worker restart, cancel then retry) resumes where it stopped.
 */
export async function ingestSource(
  sourceId: string,
  jobId: string,
  hooks: IngestHooks = {},
): Promise<IngestOutcome> {
  const log = logger.child({ sourceId, jobId });
  const source = await Source.findById(sourceId);
  const job = await Job.findById(jobId);
  if (!source || !job) {
    log.warn('Ingest skipped: source or job no longer exists');
    return 'failed';
  }

  const fail = async (reason: string): Promise<IngestOutcome> => {
    log.error({ reason }, 'Ingest failed');
    await Job.updateOne(
      { _id: job._id },
      {
        $set: { status: 'failed', finishedAt: new Date() },
        $push: { errorLog: { at: new Date(), message: reason } },
      },
    );
    await Source.updateOne({ _id: source._id }, { $set: { status: 'failed', error: reason } });
    return 'failed';
  };

  if (source.type === 'url') {
    const { crawlSource } = await import('./crawl.js');
    return crawlSource(source, job, hooks);
  }
  if (source.type !== 'pdf' || !source.storageKey) return fail('Source has no PDF file');
  const filePath = storage.localPath(source.storageKey);
  if (!filePath) return fail('Storage backend does not expose local files');

  await Job.updateOne(
    { _id: job._id },
    { $set: { status: 'running', stage: 'ingest', startedAt: job.startedAt ?? new Date() } },
  );
  await Source.updateOne({ _id: source._id }, { $set: { status: 'ingesting', error: null } });

  const institutionId = source.institutionId.toString();
  const interval = hooks.progressIntervalMs ?? 250;
  let pdf: Awaited<ReturnType<typeof openPdf>> | null = null;
  try {
    pdf = await openPdf(filePath);
    const total = pdf.doc.numPages;

    const existing = await Page.find({ sourceId: source._id }, { pageNumber: 1, isScanned: 1 })
      .lean()
      .exec();
    const done = new Set(existing.map((p) => p.pageNumber));
    let processed = done.size;
    let scanned = existing.filter((p) => p.isScanned).length;
    if (processed > 0) log.info({ processed, total }, 'Resuming ingest');

    let lastWrite = 0;
    const writeProgress = async (force = false) => {
      if (!force && Date.now() - lastWrite < interval) return;
      lastWrite = Date.now();
      await Job.updateOne(
        { _id: job._id },
        {
          $set: {
            'counts.pagesTotal': total,
            'counts.pagesProcessed': processed,
            'counts.pagesScanned': scanned,
          },
        },
      );
    };
    await writeProgress(true);
    await Source.updateOne({ _id: source._id }, { $set: { pageCount: total } });

    let lastKeepAlive = Date.now();
    for (let n = 1; n <= total; n++) {
      if (done.has(n)) continue;

      if (await Job.exists({ _id: job._id, cancelRequested: true })) {
        await writeProgress(true);
        await Job.updateOne(
          { _id: job._id },
          { $set: { status: 'cancelled', finishedAt: new Date() } },
        );
        await Source.updateOne(
          { _id: source._id },
          { $set: { status: 'cancelled', scannedPageCount: scanned } },
        );
        log.info({ processed, total }, 'Ingest cancelled');
        return 'cancelled';
      }

      const filter = { sourceId: source._id, pageNumber: n };
      const onInsert = { institutionId: source.institutionId };
      try {
        const page = await extractPage(pdf.doc, n);
        let imageKey: string | null = null;
        if (page.isScanned) {
          const png = await renderPageToPng(pdf.doc, n);
          imageKey = storageKeys.pageImage(institutionId, source._id.toString(), n);
          await storage.putBuffer(imageKey, png);
          scanned++;
        }
        await Page.updateOne(
          filter,
          {
            $set: {
              width: page.width,
              height: page.height,
              text: page.text,
              items: page.items,
              charCount: page.charCount,
              hasImages: page.hasImages,
              isScanned: page.isScanned,
              imageKey,
              error: null,
            },
            $setOnInsert: onInsert,
          },
          { upsert: true },
        );
      } catch (err) {
        const reason = message(err);
        log.warn({ page: n, err }, 'Page could not be read');
        await Page.updateOne(
          filter,
          {
            $set: {
              width: 0,
              height: 0,
              text: '',
              items: [],
              charCount: 0,
              hasImages: false,
              isScanned: false,
              imageKey: null,
              error: reason,
            },
            $setOnInsert: onInsert,
          },
          { upsert: true },
        );
        await Job.updateOne(
          { _id: job._id },
          { $push: { errorLog: { at: new Date(), message: `Page ${n}: ${reason}`, page: n } } },
        );
      }
      processed++;
      await writeProgress();
      if (hooks.keepAlive && Date.now() - lastKeepAlive > 10_000) {
        await hooks.keepAlive();
        lastKeepAlive = Date.now();
      }
    }

    await writeProgress(true);
    await Job.updateOne(
      { _id: job._id },
      { $set: { status: 'succeeded', finishedAt: new Date() } },
    );
    await Source.updateOne(
      { _id: source._id },
      { $set: { status: 'ready', pageCount: total, scannedPageCount: scanned, error: null } },
    );
    log.info({ total, scanned }, 'Ingest succeeded');
    return 'succeeded';
  } catch (err) {
    return fail(message(err));
  } finally {
    await pdf?.close().catch(() => undefined);
  }
}

/** Helper for routes: the ObjectId pair every ingest job carries. */
export function ingestJobData(sourceId: Types.ObjectId | string, jobId: Types.ObjectId | string) {
  return { sourceId: sourceId.toString(), jobId: jobId.toString() };
}
