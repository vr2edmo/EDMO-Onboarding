import fsp from 'node:fs/promises';
import { Types } from 'mongoose';
import { UPLOAD_LIMITS, type UploadResult } from '@tce/shared';
import { enqueueIngest } from '../jobs/queue.js';
import { emptyCounts, Job, toJobDto, type JobDoc } from '../models/Job.js';
import { Source, toSourceDto, type SourceDoc } from '../models/Source.js';
import { getPdfPageCount, isPdfFile, sha256File } from '../pipeline/ingest/pdf.js';
import { ingestJobData } from '../pipeline/ingest/ingestSource.js';
import { storage, storageKeys } from '../storage/StorageService.js';

export interface ImportPdfOptions {
  institutionId: string;
  userId: string | null;
  /** A file already on local disk; it is moved into storage or deleted. */
  path: string;
  filename: string;
  sizeBytes: number;
  /** The URL the file was downloaded from, when the crawler found it. */
  originUrl?: string | null;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function latestJobFor(sourceId: Types.ObjectId): Promise<JobDoc | null> {
  return Job.findOne({ sourceId }).sort({ createdAt: -1 });
}

/**
 * Turns a PDF on disk into a source with a queued ingest job: header check, hash (an identical
 * file in the workspace is reused), page count, move into storage. Used by the upload route and
 * by the crawler when a link serves a PDF. The temp file is always removed.
 */
export async function importPdfFile(opts: ImportPdfOptions): Promise<UploadResult> {
  const base: UploadResult = {
    filename: opts.filename,
    source: null,
    job: null,
    reused: false,
    error: null,
  };
  try {
    if (!(await isPdfFile(opts.path))) return { ...base, error: 'Not a PDF file' };
    const fileHash = await sha256File(opts.path);

    const reuse = async (existing: SourceDoc): Promise<UploadResult> => {
      const job = await latestJobFor(existing._id);
      return {
        ...base,
        source: toSourceDto(existing),
        job: job ? toJobDto(job) : null,
        reused: true,
      };
    };
    const existing = await Source.findOne({ institutionId: opts.institutionId, fileHash });
    if (existing) return reuse(existing);

    let pageCount: number;
    try {
      pageCount = await getPdfPageCount(opts.path);
    } catch (err) {
      return { ...base, error: `Could not read this PDF: ${message(err)}` };
    }
    if (pageCount === 0) return { ...base, error: 'The PDF has no pages' };
    if (pageCount > UPLOAD_LIMITS.maxPages) {
      return { ...base, error: `${pageCount} pages; the limit is ${UPLOAD_LIMITS.maxPages}` };
    }

    let source: SourceDoc;
    try {
      source = await Source.create({
        institutionId: new Types.ObjectId(opts.institutionId),
        type: 'pdf',
        filename: opts.filename,
        seedUrl: opts.originUrl ?? null,
        mimeType: 'application/pdf',
        sizeBytes: opts.sizeBytes,
        fileHash,
        pageCount,
        status: 'queued',
        uploadedBy: opts.userId ? new Types.ObjectId(opts.userId) : null,
      });
    } catch (err) {
      // The same file twice at once: the unique index wins the race.
      if ((err as { code?: number }).code === 11000) {
        const raced = await Source.findOne({ institutionId: opts.institutionId, fileHash });
        if (raced) return reuse(raced);
      }
      throw err;
    }
    const key = storageKeys.original(opts.institutionId, source._id.toString());
    await storage.importFile(key, opts.path);
    source.storageKey = key;
    await source.save();

    const job = await Job.create({
      institutionId: source.institutionId,
      sourceId: source._id,
      kind: 'ingest',
      status: 'queued',
      stage: 'ingest',
      counts: emptyCounts(pageCount),
    });
    await enqueueIngest(ingestJobData(source._id, job._id));
    return { ...base, source: toSourceDto(source), job: toJobDto(job) };
  } finally {
    await fsp.rm(opts.path, { force: true });
  }
}
