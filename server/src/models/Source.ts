import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  SOURCE_STATUSES,
  SOURCE_TYPES,
  type CrawlSettings,
  type Source as SourceDto,
  type SourceStatus,
  type SourceType,
} from '@tce/shared';

export interface PageRangeFields {
  from: number;
  to: number;
}

export interface SourceFields {
  institutionId: Types.ObjectId;
  type: SourceType;
  filename: string | null;
  seedUrl: string | null;
  seedUrls: string[];
  crawlSettings: CrawlSettings | null;
  mimeType: string | null;
  sizeBytes: number | null;
  fileHash: string | null;
  /** Key in the StorageService for the original file. */
  storageKey: string | null;
  pageCount: number | null;
  scannedPageCount: number;
  pageRange: PageRangeFields | null;
  status: SourceStatus;
  error: string | null;
  uploadedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

export type SourceDoc = HydratedDocument<SourceFields>;

const pageRangeSchema = new Schema<PageRangeFields>(
  {
    from: { type: Number, required: true, min: 1 },
    to: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const crawlSettingsSchema = new Schema<CrawlSettings>(
  {
    sameDomain: { type: Boolean, default: true },
    maxDepth: { type: Number, default: 2 },
    maxPages: { type: Number, default: 200 },
    includePattern: { type: String, default: null },
    excludePattern: { type: String, default: null },
  },
  { _id: false },
);

const sourceSchema = new Schema<SourceFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    type: { type: String, enum: SOURCE_TYPES, required: true },
    filename: { type: String, default: null, trim: true, maxlength: 255 },
    seedUrl: { type: String, default: null, trim: true },
    seedUrls: { type: [String], default: [] },
    crawlSettings: { type: crawlSettingsSchema, default: null },
    mimeType: { type: String, default: null },
    sizeBytes: { type: Number, default: null },
    fileHash: { type: String, default: null },
    storageKey: { type: String, default: null },
    pageCount: { type: Number, default: null },
    scannedPageCount: { type: Number, default: 0 },
    pageRange: { type: pageRangeSchema, default: null },
    status: { type: String, enum: SOURCE_STATUSES, required: true, default: 'queued' },
    error: { type: String, default: null },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'sources' },
);

sourceSchema.index({ institutionId: 1, createdAt: -1 });
// The same file uploaded twice into one workspace reuses the first source.
sourceSchema.index(
  { institutionId: 1, fileHash: 1 },
  { unique: true, partialFilterExpression: { fileHash: { $type: 'string' } } },
);

export const Source = model<SourceFields>('Source', sourceSchema);

type SourceLike = SourceFields & { _id: Types.ObjectId };

export function toSourceDto(doc: SourceLike): SourceDto {
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    type: doc.type,
    filename: doc.filename ?? null,
    seedUrl: doc.seedUrl ?? doc.seedUrls?.[0] ?? null,
    seedUrls: doc.seedUrls ?? [],
    crawlSettings: doc.crawlSettings
      ? {
          sameDomain: doc.crawlSettings.sameDomain,
          maxDepth: doc.crawlSettings.maxDepth,
          maxPages: doc.crawlSettings.maxPages,
          includePattern: doc.crawlSettings.includePattern ?? null,
          excludePattern: doc.crawlSettings.excludePattern ?? null,
        }
      : null,
    sizeBytes: doc.sizeBytes ?? null,
    fileHash: doc.fileHash ?? null,
    pageCount: doc.pageCount ?? null,
    scannedPageCount: doc.scannedPageCount ?? 0,
    pageRange: doc.pageRange ? { from: doc.pageRange.from, to: doc.pageRange.to } : null,
    status: doc.status,
    error: doc.error ?? null,
    uploadedBy: doc.uploadedBy ? doc.uploadedBy.toString() : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
