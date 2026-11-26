import { z } from 'zod';
import {
  BUCKETS,
  CONFIDENCES,
  FIELD_STATUSES,
  RECORD_ORIGINS,
  REVIEW_STATUSES,
  SOURCE_TYPES,
  TERM_SYSTEMS,
} from '../constants.js';

/** Bump when the export shape changes in a way a consumer must know about. */
export const EXPORT_SCHEMA_VERSION = '1.0';

/** Property name of each bucket's array in the export document. */
export const EXPORT_BUCKET_KEYS = {
  course: 'courses',
  program: 'programs',
  transfer_policy: 'transferPolicies',
  credit_by_exam: 'creditByExam',
  equivalency: 'equivalencies',
} as const;

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
const isoDate = z.string().datetime();

export const exportProvenanceSchema = z.object({
  sourceId: objectId,
  page: z.number().int().positive().nullable(),
  url: z.string().nullable(),
  quote: z.string(),
});

export const exportFieldSchema = z.object({
  confidence: z.enum(CONFIDENCES),
  status: z.enum(FIELD_STATUSES),
  /** What the model produced, when the admin changed it; absent otherwise. */
  extractedValue: z.unknown().optional(),
  provenance: z.array(exportProvenanceSchema),
  conflicts: z.array(
    z.object({
      sourceId: objectId,
      page: z.number().int().positive().nullable(),
      value: z.unknown(),
      quote: z.string(),
    }),
  ),
});

export const exportRecordSchema = z.object({
  id: objectId,
  key: z.string().min(1),
  bucket: z.enum(BUCKETS),
  reviewStatus: z.enum(REVIEW_STATUSES),
  origin: z.enum(RECORD_ORIGINS),
  /** Lowest field confidence. */
  confidence: z.enum(CONFIDENCES),
  values: z.record(z.string(), z.unknown()),
  fields: z.record(z.string(), exportFieldSchema),
  createdAt: isoDate,
  updatedAt: isoDate,
});

export const exportSourceSchema = z.object({
  id: objectId,
  type: z.enum(SOURCE_TYPES),
  filename: z.string().nullable(),
  seedUrl: z.string().nullable(),
  pageCount: z.number().int().nonnegative(),
});

export const exportDocumentSchema = z.object({
  schemaVersion: z.literal(EXPORT_SCHEMA_VERSION),
  exportedAt: isoDate,
  institution: z.object({
    id: objectId,
    name: z.string().min(1),
    catalogYear: z.string().min(1),
    termSystem: z.enum(TERM_SYSTEMS),
    state: z.string().nullable(),
  }),
  options: z.object({
    verifiedOnly: z.boolean(),
    buckets: z.array(z.enum(BUCKETS)),
  }),
  sources: z.array(exportSourceSchema),
  counts: z.record(z.enum(BUCKETS), z.number().int().nonnegative()),
  courses: z.array(exportRecordSchema),
  programs: z.array(exportRecordSchema),
  transferPolicies: z.array(exportRecordSchema),
  creditByExam: z.array(exportRecordSchema),
  equivalencies: z.array(exportRecordSchema),
});

export type ExportDocument = z.infer<typeof exportDocumentSchema>;
export type ExportRecord = z.infer<typeof exportRecordSchema>;

/** Query string of `GET .../export`. */
export const exportQuerySchema = z.object({
  verifiedOnly: z.enum(['1', '0']).optional(),
  buckets: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(',').map((b) => b.trim()) : [...BUCKETS]))
    .pipe(z.array(z.enum(BUCKETS)).min(1)),
});
export type ExportQuery = z.infer<typeof exportQuerySchema>;
