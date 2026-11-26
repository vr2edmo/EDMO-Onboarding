import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BillingEstimate,
  Invoice,
  InvoiceInput,
  InvoiceUpdateInput,
  UsageSummary,
} from '@tce/shared';
import { api } from './client.ts';

export const usageKeys = {
  summary: (institutionId: string) => ['institution', institutionId, 'usage'] as const,
  estimate: (institutionId: string) =>
    ['institution', institutionId, 'billing', 'estimate'] as const,
  invoices: (institutionId: string) => ['institution', institutionId, 'invoices'] as const,
};

export function useUsage(institutionId: string) {
  return useQuery({
    queryKey: usageKeys.summary(institutionId),
    refetchInterval: 60_000,
    queryFn: () =>
      api
        .get<{ summary: UsageSummary }>(`/api/institutions/${institutionId}/usage`)
        .then((r) => r.summary),
  });
}

export function useBillingEstimate(institutionId: string) {
  return useQuery({
    queryKey: usageKeys.estimate(institutionId),
    queryFn: () =>
      api
        .get<{ estimate: BillingEstimate }>(`/api/institutions/${institutionId}/usage/estimate`)
        .then((r) => r.estimate),
  });
}

export function useInvoices(institutionId: string) {
  return useQuery({
    queryKey: usageKeys.invoices(institutionId),
    queryFn: () =>
      api
        .get<{ items: Invoice[] }>(`/api/institutions/${institutionId}/invoices`)
        .then((r) => r.items),
  });
}

export function useCreateInvoice(institutionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: InvoiceInput & { file: File | null }) => {
      const form = new FormData();
      form.append('number', input.number);
      form.append('periodStart', input.periodStart);
      form.append('periodEnd', input.periodEnd);
      form.append('amount', String(input.amount));
      form.append('status', input.status);
      form.append('notes', input.notes ?? '');
      if (input.file) form.append('file', input.file);
      return api
        .upload<{ invoice: Invoice }>(`/api/institutions/${institutionId}/invoices`, form)
        .then((r) => r.invoice);
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: usageKeys.invoices(institutionId) }),
  });
}

export function useUpdateInvoice(institutionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: InvoiceUpdateInput & { id: string }) =>
      api
        .patch<{ invoice: Invoice }>(`/api/institutions/${institutionId}/invoices/${id}`, input)
        .then((r) => r.invoice),
    onSuccess: () => void qc.invalidateQueries({ queryKey: usageKeys.invoices(institutionId) }),
  });
}

export function invoiceFileUrl(institutionId: string, invoiceId: string): string {
  return `/api/institutions/${institutionId}/invoices/${invoiceId}/file`;
}
