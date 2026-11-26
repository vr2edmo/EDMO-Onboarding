import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Job, SourceStatus, SourceWithJob } from '@tce/shared';
import { sourceKeys } from './sources.ts';
import { recordKeys } from './records.ts';
import { institutionKeys } from './institutions.ts';

const FINISHED = new Set(['succeeded', 'failed', 'cancelled']);

function sourceStatusFor(job: Job): SourceStatus | null {
  if (job.kind !== 'ingest') return null;
  switch (job.status) {
    case 'queued':
      return 'queued';
    case 'running':
      return 'ingesting';
    case 'succeeded':
      return 'ready';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

/** Folds a job update into the cached source list and detail without a refetch. */
export function applyJobEvent(qc: QueryClient, institutionId: string, job: Job): void {
  const patch = (s: SourceWithJob): SourceWithJob => {
    if (s.id !== job.sourceId) return s;
    if (s.job && s.job.id === job.id && s.job.updatedAt > job.updatedAt) return s; // stale event
    if (job.kind !== 'ingest') return { ...s, job };
    // Only an ingest job knows the document's page counts; an extract job counts its range.
    return {
      ...s,
      job,
      status: sourceStatusFor(job) ?? s.status,
      pageCount: job.counts.pagesTotal || s.pageCount,
      scannedPageCount: job.counts.pagesScanned,
    };
  };
  const list = qc.getQueryData<SourceWithJob[]>(sourceKeys.list(institutionId));
  if (list && !list.some((s) => s.id === job.sourceId)) {
    // A source added elsewhere (another tab, another admin): fetch the list again.
    void qc.invalidateQueries({ queryKey: sourceKeys.list(institutionId) });
  }
  qc.setQueryData<SourceWithJob[]>(sourceKeys.list(institutionId), (old) => old?.map(patch));
  qc.setQueryData<SourceWithJob>(sourceKeys.one(institutionId, job.sourceId), (old) =>
    old ? patch(old) : old,
  );
  void qc.invalidateQueries({ queryKey: sourceKeys.pages(institutionId, job.sourceId) });
  if (job.kind === 'extract') {
    // New records land as chunks finish; the review table refetches in place.
    void qc.invalidateQueries({ queryKey: recordKeys.all(institutionId) });
  }
  if (FINISHED.has(job.status)) {
    // Final counts and the error message live on the source document.
    void qc.invalidateQueries({ queryKey: sourceKeys.list(institutionId) });
    void qc.invalidateQueries({ queryKey: sourceKeys.one(institutionId, job.sourceId) });
    void qc.invalidateQueries({ queryKey: institutionKeys.metrics(institutionId) });
    void qc.invalidateQueries({ queryKey: institutionKeys.all });
  }
}

/**
 * Subscribes to the workspace's job progress stream for as long as the caller is mounted.
 * EventSource reconnects by itself; the server replays active jobs on every connect.
 */
export function useJobEvents(institutionId: string): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!institutionId) return;
    const es = new EventSource(`/api/institutions/${institutionId}/jobs/events`);
    const onJob = (e: MessageEvent<string>) => {
      try {
        applyJobEvent(qc, institutionId, JSON.parse(e.data) as Job);
      } catch {
        // ignore malformed frames
      }
    };
    es.addEventListener('job', onJob);
    return () => {
      es.removeEventListener('job', onJob);
      es.close();
    };
  }, [institutionId, qc]);
}
