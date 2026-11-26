import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Notification } from '@tce/shared';
import { api } from './client.ts';

const KEY = ['notifications'] as const;

export function useNotifications() {
  return useQuery({
    queryKey: KEY,
    refetchInterval: 30_000,
    queryFn: () => api.get<{ items: Notification[]; unread: number }>('/api/notifications'),
  });
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') =>
      id === 'all'
        ? api.post('/api/notifications/read-all')
        : api.post(`/api/notifications/${id}/read`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
