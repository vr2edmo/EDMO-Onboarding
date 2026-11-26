import { z } from 'zod';
import { BUCKETS, BULK_VERIFY_MAX } from '../constants.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Not a valid id');

/** `value` is validated against the bucket's field schema on the server. */
export const editFieldSchema = z.object({ value: z.unknown() });
export type EditFieldInput = z.infer<typeof editFieldSchema>;

/** Pick a source's value (including the current one) or type a value of your own. */
export const resolveConflictSchema = z
  .object({
    sourceId: objectId.optional(),
    value: z.unknown().optional(),
  })
  .refine(
    (v) => {
      const hasSource = v.sourceId !== undefined;
      const hasValue = 'value' in v;
      return hasSource !== hasValue;
    },
    { message: 'Send either sourceId or value' },
  );
export type ResolveConflictInput = z.infer<typeof resolveConflictSchema>;

export const bulkVerifySchema = z.union([
  z.object({ ids: z.array(objectId).min(1).max(BULK_VERIFY_MAX) }),
  z.object({ bucket: z.enum(BUCKETS), confidence: z.literal('high') }),
]);
export type BulkVerifyInput = z.infer<typeof bulkVerifySchema>;

export const createRecordSchema = z.object({
  bucket: z.enum(BUCKETS),
  values: z.record(z.string(), z.unknown()),
});
export type CreateRecordInput = z.infer<typeof createRecordSchema>;
