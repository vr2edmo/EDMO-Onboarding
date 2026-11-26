import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import type { ApiKey as ApiKeyDto } from '@tce/shared';

/** A product API key. Only the SHA-256 hash is stored; the secret is shown once at creation. */
export interface ApiKeyFields {
  productId: Types.ObjectId;
  name: string;
  prefix: string;
  hash: string;
  createdBy: Types.ObjectId | null;
  createdByName: string | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ApiKeyDoc = HydratedDocument<ApiKeyFields>;

const apiKeySchema = new Schema<ApiKeyFields>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true, trim: true },
    prefix: { type: String, required: true },
    hash: { type: String, required: true, unique: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdByName: { type: String, default: null },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'apiKeys' },
);

apiKeySchema.index({ productId: 1, createdAt: -1 });

export const ApiKey = model<ApiKeyFields>('ApiKey', apiKeySchema);

export function toApiKeyDto(doc: ApiKeyDoc): ApiKeyDto {
  return {
    id: doc._id.toString(),
    productId: doc.productId.toString(),
    name: doc.name,
    prefix: doc.prefix,
    createdBy:
      doc.createdBy && doc.createdByName
        ? { id: doc.createdBy.toString(), name: doc.createdByName }
        : null,
    createdAt: doc.createdAt.toISOString(),
    lastUsedAt: doc.lastUsedAt ? doc.lastUsedAt.toISOString() : null,
    revokedAt: doc.revokedAt ? doc.revokedAt.toISOString() : null,
  };
}
