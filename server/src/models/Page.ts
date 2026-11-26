import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  PAGE_LABELS,
  type PageDetail,
  type PageLabel,
  type PageSummary,
  type TextBox,
} from '@tce/shared';

export interface PageFields {
  institutionId: Types.ObjectId;
  sourceId: Types.ObjectId;
  /** 1-based. */
  pageNumber: number;
  /** Page size in PDF points at scale 1, after rotation. */
  width: number;
  height: number;
  text: string;
  /** Positioned text runs, for quote highlighting in the viewer. */
  items: TextBox[];
  /** Non-whitespace characters in `text`. */
  charCount: number;
  hasImages: boolean;
  /** Little or no text but images: rendered to a PNG for vision extraction. */
  isScanned: boolean;
  /** StorageService key of the rendered PNG, when one exists. */
  imageKey: string | null;
  labels: PageLabel[];
  /** Set when this page could not be read; the rest of the source still ingests. */
  error: string | null;
  /** Crawled pages: the URL, its title, the stored HTML snapshot, crawl depth and out-links. */
  url: string | null;
  title: string | null;
  snapshotKey: string | null;
  depth: number;
  links: string[];
  createdAt: Date;
  updatedAt: Date;
}

export type PageDoc = HydratedDocument<PageFields>;

const textBoxSchema = new Schema<TextBox>(
  {
    str: { type: String, required: true },
    x: { type: Number, required: true },
    y: { type: Number, required: true },
    w: { type: Number, required: true },
    h: { type: Number, required: true },
  },
  { _id: false },
);

const pageSchema = new Schema<PageFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
    pageNumber: { type: Number, required: true, min: 1 },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    text: { type: String, default: '' },
    items: { type: [textBoxSchema], default: [] },
    charCount: { type: Number, default: 0 },
    hasImages: { type: Boolean, default: false },
    isScanned: { type: Boolean, default: false },
    imageKey: { type: String, default: null },
    labels: { type: [String], enum: PAGE_LABELS, default: [] },
    error: { type: String, default: null },
    url: { type: String, default: null },
    title: { type: String, default: null },
    snapshotKey: { type: String, default: null },
    depth: { type: Number, default: 0 },
    links: { type: [String], default: [] },
  },
  { timestamps: true, collection: 'pages' },
);

pageSchema.index({ sourceId: 1, pageNumber: 1 }, { unique: true });
pageSchema.index({ sourceId: 1, url: 1 });
pageSchema.index({ institutionId: 1, sourceId: 1 });

export const Page = model<PageFields>('Page', pageSchema);

type PageLike = Pick<
  PageFields,
  'pageNumber' | 'isScanned' | 'imageKey' | 'charCount' | 'labels' | 'error' | 'url' | 'title'
>;

export function toPageSummary(doc: PageLike): PageSummary {
  return {
    pageNumber: doc.pageNumber,
    isScanned: doc.isScanned,
    hasImage: Boolean(doc.imageKey),
    charCount: doc.charCount,
    labels: doc.labels ?? [],
    error: doc.error ?? null,
    url: doc.url ?? null,
    title: doc.title ?? null,
  };
}

export function toPageDetail(doc: PageFields): PageDetail {
  return {
    ...toPageSummary(doc),
    sourceId: doc.sourceId.toString(),
    width: doc.width,
    height: doc.height,
    text: doc.text,
    items: doc.items.map((i) => ({ str: i.str, x: i.x, y: i.y, w: i.w, h: i.h })),
    hasSnapshot: Boolean(doc.snapshotKey),
  };
}

/** Crawled text has no glyph boxes; one run per line keeps quote matching and provenance working. */
export function lineItems(text: string): TextBox[] {
  return text
    .split('\n')
    .map((line, i) => ({ str: line, x: 0, y: i, w: line.length, h: 1 }))
    .filter((item) => item.str.trim().length > 0);
}
