import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { JOB_STAGE_LABELS, PAGE_LABEL_LABELS, type Job, type PageLabel } from '@tce/shared';
import { useEstimate } from '../../api/sources.ts';
import { Alert } from '../ui/Alert.tsx';
import { Badge, type BadgeTone } from '../ui/Badge.tsx';
import { ProgressBar } from '../ui/ProgressBar.tsx';
import { formatDuration, formatTokens, formatUsd, pluralize } from '../../lib/format.ts';
import { extractionEta, formatRemaining } from '../../lib/extractionEta.ts';
import { useNow } from '../../lib/useNow.ts';

const statusTone: Record<Job['status'], BadgeTone> = {
  queued: 'neutral',
  running: 'info',
  succeeded: 'success',
  failed: 'error',
  cancelled: 'warning',
};

const statusLabel: Record<Job['status'], string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Extracted',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** Live progress of an extraction job on a source card. */
export function ExtractionProgress({ job, institutionId }: { job: Job; institutionId: string }) {
  const c = job.counts;
  const active = job.status === 'queued' || job.status === 'running';
  const now = useNow(1000, active);
  // The pre-run estimate seeds the time-left figure until a chunk has finished.
  const estimate = useEstimate(institutionId, job.sourceId, active);
  const eta = extractionEta(job, now, estimate.data?.estimatedSeconds ?? null);
  const classifying = eta.classifying;
  const fraction = eta.fraction;
  const running = job.chunks.find((ch) => ch.status === 'running');
  // Chunks carry no start time yet, so remember when this client first saw the current one
  // running (state adjusted during render, the React pattern for prop-derived state).
  const [since, setSince] = useState<{ id: string; at: number } | null>(null);
  if (running && since?.id !== running.id) setSince({ id: running.id, at: now });
  else if (!running && since) setSince(null);
  const runningFor = running && since?.id === running.id ? Math.round((now - since.at) / 1000) : 0;
  const courses = c.recordsByBucket.course;
  const relevant = (Object.entries(c.pagesByLabel) as [PageLabel, number][]).filter(
    ([l, n]) => l !== 'irrelevant' && n > 0,
  );
  const budgetHit = job.errors.some((e) => /Budget of/.test(e.message));
  // Chunks run while pages are still being classified, so say which is happening and when
  // the first records can be expected.
  const note = !active
    ? null
    : classifying && c.chunksTotal === 0
      ? 'Records appear as soon as the first run of relevant pages is classified and extracted; nothing waits for the whole catalog.'
      : classifying
        ? 'Extracting the pages classified so far while the rest are labelled; records land in Review as each chunk finishes.'
        : courses === 0
          ? 'Courses appear in Review as each chunk finishes; nothing waits for the whole run.'
          : null;

  return (
    <div className="mt-3 rounded-md border border-line bg-page p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="type-body-sm font-semibold text-ink">Extraction</span>
        <Badge tone={statusTone[job.status]} dot={job.status === 'running'}>
          {active ? JOB_STAGE_LABELS[job.stage] : statusLabel[job.status]}
        </Badge>
        {job.cancelRequested && active ? (
          <span className="type-body-sm text-ink-tertiary">stopping…</span>
        ) : null}
        <span className="ml-auto type-body-sm text-ink-tertiary">
          {formatTokens(job.tokens.input + job.tokens.output)} tokens ·{' '}
          {formatUsd(job.actualCostUsd)}
          {job.estimatedCostUsd !== null ? ` of ~${formatUsd(job.estimatedCostUsd)}` : ''}
        </span>
      </div>

      {active || job.status === 'succeeded' ? (
        <ProgressBar
          value={fraction}
          busy={job.status === 'queued'}
          tone={job.status === 'succeeded' ? 'success' : 'brand'}
          label="Extraction progress"
          className="mt-2"
        />
      ) : null}

      {active ? (
        <p className="mt-1.5 flex items-center justify-between type-body-sm">
          <span className="font-medium text-ink">{formatRemaining(eta.remainingSeconds)}</span>
          <span className="text-ink-tertiary">
            {formatDuration(eta.elapsedSeconds)} elapsed
            {running
              ? ` · chunk ${running.from}${running.to !== running.from ? `–${running.to}` : ''} running for ${formatDuration(runningFor)}`
              : ''}
          </span>
        </p>
      ) : null}
      <p className="mt-2 type-body-sm text-ink-secondary">
        {classifying && active
          ? `Classifying page ${Math.min(c.pagesClassified + 1, c.pagesTotal)} of ${c.pagesTotal}`
          : `Classified ${c.pagesClassified} of ${c.pagesTotal} pages`}
        {relevant.length > 0
          ? ` · ${relevant
              .map(
                ([l, n], i) =>
                  `${i === 0 ? pluralize(n, 'page') : n} of ${PAGE_LABEL_LABELS[l].toLowerCase()}`,
              )
              .join(', ')}`
          : ''}
        {c.chunksTotal > 0
          ? ` · chunks ${c.chunksDone + c.chunksFailed} of ${c.chunksTotal}${classifying ? ' so far' : ''}`
          : ''}
        {c.chunksFailed > 0 ? ` (${c.chunksFailed} failed)` : ''}
        {courses > 0 ? ` · ${pluralize(courses, 'new course')}` : ''}
      </p>
      {note ? <p className="mt-1 type-body-sm text-ink-tertiary">{note}</p> : null}

      {budgetHit ? (
        <Alert tone="error" className="mt-2">
          {job.errors.find((e) => /Budget of/.test(e.message))?.message}
        </Alert>
      ) : job.errors.length > 0 ? (
        <Alert tone="warning" className="mt-2" title={pluralize(job.errors.length, 'issue')}>
          {job.errors
            .slice(-2)
            .map((e) => e.message)
            .join(' · ')}
        </Alert>
      ) : null}

      {courses > 0 ||
      (job.status === 'succeeded' && c.recordsByBucket.course === 0 && c.chunksDone > 0) ? (
        <Link
          to={`/w/${institutionId}/review?bucket=course`}
          className="mt-2 inline-flex items-center gap-1 type-body-sm font-medium text-ink-brand hover:underline"
        >
          Review courses <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}
