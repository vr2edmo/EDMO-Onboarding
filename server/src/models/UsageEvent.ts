import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/**
 * One usage event as a product sent it. The unique (product, idempotencyKey) index is what
 * makes retries safe: a second insert of the same key fails and is counted as a duplicate.
 * No student data: `reference` is an opaque id the product can correlate on.
 */
export interface UsageEventFields {
  productId: Types.ObjectId;
  institutionId: Types.ObjectId;
  idempotencyKey: string;
  unit: string;
  quantity: number;
  occurredAt: Date;
  /** UTC midnight of `occurredAt`, the aggregation key. */
  day: Date;
  reference: string | null;
  receivedAt: Date;
}

export type UsageEventDoc = HydratedDocument<UsageEventFields>;

const usageEventSchema = new Schema<UsageEventFields>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    idempotencyKey: { type: String, required: true },
    unit: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    occurredAt: { type: Date, required: true },
    day: { type: Date, required: true },
    reference: { type: String, default: null },
    receivedAt: { type: Date, required: true },
  },
  { collection: 'usageEvents', versionKey: false },
);

usageEventSchema.index({ productId: 1, idempotencyKey: 1 }, { unique: true });
usageEventSchema.index({ institutionId: 1, productId: 1, day: 1 });

export const UsageEvent = model<UsageEventFields>('UsageEvent', usageEventSchema);

/** UTC midnight of a timestamp. */
export function dayOf(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}
