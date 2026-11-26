import { Types } from 'mongoose';
import {
  BUCKETS,
  type Bucket,
  type BucketMetrics,
  type JobMetrics,
  type WorkspaceMetrics,
} from '@tce/shared';
import { Job } from '../models/Job.js';
import { RecordModel } from '../models/Record.js';

interface BucketRow {
  _id: Bucket;
  total: number;
  manual: number;
  high: number;
  reviewed: number;
  verified: number;
  conflicts: number;
}

interface CorrectionRow {
  _id: Bucket;
  aiFields: number;
  corrected: number;
}

function pct(part: number, whole: number): number | null {
  return whole === 0 ? null : (part / whole) * 100;
}

function toMetrics(row: Partial<BucketRow>, corr: Partial<CorrectionRow>): BucketMetrics {
  const total = row.total ?? 0;
  const aiFields = corr.aiFields ?? 0;
  const corrected = corr.corrected ?? 0;
  return {
    extracted: total,
    manual: row.manual ?? 0,
    highConfidencePct: pct(row.high ?? 0, total),
    reviewedPct: pct(row.reviewed ?? 0, total),
    verifiedPct: pct(row.verified ?? 0, total),
    openConflicts: row.conflicts ?? 0,
    aiFields,
    correctedFields: corrected,
    correctionRatePct: pct(corrected, aiFields),
  };
}

function sum(rows: BucketMetrics[]): BucketMetrics {
  const extracted = rows.reduce((a, r) => a + r.extracted, 0);
  const manual = rows.reduce((a, r) => a + r.manual, 0);
  const aiFields = rows.reduce((a, r) => a + r.aiFields, 0);
  const correctedFields = rows.reduce((a, r) => a + r.correctedFields, 0);
  const weighted = (pick: (r: BucketMetrics) => number | null) =>
    pct(
      rows.reduce((a, r) => a + ((pick(r) ?? 0) / 100) * r.extracted, 0),
      extracted,
    );
  return {
    extracted,
    manual,
    highConfidencePct: weighted((r) => r.highConfidencePct),
    reviewedPct: weighted((r) => r.reviewedPct),
    verifiedPct: weighted((r) => r.verifiedPct),
    openConflicts: rows.reduce((a, r) => a + r.openConflicts, 0),
    aiFields,
    correctedFields,
    correctionRatePct: pct(correctedFields, aiFields),
  };
}

/**
 * The numbers on the workspace overview. Record figures come from two aggregations over
 * non-deleted records (per record, then per field for the correction rate: fields the model
 * gave a value for, and how many of those the admin changed). Job figures sum every finished
 * job's wall-clock time and every extraction's tokens and cost.
 */
export async function workspaceMetrics(institutionId: string): Promise<WorkspaceMetrics> {
  const inst = new Types.ObjectId(institutionId);
  const [records, corrections, jobs] = await Promise.all([
    RecordModel.aggregate<BucketRow>([
      { $match: { institutionId: inst, deleted: false } },
      {
        $group: {
          _id: '$bucket',
          total: { $sum: 1 },
          manual: { $sum: { $cond: [{ $eq: ['$origin', 'manual'] }, 1, 0] } },
          high: { $sum: { $cond: [{ $eq: ['$rollup.confidence', 'high'] }, 1, 0] } },
          reviewed: { $sum: { $cond: [{ $ne: ['$reviewStatus', 'unreviewed'] }, 1, 0] } },
          verified: { $sum: { $cond: [{ $eq: ['$reviewStatus', 'verified'] }, 1, 0] } },
          conflicts: { $sum: { $cond: ['$rollup.hasConflict', 1, 0] } },
        },
      },
    ]),
    RecordModel.aggregate<CorrectionRow>([
      { $match: { institutionId: inst, deleted: false } },
      { $project: { bucket: 1, f: { $objectToArray: '$fields' } } },
      { $unwind: '$f' },
      { $match: { 'f.v.extractedValue': { $ne: null } } },
      {
        $group: {
          _id: '$bucket',
          aiFields: { $sum: 1 },
          corrected: { $sum: { $cond: [{ $ne: ['$f.v.value', '$f.v.extractedValue'] }, 1, 0] } },
        },
      },
    ]),
    Job.aggregate<{
      _id: null;
      extractionRuns: number;
      ms: number;
      cost: number;
      input: number;
      output: number;
    }>([
      { $match: { institutionId: inst } },
      {
        $group: {
          _id: null,
          extractionRuns: {
            $sum: { $cond: [{ $and: [{ $eq: ['$kind', 'extract'] }, '$startedAt'] }, 1, 0] },
          },
          ms: {
            $sum: {
              $cond: [
                { $and: ['$startedAt', '$finishedAt'] },
                { $subtract: ['$finishedAt', '$startedAt'] },
                0,
              ],
            },
          },
          cost: { $sum: { $ifNull: ['$actualCostUsd', 0] } },
          input: { $sum: { $ifNull: ['$tokens.input', 0] } },
          output: { $sum: { $ifNull: ['$tokens.output', 0] } },
        },
      },
    ]),
  ]);
  const byBucket = new Map(records.map((r) => [r._id, r]));
  const corrByBucket = new Map(corrections.map((r) => [r._id, r]));
  const buckets = Object.fromEntries(
    BUCKETS.map((b) => [b, toMetrics(byBucket.get(b) ?? {}, corrByBucket.get(b) ?? {})]),
  ) as Record<Bucket, BucketMetrics>;
  const j = jobs[0];
  const jobMetrics: JobMetrics = {
    extractionRuns: j?.extractionRuns ?? 0,
    totalSeconds: Math.round((j?.ms ?? 0) / 1000),
    llmCostUsd: j?.cost ?? 0,
    tokens: { input: j?.input ?? 0, output: j?.output ?? 0 },
  };
  return {
    buckets,
    total: sum(BUCKETS.map((b) => buckets[b])),
    jobs: jobMetrics,
    computedAt: new Date().toISOString(),
  };
}

/** Record and verified counts per institution, for the workspaces list. */
export async function progressByInstitution(
  ids: Types.ObjectId[],
): Promise<Map<string, { recordCount: number; verifiedCount: number }>> {
  const rows = await RecordModel.aggregate<{
    _id: Types.ObjectId;
    total: number;
    verified: number;
  }>([
    { $match: { institutionId: { $in: ids }, deleted: false } },
    {
      $group: {
        _id: '$institutionId',
        total: { $sum: 1 },
        verified: { $sum: { $cond: [{ $eq: ['$reviewStatus', 'verified'] }, 1, 0] } },
      },
    },
  ]);
  return new Map(
    rows.map((r) => [r._id.toString(), { recordCount: r.total, verifiedCount: r.verified }]),
  );
}
