import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateUrlSourceInput,
  ExtractionEstimate,
  PageDetail,
  PageSummary,
  SourceWithJob,
  UpdateSourceInput,
  UploadResult,
} from '@tce/shared';
import { api } from './client.ts';
import { uploadFile, type UploadHandle } from '../lib/upload.ts';

export const sourceKeys = {
  list: (institutionId: string) => ['institution', institutionId, 'sources'] as const,
  one: (institutionId: string, sourceId: string) =>
    ['institution', institutionId, 'source', sourceId] as const,
  pages: (institutionId: string, sourceId: string) =>
    ['institution', institutionId, 'source', sourceId, 'pages'] as const,
  page: (institutionId: string, sourceId: string, pageNumber: number) =>
    ['institution', institutionId, 'source', sourceId, 'page', pageNumber] as const,
};

const base = (institutionId: string) => `/api/institutions/${institutionId}/sources`;

/** URLs the browser loads directly (PDF viewer, page images); the session cookie applies. */
export const sourceUrls = {
  file: (institutionId: string, sourceId: string) => `${base(institutionId)}/${sourceId}/file`,
  pageImage: (institutionId: string, sourceId: string, pageNumber: number) =>
    `${base(institutionId)}/${sourceId}/pages/${pageNumber}/image`,
  snapshot: (institutionId: string, sourceId: string, pageNumber: number) =>
    `${base(institutionId)}/${sourceId}/pages/${pageNumber}/snapshot`,
};

export function useSources(institutionId: string) {
  return useQuery({
    queryKey: sourceKeys.list(institutionId),
    queryFn: () => api.get<{ items: SourceWithJob[] }>(base(institutionId)).then((r) => r.items),
  });
}

export function useSource(institutionId: string, sourceId: string) {
  return useQuery({
    queryKey: sourceKeys.one(institutionId, sourceId),
    queryFn: () =>
      api
        .get<{ source: SourceWithJob }>(`${base(institutionId)}/${sourceId}`)
        .then((r) => r.source),
    retry: false,
  });
}

export function usePages(institutionId: string, sourceId: string) {
  return useQuery({
    queryKey: sourceKeys.pages(institutionId, sourceId),
    queryFn: () =>
      api
        .get<{ items: PageSummary[] }>(`${base(institutionId)}/${sourceId}/pages`)
        .then((r) => r.items),
  });
}

export function usePage(institutionId: string, sourceId: string, pageNumber: number) {
  return useQuery({
    queryKey: sourceKeys.page(institutionId, sourceId, pageNumber),
    queryFn: () =>
      api
        .get<{ page: PageDetail }>(`${base(institutionId)}/${sourceId}/pages/${pageNumber}`)
        .then((r) => r.page),
    enabled: pageNumber > 0,
    retry: false,
    staleTime: 60_000,
  });
}

export function startUpload(
  institutionId: string,
  file: File,
  onProgress: (fraction: number) => void,
): UploadHandle {
  return uploadFile(base(institutionId), file, onProgress);
}
export type { UploadResult };

function useSourceMutation<TArg>(
  institutionId: string,
  run: (arg: TArg) => Promise<SourceWithJob | void>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (source) => {
      if (source) qc.setQueryData(sourceKeys.one(institutionId, source.id), source);
      void qc.invalidateQueries({ queryKey: sourceKeys.list(institutionId) });
    },
  });
}

/** Adds a URL source; the crawl starts in the worker right away. */
export function useCreateUrlSource(institutionId: string) {
  return useSourceMutation(institutionId, (input: CreateUrlSourceInput) =>
    api.post<{ source: SourceWithJob }>(`${base(institutionId)}/url`, input).then((r) => r.source),
  );
}

export function useCancelSource(institutionId: string) {
  return useSourceMutation(institutionId, (sourceId: string) =>
    api
      .post<{ source: SourceWithJob }>(`${base(institutionId)}/${sourceId}/cancel`)
      .then((r) => r.source),
  );
}

export function useRetrySource(institutionId: string) {
  return useSourceMutation(institutionId, (sourceId: string) =>
    api
      .post<{ source: SourceWithJob }>(`${base(institutionId)}/${sourceId}/retry`)
      .then((r) => r.source),
  );
}

export function useDeleteSource(institutionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sourceId: string) => api.delete<void>(`${base(institutionId)}/${sourceId}`),
    onSuccess: (_void, sourceId) => {
      qc.removeQueries({ queryKey: sourceKeys.one(institutionId, sourceId) });
      void qc.invalidateQueries({ queryKey: sourceKeys.list(institutionId) });
    },
  });
}

/** Cost and time estimate for extraction; fetched fresh each time the dialog opens. */
export function useEstimate(institutionId: string, sourceId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...sourceKeys.one(institutionId, sourceId), 'estimate'] as const,
    queryFn: () =>
      api
        .get<{ estimate: ExtractionEstimate }>(`${base(institutionId)}/${sourceId}/estimate`)
        .then((r) => r.estimate),
    enabled,
    staleTime: 0,
    retry: false,
  });
}

export function useStartExtraction(institutionId: string) {
  return useSourceMutation(institutionId, (sourceId: string) =>
    api
      .post<{ source: SourceWithJob }>(`${base(institutionId)}/${sourceId}/extract`)
      .then((r) => r.source),
  );
}

export function useUpdateSource(institutionId: string) {
  return useSourceMutation(
    institutionId,
    ({ sourceId, input }: { sourceId: string; input: UpdateSourceInput }) =>
      api
        .patch<{ source: SourceWithJob }>(`${base(institutionId)}/${sourceId}`, input)
        .then((r) => r.source),
  );
}
