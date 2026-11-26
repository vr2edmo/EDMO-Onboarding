import { Navigate, Outlet, useLocation } from 'react-router';
import type { Permission, Role } from '@tce/shared';
import { useAuth } from './AuthProvider.tsx';
import { useCan } from './permissions.ts';
import { homePathFor } from './paths.ts';
import { FullPageSpinner } from '../components/ui/Spinner.tsx';
import { FullPageError } from '../components/ui/States.tsx';

/** Blocks the subtree until a session exists; otherwise sends the user to sign in. */
export function RequireAuth() {
  const { user, loading, error } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageSpinner label="Checking your session" />;
  if (error) return <FullPageError error={error} />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

export function RequireRole({ roles }: { roles: Role[] }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to={homePathFor(user)} replace />;
  return <Outlet />;
}

/** Routes behind a global permission (EDMO staff screens). Others go home. */
export function RequirePermission({ permission }: { permission: Permission }) {
  const { user } = useAuth();
  const can = useCan();
  if (!user) return <Navigate to="/login" replace />;
  if (!can(permission)) return <Navigate to={homePathFor(user)} replace />;
  return <Outlet />;
}

export function HomeRedirect() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={homePathFor(user)} replace />;
}
