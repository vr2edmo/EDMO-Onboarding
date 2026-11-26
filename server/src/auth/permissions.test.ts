import { describe, expect, it } from 'vitest';
import {
  DELEGATE_GRANTABLE_PERMISSIONS,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  canAccessInstitution,
  expandPermissions,
  hasPermission,
  permissionsFor,
  type PermissionActor,
} from '@tce/shared';

const A = '000000000000000000000001';
const B = '000000000000000000000002';

function actor(partial: Partial<PermissionActor> & Pick<PermissionActor, 'role'>): PermissionActor {
  return {
    status: 'active',
    institutionId: null,
    assignedInstitutionIds: [],
    grants: [],
    expiresAt: null,
    ...partial,
  };
}

describe('permission model', () => {
  it('every role bundle and grantable permission names a known permission', () => {
    for (const perms of Object.values(ROLE_PERMISSIONS)) {
      for (const p of perms) expect(PERMISSIONS).toContain(p);
    }
    expect(DELEGATE_GRANTABLE_PERMISSIONS).not.toContain('team.manage');
    expect(DELEGATE_GRANTABLE_PERMISSIONS).toContain('catalog.verify');
    expect(DELEGATE_GRANTABLE_PERMISSIONS).toContain('connectors.manage');
  });

  it('expands implied permissions once, in catalogue order', () => {
    expect(expandPermissions(['catalog.verify'])).toEqual(['catalog.view', 'catalog.verify']);
    expect(expandPermissions(['contracts.manage'])).toEqual([
      'contracts.manage',
      'usage.view',
      'billing.view',
    ]);
  });

  it('a Super Admin holds everything, everywhere', () => {
    const u = actor({ role: 'super_admin' });
    for (const p of PERMISSIONS) expect(hasPermission(u, p, { institutionId: A })).toBe(true);
    expect(hasPermission(u, 'staff.manage')).toBe(true);
    expect(canAccessInstitution(u, B)).toBe(true);
  });

  it('an EDMO Admin is limited to assigned institutions and has no Super Admin powers', () => {
    const u = actor({ role: 'admin', assignedInstitutionIds: [A] });
    expect(canAccessInstitution(u, A)).toBe(true);
    expect(canAccessInstitution(u, B)).toBe(false);
    expect(hasPermission(u, 'contracts.manage', { institutionId: A })).toBe(true);
    expect(hasPermission(u, 'contracts.manage', { institutionId: B })).toBe(false);
    expect(hasPermission(u, 'institutions.create')).toBe(true);
    expect(hasPermission(u, 'staff.manage')).toBe(false);
    expect(hasPermission(u, 'productCatalog.manage')).toBe(false);
  });

  it('a Client Admin acts only in their own institution', () => {
    const u = actor({ role: 'client_admin', institutionId: A });
    expect(hasPermission(u, 'products.manage', { institutionId: A })).toBe(true);
    expect(hasPermission(u, 'catalog.view', { institutionId: A })).toBe(true);
    expect(hasPermission(u, 'products.manage', { institutionId: B })).toBe(false);
    expect(hasPermission(u, 'products.manage')).toBe(false);
    expect(hasPermission(u, 'institutions.create')).toBe(false);
    expect(hasPermission(u, 'clientAdmins.manage', { institutionId: A })).toBe(false);
    expect(hasPermission(u, 'contracts.manage', { institutionId: A })).toBe(false);
  });

  it('a delegate has exactly their grants, with implied views', () => {
    const u = actor({
      role: 'delegate',
      institutionId: A,
      grants: [{ permission: 'catalog.verify', resourceType: null, resourceId: null }],
    });
    expect(permissionsFor(u)).toEqual(['catalog.view', 'catalog.verify']);
    expect(hasPermission(u, 'catalog.verify', { institutionId: A })).toBe(true);
    expect(hasPermission(u, 'catalog.view', { institutionId: A })).toBe(true);
    expect(hasPermission(u, 'catalog.manage', { institutionId: A })).toBe(false);
    expect(hasPermission(u, 'audit.view', { institutionId: A })).toBe(false);
    expect(hasPermission(u, 'catalog.verify', { institutionId: B })).toBe(false);
  });

  it('a resource-scoped grant covers that resource and the list, not other resources', () => {
    const u = actor({
      role: 'delegate',
      institutionId: A,
      grants: [
        { permission: 'connectors.manage', resourceType: 'connector', resourceId: 'banner' },
      ],
    });
    const scope = { institutionId: A, resourceType: 'connector' };
    expect(hasPermission(u, 'connectors.manage', { ...scope, resourceId: 'banner' })).toBe(true);
    expect(hasPermission(u, 'connectors.view', { institutionId: A })).toBe(true);
    expect(hasPermission(u, 'connectors.manage', { ...scope, resourceId: 'tes' })).toBe(false);
    expect(hasPermission(u, 'connectors.approve', { ...scope, resourceId: 'banner' })).toBe(false);
  });

  it('a disabled account or an expired delegate holds nothing', () => {
    const disabled = actor({ role: 'client_admin', institutionId: A, status: 'disabled' });
    expect(permissionsFor(disabled)).toEqual([]);
    expect(canAccessInstitution(disabled, A)).toBe(false);

    const expired = actor({
      role: 'delegate',
      institutionId: A,
      grants: [{ permission: 'catalog.verify', resourceType: null, resourceId: null }],
      expiresAt: '2020-01-01T00:00:00.000Z',
    });
    expect(hasPermission(expired, 'catalog.verify', { institutionId: A })).toBe(false);
    const future = { ...expired, expiresAt: '2999-01-01T00:00:00.000Z' };
    expect(hasPermission(future, 'catalog.verify', { institutionId: A })).toBe(true);
  });
});
