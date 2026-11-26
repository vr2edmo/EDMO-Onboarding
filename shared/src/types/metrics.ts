import type { Bucket } from '../constants.js';

export interface BucketMetrics {
  /** Records in the bucket, deleted ones excluded. Includes records added by hand. */
  extracted: number;
  /** Records added by hand (no AI value). */
  manual: number;
  /** Share of records whose lowest field confidence is high; null when there are none. */
  highConfidencePct: number | null;
  /** Share of records touched by an admin (in review or verified). */
  reviewedPct: number | null;
  verifiedPct: number | null;
  openConflicts: number;
  /** Fields the model gave a value for, and how many of those the admin changed. */
  aiFields: number;
  correctedFields: number;
  correctionRatePct: number | null;
}

export interface JobMetrics {
  /** Extraction runs that have started. */
  extractionRuns: number;
  /** Wall-clock seconds of every finished job (ingest, crawl and extraction). */
  totalSeconds: number;
  llmCostUsd: number;
  tokens: { input: number; output: number };
}

export interface WorkspaceMetrics {
  buckets: Record<Bucket, BucketMetrics>;
  total: BucketMetrics;
  jobs: JobMetrics;
  computedAt: string;
}
