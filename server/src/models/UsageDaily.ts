import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/** Daily totals per institution and product, kept current by the usage ingest. */
export interface UsageDailyFields {
  institutionId: Types.ObjectId;
  productId: Types.ObjectId;
  /** UTC midnight. */
  day: Date;
  unit: string;
  quantity: number;
  events: number;
}

export type UsageDailyDoc = HydratedDocument<UsageDailyFields>;

const usageDailySchema = new Schema<UsageDailyFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    day: { type: Date, required: true },
    unit: { type: String, required: true },
    quantity: { type: Number, required: true, default: 0 },
    events: { type: Number, required: true, default: 0 },
  },
  { collection: 'usageDaily', versionKey: false },
);

usageDailySchema.index({ institutionId: 1, productId: 1, day: 1 }, { unique: true });

export const UsageDaily = model<UsageDailyFields>('UsageDaily', usageDailySchema);
