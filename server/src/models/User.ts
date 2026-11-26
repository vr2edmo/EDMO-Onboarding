import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  PERMISSIONS,
  ROLES,
  USER_STATUSES,
  isEdmoStaff,
  permissionsFor,
  type Permission,
  type PublicUser,
  type Role,
  type UserStatus,
} from '@tce/shared';

export interface GrantFields {
  permission: Permission;
  resourceType: string | null;
  resourceId: string | null;
}

/**
 * One account. The role decides the shape: EDMO staff have no `institutionId` (an Admin has
 * `assignedInstitutionIds`); a Client Admin or delegate belongs to one institution, and a
 * delegate's access is the list of `grants`, optionally until `expiresAt`.
 *
 * Designed so SSO and MFA can be added without a migration: `passwordHash` is nullable (an
 * SSO-only account has none), and a later `identities` list (provider + subject) or an `mfa`
 * subdocument can be added as optional fields; nothing here assumes a password is the only
 * way in except the login route.
 */
export interface UserFields {
  email: string;
  name: string;
  passwordHash: string | null;
  passwordUpdatedAt: Date | null;
  role: Role;
  status: UserStatus;
  /** Required for Client Admins and delegates; null for EDMO staff. */
  institutionId: Types.ObjectId | null;
  /** Institutions an EDMO Admin works with. Empty for other roles. */
  assignedInstitutionIds: Types.ObjectId[];
  /** A delegate's permissions. Empty for other roles. */
  grants: GrantFields[];
  /** A delegate's access ends at this time; null for no expiry. */
  expiresAt: Date | null;
  /** The Client Admin who invited a delegate. */
  invitedBy: Types.ObjectId | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDoc = HydratedDocument<UserFields>;

const grantSchema = new Schema<GrantFields>(
  {
    permission: { type: String, enum: PERMISSIONS, required: true },
    resourceType: { type: String, default: null },
    resourceId: { type: String, default: null },
  },
  { _id: false },
);

const userSchema = new Schema<UserFields>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    passwordHash: { type: String, default: null },
    passwordUpdatedAt: { type: Date, default: null },
    role: { type: String, enum: ROLES, required: true },
    status: { type: String, enum: USER_STATUSES, required: true, default: 'active' },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', default: null, index: true },
    assignedInstitutionIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Institution' }],
      default: [],
      index: true,
    },
    grants: { type: [grantSchema], default: [] },
    expiresAt: { type: Date, default: null },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'users' },
);

// The role decides which fields make sense; refuse the combinations that would be ambiguous.
userSchema.pre('validate', function () {
  if (isEdmoStaff(this.role)) {
    if (this.institutionId) throw new Error(`${this.role} must not have institutionId`);
    if (this.grants.length) throw new Error(`${this.role} must not have grants`);
    if (this.role === 'super_admin' && this.assignedInstitutionIds.length) {
      throw new Error('super_admin sees every institution; do not assign any');
    }
  } else {
    if (!this.institutionId) throw new Error(`${this.role} requires institutionId`);
    if (this.assignedInstitutionIds.length) {
      throw new Error(`${this.role} must not have assignedInstitutionIds`);
    }
    if (this.role === 'client_admin' && this.grants.length) {
      throw new Error('client_admin permissions come from the role, not grants');
    }
  }
});

export const User = model<UserFields>('User', userSchema);

/** The API shape. Never exposes the password hash. */
export function toPublicUser(doc: UserDoc): PublicUser {
  const base = {
    id: doc._id.toString(),
    email: doc.email,
    name: doc.name,
    role: doc.role,
    status: doc.status,
    institutionId: doc.institutionId ? doc.institutionId.toString() : null,
    assignedInstitutionIds: doc.assignedInstitutionIds.map((id) => id.toString()),
    grants: doc.grants.map((g) => ({
      permission: g.permission,
      resourceType: g.resourceType ?? null,
      resourceId: g.resourceId ?? null,
    })),
    expiresAt: doc.expiresAt ? doc.expiresAt.toISOString() : null,
    lastLoginAt: doc.lastLoginAt ? doc.lastLoginAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
  };
  return { ...base, permissions: permissionsFor(base) };
}
