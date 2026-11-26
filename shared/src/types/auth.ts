import type { Role, UserStatus } from '../constants.js';
import type { Permission, PermissionGrant } from '../permissions.js';
import type { ViewAsSession } from './institution.js';

/**
 * The user shape the API returns. Never includes the password hash. Satisfies
 * `PermissionActor`, so the client runs the same `hasPermission` the server does.
 */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: UserStatus;
  /** The institution a Client Admin or delegate belongs to; null for EDMO staff. */
  institutionId: string | null;
  /** Institutions an EDMO Admin is assigned to (empty for other roles). */
  assignedInstitutionIds: string[];
  /** A delegate's granted permissions (empty for other roles). */
  grants: PermissionGrant[];
  /** When a delegate's access ends; null for no expiry. */
  expiresAt: string | null;
  /** Effective permissions, expanded, for navigation. The server re-checks every route. */
  permissions: Permission[];
  lastLoginAt: string | null;
  createdAt: string;
}

export interface LoginResponse {
  user: PublicUser;
}

/**
 * The session. During a view-as session `user` is the client's view (a read-only Client
 * Admin of that institution) and `viewAs` says whose console it really is.
 */
export interface MeResponse {
  user: PublicUser;
  viewAs: ViewAsSession | null;
}

/** An EDMO staff account as the Super Admin's staff screen lists it. */
export interface StaffUser extends PublicUser {
  assignedInstitutions: { id: string; name: string }[];
}
