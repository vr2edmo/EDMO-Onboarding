import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApiKey,
  ApiKeyCreated,
  Product,
  ProductInput,
  Subscription,
  UpdateSubscriptionInput,
  WebhookDelivery,
} from '@tce/shared';
import { api } from './client.ts';

export const productKeys = {
  catalog: (all: boolean) => ['products', all ? 'all' : 'active'] as const,
  subscriptions: (institutionId: string) =>
    ['institution', institutionId, 'subscriptions'] as const,
  apiKeys: (productId: string) => ['products', productId, 'keys'] as const,
  deliveries: (productId: string) => ['products', productId, 'deliveries'] as const,
};

export function useProducts(all = false) {
  return useQuery({
    queryKey: productKeys.catalog(all),
    queryFn: () =>
      api.get<{ items: Product[] }>(`/api/products${all ? '?all=1' : ''}`).then((r) => r.items),
  });
}

export function useSubscriptions(institutionId: string) {
  return useQuery({
    queryKey: productKeys.subscriptions(institutionId),
    queryFn: () =>
      api
        .get<{ items: Subscription[] }>(`/api/institutions/${institutionId}/subscriptions`)
        .then((r) => r.items),
  });
}

function useSubscriptionMutation<TInput>(
  institutionId: string,
  run: (input: TInput) => Promise<{ subscription: Subscription }>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => run(input).then((r) => r.subscription),
    onSuccess: (subscription) => {
      qc.setQueryData<Subscription[]>(productKeys.subscriptions(institutionId), (prev) =>
        prev?.map((s) => (s.product.id === subscription.product.id ? subscription : s)),
      );
      void qc.invalidateQueries({ queryKey: productKeys.subscriptions(institutionId) });
    },
  });
}

export function useEnableProduct(institutionId: string) {
  return useSubscriptionMutation(institutionId, (productId: string) =>
    api.post(`/api/institutions/${institutionId}/subscriptions/${productId}/enable`),
  );
}

export function useDisableProduct(institutionId: string) {
  return useSubscriptionMutation(institutionId, (input: { productId: string; reason: string }) =>
    api.post(`/api/institutions/${institutionId}/subscriptions/${input.productId}/disable`, {
      reason: input.reason,
    }),
  );
}

export function useUpdateSubscription(institutionId: string) {
  return useSubscriptionMutation(
    institutionId,
    (input: { productId: string } & UpdateSubscriptionInput) => {
      const { productId, ...body } = input;
      return api.patch(`/api/institutions/${institutionId}/subscriptions/${productId}`, body);
    },
  );
}

export function useCreateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProductInput) =>
      api.post<{ product: Product }>('/api/products', input).then((r) => r.product),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['products'] }),
  });
}

export function useUpdateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: Partial<ProductInput> & { id: string }) =>
      api.patch<{ product: Product }>(`/api/products/${id}`, input).then((r) => r.product),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['products'] }),
  });
}

export function useApiKeys(productId: string | null) {
  return useQuery({
    queryKey: productKeys.apiKeys(productId ?? ''),
    enabled: productId !== null,
    queryFn: () =>
      api.get<{ items: ApiKey[] }>(`/api/products/${productId}/keys`).then((r) => r.items),
  });
}

export function useCreateApiKey(productId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      api.post<ApiKeyCreated>(`/api/products/${productId}/keys`, { name }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: productKeys.apiKeys(productId) }),
  });
}

export function useRevokeApiKey(productId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (keyId: string) =>
      api.delete<{ key: ApiKey }>(`/api/products/${productId}/keys/${keyId}`).then((r) => r.key),
    onSuccess: () => void qc.invalidateQueries({ queryKey: productKeys.apiKeys(productId) }),
  });
}

export function useWebhookDeliveries(productId: string | null) {
  return useQuery({
    queryKey: productKeys.deliveries(productId ?? ''),
    enabled: productId !== null,
    refetchInterval: 10_000,
    queryFn: () =>
      api
        .get<{ items: WebhookDelivery[] }>(`/api/products/${productId}/deliveries`)
        .then((r) => r.items),
  });
}
