import type {
  Bucket,
  ChunkStatus,
  Confidence,
  FieldFlag,
  FieldStatus,
  PageLabel,
  RecordOrigin,
  ReviewStatus,
} from '../constants.js';
import type { TextBox } from './source.js';

/** Where a value came from. `boxes` are set when the quote was located on the page. */
export interface Provenance {
  sourceId: string;
  page: number | null;
  url: string | null;
  quote: string;
  boxes: TextBox[] | null;
  /** False when the verify stage could not find the quote in the page text. */
  found: boolean;
}

/** A differing value for the same field from another source. */
export interface FieldConflict {
  sourceId: string;
  page: number | null;
  value: unknown;
  quote: string;
}

export interface FieldState {
  /** Current value; the admin can change it. */
  value: unknown;
  /** What the model first produced; never overwritten. */
  extractedValue: unknown;
  confidence: Confidence;
  status: FieldStatus;
  provenance: Provenance[];
  conflicts: FieldConflict[];
  flags: FieldFlag[];
}

export interface RecordDto {
  id: string;
  institutionId: string;
  bucket: Bucket;
  key: string;
  fields: Record<string, FieldState>;
  reviewStatus: ReviewStatus;
  origin: RecordOrigin;
  deleted: boolean;
  sourceIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** One table row: the bucket's summary field values plus roll-ups. */
export interface RecordSummary {
  id: string;
  key: string;
  values: Record<string, unknown>;
  /** Lowest confidence across fields. */
  confidence: Confidence;
  reviewStatus: ReviewStatus;
  origin: RecordOrigin;
  hasConflict: boolean;
  sourceNotFound: boolean;
  /** First provenance page, for the "open source" shortcut. */
  sourceId: string | null;
  page: number | null;
  updatedAt: string;
}

export interface BucketCounts {
  total: number;
  verified: number;
  inReview: number;
  highConfidence: number;
  /** High-confidence records not yet verified: what "Verify all high-confidence" would touch. */
  highUnverified: number;
  conflicts: number;
}

export type RecordCounts = Record<Bucket, BucketCounts>;

/** One extraction unit: consecutive pages with the same label, plus a one-page overlap. */
export interface JobChunk {
  id: string;
  bucket: Bucket;
  from: number;
  to: number;
  /** Single scanned page sent as an image. */
  image: boolean;
  status: ChunkStatus;
  records: number;
  error: string | null;
  ms: number | null;
}

export interface ExtractionEstimate {
  pages: number;
  scannedPages: number;
  /** Scanned pages that will be skipped because the model has no image input. */
  scannedSkipped: number;
  pageRange: { from: number; to: number } | null;
  classifyModel: string;
  extractModel: string;
  tokens: {
    classifyInput: number;
    classifyOutput: number;
    extractInput: number;
    extractOutput: number;
  };
  estimatedCostUsd: number;
  estimatedSeconds: number;
  budgetUsd: number;
  overBudget: boolean;
  /** Null when the models are configured; otherwise why extraction cannot start. */
  blocked: string | null;
}

export type PageLabelCounts = Partial<Record<PageLabel, number>>;
