import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Eye, FileText, Globe, Pencil, RotateCw, Sparkles, Trash2, X } from 'lucide-react';
import {
  SOURCE_STATUS_LABELS,
  pageRangeSchema,
  type SourceStatus,
  type SourceWithJob,
} from '@tce/shared';
import {
  useCancelSource,
  useDeleteSource,
  useRetrySource,
  useUpdateSource,
} from '../../api/sources.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Badge, type BadgeTone } from '../ui/Badge.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Input } from '../ui/Input.tsx';
import { ProgressBar } from '../ui/ProgressBar.tsx';
import { formatBytes, formatDate, pluralize } from '../../lib/format.ts';
import { zodFieldErrors } from '../../lib/forms.ts';
import { EstimateDialog } from './EstimateDialog.tsx';
import { ExtractionProgress } from './ExtractionProgress.tsx';

const tones: Record<SourceStatus, BadgeTone> = {
  queued: 'neutral',
  ingesting: 'info',
  ready: 'success',
  failed: 'error',
  cancelled: 'warning',
};

export function SourceCard({
  source,
  institutionId,
  canManage = true,
}: {
  source: SourceWithJob;
  institutionId: string;
  /** Whether the user may start, cancel, retry or delete; viewing pages is always allowed. */
  canManage?: boolean;
}) {
  const cancel = useCancelSource(institutionId);
  const retry = useRetrySource(institutionId);
  const remove = useDeleteSource(institutionId);
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const job = source.job;
  const active = source.status === 'queued' || source.status === 'ingesting';
  const extractJob = job?.kind === 'extract' ? job : null;
  const extractActive = extractJob?.status === 'queued' || extractJob?.status === 'running';
  const extractRetryable =
    extractJob !== null &&
    !extractActive &&
    (extractJob.counts.chunksFailed > 0 ||
      extractJob.status === 'cancelled' ||
      (extractJob.status === 'failed' &&
        extractJob.chunks.some((c) => c.status === 'pending' || c.status === 'skipped')));
  const canStartExtraction = canManage && source.status === 'ready' && !extractActive;
  const processed = job?.counts.pagesProcessed ?? 0;
  const total = job?.counts.pagesTotal || source.pageCount || 0;
  const canOpen = source.status === 'ready' || processed > 0;
  const viewerPath = `/w/${institutionId}/sources/${source.id}`;

  const run = async (action: Promise<unknown>) => {
    setActionError(null);
    try {
      await action;
    } catch (err) {
      setActionError(errorMessage(err));
    }
  };

  const isUrl = source.type === 'url';
  const title = isUrl ? (source.seedUrl ?? 'Catalog site') : source.filename;
  const meta = isUrl
    ? [
        source.pageCount ? `${pluralize(source.pageCount, 'page')} crawled` : null,
        source.seedUrls.length > 1 ? `${source.seedUrls.length} seed URLs` : null,
        source.crawlSettings
          ? `depth ${source.crawlSettings.maxDepth} · up to ${source.crawlSettings.maxPages} pages`
          : null,
        `Added ${formatDate(source.createdAt)}`,
      ].filter(Boolean)
    : [
        source.sizeBytes !== null ? formatBytes(source.sizeBytes) : null,
        source.pageCount ? pluralize(source.pageCount, 'page') : null,
        source.scannedPageCount ? `${source.scannedPageCount} scanned` : null,
        `Added ${formatDate(source.createdAt)}`,
      ].filter(Boolean);

  return (
    <article className="rounded-lg border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start gap-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-subtle text-ink-tertiary">
          {isUrl ? (
            <Globe className="size-5" aria-hidden />
          ) : (
            <FileText className="size-5" aria-hidden />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {canOpen ? (
              <Link
                to={viewerPath}
                className="truncate type-body-lg font-semibold text-ink hover:text-ink-brand"
                title={title ?? undefined}
              >
                {title}
              </Link>
            ) : (
              <h3
                className="truncate type-body-lg font-semibold text-ink"
                title={title ?? undefined}
              >
                {title}
              </h3>
            )}
            <Badge tone={tones[source.status]} dot={source.status === 'ingesting'}>
              {SOURCE_STATUS_LABELS[source.status]}
            </Badge>
          </div>
          <p className="mt-0.5 type-body-sm text-ink-tertiary">{meta.join(' · ')}</p>

          {active ? (
            <div className="mt-3">
              <ProgressBar
                value={total ? processed / total : 0}
                busy={source.status === 'queued'}
                label={`Reading ${title ?? 'source'}`}
              />
              <p className="mt-1.5 type-body-sm text-ink-secondary">
                {source.status === 'queued'
                  ? 'Waiting for the worker'
                  : isUrl
                    ? `Crawled ${pluralize(processed, 'page')} (up to ${total})`
                    : `Reading page ${Math.min(processed + 1, total)} of ${total}`}
                {job && job.counts.pagesScanned > 0
                  ? ` · ${job.counts.pagesScanned} scanned so far`
                  : ''}
              </p>
            </div>
          ) : null}

          {source.status === 'failed' && source.error ? (
            <Alert tone="error" className="mt-3">
              {source.error}
            </Alert>
          ) : null}
          {source.status === 'cancelled' ? (
            <p className="mt-3 type-body-sm text-ink-secondary">
              Stopped after {pluralize(processed, 'page')}. Retry continues from there.
            </p>
          ) : null}
          {job && job.errors.length > 0 && source.status !== 'failed' ? (
            <Alert
              tone="warning"
              className="mt-3"
              title={`${pluralize(job.errors.length, 'page')} could not be read`}
            >
              {job.errors
                .slice(0, 3)
                .map((e) => e.message)
                .join(' · ')}
              {job.errors.length > 3 ? ` · and ${job.errors.length - 3} more` : ''}
            </Alert>
          ) : null}
          {actionError ? (
            <Alert tone="error" className="mt-3">
              {actionError}
            </Alert>
          ) : null}

          {source.status === 'ready' && !extractActive ? (
            <PageRangeRow source={source} institutionId={institutionId} />
          ) : null}
          {extractJob ? (
            <ExtractionProgress job={extractJob} institutionId={institutionId} />
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canStartExtraction ? (
            <Button size="sm" icon={<Sparkles />} onClick={() => setEstimating(true)}>
              {extractJob ? 'Extract again' : 'Start extraction'}
            </Button>
          ) : null}
          {extractActive && canManage ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<X />}
              loading={cancel.isPending}
              disabled={extractJob?.cancelRequested}
              onClick={() => void run(cancel.mutateAsync(source.id))}
            >
              {extractJob?.cancelRequested ? 'Stopping' : 'Cancel'}
            </Button>
          ) : null}
          {extractRetryable && canManage ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<RotateCw />}
              loading={retry.isPending}
              onClick={() => void run(retry.mutateAsync(source.id))}
            >
              {extractJob?.counts.chunksFailed ? 'Retry failed chunks' : 'Resume extraction'}
            </Button>
          ) : null}
          {canOpen ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<Eye />}
              onClick={() => void navigate(viewerPath)}
            >
              Open pages
            </Button>
          ) : null}
          {active && !extractJob && canManage ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<X />}
              loading={cancel.isPending}
              disabled={job?.cancelRequested}
              onClick={() => void run(cancel.mutateAsync(source.id))}
            >
              {job?.cancelRequested ? 'Stopping' : 'Cancel'}
            </Button>
          ) : null}
          {canManage && (source.status === 'failed' || source.status === 'cancelled') ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<RotateCw />}
              loading={retry.isPending}
              onClick={() => void run(retry.mutateAsync(source.id))}
            >
              Retry
            </Button>
          ) : null}
          {canManage && source.status !== 'ingesting' && !extractActive ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<Trash2 />}
              aria-label="Delete source"
              title="Delete source"
              onClick={() => setConfirmDelete(true)}
            />
          ) : null}
        </div>
      </div>

      <EstimateDialog
        source={source}
        institutionId={institutionId}
        open={estimating}
        onClose={() => setEstimating(false)}
      />
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this source?"
        description={`"${title}", every page read from it, and the records that came only from it will be removed.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                void run(remove.mutateAsync(source.id)).then(() => setConfirmDelete(false))
              }
            >
              Delete source
            </Button>
          </>
        }
      >
        <p className="type-body-md text-ink-secondary">
          You can upload the same file again later; it will be read from scratch.
        </p>
      </Dialog>
    </article>
  );
}

/** "Extract pages 12–340" with an inline editor. Used by the Phase 2 cost estimate. */
function PageRangeRow({ source, institutionId }: { source: SourceWithJob; institutionId: string }) {
  const update = useUpdateSource(institutionId);
  const [editing, setEditing] = useState(false);
  const [from, setFrom] = useState(String(source.pageRange?.from ?? 1));
  const [to, setTo] = useState(String(source.pageRange?.to ?? source.pageCount ?? 1));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = pageRangeSchema.safeParse({ from: Number(from), to: Number(to) });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setFormError(null);
    try {
      await update.mutateAsync({ sourceId: source.id, input: { pageRange: parsed.data } });
      setEditing(false);
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) {
        setErrors({ to: err.issues[0]!.message });
      } else {
        setFormError(errorMessage(err));
      }
    }
  };

  const clear = async () => {
    setFormError(null);
    try {
      await update.mutateAsync({ sourceId: source.id, input: { pageRange: null } });
      setFrom('1');
      setTo(String(source.pageCount ?? 1));
      setEditing(false);
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  if (!editing) {
    return (
      <p className="mt-3 flex items-center gap-2 type-body-sm text-ink-secondary">
        Extraction pages:{' '}
        <span className="font-medium text-ink">
          {source.pageRange
            ? `${source.pageRange.from}–${source.pageRange.to}`
            : `all ${source.pageCount ?? ''}`}
        </span>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex items-center gap-1 rounded-xs text-ink-brand hover:underline"
        >
          <Pencil className="size-3.5" aria-hidden /> Edit
        </button>
      </p>
    );
  }

  return (
    <form onSubmit={save} className="mt-3 flex flex-wrap items-end gap-3" noValidate>
      <label className="flex items-center gap-2 type-body-sm text-ink-secondary">
        From
        <Input
          type="number"
          min={1}
          max={source.pageCount ?? undefined}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          invalid={Boolean(errors.from)}
          className="w-24"
          aria-label="First page"
        />
      </label>
      <label className="flex items-center gap-2 type-body-sm text-ink-secondary">
        to
        <Input
          type="number"
          min={1}
          max={source.pageCount ?? undefined}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          invalid={Boolean(errors.to)}
          className="w-24"
          aria-label="Last page"
        />
      </label>
      <Button type="submit" size="sm" loading={update.isPending}>
        Save range
      </Button>
      {source.pageRange ? (
        <Button type="button" size="sm" variant="ghost" onClick={() => void clear()}>
          Use all pages
        </Button>
      ) : null}
      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
      {errors.from || errors.to || formError ? (
        <p className="w-full type-body-sm text-error" role="alert">
          {errors.from ?? errors.to ?? formError}
        </p>
      ) : null}
    </form>
  );
}
