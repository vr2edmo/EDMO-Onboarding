import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  BUCKET_SUMMARY_FIELDS,
  CONFIDENCE_RANK,
  type AuditEntry,
  type Bucket,
  type BulkVerifyInput,
  type Confidence,
  type CreateRecordInput,
  type RecordCounts,
  type RecordDto,
  type RecordSummary,
  type ResolveConflictInput,
  type ReviewStatus,
} from '@tce/shared';
import { api } from './client.ts';
import { institutionKeys } from './institutions.ts';

export interface RecordFilters {
  q?: string;
  status?: ReviewStatus | '';
  confidence?: Confidence | '';
  conflict?: boolean;
  notFound?: boolean;
  sourceId?: string;
}

export const recordKeys = {
  all: (institutionId: string) => ['institution', institutionId, 'records'] as const,
  counts: (institutionId: string) => ['institution', institutionId, 'records', 'counts'] as const,
  lists: (institutionId: string) => ['institution', institutionId, 'records', 'list'] as const,
  list: (institutionId: string, bucket: Bucket, filters: RecordFilters) =>
    ['institution', institutionId, 'records', 'list', bucket, filters] as const,
  keys: (institutionId: string, bucket: Bucket) =>
    ['institution', institutionId, 'records', 'keys', bucket] as const,
  one: (institutionId: string, recordId: string) =>
    ['institution', institutionId, 'records', 'one', recordId] as const,
  history: (institutionId: string, recordId: string) =>
    ['institution', institutionId, 'records', 'one', recordId, 'history'] as const,
};

const base = (institutionId: string) => `/api/institutions/${institutionId}/records`;

export function useRecordCounts(institutionId: string) {
  return useQuery({
    queryKey: recordKeys.counts(institutionId),
    queryFn: () =>
      api.get<{ counts: RecordCounts }>(`${base(institutionId)}/counts`).then((r) => r.counts),
  });
}

export function useRecords(institutionId: string, bucket: Bucket, filters: RecordFilters) {
  const params = new URLSearchParams({ bucket });
  if (filters.q) params.set('q', filters.q);
  if (filters.status) params.set('status', filters.status);
  if (filters.confidence) params.set('confidence', filters.confidence);
  if (filters.conflict) params.set('conflict', '1');
  if (filters.notFound) params.set('notFound', '1');
  if (filters.sourceId) params.set('sourceId', filters.sourceId);
  return useQuery({
    queryKey: recordKeys.list(institutionId, bucket, filters),
    queryFn: () =>
      api
        .get<{ items: RecordSummary[]; total: number }>(
          `${base(institutionId)}?${params.toString()}`,
        )
        .then((r) => r.items),
    placeholderData: (prev) => prev, // keep rows (and scroll) while a refetch runs
  });
}

/** Map of dedupe key → record id for a bucket; used to link course codes to course records. */
export function useRecordKeys(institutionId: string, bucket: Bucket) {
  return useQuery({
    queryKey: recordKeys.keys(institutionId, bucket),
    queryFn: () =>
      api
        .get<{ keys: Record<string, string> }>(`${base(institutionId)}/keys?bucket=${bucket}`)
        .then((r) => r.keys),
    staleTime: 30_000,
  });
}

export function useRecord(institutionId: string, recordId: string | null) {
  return useQuery({
    queryKey: recordKeys.one(institutionId, recordId ?? ''),
    queryFn: () =>
      api.get<{ record: RecordDto }>(`${base(institutionId)}/${recordId}`).then((r) => r.record),
    enabled: Boolean(recordId),
  });
}

export function useRecordHistory(institutionId: string, recordId: string | null) {
  return useQuery({
    queryKey: recordKeys.history(institutionId, recordId ?? ''),
    queryFn: () =>
      api
        .get<{ entries: AuditEntry[] }>(`${base(institutionId)}/${recordId}/history`)
        .then((r) => r.entries),
    enabled: Boolean(recordId),
  });
}

/** The table row a full record would produce; the same roll-ups the server computes. */
export function summaryFromRecord(record: RecordDto, previous?: RecordSummary): RecordSummary {
  const values: Record<string, unknown> = {};
  let confidence: Confidence = 'high';
  let hasConflict = false;
  let sourceNotFound = false;
  let sourceId: string | null = null;
  let page: number | null = null;
  for (const [name, f] of Object.entries(record.fields)) {
    if (BUCKET_SUMMARY_FIELDS[record.bucket].includes(name)) values[name] = f.value;
    if (CONFIDENCE_RANK[f.confidence] < CONFIDENCE_RANK[confidence]) confidence = f.confidence;
    if (f.conflicts.length > 0) hasConflict = true;
    if (f.flags.includes('source_not_found')) sourceNotFound = true;
    const p = f.provenance[0];
    if (!sourceId && p) {
      sourceId = p.sourceId;
      page = p.page;
    }
  }
  return {
    id: record.id,
    key: record.key,
    values,
    confidence,
    reviewStatus: record.reviewStatus,
    origin: record.origin,
    hasConflict,
    sourceNotFound,
    sourceId: sourceId ?? previous?.sourceId ?? null,
    page: page ?? previous?.page ?? null,
    updatedAt: record.updatedAt,
  };
}

/**
 * Folds a saved record into the cache: the detail is replaced, every cached table row is
 * patched in place (so scroll and filters stay put), counts refetch, and lists are marked
 * stale so the next visit fetches fresh rows.
 */
export function applySavedRecord(qc: QueryClient, institutionId: string, record: RecordDto) {
  qc.setQueryData(recordKeys.one(institutionId, record.id), record);
  qc.setQueriesData<RecordSummary[]>({ queryKey: recordKeys.lists(institutionId) }, (old) => {
    if (!old) return old;
    if (record.deleted) return old.filter((r) => r.id !== record.id);
    return old.map((r) => (r.id === record.id ? summaryFromRecord(record, r) : r));
  });
  void qc.invalidateQueries({ queryKey: recordKeys.lists(institutionId), refetchType: 'none' });
  void qc.invalidateQueries({ queryKey: recordKeys.counts(institutionId) });
  void qc.invalidateQueries({ queryKey: recordKeys.history(institutionId, record.id) });
  void qc.invalidateQueries({
    queryKey: institutionKeys.metrics(institutionId),
    refetchType: 'none',
  });
}

function useRecordMutation<TInput>(
  institutionId: string,
  run: (input: TInput) => Promise<RecordDto>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (record) => applySavedRecord(qc, institutionId, record),
  });
}

const unwrap = (p: Promise<{ record: RecordDto }>) => p.then((r) => r.record);

export function useEditField(institutionId: string) {
  return useRecordMutation(
    institutionId,
    (input: { recordId: string; field: string; value: unknown }) =>
      unwrap(
        api.patch(`${base(institutionId)}/${input.recordId}/fields/${input.field}`, {
          value: input.value,
        }),
      ),
  );
}

export function useVerifyField(institutionId: string) {
  return useRecordMutation(institutionId, (input: { recordId: string; field: string }) =>
    unwrap(api.post(`${base(institutionId)}/${input.recordId}/fields/${input.field}/verify`)),
  );
}

export function useResolveConflict(institutionId: string) {
  return useRecordMutation(
    institutionId,
    (input: { recordId: string; field: string; choice: ResolveConflictInput }) =>
      unwrap(
        api.post(
          `${base(institutionId)}/${input.recordId}/fields/${input.field}/resolve`,
          input.choice,
        ),
      ),
  );
}

export function useVerifyRecord(institutionId: string) {
  return useRecordMutation(institutionId, (recordId: string) =>
    unwrap(api.post(`${base(institutionId)}/${recordId}/verify`)),
  );
}

export function useDeleteRecord(institutionId: string) {
  return useRecordMutation(institutionId, (recordId: string) =>
    unwrap(api.delete(`${base(institutionId)}/${recordId}`)),
  );
}

export function useRestoreRecord(institutionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (recordId: string) =>
      unwrap(api.post(`${base(institutionId)}/${recordId}/restore`)),
    onSuccess: (record) => {
      qc.setQueryData(recordKeys.one(institutionId, record.id), record);
      void qc.invalidateQueries({ queryKey: recordKeys.all(institutionId) });
    },
  });
}

/** Verifies many records at once; the lists refetch because many rows change. */
export function useBulkVerify(institutionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BulkVerifyInput) =>
      api.post<{ verified: number }>(`${base(institutionId)}/verify`, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: recordKeys.all(institutionId) });
      void qc.invalidateQueries({ queryKey: institutionKeys.metrics(institutionId) });
    },
  });
}

export function useCreateRecord(institutionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRecordInput) => unwrap(api.post(base(institutionId), input)),
    onSuccess: (record) => {
      qc.setQueryData(recordKeys.one(institutionId, record.id), record);
      void qc.invalidateQueries({ queryKey: recordKeys.all(institutionId) });
    },
  });
}
