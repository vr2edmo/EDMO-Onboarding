import { useState } from 'react';
import { Link } from 'react-router';
import { ExternalLink, Globe, FileText } from 'lucide-react';
import { BUCKET_FIELDS, FIELD_LABELS, type RecordDto } from '@tce/shared';
import { usePage, useSources, sourceUrls } from '../../api/sources.ts';
import { PdfPageView } from '../viewer/PdfPageView.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../ui/States.tsx';
import { splitByQuote } from '../../lib/quote.ts';
import { useElementWidth } from '../../lib/useElementWidth.ts';
import { cn } from '../../lib/cn.ts';

/**
 * The source beside the fields: the page a field's value was read from, with the quote
 * highlighted. One tab per source when several sources carry the field.
 */
export function SourcePane({
  institutionId,
  record,
  field,
}: {
  institutionId: string;
  record: RecordDto;
  field: string | null;
}) {
  const order = BUCKET_FIELDS[record.bucket];
  const hasProv = (f: string) => (record.fields[f]?.provenance.length ?? 0) > 0;
  const focus = field && hasProv(field) ? field : (order.find(hasProv) ?? null);
  const provs = focus ? record.fields[focus]!.provenance : [];
  const sourceIds = [...new Set(provs.map((p) => p.sourceId))];
  const [picked, setPicked] = useState<string | null>(null);
  const activeId = picked && sourceIds.includes(picked) ? picked : (sourceIds[0] ?? null);
  const prov = provs.find((p) => p.sourceId === activeId) ?? null;
  const sources = useSources(institutionId);
  const source = sources.data?.find((s) => s.id === activeId) ?? null;
  const pageNumber = prov?.page ?? 0;
  const page = usePage(institutionId, activeId ?? '', pageNumber);
  const [setEl, width] = useElementWidth();

  if (!focus || !prov || !activeId) {
    return (
      <EmptyState
        icon={<FileText aria-hidden />}
        title="No source for this record"
        description={
          record.origin === 'manual'
            ? 'This record was added by hand, so there is no page to show.'
            : record.origin === 'imported'
              ? 'This record was imported by a connector from a rules file, so there is no page to show.'
              : 'None of the fields carries a quote.'
        }
        className="py-12"
      />
    );
  }

  const isUrl = source?.type === 'url' || Boolean(prov.url);
  const full = `/w/${institutionId}/sources/${activeId}?page=${pageNumber}&highlight=${record.id}:${focus}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {sourceIds.length > 1 ? (
        <div className="flex gap-1 border-b border-line px-3 pt-2" role="tablist">
          {sourceIds.map((id) => {
            const s = sources.data?.find((x) => x.id === id);
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={id === activeId}
                onClick={() => setPicked(id)}
                className={cn(
                  'max-w-48 truncate border-b-2 px-2 pb-2 type-body-sm',
                  id === activeId
                    ? 'border-line-focus font-medium text-ink'
                    : 'border-transparent text-ink-secondary hover:text-ink',
                )}
                title={s?.filename ?? s?.seedUrl ?? id}
              >
                {s?.filename ?? s?.seedUrl ?? 'Source'}
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="flex items-center gap-2 border-b border-line px-4 py-2 type-body-sm">
        {isUrl ? (
          <Globe className="size-4 shrink-0 text-ink-tertiary" aria-hidden />
        ) : (
          <FileText className="size-4 shrink-0 text-ink-tertiary" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate text-ink" title={prov.quote}>
          <span className="font-medium">{FIELD_LABELS[focus] ?? focus}</span>
          {' · '}
          {isUrl ? `page ${pageNumber}` : `p. ${pageNumber}`}
          {!prov.found ? ' · quote not found' : ''}
        </span>
        <Link
          to={full}
          className="inline-flex shrink-0 items-center gap-1 text-ink-brand hover:underline"
        >
          Full viewer <ExternalLink className="size-3.5" aria-hidden />
        </Link>
      </div>
      <div ref={setEl} className="min-h-0 flex-1 overflow-auto bg-subtle p-3">
        {isUrl ? (
          <UrlQuote
            text={page.data?.text ?? null}
            pending={page.isPending}
            error={page.isError ? page.error : null}
            quote={prov.quote}
            liveUrl={prov.url ?? page.data?.url ?? null}
          />
        ) : width > 0 ? (
          <PdfPageView
            fileUrl={sourceUrls.file(institutionId, activeId)}
            pageNumber={pageNumber}
            width={Math.max(200, width - 8)}
            pageSize={page.data ? { width: page.data.width, height: page.data.height } : null}
            highlights={prov.boxes ?? []}
          />
        ) : null}
      </div>
    </div>
  );
}

function UrlQuote({
  text,
  pending,
  error,
  quote,
  liveUrl,
}: {
  text: string | null;
  pending: boolean;
  error: unknown;
  quote: string;
  liveUrl: string | null;
}) {
  if (pending) return <Spinner label="Loading page text" />;
  if (error) return <ErrorState error={error} className="py-6" />;
  const parts = splitByQuote(text ?? '', quote);
  return (
    <div className="rounded-md border border-line bg-surface p-3">
      {liveUrl ? (
        <a
          href={liveUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="mb-2 inline-flex items-center gap-1 type-body-sm font-medium text-ink-brand hover:underline"
        >
          Open live page <ExternalLink className="size-3.5" aria-hidden />
        </a>
      ) : null}
      {!parts.found ? (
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
    </div>
  );
}
