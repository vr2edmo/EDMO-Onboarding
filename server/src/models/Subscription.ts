import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  DEPLOYMENT_MODES,
  SUBSCRIPTION_STATUSES,
  type DeploymentMode,
  type SubscriptionStatus,
} from '@tce/shared';

/**
 * One per institution per product. The status follows the contract (`syncSubscriptions`)
 * and the client's on/off; `not_contracted` rows exist only once something was set on them
 * (e.g. a deployment mode chosen before the contract), otherwise the product is simply absent.
 */
export interface SubscriptionFields {
  institutionId: Types.ObjectId;
  productId: Types.ObjectId;
  status: SubscriptionStatus;
  contractId: Types.ObjectId | null;
  contractLineId: Types.ObjectId | null;
  deploymentMode: DeploymentMode | null;
  crmName: string | null;
  enabledSubFeatures: string[];
  changedBy: Types.ObjectId | null;
  changedByName: string | null;
  changedAt: Date | null;
  lastReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type SubscriptionDoc = HydratedDocument<SubscriptionFields>;

const subscriptionSchema = new Schema<SubscriptionFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, required: true },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', default: null },
    contractLineId: { type: Schema.Types.ObjectId, default: null },
    deploymentMode: { type: String, enum: [...DEPLOYMENT_MODES, null], default: null },
    crmName: { type: String, default: null },
    enabledSubFeatures: { type: [String], default: [] },
    changedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    changedByName: { type: String, default: null },
    changedAt: { type: Date, default: null },
    lastReason: { type: String, default: null },
  },
  { timestamps: true, collection: 'subscriptions' },
);

subscriptionSchema.index({ institutionId: 1, productId: 1 }, { unique: true });
subscriptionSchema.index({ productId: 1, status: 1 });

export const Subscription = model<SubscriptionFields>('Subscription', subscriptionSchema);
