import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { OnboardingState, PortfolioRow, UpdateChecklistStepInput } from '@tce/shared';
import { api } from './client.ts';
import { institutionKeys } from './institutions.ts';

export const onboardingKeys = {
  one: (institutionId: string) => ['institution', institutionId, 'onboarding'] as const,
  portfolio: ['portfolio'] as const,
};

const base = (institutionId: string) => `/api/institutions/${institutionId}/onboarding`;

/** The go-live checklist, recomputed from the institution's data on every read. */
export function useOnboarding(institutionId: string) {
  return useQuery({
    queryKey: onboardingKeys.one(institutionId),
    // Work on other screens (contract, catalog, connectors) moves the steps: always refetch.
    staleTime: 0,
    refetchInterval: 30_000,
    queryFn: () =>
      api.get<{ onboarding: OnboardingState }>(base(institutionId)).then((r) => r.onboarding),
  });
}

function useOnboardingMutation<TInput>(
  institutionId: string,
  run: (input: TInput) => Promise<{ onboarding: OnboardingState }>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      qc.setQueryData(onboardingKeys.one(institutionId), result.onboarding);
      // Going live changes the institution itself (status, home screen) and the portfolio.
      void qc.invalidateQueries({ queryKey: institutionKeys.one(institutionId) });
      void qc.invalidateQueries({ queryKey: onboardingKeys.portfolio });
    },
  });
}

export function useUpdateChecklistStep(institutionId: string) {
  return useOnboardingMutation(
    institutionId,
    ({ step, ...input }: UpdateChecklistStepInput & { step: string }) =>
      api.patch<{ onboarding: OnboardingState }>(`${base(institutionId)}/steps/${step}`, input),
  );
}

export function useGoLiveCheck(institutionId: string) {
  return useOnboardingMutation(institutionId, () =>
    api.post<{ onboarding: OnboardingState }>(`${base(institutionId)}/check`),
  );
}

export function useGoLive(institutionId: string) {
  return useOnboardingMutation(institutionId, () =>
    api.post<{ onboarding: OnboardingState }>(`${base(institutionId)}/go-live`),
  );
}

/** The EDMO portfolio: every visible institution with progress, usage and stuck flags. */
export function usePortfolio() {
  return useQuery({
    queryKey: onboardingKeys.portfolio,
    refetchInterval: 60_000,
    queryFn: () =>
      api.get<{ items: PortfolioRow[] }>('/api/institutions/portfolio').then((r) => r.items),
  });
}
