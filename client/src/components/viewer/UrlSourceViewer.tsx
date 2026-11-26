import { useMemo } from 'react';
import { Download, ExternalLink, Globe } from 'lucide-react';
import type { PageDetail, PageSummary } from '@tce/shared';
import { sourceUrls } from '../../api/sources.ts';
import { Spinner } from '../ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../ui/States.tsx';
import { cn } from '../../lib/cn.ts';
import { splitByQuote } from '../../lib/quote.ts';

/** Builds a whitespace-tolerant, case-insensitive matcher for a quote. */
/**
 * The viewer for crawled sources: a page list on the left, the page's saved text on the
 * right with the highlighted quote, a link to the live page and the HTML snapshot download.
 */
export function UrlSourceViewer({
  institutionId,
  sourceId,
  pages,
  pageNumber,
  page,
  quote,
  onSelect,
}: {
  institutionId: string;
  sourceId: string;
  pages: PageSummary[];
  pageNumber: number;
  page: {
    data?: PageDetail;
    isPending: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => void;
  };
  quote: string | null;
  onSelect: (n: number) => void;
}) {
  const summary = pages.find((p) => p.pageNumber === pageNumber);
  const parts = useMemo(() => splitByQuote(page.data?.text ?? '', quote), [page.data?.text, quote]);

  return (
    <div className="flex min-h-0 flex-1 gap-4">
      <ol
        className="flex w-80 shrink-0 flex-col gap-1 overflow-auto rounded-lg border border-line bg-surface p-2"
        aria-label="Crawled pages"
      >
        {pages.map((p) => (
          <li key={p.pageNumber}>
            <button
              type="button"
              onClick={() => onSelect(p.pageNumber)}
              aria-current={p.pageNumber === pageNumber ? 'page' : undefined}
              className={cn(
                'flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left transition-colors',
                p.pageNumber === pageNumber ? 'bg-brand-soft' : 'hover:bg-ghost-hover',
              )}
            >
              <span
                className={cn(
                  'w-full truncate type-body-sm',
                  p.pageNumber === pageNumber
                    ? 'font-semibold text-ink-brand'
                    : 'font-medium text-ink',
                )}
              >
                {p.pageNumber}. {p.title || p.url || 'Untitled page'}
              </span>
              <span className="w-full truncate type-caption text-ink-tertiary">{p.url}</span>
            </button>
          </li>
        ))}
        {pages.length === 0 ? (
          <li className="p-3 type-body-sm text-ink-tertiary">No pages crawled yet.</li>
        ) : null}
      </ol>

      <section
        className="flex min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-line bg-surface shadow-card"
        aria-label="Page"
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <Globe className="size-4 shrink-0 text-ink-tertiary" aria-hidden />
          <span
            className="min-w-0 flex-1 truncate type-body-md font-medium text-ink"
            title={summary?.url ?? undefined}
          >
            {summary?.title || summary?.url || `Page ${pageNumber}`}
          </span>
          {summary?.url ? (
            <a
              href={summary.url}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 type-body-sm font-medium text-ink-brand hover:underline"
            >
              Open live page <ExternalLink className="size-3.5" aria-hidden />
            </a>
          ) : null}
          {page.data?.hasSnapshot ? (
            <a
              href={sourceUrls.snapshot(institutionId, sourceId, pageNumber)}
              className="inline-flex items-center gap-1 type-body-sm font-medium text-ink-secondary hover:text-ink"
            >
              <Download className="size-3.5" aria-hidden /> Snapshot
            </a>
          ) : null}
        </header>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {page.isPending ? (
            <Spinner label="Loading page text" />
          ) : page.isError ? (
            <ErrorState error={page.error} onRetry={page.refetch} className="py-8" />
          ) : !page.data?.text.trim() ? (
            <EmptyState title="No text saved for this page" className="py-8" />
          ) : (
            <>
              {quote && !parts.found ? (
                <p className="mb-2 rounded-md bg-warning-soft px-3 py-2 type-body-sm text-warning">
                  The quote was not found in the saved text; showing the whole page.
                </p>
              ) : null}
              <pre className="whitespace-pre-wrap font-sans type-body-sm text-ink">
                {parts.before}
                {parts.hit ? (
                  <mark className="rounded-xs bg-warning-soft px-0.5 text-ink ring-1 ring-warning-solid">
                    {parts.hit}
                  </mark>
                ) : null}
                {parts.after}
              </pre>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
