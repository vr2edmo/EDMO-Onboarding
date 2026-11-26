import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Connector,
  ConnectorDefinition,
  ConnectorRun,
  ConnectorRunSummary,
  CreateConnectorInput,
  InviteConnectorDelegateInput,
  RuleConflict,
  UpdateConnectorInput,
} from '@tce/shared';
import { api } from './client.ts';

export const connectorKeys = {
  definitions: (institutionId: string) =>
    ['institution', institutionId, 'connectorDefinitions'] as const,
  list: (institutionId: string) => ['institution', institutionId, 'connectors'] as const,
  one: (institutionId: string, id: string) =>
    ['institution', institutionId, 'connectors', id] as const,
  runs: (institutionId: string, id: string) =>
    ['institution', institutionId, 'connectors', id, 'runs'] as const,
  run: (institutionId: string, id: string, runId: string) =>
    ['institution', institutionId, 'connectors', id, 'runs', runId] as const,
  conflicts: (institutionId: string) => ['institution', institutionId, 'ruleConflicts'] as const,
};

const base = (institutionId: string) => `/api/institutions/${institutionId}/connectors`;

export function useConnectorDefinitions(institutionId: string) {
  return useQuery({
    queryKey: connectorKeys.definitions(institutionId),
    staleTime: 5 * 60_000,
    queryFn: () =>
      api
        .get<{ items: ConnectorDefinition[] }>(`${base(institutionId)}/definitions`)
        .then((r) => r.items),
  });
}

export function useConnectors(institutionId: string) {
  return useQuery({
    queryKey: connectorKeys.list(institutionId),
    refetchInterval: 30_000,
    queryFn: () => api.get<{ items: Connector[] }>(base(institutionId)).then((r) => r.items),
  });
}

export function useConnector(institutionId: string, id: string) {
  return useQuery({
    queryKey: connectorKeys.one(institutionId, id),
    queryFn: () =>
      api.get<{ connector: Connector }>(`${base(institutionId)}/${id}`).then((r) => r.connector),
  });
}

export function useConnectorRuns(institutionId: string, id: string) {
  return useQuery({
    queryKey: connectorKeys.runs(institutionId, id),
    queryFn: () =>
      api
        .get<{ items: ConnectorRunSummary[] }>(`${base(institutionId)}/${id}/runs`)
        .then((r) => r.items),
  });
}

/** The conflict queue: rules where a campus system and EDMO disagree, waiting for a person. */
export function useRuleConflicts(institutionId: string) {
  return useQuery({
    queryKey: connectorKeys.conflicts(institutionId),
    queryFn: () =>
      api.get<{ items: RuleConflict[] }>(`${base(institutionId)}/conflicts`).then((r) => r.items),
  });
}

export function useConnectorRun(institutionId: string, id: string, runId: string | null) {
  return useQuery({
    queryKey: connectorKeys.run(institutionId, id, runId ?? ''),
    enabled: runId !== null,
    queryFn: () =>
      api
        .get<{ run: ConnectorRun }>(`${base(institutionId)}/${id}/runs/${runId}`)
        .then((r) => r.run),
  });
}

function useConnectorMutation<TInput, TResult extends { connector: Connector }>(
  institutionId: string,
  run: (input: TInput) => Promise<TResult>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      qc.setQueryData(connectorKeys.one(institutionId, result.connector.id), result.connector);
      void qc.invalidateQueries({ queryKey: connectorKeys.list(institutionId) });
      void qc.invalidateQueries({
        queryKey: connectorKeys.runs(institutionId, result.connector.id),
      });
      void qc.invalidateQueries({ queryKey: connectorKeys.conflicts(institutionId) });
    },
  });
}

export function useCreateConnector(institutionId: string) {
  return useConnectorMutation(institutionId, (input: CreateConnectorInput) =>
    api.post<{ connector: Connector }>(base(institutionId), input),
  );
}
export function useUpdateConnector(institutionId: string) {
  return useConnectorMutation(
    institutionId,
    ({ id, ...input }: UpdateConnectorInput & { id: string }) =>
      api.patch<{ connector: Connector }>(`${base(institutionId)}/${id}`, input),
  );
}
export function useCompleteConnector(institutionId: string) {
  return useConnectorMutation(institutionId, (id: string) =>
    api.post<{ connector: Connector }>(`${base(institutionId)}/${id}/complete`),
  );
}
export function useTestConnector(institutionId: string) {
  return useConnectorMutation(institutionId, (id: string) =>
    api.post<{ run: ConnectorRun; connector: Connector }>(`${base(institutionId)}/${id}/test`),
  );
}
export function useRunConnector(institutionId: string) {
  return useConnectorMutation(
    institutionId,
    ({ id, kind }: { id: string; kind: 'dry_run' | 'run' }) =>
      api.post<{ run: ConnectorRun; connector: Connector }>(`${base(institutionId)}/${id}/run`, {
        kind,
      }),
  );
}
export function useApproveConnector(institutionId: string) {
  return useConnectorMutation(institutionId, (id: string) =>
    api.post<{ connector: Connector }>(`${base(institutionId)}/${id}/approve`),
  );
}
export function useClearSecret(institutionId: string) {
  return useConnectorMutation(institutionId, ({ id, key }: { id: string; key: string }) =>
    api.delete<{ connector: Connector }>(`${base(institutionId)}/${id}/secrets/${key}`),
  );
}
export function useInviteConnectorDelegate(institutionId: string) {
  return useConnectorMutation(
    institutionId,
    ({ id, ...input }: InviteConnectorDelegateInput & { id: string }) =>
      api.post<{ connector: Connector; link: string; delegateId: string }>(
        `${base(institutionId)}/${id}/invite`,
        input,
      ),
  );
}
export function useDeleteConnector(institutionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`${base(institutionId)}/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: connectorKeys.list(institutionId) }),
  });
}
