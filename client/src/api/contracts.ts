import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Contract, ContractInput } from '@tce/shared';
import { api } from './client.ts';
import { productKeys } from './products.ts';

export const contractKeys = {
  list: (institutionId: string) => ['institution', institutionId, 'contracts'] as const,
};

export function useContracts(institutionId: string) {
  return useQuery({
    queryKey: contractKeys.list(institutionId),
    queryFn: () =>
      api
        .get<{ items: Contract[] }>(`/api/institutions/${institutionId}/contracts`)
        .then((r) => r.items),
  });
}

function useContractMutation<TInput>(
  institutionId: string,
  run: (input: TInput) => Promise<{ contract: Contract }>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => run(input).then((r) => r.contract),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: contractKeys.list(institutionId) });
      void qc.invalidateQueries({ queryKey: productKeys.subscriptions(institutionId) });
    },
  });
}

export function useCreateContract(institutionId: string) {
  return useContractMutation(institutionId, (input: ContractInput) =>
    api.post(`/api/institutions/${institutionId}/contracts`, input),
  );
}

export function useAmendContract(institutionId: string) {
  return useContractMutation(institutionId, (input: ContractInput & { contractId: string }) => {
    const { contractId, ...body } = input;
    return api.post(`/api/institutions/${institutionId}/contracts/${contractId}/amend`, body);
  });
}

export function useUploadSow(institutionId: string) {
  return useContractMutation(institutionId, (input: { contractId: string; file: File }) => {
    const form = new FormData();
    form.append('file', input.file);
    return api.upload(`/api/institutions/${institutionId}/contracts/${input.contractId}/sow`, form);
  });
}

export function sowUrl(institutionId: string, contractId: string): string {
  return `/api/institutions/${institutionId}/contracts/${contractId}/sow`;
}
