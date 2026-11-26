import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  AUDIT_ACTIONS,
  AUDIT_TARGET_TYPES,
  BUCKETS,
  ROLES,
  type AuditAction,
  type AuditEntry,
  type AuditTargetType,
  type Bucket,
  type Role,
} from '@tce/shared';

/**
 * One audited action: who, when, in which institution, on what, and the values before and
 * after. Record review actions (edit, verify…) also carry the record id, bucket, key and
 * field so the record's History tab can filter on them. The actor's name, email and role are
 * copied in so the log still reads well after the account is removed. Nothing is ever
 * deleted from this collection.
 */
export interface AuditLogFields {
  /** Null for actions outside any institution (EDMO staff management). */
  institutionId: Types.ObjectId | null;
  action: AuditAction;
  target: { type: AuditTargetType; id: Types.ObjectId | null; label: string };
  recordId: Types.ObjectId | null;
  bucket: Bucket | null;
  key: string | null;
  /** Null when the whole record was affected (verify record, add, delete, restore). */
  field: string | null;
  oldValue: unknown;
  newValue: unknown;
  userId: Types.ObjectId;
  userName: string;
  userEmail: string;
  userRole: Role | null;
  createdAt: Date;
}

export type AuditLogDoc = HydratedDocument<AuditLogFields>;

const auditLogSchema = new Schema<AuditLogFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', default: null },
    action: { type: String, enum: AUDIT_ACTIONS, required: true },
    target: {
      type: { type: String, enum: AUDIT_TARGET_TYPES, required: true },
      id: { type: Schema.Types.ObjectId, default: null },
      label: { type: String, required: true, default: '' },
    },
    recordId: { type: Schema.Types.ObjectId, ref: 'Record', default: null },
    bucket: { type: String, enum: [...BUCKETS, null], default: null },
    key: { type: String, default: null },
    field: { type: String, default: null },
    oldValue: { type: Schema.Types.Mixed, default: null },
    newValue: { type: Schema.Types.Mixed, default: null },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true },
    userEmail: { type: String, required: true },
    userRole: { type: String, enum: [...ROLES, null], default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'auditLog', minimize: false },
);

auditLogSchema.index({ recordId: 1, createdAt: -1 });
auditLogSchema.index({ institutionId: 1, createdAt: -1 });
auditLogSchema.index({ institutionId: 1, action: 1, createdAt: -1 });
auditLogSchema.index({ institutionId: 1, userId: 1, createdAt: -1 });

export const AuditLog = model<AuditLogFields>('AuditLog', auditLogSchema);

export function toAuditEntry(doc: AuditLogDoc): AuditEntry {
  // Entries written before the console had a target: a record action with its key.
  const target = doc.target?.type
    ? doc.target
    : { type: 'record' as const, id: doc.recordId, label: doc.key ?? '' };
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId ? doc.institutionId.toString() : null,
    action: doc.action,
    target: { type: target.type, id: target.id ? target.id.toString() : null, label: target.label },
    recordId: doc.recordId ? doc.recordId.toString() : null,
    bucket: doc.bucket ?? null,
    key: doc.key ?? null,
    field: doc.field ?? null,
    oldValue: doc.oldValue ?? null,
    newValue: doc.newValue ?? null,
    user: {
      id: doc.userId.toString(),
      name: doc.userName,
      email: doc.userEmail,
      role: doc.userRole ?? null,
    },
    createdAt: doc.createdAt.toISOString(),
  };
}
