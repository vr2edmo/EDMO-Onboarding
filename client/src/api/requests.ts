import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateRequestInput,
  ProductRequest,
  RequestStatus,
  UpdateRequestInput,
} from '@tce/shared';
import { api } from './client.ts';

export const requestKeys = {
  institution: (institutionId: string) => ['institution', institutionId, 'requests'] as const,
  inbox: (filters: InboxFilters) => ['requests', 'inbox', filters] as const,
};

export interface InboxFilters {
  status?: RequestStatus | '';
  open?: boolean;
  institutionId?: string;
}

export function useInstitutionRequests(institutionId: string) {
  return useQuery({
    queryKey: requestKeys.institution(institutionId),
    queryFn: () =>
      api
        .get<{ items: ProductRequest[] }>(`/api/institutions/${institutionId}/requests`)
        .then((r) => r.items),
  });
}

export function useCreateRequest(institutionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRequestInput) =>
      api
        .post<{ request: ProductRequest }>(`/api/institutions/${institutionId}/requests`, input)
        .then((r) => r.request),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: requestKeys.institution(institutionId) }),
  });
}

export function useRequestsInbox(filters: InboxFilters) {
  return useQuery({
    queryKey: requestKeys.inbox(filters),
    queryFn: () => {
      const params = new URLSearchParams();
      if (filters.status) params.set('status', filters.status);
      else if (filters.open) params.set('open', '1');
      if (filters.institutionId) params.set('institutionId', filters.institutionId);
      const qs = params.toString();
      return api
        .get<{ items: ProductRequest[] }>(`/api/requests${qs ? `?${qs}` : ''}`)
        .then((r) => r.items);
    },
  });
}

export function useUpdateRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateRequestInput & { id: string }) =>
      api.patch<{ request: ProductRequest }>(`/api/requests/${id}`, input).then((r) => r.request),
    onSuccess: (request) => {
      void qc.invalidateQueries({ queryKey: ['requests', 'inbox'] });
      void qc.invalidateQueries({ queryKey: requestKeys.institution(request.institutionId) });
    },
  });
}
