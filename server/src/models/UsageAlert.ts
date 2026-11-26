import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { USAGE_ALERT_THRESHOLDS, type UsageAlertThreshold } from '@tce/shared';

/**
 * A usage threshold that fired. The unique index on (institution, product, contract line,
 * threshold) is the "once per threshold per term" rule: a new contract line is a new term.
 */
export interface UsageAlertFields {
  institutionId: Types.ObjectId;
  productId: Types.ObjectId;
  contractLineId: Types.ObjectId;
  threshold: UsageAlertThreshold;
  used: number;
  contractedVolume: number;
  firedAt: Date;
  emailedTo: string[];
}

export type UsageAlertDoc = HydratedDocument<UsageAlertFields>;

const usageAlertSchema = new Schema<UsageAlertFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    contractLineId: { type: Schema.Types.ObjectId, required: true },
    threshold: { type: Number, enum: [...USAGE_ALERT_THRESHOLDS], required: true },
    used: { type: Number, required: true },
    contractedVolume: { type: Number, required: true },
    firedAt: { type: Date, required: true },
    emailedTo: { type: [String], default: [] },
  },
  { collection: 'usageAlerts', versionKey: false },
);

usageAlertSchema.index(
  { institutionId: 1, productId: 1, contractLineId: 1, threshold: 1 },
  { unique: true },
);

export const UsageAlert = model<UsageAlertFields>('UsageAlert', usageAlertSchema);
