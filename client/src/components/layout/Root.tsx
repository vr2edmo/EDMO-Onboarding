import { Outlet } from 'react-router';
import { AuthProvider } from '../../auth/AuthProvider.tsx';

/** Route root: provides the session to every screen. */
export function Root() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  );
}
