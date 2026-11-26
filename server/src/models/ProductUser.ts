import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  PRODUCT_USER_ROLES,
  PRODUCT_USER_STATUSES,
  SYNC_STATUSES,
  type ProductUser as ProductUserDto,
  type ProductUserRole,
  type ProductUserStatus,
  type SyncStatus,
} from '@tce/shared';

/** An account in a standalone product. Not a console account: these never sign in here. */
export interface ProductUserFields {
  institutionId: Types.ObjectId;
  productId: Types.ObjectId;
  email: string;
  name: string;
  roles: ProductUserRole[];
  status: ProductUserStatus;
  externalId: string | null;
  syncStatus: SyncStatus;
  syncAt: Date | null;
  syncError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ProductUserDoc = HydratedDocument<ProductUserFields>;

const productUserSchema = new Schema<ProductUserFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    roles: { type: [{ type: String, enum: PRODUCT_USER_ROLES }], default: [] },
    status: { type: String, enum: PRODUCT_USER_STATUSES, required: true, default: 'active' },
    externalId: { type: String, default: null },
    syncStatus: { type: String, enum: SYNC_STATUSES, required: true, default: 'pending' },
    syncAt: { type: Date, default: null },
    syncError: { type: String, default: null },
  },
  { timestamps: true, collection: 'productUsers' },
);

productUserSchema.index({ institutionId: 1, productId: 1, email: 1 }, { unique: true });

export const ProductUserModel = model<ProductUserFields>('ProductUser', productUserSchema);

export function toProductUserDto(doc: ProductUserDoc): ProductUserDto {
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    productId: doc.productId.toString(),
    email: doc.email,
    name: doc.name,
    roles: [...doc.roles],
    status: doc.status,
    externalId: doc.externalId ?? null,
    sync: {
      status: doc.syncStatus,
      at: doc.syncAt ? doc.syncAt.toISOString() : null,
      error: doc.syncError ?? null,
    },
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
