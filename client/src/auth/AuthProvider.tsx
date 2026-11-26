import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LoginResponse, MeResponse, PublicUser, ViewAsSession } from '@tce/shared';
import { api, ApiError } from '../api/client.ts';

interface AuthContextValue {
  user: PublicUser | null;
  /** Set while an EDMO staff member views the console as a client (read-only). */
  viewAs: ViewAsSession | null;
  /** True until the first /me request has settled. */
  loading: boolean;
  error: unknown;
  login: (email: string, password: string) => Promise<PublicUser>;
  logout: () => Promise<void>;
  startViewAs: (institutionId: string) => Promise<ViewAsSession>;
  endViewAs: () => Promise<PublicUser>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const ME_KEY = ['me'] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<MeResponse | null> => {
      try {
        return await api.get<MeResponse>('/api/auth/me');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  /** Everything but the session itself: the next screen must not show the previous view. */
  const dropData = useCallback(() => {
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] });
  }, [qc]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.post<LoginResponse>('/api/auth/login', { email, password });
      qc.setQueryData<MeResponse>(ME_KEY, { user: res.user, viewAs: null });
      return res.user;
    },
    [qc],
  );

  const logout = useCallback(async () => {
    await api.post('/api/auth/logout');
    // Update the session first so guards redirect, then drop everything else from the cache.
    qc.setQueryData(ME_KEY, null);
    dropData();
  }, [qc, dropData]);

  const startViewAs = useCallback(
    async (institutionId: string) => {
      const res = await api.post<{ viewAs: ViewAsSession }>(
        `/api/institutions/${institutionId}/view-as`,
      );
      dropData();
      // The session cookie changed: read the client's view back from the server.
      const session = await api.get<MeResponse>('/api/auth/me');
      qc.setQueryData<MeResponse>(ME_KEY, session);
      return res.viewAs;
    },
    [qc, dropData],
  );

  const endViewAs = useCallback(async () => {
    const res = await api.post<MeResponse>('/api/auth/view-as/end');
    dropData();
    qc.setQueryData<MeResponse>(ME_KEY, res);
    return res.user;
  }, [qc, dropData]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: me.data?.user ?? null,
      viewAs: me.data?.viewAs ?? null,
      loading: me.isPending,
      error: me.error,
      login,
      logout,
      startViewAs,
      endViewAs,
    }),
    [me.data, me.isPending, me.error, login, logout, startViewAs, endViewAs],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
