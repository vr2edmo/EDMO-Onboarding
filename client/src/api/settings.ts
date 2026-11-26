import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConsoleSettings, SettingsInput } from '@tce/shared';
import { api } from './client.ts';

const KEY = ['settings'] as const;

export function useSettings() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api.get<{ settings: ConsoleSettings }>('/api/settings').then((r) => r.settings),
  });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SettingsInput) =>
      api.put<{ settings: ConsoleSettings }>('/api/settings', input).then((r) => r.settings),
    onSuccess: (settings) => qc.setQueryData(KEY, settings),
  });
}
