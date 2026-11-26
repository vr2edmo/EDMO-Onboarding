import { useInfiniteQuery } from '@tanstack/react-query';
import type { AuditAction, AuditListResponse } from '@tce/shared';
import { api } from './client.ts';

export interface AuditFilters {
  action?: AuditAction | '';
  userId?: string;
}

export const auditKeys = {
  list: (institutionId: string, filters: AuditFilters) =>
    ['institution', institutionId, 'audit', filters] as const,
};

/** An institution's audit log, newest first, loaded a page at a time. */
export function useAuditLog(institutionId: string, filters: AuditFilters) {
  return useInfiniteQuery({
    queryKey: auditKeys.list(institutionId, filters),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      params.set('limit', '50');
      if (filters.action) params.set('action', filters.action);
      if (filters.userId) params.set('userId', filters.userId);
      if (pageParam) params.set('before', pageParam);
      return api.get<AuditListResponse>(`/api/institutions/${institutionId}/audit?${params}`);
    },
    getNextPageParam: (last) => last.nextBefore,
  });
}
