import { useCallback } from 'react';
import { hasPermission, type Permission, type PermissionScope } from '@tce/shared';
import { useAuth } from './AuthProvider.tsx';

/**
 * The client-side permission check, the same function the server runs on every route. Use
 * it to decide what to show; the server decides what is allowed.
 */
export function useCan(): (permission: Permission, scope?: PermissionScope) => boolean {
  const { user } = useAuth();
  return useCallback(
    (permission: Permission, scope?: PermissionScope) =>
      user ? hasPermission(user, permission, scope) : false,
    [user],
  );
}

/** `useCan` bound to one institution, for the workspace screens. */
export function useCanIn(institutionId: string): (permission: Permission) => boolean {
  const can = useCan();
  return useCallback(
    (permission: Permission) => can(permission, { institutionId }),
    [can, institutionId],
  );
}
