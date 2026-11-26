import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import {
  AlignLeft,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Image,
  X,
} from 'lucide-react';
import { FIELD_LABELS, SOURCE_STATUS_LABELS, type PageSummary, type TextBox } from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { usePage, usePages, useSource, sourceUrls } from '../api/sources.ts';
import { useJobEvents } from '../api/jobEvents.ts';
import { useRecord } from '../api/records.ts';
import { ApiError } from '../api/client.ts';
import { Badge } from '../components/ui/Badge.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Input, Select } from '../components/ui/Input.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { PdfPageView } from '../components/viewer/PdfPageView.tsx';
import { UrlSourceViewer } from '../components/viewer/UrlSourceViewer.tsx';
import { cn } from '../lib/cn.ts';
import { pluralize } from '../lib/format.ts';

type Zoom = 'fit' | '1' | '1.5' | '2';

export function SourceViewerPage() {
  const ws = useWorkspace();
  const { sourceId = '' } = useParams();
  useJobEvents(ws.id);
  const source = useSource(ws.id, sourceId);
  const pages = usePages(ws.id, sourceId);
  const [params, setParams] = useSearchParams();
  const total = source.data?.pageCount ?? 0;
  // ?highlight=<recordId>:<field> draws that field's quote boxes on its page.
  const [highlightRecordId, highlightField] = (params.get('highlight') ?? '').split(':');
  const record = useRecord(ws.id, highlightRecordId || null);
  const highlightProvenance = highlightField
    ? (record.data?.fields[highlightField]?.provenance.find(
        (p) => p.sourceId === sourceId && p.page,
      ) ?? null)
    : null;
  const requestedPage = Number(params.get('page')) || highlightProvenance?.page || 1;
  const pageNumber = Math.min(Math.max(1, requestedPage), Math.max(1, total));
  const highlights: TextBox[] =
    highlightProvenance && highlightProvenance.page === pageNumber && highlightProvenance.boxes
      ? highlightProvenance.boxes
      : [];
  const page = usePage(ws.id, sourceId, pageNumber);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [tabChoice, setTabChoice] = useState<{ page: number; tab: 'text' | 'image' } | null>(null);
  // A callback ref: the page area mounts only after the source loads, so a plain ref
  // read inside a mount effect would still be null.
  const [areaEl, setAreaEl] = useState<HTMLElement | null>(null);
  const [areaWidth, setAreaWidth] = useState(0);

  const summaries = useMemo(
    () => new Map((pages.data ?? []).map((p) => [p.pageNumber, p])),
    [pages.data],
  );
  const summary = summaries.get(pageNumber);
  // Scanned pages have no text layer, so they open on the rendered image.
  const tab =
    tabChoice?.page === pageNumber
      ? tabChoice.tab
      : summary?.isScanned && summary.hasImage
        ? 'image'
        : 'text';
  const setTab = (next: 'text' | 'image') => setTabChoice({ page: pageNumber, tab: next });

  const goTo = (n: number) => {
    const next = Math.min(Math.max(1, n), Math.max(1, total));
    setParams(
      (prev) => {
        prev.set('page', String(next));
        return prev;
      },
      { replace: true },
    );
  };
  const clearHighlight = () =>
    setParams(
      (prev) => {
        prev.delete('highlight');
        return prev;
      },
      { replace: true },
    );

  useEffect(() => {
    if (!areaEl) return;
    // ResizeObserver reports once on observe(), so the first width arrives without a sync set.
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setAreaWidth(entry.contentRect.width);
    });
    ro.observe(areaEl);
    return () => ro.disconnect();
  }, [areaEl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      if (e.key === 'ArrowRight') goTo(pageNumber + 1);
      if (e.key === 'ArrowLeft') goTo(pageNumber - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (source.isPending) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner label="Opening source" />
      </div>
    );
  }
  if (source.isError) {
    const notFound = source.error instanceof ApiError && source.error.status === 404;
    return (
      <ErrorState
        error={source.error}
        title={notFound ? 'Source not found' : 'Could not open this source'}
        onRetry={notFound ? undefined : () => void source.refetch()}
      />
    );
  }

  const src = source.data;
  const job = src.job;
  const processed = job?.counts.pagesProcessed ?? pages.data?.length ?? 0;
  const pageWidth = zoom === 'fit' ? areaWidth - 48 : (page.data?.width ?? 612) * Number(zoom);

  return (
    <div className="flex h-[calc(100vh-4rem)] min-h-[480px] flex-col gap-4">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link
          to={`/w/${ws.id}/sources`}
          className="inline-flex items-center gap-1 type-body-sm font-medium text-ink-tertiary hover:text-ink"
        >
          <ArrowLeft className="size-4" aria-hidden /> Sources
        </Link>
        <h1 className="min-w-0 truncate type-h4 text-ink">{src.filename ?? src.seedUrl}</h1>
        <Badge
          tone={
            src.status === 'ready' ? 'success' : src.status === 'ingesting' ? 'info' : 'neutral'
          }
        >
          {SOURCE_STATUS_LABELS[src.status]}
        </Badge>
        <span className="type-body-sm text-ink-tertiary">
          {total ? pluralize(total, 'page') : ''}
          {src.scannedPageCount ? ` · ${src.scannedPageCount} scanned` : ''}
          {src.status === 'ingesting' ? ` · read ${processed} of ${total}` : ''}
        </span>
        {highlightRecordId && record.data ? (
          <span className="inline-flex items-center gap-1.5 rounded-xs bg-warning-soft px-2 py-0.5 type-body-sm text-warning">
            <Highlighter className="size-3.5" aria-hidden />
            {record.data.key} · {FIELD_LABELS[highlightField ?? ''] ?? highlightField}
            {highlightProvenance && !highlightProvenance.found ? ' (quote not found on page)' : ''}
            <button
              type="button"
              onClick={clearHighlight}
              aria-label="Clear highlight"
              className="ml-1 hover:text-ink"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            icon={<ChevronLeft />}
            aria-label="Previous page"
            disabled={pageNumber <= 1}
            onClick={() => goTo(pageNumber - 1)}
          />
          <PageInput key={pageNumber} current={pageNumber} total={total} onGo={goTo} />
          <Button
            variant="ghost"
            size="sm"
            icon={<ChevronRight />}
            aria-label="Next page"
            disabled={pageNumber >= total}
            onClick={() => goTo(pageNumber + 1)}
          />
          <Select
            value={zoom}
            onChange={(e) => setZoom(e.target.value as Zoom)}
            aria-label="Zoom"
            className="h-8 w-28"
          >
            <option value="fit">Fit width</option>
            <option value="1">100%</option>
            <option value="1.5">150%</option>
            <option value="2">200%</option>
          </Select>
        </div>
      </header>

      {src.type === 'url' ? (
        <UrlSourceViewer
          institutionId={ws.id}
          sourceId={src.id}
          pages={pages.data ?? []}
          pageNumber={pageNumber}
          page={page}
          quote={highlightProvenance?.page === pageNumber ? highlightProvenance.quote : null}
          onSelect={goTo}
        />
      ) : (
        <div className="flex min-h-0 flex-1 gap-4">
          <PageStrip total={total} current={pageNumber} summaries={summaries} onSelect={goTo} />

          <section
            ref={setAreaEl}
            className="min-w-0 flex-1 overflow-auto rounded-lg border border-line bg-subtle p-6"
            aria-label="Page"
          >
            {areaWidth > 0 ? (
              <PdfPageView
                fileUrl={sourceUrls.file(ws.id, src.id)}
                pageNumber={pageNumber}
                width={pageWidth}
                pageSize={page.data ? { width: page.data.width, height: page.data.height } : null}
                highlights={highlights}
              />
            ) : null}
          </section>

          <aside className="flex w-[380px] shrink-0 flex-col rounded-lg border border-line bg-surface shadow-card">
            <div className="flex items-center gap-1 border-b border-line px-3 pt-3" role="tablist">
              <TabButton
                active={tab === 'text'}
                onClick={() => setTab('text')}
                icon={<AlignLeft />}
              >
                Page text
              </TabButton>
              <TabButton
                active={tab === 'image'}
                onClick={() => setTab('image')}
                icon={<Image />}
                disabled={!summary?.hasImage}
              >
                Rendered image
              </TabButton>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-4">
              {!summary ? (
                <EmptyState
                  title={src.status === 'ingesting' ? 'Not read yet' : 'No data for this page'}
                  description={
                    src.status === 'ingesting'
                      ? `The worker is on page ${Math.min(processed + 1, total)}. This page fills in when it is reached.`
                      : 'This page was not read. Retry the source to process it.'
                  }
                  className="py-8"
                />
              ) : summary.error ? (
                <ErrorState
                  error={new Error(summary.error)}
                  title="Page could not be read"
                  className="py-8"
                />
              ) : tab === 'image' && summary.hasImage ? (
                <img
                  src={sourceUrls.pageImage(ws.id, src.id, pageNumber)}
                  alt={`Rendered page ${pageNumber}`}
                  className="w-full rounded-md border border-line"
                />
              ) : page.isPending ? (
                <Spinner label="Loading text" />
              ) : page.isError ? (
                <ErrorState
                  error={page.error}
                  onRetry={() => void page.refetch()}
                  className="py-8"
                />
              ) : summary.isScanned ? (
                <EmptyState
                  icon={<Image aria-hidden />}
                  title="Scanned page"
                  description="No text layer. This page was rendered to an image, which the vision model reads during extraction."
                  className="py-8"
                />
              ) : page.data.text.trim() === '' ? (
                <EmptyState
                  title="Blank page"
                  description="No text and no images on this page."
                  className="py-8"
                />
              ) : (
                <>
                  <p className="mb-2 type-caption text-ink-tertiary">
                    {pluralize(page.data.charCount, 'character')} ·{' '}
                    {pluralize(page.data.items.length, 'text run')}
                  </p>
                  <pre className="whitespace-pre-wrap font-sans type-body-sm text-ink">
                    {page.data.text}
                  </pre>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

/** Keyed by the current page, so its draft resets whenever the page changes. */
function PageInput({
  current,
  total,
  onGo,
}: {
  current: number;
  total: number;
  onGo: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(current));
  const commit = () => onGo(Number(draft) || current);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        commit();
      }}
      className="flex items-center gap-1.5 type-body-sm text-ink-secondary"
    >
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        inputMode="numeric"
        aria-label="Page number"
        className="h-8 w-16 text-center"
      />
      <span>/ {total}</span>
    </form>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  disabled,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex h-9 items-center gap-2 border-b-2 px-3 type-body-sm font-medium transition-colors disabled:cursor-not-allowed disabled:text-ink-disabled [&>svg]:size-4',
        active
          ? 'border-primary text-ink-brand'
          : 'border-transparent text-ink-secondary hover:text-ink',
      )}
    >
      {icon}
      {children}
    </button>
  );
}

/** Narrow column of page numbers; scanned pages carry a dot, unread pages are dimmed. */
function PageStrip({
  total,
  current,
  summaries,
  onSelect,
}: {
  total: number;
  current: number;
  summaries: Map<number, PageSummary>;
  onSelect: (n: number) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-page="${current}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  return (
    <ol
      ref={listRef}
      className="flex w-20 shrink-0 flex-col gap-1 overflow-auto rounded-lg border border-line bg-surface p-2"
      aria-label="Pages"
    >
      {Array.from({ length: total }, (_, i) => i + 1).map((n) => {
        const s = summaries.get(n);
        return (
          <li key={n}>
            <button
              type="button"
              data-page={n}
              onClick={() => onSelect(n)}
              aria-current={n === current ? 'page' : undefined}
              title={
                s ? (s.isScanned ? 'Scanned page' : `${s.charCount} characters`) : 'Not read yet'
              }
              className={cn(
                'flex h-8 w-full items-center justify-between rounded-md px-2 type-body-sm transition-colors',
                n === current
                  ? 'bg-brand-soft font-semibold text-ink-brand'
                  : s
                    ? 'text-ink-secondary hover:bg-ghost-hover'
                    : 'text-ink-disabled hover:bg-ghost-hover',
              )}
            >
              {n}
              {s?.isScanned ? (
                <span className="size-1.5 rounded-full bg-warning-solid" aria-label="scanned" />
              ) : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
