import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateStaffUserInput, StaffUser, UpdateStaffUserInput } from '@tce/shared';
import { api } from './client.ts';

export const staffKeys = { all: ['staff'] as const };

export function useStaff() {
  return useQuery({
    queryKey: staffKeys.all,
    queryFn: () => api.get<{ items: StaffUser[] }>('/api/staff').then((r) => r.items),
  });
}

export function useCreateStaff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateStaffUserInput) =>
      api.post<{ user: StaffUser }>('/api/staff', input).then((r) => r.user),
    onSuccess: () => void qc.invalidateQueries({ queryKey: staffKeys.all }),
  });
}

export function useUpdateStaff() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateStaffUserInput & { id: string }) =>
      api.patch<{ user: StaffUser }>(`/api/staff/${id}`, input).then((r) => r.user),
    onSuccess: () => void qc.invalidateQueries({ queryKey: staffKeys.all }),
  });
}
