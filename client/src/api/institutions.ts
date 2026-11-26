import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Bucket,
  CreateInstitutionInput,
  CreateInstitutionUserInput,
  Institution,
  InstitutionSummary,
  PublicUser,
  UpdateInstitutionInput,
  ViewAsSession,
  WorkspaceMetrics,
} from '@tce/shared';
import { api } from './client.ts';

export const institutionKeys = {
  all: ['institutions'] as const,
  one: (id: string) => ['institution', id] as const,
  users: (id: string) => ['institution', id, 'users'] as const,
  metrics: (id: string) => ['institution', id, 'metrics'] as const,
  staff: (id: string) => ['institution', id, 'staff'] as const,
};

export interface InstitutionContact {
  id: string;
  name: string;
  email: string;
}

/** The EDMO Admins assigned to an institution. */
export function useInstitutionStaff(id: string) {
  return useQuery({
    queryKey: institutionKeys.staff(id),
    queryFn: () =>
      api
        .get<{ items: InstitutionContact[] }>(`/api/institutions/${id}/staff`)
        .then((r) => r.items),
  });
}

export function useInstitutions() {
  return useQuery({
    queryKey: institutionKeys.all,
    queryFn: () =>
      api.get<{ items: InstitutionSummary[] }>('/api/institutions').then((r) => r.items),
  });
}

export function useInstitution(id: string) {
  return useQuery({
    queryKey: institutionKeys.one(id),
    queryFn: () =>
      api.get<{ institution: Institution }>(`/api/institutions/${id}`).then((r) => r.institution),
    retry: false,
  });
}

export function useInstitutionUsers(id: string) {
  return useQuery({
    queryKey: institutionKeys.users(id),
    queryFn: () =>
      api.get<{ items: PublicUser[] }>(`/api/institutions/${id}/users`).then((r) => r.items),
  });
}

export function useCreateInstitution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateInstitutionInput) =>
      api.post<{ institution: Institution }>('/api/institutions', input).then((r) => r.institution),
    onSuccess: async () => {
      void qc.invalidateQueries({ queryKey: institutionKeys.all });
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
      // An EDMO Admin is assigned to the institution they create: refresh the session's
      // assignments before the new workspace opens, or its screens think they have no access.
      await qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
}

export function useUpdateInstitution(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateInstitutionInput) =>
      api
        .patch<{ institution: Institution }>(`/api/institutions/${id}`, input)
        .then((r) => r.institution),
    onSuccess: (institution) => {
      qc.setQueryData(institutionKeys.one(id), institution);
      void qc.invalidateQueries({ queryKey: institutionKeys.all });
      // The profile is the checklist's first step.
      void qc.invalidateQueries({ queryKey: [...institutionKeys.one(id), 'onboarding'] });
    },
  });
}

export function useCreateInstitutionUser(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateInstitutionUserInput) =>
      api.post<{ user: PublicUser }>(`/api/institutions/${id}/users`, input).then((r) => r.user),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: institutionKeys.users(id) });
      void qc.invalidateQueries({ queryKey: institutionKeys.all });
    },
  });
}

/** EDMO staff: see the console as the client's Client Admin (read-only, audited). */
export function useStartViewAs() {
  return useMutation({
    mutationFn: (institutionId: string) =>
      api.post<{ viewAs: ViewAsSession }>(`/api/institutions/${institutionId}/view-as`),
  });
}

export function useMetrics(id: string) {
  return useQuery({
    queryKey: institutionKeys.metrics(id),
    queryFn: () =>
      api
        .get<{ metrics: WorkspaceMetrics }>(`/api/institutions/${id}/metrics`)
        .then((r) => r.metrics),
  });
}

/** The export download URL; the browser follows it with the session cookie. */
export function exportUrl(
  id: string,
  options: { verifiedOnly: boolean; buckets: Bucket[] },
): string {
  const params = new URLSearchParams();
  if (options.verifiedOnly) params.set('verifiedOnly', '1');
  params.set('buckets', options.buckets.join(','));
  return `/api/institutions/${id}/export?${params.toString()}`;
}
