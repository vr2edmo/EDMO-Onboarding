import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  BUCKETS,
  CONFIDENCES,
  REVIEW_STATUSES,
  bulkVerifySchema,
  createRecordSchema,
  editFieldSchema,
  resolveConflictSchema,
  type Bucket,
  type BucketCounts,
  type RecordCounts,
  type RecordSummary,
} from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requireReadWrite } from '../auth/middleware.js';
import { notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { RecordModel, toRecordDto, toRecordSummary } from '../models/Record.js';
import {
  bulkVerify,
  createRecord,
  deleteRecord,
  editField,
  loadRecord,
  recordHistory,
  resolveConflict,
  restoreRecord,
  verifyField,
  verifyRecord,
} from '../services/review.js';

export const recordsRouter = Router({ mergeParams: true });

recordsRouter.use(
  requireAuth,
  requireInstitutionAccess(),
  requireReadWrite({ read: 'catalog.view', write: 'catalog.verify' }),
);

const listQuerySchema = z.object({
  bucket: z.enum(BUCKETS),
  q: z.string().trim().max(200).optional(),
  status: z.enum(REVIEW_STATUSES).optional(),
  confidence: z.enum(CONFIDENCES).optional(),
  conflict: z.enum(['1']).optional(),
  notFound: z.enum(['1']).optional(),
  sourceId: z.string().optional(),
  deleted: z.enum(['1']).optional(),
  limit: z.coerce.number().int().min(1).max(10_000).default(5000),
});

/** Per-bucket roll-ups for the review navigation and the metrics card. */
recordsRouter.get('/counts', async (req, res) => {
  const institutionId = new Types.ObjectId(objectIdParam(req, 'institutionId'));
  const rows = await RecordModel.aggregate<{
    _id: Bucket;
    total: number;
    verified: number;
    inReview: number;
    highConfidence: number;
    highUnverified: number;
    conflicts: number;
  }>([
    { $match: { institutionId, deleted: false } },
    {
      $group: {
        _id: '$bucket',
        total: { $sum: 1 },
        verified: { $sum: { $cond: [{ $eq: ['$reviewStatus', 'verified'] }, 1, 0] } },
        inReview: { $sum: { $cond: [{ $eq: ['$reviewStatus', 'in_review'] }, 1, 0] } },
        highConfidence: { $sum: { $cond: [{ $eq: ['$rollup.confidence', 'high'] }, 1, 0] } },
        highUnverified: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ['$rollup.confidence', 'high'] },
                  { $ne: ['$reviewStatus', 'verified'] },
                ],
              },
              1,
              0,
            ],
          },
        },
        conflicts: { $sum: { $cond: ['$rollup.hasConflict', 1, 0] } },
      },
    },
  ]);
  const empty = (): BucketCounts => ({
    total: 0,
    verified: 0,
    inReview: 0,
    highConfidence: 0,
    highUnverified: 0,
    conflicts: 0,
  });
  const counts = Object.fromEntries(BUCKETS.map((b) => [b, empty()])) as RecordCounts;
  for (const r of rows) {
    counts[r._id] = {
      total: r.total,
      verified: r.verified,
      inReview: r.inReview,
      highConfidence: r.highConfidence,
      highUnverified: r.highUnverified,
      conflicts: r.conflicts,
    };
  }
  res.json({ counts });
});

/** Every dedupe key in a bucket, for linking course codes to records in the UI. */
recordsRouter.get('/keys', async (req, res) => {
  const institutionId = new Types.ObjectId(objectIdParam(req, 'institutionId'));
  const bucket = parse(z.enum(BUCKETS), req.query.bucket);
  const docs = await RecordModel.find(
    { institutionId, bucket, deleted: false },
    { key: 1, _id: 1 },
  ).lean();
  res.json({ keys: Object.fromEntries(docs.map((d) => [d.key, d._id.toString()])) });
});

/** Table rows for one bucket. Returns up to `limit` summaries sorted by key. */
recordsRouter.get('/', async (req, res) => {
  const institutionId = new Types.ObjectId(objectIdParam(req, 'institutionId'));
  const q = parse(listQuerySchema, req.query);
  const filter: Record<string, unknown> = {
    institutionId,
    bucket: q.bucket,
    deleted: Boolean(q.deleted),
  };
  if (q.status) filter.reviewStatus = q.status;
  if (q.confidence) filter['rollup.confidence'] = q.confidence;
  if (q.conflict) filter['rollup.hasConflict'] = true;
  if (q.notFound) filter['rollup.sourceNotFound'] = true;
  if (q.sourceId && Types.ObjectId.isValid(q.sourceId))
    filter.sourceIds = new Types.ObjectId(q.sourceId);
  if (q.q) {
    const re = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [
      { key: re },
      { 'fields.title.value': re },
      { 'fields.name.value': re },
      { 'fields.summary.value': re },
    ];
  }
  const docs = await RecordModel.find(filter).sort({ key: 1 }).limit(q.limit);
  const items: RecordSummary[] = docs.map((d) => toRecordSummary(d));
  res.json({ items, total: items.length });
});

/** Verifies the listed records, or every unverified high-confidence record of a bucket. */
recordsRouter.post('/verify', async (req, res) => {
  const institutionId = objectIdParam(req, 'institutionId');
  const input = parse(bulkVerifySchema, req.body);
  const verified = await bulkVerify(institutionId, input, req.user!);
  res.json({ verified });
});

/** A record the extraction missed; `origin` is `manual`. */
recordsRouter.post('/', async (req, res) => {
  const institutionId = objectIdParam(req, 'institutionId');
  const input = parse(createRecordSchema, req.body);
  const doc = await createRecord(institutionId, input, req.user!);
  res.status(201).json({ record: toRecordDto(doc) });
});

recordsRouter.get('/:recordId', async (req, res) => {
  const institutionId = objectIdParam(req, 'institutionId');
  const recordId = objectIdParam(req, 'recordId');
  const doc = await RecordModel.findOne({ _id: recordId, institutionId });
  if (!doc) throw notFound('Record not found');
  res.json({ record: toRecordDto(doc) });
});

recordsRouter.get('/:recordId/history', async (req, res) => {
  const doc = await loadRecord(objectIdParam(req, 'institutionId'), objectIdParam(req, 'recordId'));
  res.json({ entries: await recordHistory(doc) });
});

const fieldParam = (req: { params: Record<string, string | undefined> }): string => {
  const field = req.params.field ?? '';
  if (!/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(field)) throw notFound('Unknown field');
  return field;
};

recordsRouter.patch('/:recordId/fields/:field', async (req, res) => {
  const doc = await loadRecord(objectIdParam(req, 'institutionId'), objectIdParam(req, 'recordId'));
  const { value } = parse(editFieldSchema, req.body);
  const saved = await editField(doc, fieldParam(req), value, req.user!);
  res.json({ record: toRecordDto(saved) });
});

recordsRouter.post('/:recordId/fields/:field/verify', async (req, res) => {
  const doc = await loadRecord(objectIdParam(req, 'institutionId'), objectIdParam(req, 'recordId'));
  const saved = await verifyField(doc, fieldParam(req), req.user!);
  res.json({ record: toRecordDto(saved) });
});

recordsRouter.post('/:recordId/fields/:field/resolve', async (req, res) => {
  const doc = await loadRecord(objectIdParam(req, 'institutionId'), objectIdParam(req, 'recordId'));
  const input = parse(resolveConflictSchema, req.body);
  const saved = await resolveConflict(doc, fieldParam(req), input, req.user!);
  res.json({ record: toRecordDto(saved) });
});

recordsRouter.post('/:recordId/verify', async (req, res) => {
  const doc = await loadRecord(objectIdParam(req, 'institutionId'), objectIdParam(req, 'recordId'));
  const saved = await verifyRecord(doc, req.user!);
  res.json({ record: toRecordDto(saved) });
});

/** Soft delete: the record leaves every list and count until it is restored. */
recordsRouter.delete('/:recordId', async (req, res) => {
  const doc = await loadRecord(objectIdParam(req, 'institutionId'), objectIdParam(req, 'recordId'));
  const saved = await deleteRecord(doc, req.user!);
  res.json({ record: toRecordDto(saved) });
});

recordsRouter.post('/:recordId/restore', async (req, res) => {
  const doc = await loadRecord(objectIdParam(req, 'institutionId'), objectIdParam(req, 'recordId'));
  const saved = await restoreRecord(doc, req.user!);
  res.json({ record: toRecordDto(saved) });
});

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
