import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Keyboard,
  PanelLeft,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  BUCKETS,
  BUCKET_LABELS,
  CONFIDENCES,
  CONFIDENCE_LABELS,
  REVIEW_STATUSES,
  REVIEW_STATUS_LABELS,
  type Bucket,
  type Confidence,
  type Job,
  type RecordDto,
  type ReviewStatus,
  type SourceWithJob,
} from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import { useLayout } from '../components/layout/layoutState.ts';
import { useJobEvents } from '../api/jobEvents.ts';
import {
  useBulkVerify,
  useEditField,
  useRecordCounts,
  useRecords,
  useRestoreRecord,
  useVerifyRecord,
} from '../api/records.ts';
import { useSources } from '../api/sources.ts';
import { Alert } from '../components/ui/Alert.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Dialog } from '../components/ui/Dialog.tsx';
import { Input, Select } from '../components/ui/Input.tsx';
import { ProgressBar } from '../components/ui/ProgressBar.tsx';
import { ErrorState } from '../components/ui/States.tsx';
import { Toast } from '../components/ui/Toast.tsx';
import { AddRecordDialog } from '../components/review/AddRecordDialog.tsx';
import { BucketTabs } from '../components/review/BucketTabs.tsx';
import { RecordDetail } from '../components/review/RecordDetail.tsx';
import { RecordsTable } from '../components/review/RecordsTable.tsx';
import { ShortcutsHelp } from '../components/review/ShortcutsHelp.tsx';
import { sortRows, type Sort } from '../components/review/sortRows.ts';
import { errorMessage } from '../api/client.ts';
import { formatDuration, pluralize } from '../lib/format.ts';
import { extractionEta, formatRemaining, type ExtractionEta } from '../lib/extractionEta.ts';
import { useNow } from '../lib/useNow.ts';
import { cn } from '../lib/cn.ts';
import { isTyping } from '../lib/keyboard.ts';

function isBucket(v: string | null): v is Bucket {
  return BUCKETS.includes(v as Bucket);
}

interface ToastState {
  message: string;
  undo?: { recordId: string };
}

export function ReviewPage() {
  const ws = useWorkspace();
  useJobEvents(ws.id);
  const canVerify = useCanIn(ws.id)('catalog.verify');
  const [params, setParams] = useSearchParams();
  const bucket: Bucket = isBucket(params.get('bucket'))
    ? (params.get('bucket') as Bucket)
    : 'course';
  const selectedId = params.get('record');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [debouncedQ, setDebouncedQ] = useState(q);
  const status = (params.get('status') ?? '') as ReviewStatus | '';
  const confidence = (params.get('confidence') ?? '') as Confidence | '';
  const conflict = params.get('conflict') === '1';
  const notFound = params.get('notFound') === '1';
  const sourceId = params.get('source') ?? '';

  const [sort, setSort] = useState<Sort>({ id: 'key', desc: false });
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [verifyAllOpen, setVerifyAllOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  // The editor takes the table's place; Esc, the toggle or closing the record brings it back.
  const [expanded, setExpanded] = useState(false);
  const dialogOpen = addOpen || verifyAllOpen || helpOpen;
  const showExpanded = expanded && Boolean(selectedId);

  // The navigation folds while a record is open so the table and the editor share the window;
  // closing the record brings back whatever the user chose for the rail.
  const { setNavAutoCollapsed } = useLayout();
  const recordOpen = Boolean(selectedId);
  useEffect(() => {
    setNavAutoCollapsed(recordOpen);
    return () => setNavAutoCollapsed(false);
  }, [recordOpen, setNavAutoCollapsed]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q), 250);
    return () => window.clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const counts = useRecordCounts(ws.id);
  const sources = useSources(ws.id);
  const records = useRecords(ws.id, bucket, {
    q: debouncedQ,
    status,
    confidence,
    conflict,
    notFound,
    sourceId,
  });
  const sortedRows = useMemo(
    () => (records.data ? sortRows(records.data, sort) : undefined),
    [records.data, sort],
  );

  const verifyRecord = useVerifyRecord(ws.id);
  const bulkVerify = useBulkVerify(ws.id);
  const editField = useEditField(ws.id);
  const restore = useRestoreRecord(ws.id);

  const setParam = (key: string, value: string | null) => {
    // Anything but moving to another record closes the editor, and the table comes back.
    if (key !== 'record' || !value) setExpanded(false);
    setParams(
      (prev) => {
        if (value) prev.set(key, value);
        else prev.delete(key);
        if (key !== 'record') prev.delete('record');
        return prev;
      },
      { replace: true },
    );
  };
  const selectRecord = (id: string | null) => setParam('record', id);
  const selectedIndex = useMemo(
    () => (selectedId && sortedRows ? sortedRows.findIndex((r) => r.id === selectedId) : -1),
    [selectedId, sortedRows],
  );

  const checkedInBucket = useMemo(() => {
    const ids = new Set((sortedRows ?? []).map((r) => r.id));
    return [...checked].filter((id) => ids.has(id));
  }, [checked, sortedRows]);

  const highUnverified = counts.data?.[bucket].highUnverified ?? 0;

  // The selection as of the last key press: J then V in quick succession must verify the
  // record J just moved to, even before the URL and the render have caught up.
  const pendingSelection = useRef<string | null>(null);
  useEffect(() => {
    pendingSelection.current = selectedId;
  }, [selectedId]);

  const move = (step: number) => {
    if (!sortedRows || sortedRows.length === 0) return;
    const current = pendingSelection.current;
    const index = current ? sortedRows.findIndex((r) => r.id === current) : -1;
    const next =
      index === -1
        ? sortedRows[0]
        : sortedRows[Math.min(Math.max(index + step, 0), sortedRows.length - 1)];
    if (next && next.id !== current) {
      pendingSelection.current = next.id;
      selectRecord(next.id);
    }
  };

  // Record-level shortcuts. The detail pane handles field keys in the capture phase and stops
  // Escape while an editor is open, so Escape reaching here means "close the record".
  const verifyMutate = verifyRecord.mutate;
  useEffect(() => {
    if (dialogOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      switch (e.key) {
        case 'j':
        case 'J':
          e.preventDefault();
          move(1);
          break;
        case 'k':
        case 'K':
          e.preventDefault();
          move(-1);
          break;
        case 'v':
        case 'V': {
          const id = pendingSelection.current;
          if (id) {
            e.preventDefault();
            verifyMutate(id);
          }
          break;
        }
        case '?':
        case '/':
          if (e.key === '?' || e.shiftKey) {
            e.preventDefault();
            setHelpOpen(true);
          }
          break;
        case 'Escape':
          if (expanded) setExpanded(false);
          else if (selectedId) selectRecord(null);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const verifySelected = async () => {
    const ids = checkedInBucket;
    if (ids.length === 0) return;
    try {
      const { verified } = await bulkVerify.mutateAsync({ ids });
      setChecked(new Set());
      setToast({ message: `Verified ${pluralize(verified, 'record')}` });
    } catch (err) {
      setToast({ message: errorMessage(err) });
    }
  };

  const verifyAllHigh = async () => {
    try {
      const { verified } = await bulkVerify.mutateAsync({ bucket, confidence: 'high' });
      setVerifyAllOpen(false);
      setToast({ message: `Verified ${pluralize(verified, 'high-confidence record')}` });
    } catch (err) {
      setToast({ message: errorMessage(err) });
    }
  };

  const onDeleted = (record: RecordDto) => {
    selectRecord(null);
    setChecked((prev) => {
      const next = new Set(prev);
      next.delete(record.id);
      return next;
    });
    setToast({ message: `Deleted ${record.key}`, undo: { recordId: record.id } });
  };

  const undoDelete = async () => {
    if (!toast?.undo) return;
    const id = toast.undo.recordId;
    setToast(null);
    try {
      await restore.mutateAsync(id);
      selectRecord(id);
    } catch (err) {
      setToast({ message: errorMessage(err) });
    }
  };

  const inlineEdit = async (recordId: string, field: string, value: unknown) => {
    try {
      await editField.mutateAsync({ recordId, field, value });
    } catch (err) {
      setToast({ message: errorMessage(err) });
      throw err;
    }
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] min-h-[480px] flex-col">
      <div className="mb-4 flex items-end justify-between gap-6">
        <div>
          <p className="mb-1 type-overline text-ink-tertiary">Review</p>
          <h1 className="type-h1 text-ink">{BUCKET_LABELS[bucket]}</h1>
        </div>
        <p className="type-body-sm text-ink-tertiary">
          {records.data ? pluralize(records.data.length, 'record') : ''}
          {records.isFetching && records.data ? ' · updating' : ''}
        </p>
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        {showExpanded ? (
          <RecordSwitcher
            index={selectedIndex}
            total={sortedRows?.length ?? 0}
            onPrev={() => move(-1)}
            onNext={() => move(1)}
            onRestore={() => setExpanded(false)}
          />
        ) : (
          <section className="@container flex min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-line bg-surface shadow-card">
            <BucketTabs
              counts={counts.data}
              active={bucket}
              onSelect={(b) => {
                setChecked(new Set());
                setParam('bucket', b);
              }}
            />
            <div
              role="tabpanel"
              id="bucket-panel"
              aria-labelledby={`bucket-tab-${bucket}`}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-tertiary"
                    aria-hidden
                  />
                  <Input
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                      setParam('q', e.target.value || null);
                    }}
                    placeholder="Search code or title"
                    aria-label="Search records"
                    className="h-8 w-56 pl-8"
                  />
                </div>
                <Select
                  value={status}
                  onChange={(e) => setParam('status', e.target.value || null)}
                  aria-label="Review status"
                  className="h-8 w-36"
                >
                  <option value="">Any status</option>
                  {REVIEW_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {REVIEW_STATUS_LABELS[s]}
                    </option>
                  ))}
                </Select>
                <Select
                  value={confidence}
                  onChange={(e) => setParam('confidence', e.target.value || null)}
                  aria-label="Confidence"
                  className="h-8 w-40"
                >
                  <option value="">Any confidence</option>
                  {CONFIDENCES.map((c) => (
                    <option key={c} value={c}>
                      {CONFIDENCE_LABELS[c]} confidence
                    </option>
                  ))}
                </Select>
                <Select
                  value={sourceId}
                  onChange={(e) => setParam('source', e.target.value || null)}
                  aria-label="Source document"
                  className="h-8 w-44"
                >
                  <option value="">Any source</option>
                  {(sources.data ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.filename ?? s.seedUrl}
                    </option>
                  ))}
                </Select>
                <Toggle
                  active={conflict}
                  onClick={() => setParam('conflict', conflict ? null : '1')}
                >
                  Has conflict
                </Toggle>
                <Toggle
                  active={notFound}
                  onClick={() => setParam('notFound', notFound ? null : '1')}
                >
                  Source not found
                </Toggle>
                <div className="ml-auto flex items-center gap-2">
                  {!canVerify ? null : checkedInBucket.length > 0 ? (
                    <Button
                      size="sm"
                      icon={<CheckCheck />}
                      loading={bulkVerify.isPending}
                      onClick={() => void verifySelected()}
                    >
                      Verify selected ({checkedInBucket.length})
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<CheckCheck />}
                      disabled={highUnverified === 0}
                      onClick={() => setVerifyAllOpen(true)}
                      title="Mark every unverified high-confidence record in this bucket verified"
                    >
                      Verify all high-confidence{highUnverified ? ` (${highUnverified})` : ''}
                    </Button>
                  )}
                  {canVerify ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Plus />}
                      onClick={() => setAddOpen(true)}
                    >
                      Add record
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Keyboard />}
                    aria-label="Keyboard shortcuts"
                    title="Keyboard shortcuts (?)"
                    onClick={() => setHelpOpen(true)}
                    className="px-2"
                  />
                </div>
              </div>
              <RunningExtractions sources={sources.data ?? []} />
              {counts.isError || sources.isError ? (
                <div className="border-b border-line px-3 py-2">
                  <Alert tone="warning">
                    <span className="flex items-center justify-between gap-3">
                      {counts.isError
                        ? 'The bucket counts could not be loaded; the table still works.'
                        : 'The source list could not be loaded; the source filter is empty.'}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          void counts.refetch();
                          void sources.refetch();
                        }}
                      >
                        Try again
                      </Button>
                    </span>
                  </Alert>
                </div>
              ) : null}
              {records.isError ? (
                <ErrorState error={records.error} onRetry={() => void records.refetch()} />
              ) : (
                <RecordsTable
                  institutionId={ws.id}
                  bucket={bucket}
                  rows={sortedRows}
                  loading={records.isPending}
                  selectedId={selectedId}
                  onSelect={selectRecord}
                  sort={sort}
                  onSortChange={setSort}
                  checked={checked}
                  onCheck={(id, on) =>
                    setChecked((prev) => {
                      const next = new Set(prev);
                      if (on) next.add(id);
                      else next.delete(id);
                      return next;
                    })
                  }
                  onCheckAll={(on) =>
                    setChecked(on ? new Set((sortedRows ?? []).map((r) => r.id)) : new Set())
                  }
                  onInlineEdit={inlineEdit}
                />
              )}
            </div>
          </section>
        )}

        {selectedId ? (
          <RecordDetail
            institutionId={ws.id}
            bucket={bucket}
            recordId={selectedId}
            enabled={!dialogOpen}
            expanded={showExpanded}
            onToggleExpand={() => setExpanded((e) => !e)}
            onClose={() => selectRecord(null)}
            onDeleted={onDeleted}
          />
        ) : null}
      </div>

      <AddRecordDialog
        institutionId={ws.id}
        bucket={bucket}
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={(record) => {
          setAddOpen(false);
          selectRecord(record.id);
          setToast({ message: `Added ${record.key}` });
        }}
      />
      <Dialog
        open={verifyAllOpen}
        onClose={() => setVerifyAllOpen(false)}
        title="Verify all high-confidence items?"
        description={`Every field of ${pluralize(highUnverified, `unverified high-confidence ${BUCKET_LABELS[bucket].toLowerCase().replace(/s$/, '')} record`)} is marked verified, including fields with open conflicts, which keep their current value. The history records who did this and when.`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setVerifyAllOpen(false)}>
              Cancel
            </Button>
            <Button
              icon={<CheckCheck />}
              loading={bulkVerify.isPending}
              onClick={() => void verifyAllHigh()}
            >
              Verify {pluralize(highUnverified, 'record')}
            </Button>
          </div>
        }
      >
        <p className="type-body-sm text-ink-secondary">
          Use this once you have spot-checked a sample and trust the high-confidence items. Anything
          medium or low stays for review.
        </p>
      </Dialog>
      <ShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
      {toast ? (
        <Toast
          message={toast.message}
          actionLabel={toast.undo ? 'Undo' : undefined}
          onAction={toast.undo ? () => void undoDelete() : undefined}
          onClose={() => setToast(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * What remains of the table while the editor has its space: where the record sits in the
 * bucket, previous and next (the J and K keys still work), and the way back.
 */
function RecordSwitcher({
  index,
  total,
  onPrev,
  onNext,
  onRestore,
}: {
  index: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  onRestore: () => void;
}) {
  return (
    <div className="flex w-14 shrink-0 flex-col items-center gap-1 rounded-lg border border-line bg-surface py-2 shadow-card">
      <Button
        variant="ghost"
        size="sm"
        icon={<PanelLeft />}
        aria-label="Show the table (Esc)"
        title="Show the table (Esc)"
        onClick={onRestore}
        className="px-2"
      />
      <div className="my-1 w-8 border-t border-line" />
      <Button
        variant="ghost"
        size="sm"
        icon={<ChevronUp />}
        aria-label="Previous record (K)"
        title="Previous record (K)"
        disabled={index <= 0}
        onClick={onPrev}
        className="px-2"
      />
      <p className="flex flex-col items-center type-caption tabular-nums text-ink-secondary">
        <span className="text-ink">{index >= 0 ? index + 1 : '–'}</span>
        <span className="text-ink-tertiary">of {total}</span>
      </p>
      <Button
        variant="ghost"
        size="sm"
        icon={<ChevronDown />}
        aria-label="Next record (J)"
        title="Next record (J)"
        disabled={index < 0 || index >= total - 1}
        onClick={onNext}
        className="px-2"
      />
    </div>
  );
}

function Toggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'h-8 rounded-md border px-3 type-body-sm font-medium transition-colors',
        active
          ? 'border-line-strong bg-brand-soft text-ink-brand'
          : 'border-line text-ink-secondary hover:bg-ghost-hover',
      )}
    >
      {children}
    </button>
  );
}

/**
 * What a running extraction is doing right now. Chunks run while pages are still being
 * classified, so both can be true at once; say when records can be expected either way.
 */
function extractionPhase(job: Job, eta: ExtractionEta): string {
  const c = job.counts;
  const chunk =
    eta.chunksTotal > 0
      ? `chunk ${Math.min(eta.chunksDone + 1, eta.chunksTotal)} of ${eta.chunksTotal}`
      : null;
  if (eta.classifying) {
    const page = `classifying page ${Math.min(c.pagesClassified + 1, c.pagesTotal)} of ${c.pagesTotal}`;
    return chunk
      ? `${page} · ${chunk} so far, records appear as each chunk finishes`
      : `${page}, records arrive once the first run of relevant pages is extracted`;
  }
  return chunk ? `${chunk}, records appear as each chunk finishes` : 'no relevant pages found';
}

/** A thin banner per running extraction, so the table never looks stuck while chunks run. */
function RunningExtractions({ sources }: { sources: SourceWithJob[] }) {
  const running = sources.filter(
    (s) => s.job?.kind === 'extract' && (s.job.status === 'running' || s.job.status === 'queued'),
  );
  const now = useNow(1000, running.length > 0);
  if (running.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 border-b border-line bg-brand-soft/40 px-3 py-2">
      {running.map((s) => {
        const job = s.job!;
        const eta = extractionEta(job, now, null);
        return (
          <div key={s.id} className="flex items-center gap-3 type-body-sm">
            <Sparkles className="size-4 shrink-0 text-ink-brand" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-ink">
              Extracting <span className="font-medium">{s.filename ?? s.seedUrl}</span>
              {` · ${extractionPhase(job, eta)} · `}
              {formatRemaining(eta.remainingSeconds)} · {formatDuration(eta.elapsedSeconds)} elapsed
            </span>
            {/* The bar is w-full; a width class on it would not win, so size a wrapper. */}
            <div className="w-40 shrink-0">
              <ProgressBar
                value={eta.fraction}
                label={`Extraction of ${s.filename ?? s.seedUrl ?? 'source'}`}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
