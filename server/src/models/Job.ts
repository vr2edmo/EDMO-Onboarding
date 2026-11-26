import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  BUCKETS,
  CHUNK_STATUSES,
  JOB_KINDS,
  JOB_STAGES,
  JOB_STATUSES,
  PAGE_LABELS,
  type Bucket,
  type Job as JobDto,
  type JobChunk,
  type JobCounts,
  type JobKind,
  type JobStage,
  type JobStatus,
  type PageLabelCounts,
} from '@tce/shared';

export interface JobErrorFields {
  at: Date;
  message: string;
  page?: number;
  chunkId?: string;
}

export interface JobFields {
  institutionId: Types.ObjectId;
  sourceId: Types.ObjectId;
  kind: JobKind;
  status: JobStatus;
  stage: JobStage;
  counts: JobCounts;
  tokens: { input: number; output: number };
  estimatedCostUsd: number | null;
  actualCostUsd: number;
  /** Cap copied from env when the job starts, so a later env change does not move it. */
  budgetUsd: number | null;
  /** Models and prompt versions the run used, for explaining results later. */
  models: { classify: string; extract: string } | null;
  promptVersions: { classify: string; extract: string } | null;
  chunks: JobChunk[];
  /** Named errorLog because `errors` is reserved on Mongoose documents. */
  errorLog: JobErrorFields[];
  /** Set by the API; the worker checks it between pages/chunks and stops. */
  cancelRequested: boolean;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type JobDoc = HydratedDocument<JobFields>;

export function emptyRecordsByBucket(): Record<Bucket, number> {
  return Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<Bucket, number>;
}

export function emptyPagesByLabel(): Record<string, number> {
  return Object.fromEntries(PAGE_LABELS.map((l) => [l, 0]));
}

export function emptyCounts(pagesTotal = 0): JobCounts {
  return {
    pagesTotal,
    pagesProcessed: 0,
    pagesScanned: 0,
    pagesClassified: 0,
    chunksTotal: 0,
    chunksDone: 0,
    chunksFailed: 0,
    recordsByBucket: emptyRecordsByBucket(),
    pagesByLabel: emptyPagesByLabel(),
  };
}

const recordsByBucketSchema = new Schema<Record<Bucket, number>>(
  Object.fromEntries(BUCKETS.map((b) => [b, { type: Number, default: 0 }])),
  { _id: false },
);

const pagesByLabelSchema = new Schema<Record<string, number>>(
  Object.fromEntries(PAGE_LABELS.map((l) => [l, { type: Number, default: 0 }])),
  { _id: false },
);

const countsSchema = new Schema<JobCounts>(
  {
    pagesTotal: { type: Number, default: 0 },
    pagesProcessed: { type: Number, default: 0 },
    pagesScanned: { type: Number, default: 0 },
    pagesClassified: { type: Number, default: 0 },
    chunksTotal: { type: Number, default: 0 },
    chunksDone: { type: Number, default: 0 },
    chunksFailed: { type: Number, default: 0 },
    recordsByBucket: { type: recordsByBucketSchema, default: () => emptyRecordsByBucket() },
    pagesByLabel: { type: pagesByLabelSchema, default: () => emptyPagesByLabel() },
  },
  { _id: false },
);

const chunkSchema = new Schema<JobChunk>(
  {
    id: { type: String, required: true },
    bucket: { type: String, enum: BUCKETS, required: true },
    from: { type: Number, required: true },
    to: { type: Number, required: true },
    image: { type: Boolean, default: false },
    status: { type: String, enum: CHUNK_STATUSES, required: true, default: 'pending' },
    records: { type: Number, default: 0 },
    error: { type: String, default: null },
    ms: { type: Number, default: null },
  },
  { _id: false },
);

const jobErrorSchema = new Schema<JobErrorFields>(
  {
    at: { type: Date, required: true },
    message: { type: String, required: true },
    page: { type: Number },
    chunkId: { type: String },
  },
  { _id: false },
);

const jobSchema = new Schema<JobFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
    kind: { type: String, enum: JOB_KINDS, required: true },
    status: { type: String, enum: JOB_STATUSES, required: true, default: 'queued' },
    stage: { type: String, enum: JOB_STAGES, required: true, default: 'ingest' },
    counts: { type: countsSchema, default: () => emptyCounts() },
    tokens: {
      input: { type: Number, default: 0 },
      output: { type: Number, default: 0 },
    },
    estimatedCostUsd: { type: Number, default: null },
    actualCostUsd: { type: Number, default: 0 },
    budgetUsd: { type: Number, default: null },
    models: {
      type: new Schema({ classify: String, extract: String }, { _id: false }),
      default: null,
    },
    promptVersions: {
      type: new Schema({ classify: String, extract: String }, { _id: false }),
      default: null,
    },
    chunks: { type: [chunkSchema], default: [] },
    errorLog: { type: [jobErrorSchema], default: [] },
    cancelRequested: { type: Boolean, default: false },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'jobs' },
);

jobSchema.index({ institutionId: 1, updatedAt: -1 });
jobSchema.index({ sourceId: 1, createdAt: -1 });
jobSchema.index({ kind: 1, status: 1 });

export const Job = model<JobFields>('Job', jobSchema);

type JobLike = JobFields & { _id: Types.ObjectId };

export function toJobDto(doc: JobLike): JobDto {
  const counts = doc.counts ?? emptyCounts();
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    sourceId: doc.sourceId.toString(),
    kind: doc.kind,
    status: doc.status,
    stage: doc.stage,
    counts: {
      pagesTotal: counts.pagesTotal,
      pagesProcessed: counts.pagesProcessed,
      pagesScanned: counts.pagesScanned,
      pagesClassified: counts.pagesClassified,
      chunksTotal: counts.chunksTotal,
      chunksDone: counts.chunksDone,
      chunksFailed: counts.chunksFailed,
      // Explicit key copies: spreading a Mongoose subdocument would leak its internals.
      recordsByBucket: Object.fromEntries(
        BUCKETS.map((b) => [b, counts.recordsByBucket?.[b] ?? 0]),
      ) as Record<Bucket, number>,
      pagesByLabel: Object.fromEntries(
        PAGE_LABELS.map((l) => [
          l,
          (counts.pagesByLabel as Record<string, number> | undefined)?.[l] ?? 0,
        ]),
      ) as PageLabelCounts,
    },
    tokens: { input: doc.tokens?.input ?? 0, output: doc.tokens?.output ?? 0 },
    estimatedCostUsd: doc.estimatedCostUsd ?? null,
    actualCostUsd: doc.actualCostUsd ?? 0,
    errors: (doc.errorLog ?? []).map((e) => ({
      at: e.at.toISOString(),
      message: e.message,
      ...(e.page !== undefined ? { page: e.page } : {}),
      ...(e.chunkId !== undefined ? { chunkId: e.chunkId } : {}),
    })),
    chunks: (doc.chunks ?? []).map((c) => ({
      id: c.id,
      bucket: c.bucket,
      from: c.from,
      to: c.to,
      image: c.image,
      status: c.status,
      records: c.records,
      error: c.error ?? null,
      ms: c.ms ?? null,
    })),
    cancelRequested: doc.cancelRequested,
    startedAt: doc.startedAt ? doc.startedAt.toISOString() : null,
    finishedAt: doc.finishedAt ? doc.finishedAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** Terminal states: nothing will update the job again. */
export function isJobFinished(status: JobStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}
