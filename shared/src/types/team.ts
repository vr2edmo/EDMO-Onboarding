import type { InviteStatus, ProductUserRole, ProductUserStatus, SyncStatus } from '../constants.js';
import type { PermissionGrant } from '../permissions.js';
import type { PublicUser } from './auth.js';

/** A delegate as the Team screen lists them: the account plus its invitation state. */
export interface Delegate extends PublicUser {
  invite: {
    status: InviteStatus;
    /** When the set-password link stops working. */
    linkExpiresAt: string | null;
    sentAt: string;
    invitedBy: { id: string; name: string } | null;
  } | null;
  /** True until the delegate has set a password. */
  passwordPending: boolean;
}

/** What the set-password page shows before the password is set. */
export interface InvitePreview {
  institutionName: string;
  email: string;
  name: string;
  invitedBy: string;
  grants: PermissionGrant[];
  /** When the delegate's access itself ends; null for no expiry. */
  accessExpiresAt: string | null;
  linkExpiresAt: string;
}

/** An account inside a standalone product, managed from the console and pushed to the product. */
export interface ProductUser {
  id: string;
  institutionId: string;
  productId: string;
  email: string;
  name: string;
  roles: ProductUserRole[];
  status: ProductUserStatus;
  /** The product's own id for this user, once provisioned. */
  externalId: string | null;
  sync: { status: SyncStatus; at: string | null; error: string | null };
  createdAt: string;
  updatedAt: string;
}
