import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AcceptInviteInput,
  CreateInviteInput,
  CreateProductUserInput,
  Delegate,
  InvitePreview,
  LoginResponse,
  ProductUser,
  UpdateDelegateInput,
  UpdateProductUserInput,
} from '@tce/shared';
import { api } from './client.ts';

export const teamKeys = {
  delegates: (institutionId: string) => ['institution', institutionId, 'delegates'] as const,
  productUsers: (institutionId: string, productId: string) =>
    ['institution', institutionId, 'productUsers', productId] as const,
  invite: (token: string) => ['invite', token] as const,
};

export function useDelegates(institutionId: string) {
  return useQuery({
    queryKey: teamKeys.delegates(institutionId),
    queryFn: () =>
      api
        .get<{ items: Delegate[] }>(`/api/institutions/${institutionId}/team/delegates`)
        .then((r) => r.items),
  });
}

export interface DelegateResult {
  delegate: Delegate;
  /** The set-password link, returned on invite and re-send so it can be handed over by hand. */
  link?: string;
}

function useDelegateMutation<TInput>(
  institutionId: string,
  run: (input: TInput) => Promise<DelegateResult>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => run(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: teamKeys.delegates(institutionId) }),
  });
}

const base = (institutionId: string) => `/api/institutions/${institutionId}/team/delegates`;

export function useInviteDelegate(institutionId: string) {
  return useDelegateMutation(institutionId, (input: CreateInviteInput) =>
    api.post(base(institutionId), input),
  );
}
export function useUpdateDelegate(institutionId: string) {
  return useDelegateMutation(
    institutionId,
    ({ id, ...input }: UpdateDelegateInput & { id: string }) =>
      api.patch(`${base(institutionId)}/${id}`, input),
  );
}
export function useDelegateAction(
  institutionId: string,
  action: 'revoke' | 'reinstate' | 'resend',
) {
  return useDelegateMutation(institutionId, (id: string) =>
    api.post(`${base(institutionId)}/${id}/${action}`),
  );
}

export function useInvitePreview(token: string) {
  return useQuery({
    queryKey: teamKeys.invite(token),
    retry: false,
    queryFn: () =>
      api.get<{ invite: InvitePreview }>(`/api/invites/${token}`).then((r) => r.invite),
  });
}

export function useAcceptInvite() {
  return useMutation({
    mutationFn: (input: AcceptInviteInput) =>
      api.post<LoginResponse>('/api/invites/accept', input).then((r) => r.user),
  });
}

export function useProductUsers(institutionId: string, productId: string) {
  return useQuery({
    queryKey: teamKeys.productUsers(institutionId, productId),
    queryFn: () =>
      api
        .get<{ items: ProductUser[] }>(
          `/api/institutions/${institutionId}/products/${productId}/users`,
        )
        .then((r) => r.items),
  });
}

function useProductUserMutation<TInput>(
  institutionId: string,
  productId: string,
  run: (input: TInput) => Promise<{ user: ProductUser }>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => run(input).then((r) => r.user),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: teamKeys.productUsers(institutionId, productId) }),
  });
}

const usersBase = (institutionId: string, productId: string) =>
  `/api/institutions/${institutionId}/products/${productId}/users`;

export function useCreateProductUser(institutionId: string, productId: string) {
  return useProductUserMutation(institutionId, productId, (input: CreateProductUserInput) =>
    api.post(usersBase(institutionId, productId), input),
  );
}
export function useUpdateProductUser(institutionId: string, productId: string) {
  return useProductUserMutation(
    institutionId,
    productId,
    ({ id, ...input }: UpdateProductUserInput & { id: string }) =>
      api.patch(`${usersBase(institutionId, productId)}/${id}`, input),
  );
}
export function useProductUserAction(
  institutionId: string,
  productId: string,
  action: 'deactivate' | 'reactivate' | 'sync',
) {
  return useProductUserMutation(institutionId, productId, (id: string) =>
    api.post(`${usersBase(institutionId, productId)}/${id}/${action}`),
  );
}
