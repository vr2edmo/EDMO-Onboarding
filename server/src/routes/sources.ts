import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import {
  UPLOAD_LIMITS,
  createUrlSourceSchema,
  updateSourceSchema,
  type ExtractionEstimate,
  type Job as JobDto,
  type PageSummary,
  type SourceWithJob,
  type UploadResult,
} from '@tce/shared';
import { env } from '../config/env.js';
import { llmSettings } from '../llm/index.js';
import {
  CLASSIFY_PROMPT_VERSION,
  COURSES_PROMPT_VERSION,
  CREDIT_BY_EXAM_PROMPT_VERSION,
  EQUIVALENCIES_PROMPT_VERSION,
  PROGRAMS_PROMPT_VERSION,
  TRANSFER_POLICIES_PROMPT_VERSION,
} from '../llm/prompts/index.js';
import { RecordModel } from '../models/Record.js';
import { estimateExtraction, pageRangeOf } from '../pipeline/estimate.js';
import { requireAuth, requireInstitutionAccess, requireReadWrite } from '../auth/middleware.js';
import { badRequest, conflict, HttpError, notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { dequeueAll, dequeueIngest, enqueueExtract, enqueueIngest } from '../jobs/queue.js';
import { emptyCounts, isJobFinished, Job, toJobDto, type JobDoc } from '../models/Job.js';
import { Page, toPageDetail, toPageSummary } from '../models/Page.js';
import { Source, toSourceDto, type SourceDoc } from '../models/Source.js';
import { ingestJobData } from '../pipeline/ingest/ingestSource.js';
import { importPdfFile } from '../services/pdfSource.js';
import { storage, storageKeys, UPLOAD_TMP_DIR } from '../storage/StorageService.js';

export const sourcesRouter = Router({ mergeParams: true });

sourcesRouter.use(
  requireAuth,
  requireInstitutionAccess(),
  requireReadWrite({ read: 'catalog.view', write: 'catalog.manage' }),
);

const ACCEPTED_MIME = new Set(['application/pdf', 'application/x-pdf', 'application/octet-stream']);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_TMP_DIR),
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}.pdf`),
  }),
  limits: { fileSize: UPLOAD_LIMITS.maxFileBytes, files: UPLOAD_LIMITS.maxFilesPerUpload },
  defParamCharset: 'utf8',
  fileFilter: (_req, file, cb) => {
    // The browser's MIME type is a hint only; the file header is checked after upload.
    if (!ACCEPTED_MIME.has(file.mimetype) && !file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(
        new HttpError(415, 'unsupported_type', `${file.originalname}: only PDF files are accepted`),
      );
      return;
    }
    cb(null, true);
  },
});

function cleanFilename(name: string): string {
  const printable = [...path.basename(name)]
    .filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
    .join('')
    .trim();
  return (printable || 'upload.pdf').slice(0, 255);
}

async function latestJob(sourceId: Types.ObjectId): Promise<JobDoc | null> {
  return Job.findOne({ sourceId }).sort({ createdAt: -1 });
}

async function loadSource(req: Request): Promise<SourceDoc> {
  const institutionId = objectIdParam(req, 'institutionId');
  const sourceId = objectIdParam(req, 'sourceId');
  const doc = await Source.findOne({ _id: sourceId, institutionId });
  if (!doc) throw notFound('Source not found');
  return doc;
}

async function withJob(doc: SourceDoc): Promise<SourceWithJob> {
  const job = await latestJob(doc._id);
  return { ...toSourceDto(doc), job: job ? toJobDto(job) : null };
}

/** List the workspace's sources with each one's latest job. */
sourcesRouter.get('/', async (req, res) => {
  const institutionId = objectIdParam(req, 'institutionId');
  const sources = await Source.find({ institutionId }).sort({ createdAt: -1 });
  const latest = await Job.aggregate<{ _id: Types.ObjectId; job: JobDoc }>([
    { $match: { sourceId: { $in: sources.map((s) => s._id) } } },
    { $sort: { sourceId: 1, createdAt: -1 } },
    { $group: { _id: '$sourceId', job: { $first: '$$ROOT' } } },
  ]);
  const jobBySource = new Map(latest.map((l) => [l._id.toString(), toJobDto(l.job)]));
  const items: SourceWithJob[] = sources.map((s) => ({
    ...toSourceDto(s),
    job: jobBySource.get(s._id.toString()) ?? null,
  }));
  res.json({ items });
});

/**
 * Upload one or more PDFs (multipart field "files"). Each file is validated by its header,
 * hashed (an identical file reuses the existing source), checked for page count, moved into
 * storage and queued for ingest. Per-file failures are reported in the response, not thrown.
 */
sourcesRouter.post(
  '/',
  upload.array('files', UPLOAD_LIMITS.maxFilesPerUpload),
  async (req, res) => {
    const institutionId = objectIdParam(req, 'institutionId');
    const files = (req.files ?? []) as Express.Multer.File[];
    if (files.length === 0) throw badRequest('Attach at least one PDF in the "files" field');
    const items: UploadResult[] = [];
    for (const file of files) {
      items.push(await importUpload(institutionId, req.user!.id, file));
    }
    res.status(201).json({ items });
  },
);

async function importUpload(
  institutionId: string,
  userId: string,
  file: Express.Multer.File,
): Promise<UploadResult> {
  return importPdfFile({
    institutionId,
    userId,
    path: file.path,
    filename: cleanFilename(file.originalname),
    sizeBytes: file.size,
  });
}

/** Add a URL source: seed URLs plus crawl settings. The crawl runs in the worker. */
sourcesRouter.post('/url', async (req, res) => {
  const institutionId = objectIdParam(req, 'institutionId');
  const input = parse(createUrlSourceSchema, req.body);
  const source = await Source.create({
    institutionId: new Types.ObjectId(institutionId),
    type: 'url',
    filename: null,
    seedUrl: input.seedUrls[0] ?? null,
    seedUrls: input.seedUrls,
    crawlSettings: input.settings,
    status: 'queued',
    uploadedBy: new Types.ObjectId(req.user!.id),
  });
  const job = await Job.create({
    institutionId: source.institutionId,
    sourceId: source._id,
    kind: 'ingest',
    status: 'queued',
    stage: 'ingest',
    counts: emptyCounts(input.settings.maxPages),
  });
  await enqueueIngest(ingestJobData(source._id, job._id));
  const body: { source: SourceWithJob } = {
    source: { ...toSourceDto(source), job: toJobDto(job) },
  };
  res.status(201).json(body);
});

sourcesRouter.get('/:sourceId', async (req, res) => {
  const doc = await loadSource(req);
  res.json({ source: await withJob(doc) });
});

/** Set or clear the page range extraction will be limited to. */
sourcesRouter.patch('/:sourceId', async (req, res) => {
  const doc = await loadSource(req);
  const input = parse(updateSourceSchema, req.body);
  if (input.pageRange && doc.pageCount && input.pageRange.to > doc.pageCount) {
    throw badRequest('Page range is outside the document', [
      { path: 'pageRange.to', message: `This PDF has ${doc.pageCount} pages` },
    ]);
  }
  doc.pageRange = input.pageRange;
  await doc.save();
  res.json({ source: await withJob(doc) });
});

/** The original PDF, streamed with byte-range support for the viewer. */
sourcesRouter.get('/:sourceId/file', async (req, res) => {
  const doc = await loadSource(req);
  if (!doc.storageKey) throw notFound('This source has no file');
  const abs = storage.localPath(doc.storageKey);
  if (!abs) throw notFound('File is not available');
  res.sendFile(abs, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${encodeURIComponent(doc.filename ?? 'source.pdf')}"`,
    },
  });
});

/** One summary per page read so far, in page order. */
sourcesRouter.get('/:sourceId/pages', async (req, res) => {
  const doc = await loadSource(req);
  const pages = await Page.find(
    { sourceId: doc._id },
    {
      pageNumber: 1,
      isScanned: 1,
      imageKey: 1,
      charCount: 1,
      labels: 1,
      error: 1,
      url: 1,
      title: 1,
    },
  )
    .sort({ pageNumber: 1 })
    .lean();
  const items: PageSummary[] = pages.map((p) => toPageSummary(p));
  res.json({ items });
});

function pageNumberParam(req: Request): number {
  const n = Number(req.params.pageNumber);
  if (!Number.isInteger(n) || n < 1) throw notFound('Page not found');
  return n;
}

/** Full text and positions for a page. */
sourcesRouter.get('/:sourceId/pages/:pageNumber', async (req, res) => {
  const doc = await loadSource(req);
  const page = await Page.findOne({ sourceId: doc._id, pageNumber: pageNumberParam(req) }).lean();
  if (!page) throw notFound('Page not found');
  res.json({ page: toPageDetail(page) });
});

/** The rendered PNG of a scanned page. */
sourcesRouter.get('/:sourceId/pages/:pageNumber/image', async (req, res) => {
  const doc = await loadSource(req);
  const page = await Page.findOne(
    { sourceId: doc._id, pageNumber: pageNumberParam(req) },
    { imageKey: 1 },
  ).lean();
  if (!page?.imageKey) throw notFound('No rendered image for this page');
  const abs = storage.localPath(page.imageKey);
  if (!abs) throw notFound('Image is not available');
  res.sendFile(abs, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' },
  });
});

/** Cost and time estimate for extracting this source with the configured models. */
sourcesRouter.get('/:sourceId/estimate', async (req, res) => {
  const doc = await loadSource(req);
  if (doc.status !== 'ready') throw conflict('The source must finish reading before extraction');
  const estimate: ExtractionEstimate = await estimateExtraction(doc);
  res.json({ estimate });
});

/**
 * Start extraction (classify → extract → verify → merge) after the admin confirmed the
 * estimate. Refused when the models are not configured, the estimate exceeds the budget, or
 * a job is already active for the source.
 */
sourcesRouter.post('/:sourceId/extract', async (req, res) => {
  const doc = await loadSource(req);
  if (doc.status !== 'ready') throw conflict('The source must finish reading before extraction');
  const active = await Job.findOne({ sourceId: doc._id, status: { $in: ['queued', 'running'] } });
  if (active) throw conflict('A job is already running for this source');
  const estimate = await estimateExtraction(doc);
  if (estimate.blocked) throw new HttpError(409, 'llm_not_configured', estimate.blocked);
  if (estimate.overBudget) {
    throw new HttpError(
      409,
      'budget_exceeded',
      `Estimated $${estimate.estimatedCostUsd.toFixed(2)} is over the $${estimate.budgetUsd.toFixed(2)} budget (MAX_JOB_COST_USD). Narrow the page range or raise the cap.`,
    );
  }
  const range = pageRangeOf(doc);
  const settings = llmSettings();
  const job = await Job.create({
    institutionId: doc.institutionId,
    sourceId: doc._id,
    kind: 'extract',
    status: 'queued',
    stage: 'classify',
    counts: emptyCounts(range.to - range.from + 1),
    estimatedCostUsd: estimate.estimatedCostUsd,
    budgetUsd: env.MAX_JOB_COST_USD,
    models: { classify: settings.classifyModel, extract: settings.extractModel },
    promptVersions: {
      classify: CLASSIFY_PROMPT_VERSION,
      extract: [
        COURSES_PROMPT_VERSION,
        PROGRAMS_PROMPT_VERSION,
        TRANSFER_POLICIES_PROMPT_VERSION,
        CREDIT_BY_EXAM_PROMPT_VERSION,
        EQUIVALENCIES_PROMPT_VERSION,
      ].join(','),
    },
  });
  await enqueueExtract({ sourceId: doc._id.toString(), jobId: job._id.toString() });
  const body: { source: SourceWithJob } = { source: { ...toSourceDto(doc), job: toJobDto(job) } };
  res.status(201).json(body);
});

/** The stored HTML snapshot of a crawled page, as a download (never rendered from this origin). */
sourcesRouter.get('/:sourceId/pages/:pageNumber/snapshot', async (req, res) => {
  const doc = await loadSource(req);
  const page = await Page.findOne(
    { sourceId: doc._id, pageNumber: pageNumberParam(req) },
    { snapshotKey: 1, url: 1, pageNumber: 1 },
  ).lean();
  if (!page?.snapshotKey) throw notFound('No snapshot for this page');
  const abs = storage.localPath(page.snapshotKey);
  if (!abs) throw notFound('Snapshot is not available');
  res.sendFile(abs, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `attachment; filename="snapshot-${page.pageNumber ?? 'page'}.html"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
});

/** Ask the running job to stop at the next safe point. Work already done is kept. */
sourcesRouter.post('/:sourceId/cancel', async (req, res) => {
  const doc = await loadSource(req);
  const job = await latestJob(doc._id);
  if (!job || isJobFinished(job.status)) throw conflict('There is no running job to cancel');
  if (job.status === 'queued') {
    await dequeueAll(doc._id.toString());
    job.status = 'cancelled';
    job.cancelRequested = true;
    job.finishedAt = new Date();
    await job.save();
    if (job.kind === 'ingest') {
      doc.status = 'cancelled';
      await doc.save();
    }
  } else {
    job.cancelRequested = true;
    await job.save();
  }
  res.json({ source: await withJob(doc) });
});

/**
 * Retry the latest job. An ingest resumes from the pages already read. An extraction that had
 * finished classifying re-runs its failed and unfinished chunks; one cut short while still
 * classifying resumes the whole run, which keeps its labels and finished chunks anyway.
 */
sourcesRouter.post('/:sourceId/retry', async (req, res) => {
  const doc = await loadSource(req);
  const last = await latestJob(doc._id);
  if (last && !isJobFinished(last.status)) throw conflict('This source is already being processed');
  if (last?.kind === 'extract') {
    // Chunks run while pages are still being classified, so the stage says whether the run got
    // through classification, not whether it has chunks.
    const classified = last.stage === 'extract';
    const retryable = last.chunks.filter(
      (c) =>
        c.status === 'failed' ||
        c.status === 'pending' ||
        (c.status === 'skipped' && c.error === 'Budget exceeded'),
    );
    if (classified && retryable.length === 0)
      throw conflict('Every chunk of this extraction already finished');
    last.status = 'queued';
    last.cancelRequested = false;
    last.finishedAt = null;
    for (const c of last.chunks) {
      if (retryable.includes(c)) {
        c.status = 'pending';
        c.error = null;
      }
    }
    last.counts.chunksFailed = 0;
    await last.save();
    await dequeueAll(doc._id.toString());
    await enqueueExtract({
      sourceId: doc._id.toString(),
      jobId: last._id.toString(),
      ...(classified ? { chunkIds: retryable.map((c) => c.id) } : {}),
    });
    const body: { source: SourceWithJob } = {
      source: { ...toSourceDto(doc), job: toJobDto(last) },
    };
    res.status(201).json(body);
    return;
  }
  if (!doc.storageKey) throw conflict('This source has no file to process');
  const job = await Job.create({
    institutionId: doc.institutionId,
    sourceId: doc._id,
    kind: 'ingest',
    status: 'queued',
    stage: 'ingest',
    counts: emptyCounts(doc.pageCount ?? 0),
  });
  doc.status = 'queued';
  doc.error = null;
  await doc.save();
  await dequeueIngest(doc._id.toString()); // a stale entry must not run the old job too
  await enqueueIngest(ingestJobData(doc._id, job._id));
  const body: { source: SourceWithJob } = { source: { ...toSourceDto(doc), job: toJobDto(job) } };
  res.status(201).json(body);
});

/** Remove a source with its pages, jobs and files. Cancel a running job first. */
sourcesRouter.delete('/:sourceId', async (req, res) => {
  const doc = await loadSource(req);
  const job = await latestJob(doc._id);
  if (job && job.status === 'running') throw conflict('Cancel the running job before deleting');
  await dequeueAll(doc._id.toString());
  await Page.deleteMany({ sourceId: doc._id });
  await Job.deleteMany({ sourceId: doc._id });
  // Records that came only from this source go with it; others lose its provenance.
  await RecordModel.deleteMany({ institutionId: doc.institutionId, sourceIds: [doc._id] });
  const shared = await RecordModel.find({ institutionId: doc.institutionId, sourceIds: doc._id });
  for (const rec of shared) {
    for (const f of rec.fields.values()) {
      f.provenance = f.provenance.filter((p) => !p.sourceId.equals(doc._id));
      f.conflicts = f.conflicts.filter((c) => !c.sourceId.equals(doc._id));
    }
    rec.sourceIds = rec.sourceIds.filter((s) => !s.equals(doc._id));
    rec.markModified('fields');
    await rec.save();
  }
  await storage.removePrefix(
    storageKeys.sourcePrefix(doc.institutionId.toString(), doc._id.toString()),
  );
  await Source.deleteOne({ _id: doc._id });
  res.status(204).end();
});

export type { JobDto };
