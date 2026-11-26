import type { Role } from './constants.js';

/**
 * Every permission the console knows, in one place. Roles are bundles of these; a delegate
 * holds an explicit list of grants instead of a bundle. Routes check a permission, never a
 * role, so adding a capability means adding a permission here and checking it on the route.
 *
 * Permissions marked `global` apply across institutions (EDMO staff work); the rest are
 * scoped to one institution. Later phases add routes for the permissions they introduce; the
 * list is complete now so no phase has to migrate users.
 */
export const PERMISSIONS = [
  // Institution profile and the staff view of all institutions
  'institution.view',
  'institution.manage',
  'institution.viewAs',
  'institution.goLive',
  'institutions.create',
  'portfolio.view',
  // Catalog module (the existing extraction tool)
  'catalog.view',
  'catalog.manage',
  'catalog.verify',
  // Team: client admins and delegates
  'team.view',
  'team.manage',
  'clientAdmins.manage',
  // Audit log
  'audit.view',
  // Products and subscriptions (Phase 1)
  'products.view',
  'products.manage',
  // Requests (Phase 1)
  'requests.view',
  'requests.create',
  'requests.manage',
  // Contracts, invoices, usage and billing (Phases 1–2)
  'contracts.manage',
  'invoices.manage',
  'usage.view',
  'billing.view',
  // Standalone product users (Phase 3)
  'productUsers.manage',
  // Connectors (Phases 4–5)
  'connectors.view',
  'connectors.manage',
  'connectors.approve',
  // Super Admin only
  'staff.manage',
  'productCatalog.manage',
  'apiKeys.manage',
  'settings.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<Permission, string> = {
  'institution.view': 'View the institution profile',
  'institution.manage': 'Edit the institution profile',
  'institution.viewAs': 'View the console as the client',
  'institution.goLive': 'Run the go-live check and mark the institution live',
  'institutions.create': 'Create institutions',
  'portfolio.view': 'See the portfolio of institutions',
  'catalog.view': 'View catalog sources and extracted data',
  'catalog.manage': 'Add catalog sources, run extraction and export',
  'catalog.verify': 'Review and verify extracted catalog data',
  'team.view': 'View the team',
  'team.manage': 'Invite and manage delegates',
  'clientAdmins.manage': 'Provision Client Admins',
  'audit.view': 'View the audit log',
  'products.view': 'View products',
  'products.manage': 'Turn contracted products on or off',
  'requests.view': 'View requests',
  'requests.create': 'Create requests to EDMO',
  'requests.manage': 'Work the requests inbox',
  'contracts.manage': 'Enter contracts and rate cards',
  'invoices.manage': 'Upload invoices',
  'usage.view': 'View usage',
  'billing.view': 'View contract terms, rates and invoices',
  'productUsers.manage': 'Manage standalone product users',
  'connectors.view': 'View connectors',
  'connectors.manage': 'Set up and run connectors',
  'connectors.approve': 'Approve connector go-live',
  'staff.manage': 'Manage EDMO staff accounts',
  'productCatalog.manage': 'Manage the product catalog',
  'apiKeys.manage': 'Manage product API keys',
  'settings.manage': 'Manage global settings',
};

/** Permissions that are not tied to one institution. */
export const GLOBAL_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'institutions.create',
  'portfolio.view',
  'staff.manage',
  'productCatalog.manage',
  'apiKeys.manage',
  'settings.manage',
]);

/**
 * A permission that includes another: managing implies viewing. Grants and bundles list only
 * the stronger one; `expandPermissions` adds the implied ones.
 */
export const PERMISSION_IMPLIES: Partial<Record<Permission, readonly Permission[]>> = {
  'institution.manage': ['institution.view'],
  'institution.viewAs': ['institution.view'],
  'institution.goLive': ['institution.view'],
  'catalog.manage': ['catalog.view'],
  'catalog.verify': ['catalog.view'],
  'team.manage': ['team.view'],
  'clientAdmins.manage': ['team.view'],
  'products.manage': ['products.view'],
  'requests.create': ['requests.view'],
  'requests.manage': ['requests.view'],
  'connectors.manage': ['connectors.view'],
  'connectors.approve': ['connectors.view'],
  'contracts.manage': ['billing.view', 'usage.view'],
  'invoices.manage': ['billing.view'],
};

/** What a Client Admin can do in their own institution. */
const CLIENT_ADMIN_PERMISSIONS: readonly Permission[] = [
  'institution.manage',
  'catalog.manage',
  'catalog.verify',
  'team.manage',
  'audit.view',
  'products.manage',
  'requests.create',
  'usage.view',
  'billing.view',
  'productUsers.manage',
  'connectors.manage',
  'connectors.approve',
];

/** An EDMO Admin: everything a Client Admin can, in assigned institutions, plus EDMO's side. */
const ADMIN_PERMISSIONS: readonly Permission[] = [
  ...CLIENT_ADMIN_PERMISSIONS,
  'institution.viewAs',
  'institution.goLive',
  'institutions.create',
  'portfolio.view',
  'clientAdmins.manage',
  'requests.manage',
  'contracts.manage',
  'invoices.manage',
];

const SUPER_ADMIN_PERMISSIONS: readonly Permission[] = [
  ...ADMIN_PERMISSIONS,
  'staff.manage',
  'productCatalog.manage',
  'apiKeys.manage',
  'settings.manage',
];

/** Role bundles. A delegate's permissions come from their grants, not from the role. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  super_admin: SUPER_ADMIN_PERMISSIONS,
  admin: ADMIN_PERMISSIONS,
  client_admin: CLIENT_ADMIN_PERMISSIONS,
  delegate: [],
};

/**
 * What a Client Admin may grant a delegate: their own permissions minus team management,
 * so a delegate can never invite delegates. The inviter's own permissions cap this further.
 */
export const DELEGATE_GRANTABLE_PERMISSIONS: readonly Permission[] =
  CLIENT_ADMIN_PERMISSIONS.filter((p) => p !== 'team.manage');

/** How the delegate checklist groups the grantable permissions. */
export const DELEGATE_PERMISSION_GROUPS: { label: string; permissions: readonly Permission[] }[] = [
  { label: 'Catalog', permissions: ['catalog.verify', 'catalog.manage'] },
  { label: 'Products and requests', permissions: ['products.manage', 'requests.create'] },
  { label: 'Connectors', permissions: ['connectors.manage', 'connectors.approve'] },
  { label: 'Usage and billing', permissions: ['usage.view', 'billing.view'] },
  { label: 'Account', permissions: ['institution.manage', 'audit.view', 'productUsers.manage'] },
];

/**
 * The grants an inviter may hand out: the grantable list, minus anything the inviter does not
 * hold in that institution. Returns the permissions that were refused, so the caller can say
 * which.
 */
export function refusedGrants(
  inviter: PermissionActor,
  institutionId: string,
  permissions: readonly Permission[],
): Permission[] {
  return permissions.filter(
    (p) =>
      !DELEGATE_GRANTABLE_PERMISSIONS.includes(p) || !hasPermission(inviter, p, { institutionId }),
  );
}

/** A permission held by a delegate, optionally limited to one resource (e.g. one connector). */
export interface PermissionGrant {
  permission: Permission;
  /** e.g. "connector"; null when the grant covers every resource of that kind. */
  resourceType: string | null;
  resourceId: string | null;
}

/** What the permission functions need to know about a user. `PublicUser` satisfies it. */
export interface PermissionActor {
  role: Role;
  status: 'active' | 'disabled';
  /** The institution a Client Admin or delegate belongs to; null for EDMO staff. */
  institutionId: string | null;
  /** Institutions an EDMO Admin is assigned to; ignored for other roles. */
  assignedInstitutionIds: readonly string[];
  /** A delegate's grants; ignored for other roles. */
  grants: readonly PermissionGrant[];
  /** ISO date after which a delegate's access ends; null for no expiry. */
  expiresAt: string | null;
}

export interface PermissionScope {
  institutionId?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
}

export const EDMO_STAFF_ROLES: readonly Role[] = ['super_admin', 'admin'];

export function isEdmoStaff(role: Role): boolean {
  return EDMO_STAFF_ROLES.includes(role);
}

/** Adds every permission implied by the ones given, in a stable order. */
export function expandPermissions(permissions: Iterable<Permission>): Permission[] {
  const set = new Set<Permission>();
  const add = (p: Permission) => {
    if (set.has(p)) return;
    set.add(p);
    for (const implied of PERMISSION_IMPLIES[p] ?? []) add(implied);
  };
  for (const p of permissions) add(p);
  return PERMISSIONS.filter((p) => set.has(p));
}

/** True when the account can act at all: active and, for a delegate, not expired. */
export function isActive(user: PermissionActor, now: Date = new Date()): boolean {
  if (user.status !== 'active') return false;
  if (user.expiresAt && Date.parse(user.expiresAt) <= now.getTime()) return false;
  return true;
}

/**
 * The permissions a user holds anywhere (unscoped). For a delegate this is the expanded set of
 * their grants; the scoping to one resource is applied by `hasPermission`.
 */
export function permissionsFor(user: PermissionActor, now: Date = new Date()): Permission[] {
  if (!isActive(user, now)) return [];
  if (user.role === 'delegate') return expandPermissions(user.grants.map((g) => g.permission));
  // A role this build does not know (a pre-migration account) holds nothing.
  return expandPermissions(ROLE_PERMISSIONS[user.role] ?? []);
}

/**
 * Whether the user holds a permission anywhere, ignoring the institution: for screens that
 * span institutions (the requests inbox), where each item is then checked with
 * `canAccessInstitution`.
 */
export function holdsPermission(
  user: PermissionActor,
  permission: Permission,
  now: Date = new Date(),
): boolean {
  return permissionsFor(user, now).includes(permission);
}

/** Whether the user may touch this institution's data at all (tenant isolation). */
export function canAccessInstitution(
  user: PermissionActor,
  institutionId: string,
  now: Date = new Date(),
): boolean {
  if (!isActive(user, now)) return false;
  switch (user.role) {
    case 'super_admin':
      return true;
    case 'admin':
      return user.assignedInstitutionIds.includes(institutionId);
    case 'client_admin':
    case 'delegate':
      return user.institutionId === institutionId;
  }
}

/**
 * The one check every route and every navigation item uses.
 *
 * - A global permission ignores the scope.
 * - An institution-scoped permission needs `scope.institutionId` and tenant access to it.
 * - A delegate's grant limited to a resource satisfies a check for that resource, or a check
 *   with no resource (the list screen); it never satisfies a check for another resource.
 */
export function hasPermission(
  user: PermissionActor,
  permission: Permission,
  scope: PermissionScope = {},
  now: Date = new Date(),
): boolean {
  if (!isActive(user, now)) return false;
  const held = permissionsFor(user, now);
  if (!held.includes(permission)) return false;
  if (GLOBAL_PERMISSIONS.has(permission)) return true;
  if (!scope.institutionId || !canAccessInstitution(user, scope.institutionId, now)) return false;
  if (user.role !== 'delegate') return true;
  return user.grants.some((g) => grantCovers(g, permission, scope));
}

function grantCovers(g: PermissionGrant, permission: Permission, scope: PermissionScope): boolean {
  const implied = expandPermissions([g.permission]);
  if (!implied.includes(permission)) return false;
  if (!g.resourceId) return true; // unscoped grant
  if (!scope.resourceId) return true; // list-level check; the resource is filtered elsewhere
  return g.resourceType === (scope.resourceType ?? null) && g.resourceId === scope.resourceId;
}
