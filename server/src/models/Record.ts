import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  BUCKETS,
  BUCKET_SUMMARY_FIELDS,
  CONFIDENCES,
  CONFIDENCE_RANK,
  FIELD_FLAGS,
  FIELD_STATUSES,
  RECORD_ORIGINS,
  REVIEW_STATUSES,
  type Bucket,
  type Confidence,
  type FieldConflict,
  type FieldFlag,
  type FieldState,
  type FieldStatus,
  type Provenance,
  type RecordDto,
  type RecordOrigin,
  type RecordSummary,
  type ReviewStatus,
  type TextBox,
} from '@tce/shared';

export interface ProvenanceFields {
  sourceId: Types.ObjectId;
  page: number | null;
  url: string | null;
  quote: string;
  boxes: TextBox[] | null;
  found: boolean;
}

export interface ConflictFields {
  sourceId: Types.ObjectId;
  page: number | null;
  value: unknown;
  quote: string;
}

export interface FieldStateFields {
  value: unknown;
  extractedValue: unknown;
  confidence: Confidence;
  status: FieldStatus;
  provenance: ProvenanceFields[];
  conflicts: ConflictFields[];
  flags: FieldFlag[];
}

export interface RecordFields {
  institutionId: Types.ObjectId;
  bucket: Bucket;
  key: string;
  fields: Map<string, FieldStateFields>;
  reviewStatus: ReviewStatus;
  origin: RecordOrigin;
  deleted: boolean;
  sourceIds: Types.ObjectId[];
  jobIds: Types.ObjectId[];
  /** Denormalised from `fields` on every save, for counts and table filters. */
  rollup: { confidence: Confidence; hasConflict: boolean; sourceNotFound: boolean };
  createdAt: Date;
  updatedAt: Date;
}

export type RecordDoc = HydratedDocument<RecordFields>;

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

const provenanceSchema = new Schema<ProvenanceFields>(
  {
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
    page: { type: Number, default: null },
    url: { type: String, default: null },
    quote: { type: String, default: '' },
    boxes: { type: [textBoxSchema], default: null },
    found: { type: Boolean, default: false },
  },
  { _id: false },
);

const conflictSchema = new Schema<ConflictFields>(
  {
    sourceId: { type: Schema.Types.ObjectId, ref: 'Source', required: true },
    page: { type: Number, default: null },
    value: { type: Schema.Types.Mixed, default: null },
    quote: { type: String, default: '' },
  },
  { _id: false },
);

const fieldStateSchema = new Schema<FieldStateFields>(
  {
    value: { type: Schema.Types.Mixed, default: null },
    extractedValue: { type: Schema.Types.Mixed, default: null },
    confidence: { type: String, enum: CONFIDENCES, required: true, default: 'low' },
    status: { type: String, enum: FIELD_STATUSES, required: true, default: 'extracted' },
    provenance: { type: [provenanceSchema], default: [] },
    conflicts: { type: [conflictSchema], default: [] },
    flags: { type: [String], enum: FIELD_FLAGS, default: [] },
  },
  { _id: false, minimize: false },
);

const recordSchema = new Schema<RecordFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    bucket: { type: String, enum: BUCKETS, required: true },
    key: { type: String, required: true },
    fields: { type: Map, of: fieldStateSchema, default: () => new Map() },
    reviewStatus: { type: String, enum: REVIEW_STATUSES, required: true, default: 'unreviewed' },
    origin: { type: String, enum: RECORD_ORIGINS, required: true, default: 'extracted' },
    deleted: { type: Boolean, default: false },
    sourceIds: { type: [Schema.Types.ObjectId], ref: 'Source', default: [] },
    jobIds: { type: [Schema.Types.ObjectId], ref: 'Job', default: [] },
    rollup: {
      confidence: { type: String, enum: CONFIDENCES, default: 'low' },
      hasConflict: { type: Boolean, default: false },
      sourceNotFound: { type: Boolean, default: false },
    },
  },
  { timestamps: true, collection: 'records', minimize: false },
);

export function computeRollup(fields: Map<string, FieldStateFields>): RecordFields['rollup'] {
  let confidence: Confidence = 'high';
  let hasConflict = false;
  let sourceNotFound = false;
  for (const f of fields.values()) {
    if (CONFIDENCE_RANK[f.confidence] < CONFIDENCE_RANK[confidence]) confidence = f.confidence;
    if (f.conflicts.length > 0) hasConflict = true;
    if (f.flags.includes('source_not_found')) sourceNotFound = true;
  }
  return { confidence, hasConflict, sourceNotFound };
}

recordSchema.pre('save', function () {
  this.rollup = computeRollup(this.fields);
  this.reviewStatus = deriveReviewStatus(this.fields);
});

recordSchema.index({ institutionId: 1, bucket: 1, key: 1 }, { unique: true });
recordSchema.index({ institutionId: 1, bucket: 1, deleted: 1, reviewStatus: 1 });
recordSchema.index({ institutionId: 1, bucket: 1, deleted: 1, 'rollup.confidence': 1 });
recordSchema.index({ institutionId: 1, sourceIds: 1 });

export const RecordModel = model<RecordFields>('Record', recordSchema);

function fieldToDto(f: FieldStateFields): FieldState {
  return {
    value: f.value ?? null,
    extractedValue: f.extractedValue ?? null,
    confidence: f.confidence,
    status: f.status,
    provenance: f.provenance.map((p): Provenance => ({
      sourceId: p.sourceId.toString(),
      page: p.page ?? null,
      url: p.url ?? null,
      quote: p.quote,
      boxes: p.boxes ?? null,
      found: p.found,
    })),
    conflicts: f.conflicts.map((c): FieldConflict => ({
      sourceId: c.sourceId.toString(),
      page: c.page ?? null,
      value: c.value ?? null,
      quote: c.quote,
    })),
    flags: f.flags,
  };
}

export function toRecordDto(doc: RecordDoc): RecordDto {
  const fields: Record<string, FieldState> = {};
  for (const [name, state] of doc.fields) fields[name] = fieldToDto(state);
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    bucket: doc.bucket,
    key: doc.key,
    fields,
    reviewStatus: doc.reviewStatus,
    origin: doc.origin,
    deleted: doc.deleted,
    sourceIds: doc.sourceIds.map((s) => s.toString()),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toRecordSummary(doc: RecordDoc): RecordSummary {
  const values: Record<string, unknown> = {};
  let first: ProvenanceFields | null = null;
  for (const [name, state] of doc.fields) {
    if (BUCKET_SUMMARY_FIELDS[doc.bucket].includes(name)) values[name] = state.value ?? null;
    if (!first && state.provenance[0]) first = state.provenance[0];
  }
  const rollup = doc.rollup ?? computeRollup(doc.fields);
  return {
    id: doc._id.toString(),
    key: doc.key,
    values,
    confidence: rollup.confidence,
    reviewStatus: doc.reviewStatus,
    origin: doc.origin,
    hasConflict: rollup.hasConflict,
    sourceNotFound: rollup.sourceNotFound,
    sourceId: first ? first.sourceId.toString() : null,
    page: first?.page ?? null,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** Derived from the fields: all verified → verified; any touched → in review. */
export function deriveReviewStatus(fields: Map<string, FieldStateFields>): ReviewStatus {
  let any = false;
  let allVerified = fields.size > 0;
  for (const f of fields.values()) {
    if (f.status !== 'extracted') any = true;
    if (f.status !== 'verified') allVerified = false;
  }
  return allVerified ? 'verified' : any ? 'in_review' : 'unreviewed';
}
