import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  REQUEST_STATUSES,
  REQUEST_TYPES,
  ROLES,
  type ProductRequest as ProductRequestDto,
  type RequestStatus,
  type RequestType,
  type Role,
} from '@tce/shared';

export interface RequestHistoryFields {
  status: RequestStatus;
  comment: string | null;
  byId: Types.ObjectId;
  byName: string;
  byRole: Role | null;
  at: Date;
}

/** A client's request to EDMO. Every status change is appended to `history`. */
export interface ProductRequestFields {
  institutionId: Types.ObjectId;
  institutionName: string;
  type: RequestType;
  productId: Types.ObjectId | null;
  productName: string | null;
  subFeatureKey: string | null;
  quantity: number | null;
  notes: string;
  status: RequestStatus;
  history: RequestHistoryFields[];
  createdBy: Types.ObjectId;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ProductRequestDoc = HydratedDocument<ProductRequestFields>;

const historySchema = new Schema<RequestHistoryFields>(
  {
    status: { type: String, enum: REQUEST_STATUSES, required: true },
    comment: { type: String, default: null },
    byId: { type: Schema.Types.ObjectId, required: true },
    byName: { type: String, required: true },
    byRole: { type: String, enum: [...ROLES, null], default: null },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const requestSchema = new Schema<ProductRequestFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    institutionName: { type: String, required: true },
    type: { type: String, enum: REQUEST_TYPES, required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', default: null },
    productName: { type: String, default: null },
    subFeatureKey: { type: String, default: null },
    quantity: { type: Number, default: null },
    notes: { type: String, default: '' },
    status: { type: String, enum: REQUEST_STATUSES, required: true },
    history: { type: [historySchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: true, collection: 'requests' },
);

requestSchema.index({ institutionId: 1, createdAt: -1 });
requestSchema.index({ status: 1, createdAt: -1 });

export const ProductRequestModel = model<ProductRequestFields>('ProductRequest', requestSchema);

export function toRequestDto(doc: ProductRequestDoc): ProductRequestDto {
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    institutionName: doc.institutionName,
    type: doc.type,
    productId: doc.productId ? doc.productId.toString() : null,
    productName: doc.productName ?? null,
    subFeatureKey: doc.subFeatureKey ?? null,
    quantity: doc.quantity ?? null,
    notes: doc.notes,
    status: doc.status,
    history: doc.history.map((h) => ({
      status: h.status,
      comment: h.comment ?? null,
      by: { id: h.byId.toString(), name: h.byName, role: h.byRole ?? null },
      at: h.at.toISOString(),
    })),
    createdBy: { id: doc.createdBy.toString(), name: doc.createdByName },
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
