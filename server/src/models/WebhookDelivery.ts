import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import type { WebhookDelivery as WebhookDeliveryDto } from '@tce/shared';

/** One attempt to push an event to a product's webhook, kept so a demo can show it landed. */
export interface WebhookDeliveryFields {
  productId: Types.ObjectId;
  institutionId: Types.ObjectId | null;
  event: string;
  url: string;
  status: 'delivered' | 'failed' | 'skipped';
  responseStatus: number | null;
  error: string | null;
  attemptedAt: Date;
}

export type WebhookDeliveryDoc = HydratedDocument<WebhookDeliveryFields>;

const schema = new Schema<WebhookDeliveryFields>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', default: null },
    event: { type: String, required: true },
    url: { type: String, default: '' },
    status: { type: String, enum: ['delivered', 'failed', 'skipped'], required: true },
    responseStatus: { type: Number, default: null },
    error: { type: String, default: null },
    attemptedAt: { type: Date, required: true },
  },
  { collection: 'webhookDeliveries', versionKey: false },
);

schema.index({ productId: 1, attemptedAt: -1 });

export const WebhookDelivery = model<WebhookDeliveryFields>('WebhookDelivery', schema);

export function toWebhookDeliveryDto(doc: WebhookDeliveryDoc): WebhookDeliveryDto {
  return {
    id: doc._id.toString(),
    productId: doc.productId.toString(),
    institutionId: doc.institutionId ? doc.institutionId.toString() : null,
    event: doc.event,
    url: doc.url,
    status: doc.status,
    responseStatus: doc.responseStatus ?? null,
    error: doc.error ?? null,
    attemptedAt: doc.attemptedAt.toISOString(),
  };
}
