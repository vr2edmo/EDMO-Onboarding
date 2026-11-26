import type {
  Bucket,
  JobKind,
  JobStage,
  JobStatus,
  PageLabel,
  SourceStatus,
  SourceType,
} from '../constants.js';
import type { JobChunk, PageLabelCounts } from './record.js';

/** Inclusive 1-based page range an admin can limit extraction to. */
export interface PageRange {
  from: number;
  to: number;
}

/** How a URL source is crawled. */
export interface CrawlSettings {
  /** Only follow links on the seed's domain (always on in v1). */
  sameDomain: boolean;
  maxDepth: number;
  maxPages: number;
  /** Regular expression a URL path must match to be crawled, or null. */
  includePattern: string | null;
  /** Regular expression that excludes a URL path, or null. */
  excludePattern: string | null;
}

/** One uploaded PDF or one URL crawl. */
export interface Source {
  id: string;
  institutionId: string;
  type: SourceType;
  /** Original file name for PDFs; null for URL sources. */
  filename: string | null;
  /** First seed URL for URL sources; null for PDFs. */
  seedUrl: string | null;
  seedUrls: string[];
  crawlSettings: CrawlSettings | null;
  sizeBytes: number | null;
  /** SHA-256 of the file; the same file uploaded twice reuses the first source. */
  fileHash: string | null;
  pageCount: number | null;
  scannedPageCount: number;
  pageRange: PageRange | null;
  status: SourceStatus;
  error: string | null;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobCounts {
  pagesTotal: number;
  pagesProcessed: number;
  pagesScanned: number;
  pagesClassified: number;
  chunksTotal: number;
  chunksDone: number;
  chunksFailed: number;
  recordsByBucket: Record<Bucket, number>;
  /** Pages per classification label; a page with two labels counts twice. */
  pagesByLabel: PageLabelCounts;
}

export interface JobError {
  at: string;
  message: string;
  page?: number;
  chunkId?: string;
}

/** A background run over one source. Progress fields update live over SSE. */
export interface Job {
  id: string;
  institutionId: string;
  sourceId: string;
  kind: JobKind;
  status: JobStatus;
  stage: JobStage;
  counts: JobCounts;
  tokens: { input: number; output: number };
  estimatedCostUsd: number | null;
  actualCostUsd: number;
  errors: JobError[];
  /** Extraction units with their status; empty for ingest jobs. */
  chunks: JobChunk[];
  cancelRequested: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SourceWithJob extends Source {
  /** The most recent job for this source, or null before any has been created. */
  job: Job | null;
}

/** One positioned text run on a page, in PDF points with the origin at the top-left. */
export interface TextBox {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageSummary {
  pageNumber: number;
  isScanned: boolean;
  /** True when a rendered PNG exists for the page. */
  hasImage: boolean;
  charCount: number;
  labels: PageLabel[];
  error: string | null;
  /** Crawled URL and title for URL sources; null for PDF pages. */
  url: string | null;
  title: string | null;
}

export interface PageDetail extends PageSummary {
  sourceId: string;
  /** Page size in PDF points at scale 1, after rotation. */
  width: number;
  height: number;
  text: string;
  items: TextBox[];
  /** True when an HTML snapshot is stored for a crawled page. */
  hasSnapshot: boolean;
}

/** Per-file outcome of a multi-file upload. */
export interface UploadResult {
  filename: string;
  source: Source | null;
  job: Job | null;
  /** True when an identical file already existed in this workspace. */
  reused: boolean;
  error: string | null;
}

/** Server-sent event payloads on /api/institutions/:id/jobs/events. */
export type JobEvent = { type: 'job'; job: Job };
