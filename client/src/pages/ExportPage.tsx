import { useState } from 'react';
import { Download, FileJson } from 'lucide-react';
import { BUCKETS, BUCKET_LABELS, type Bucket } from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useRecordCounts } from '../api/records.ts';
import { exportUrl } from '../api/institutions.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { pluralize } from '../lib/format.ts';
import { cn } from '../lib/cn.ts';

export function ExportPage() {
  const ws = useWorkspace();
  const counts = useRecordCounts(ws.id);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [buckets, setBuckets] = useState<Set<Bucket>>(() => new Set(BUCKETS));

  const total = counts.data ? BUCKETS.reduce((a, b) => a + counts.data[b].total, 0) : 0;
  const selected = BUCKETS.filter((b) => buckets.has(b));
  const willExport = counts.data
    ? selected.reduce(
        (a, b) => a + (verifiedOnly ? counts.data[b].verified : counts.data[b].total),
        0,
      )
    : 0;
  const href = exportUrl(ws.id, { verifiedOnly, buckets: selected });

  return (
    <>
      <PageHeader
        eyebrow="Export"
        title="Export"
        description="Download the workspace as JSON: one array per bucket, each record with its values, review status, confidence and provenance. The format is documented in docs/SCHEMA.md."
      />
      {counts.isPending ? (
        <Card>
          <div className="flex justify-center py-16">
            <Spinner label="Loading counts" />
          </div>
        </Card>
      ) : counts.isError ? (
        <Card>
          <ErrorState error={counts.error} onRetry={() => void counts.refetch()} />
        </Card>
      ) : total === 0 ? (
        <Card>
          <EmptyState
            icon={<Download aria-hidden />}
            title="Nothing to export yet"
            description="Export becomes available once a source has been extracted. You can export everything or verified items only."
          />
        </Card>
      ) : (
        <Card>
          <CardHeader
            title="What to include"
            description="Choose the buckets and whether to include every record or only the ones an admin verified."
          />
          <CardBody className="flex flex-col gap-5 pt-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 type-caption text-ink-secondary">Buckets</legend>
              {BUCKETS.map((b) => {
                const c = counts.data[b];
                const n = verifiedOnly ? c.verified : c.total;
                return (
                  <label key={b} className="flex items-center gap-3 type-body-md text-ink">
                    <input
                      type="checkbox"
                      checked={buckets.has(b)}
                      onChange={(e) =>
                        setBuckets((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(b);
                          else next.delete(b);
                          return next;
                        })
                      }
                      className="size-4 accent-[var(--color-brand)]"
                    />
                    <span className="w-40">{BUCKET_LABELS[b]}</span>
                    <span
                      className={cn(
                        'type-body-sm',
                        n === 0 ? 'text-ink-disabled' : 'text-ink-tertiary',
                      )}
                    >
                      {pluralize(n, 'record')}
                      {verifiedOnly && c.total > 0 ? ` of ${c.total}` : ''}
                    </span>
                  </label>
                );
              })}
            </fieldset>
            <label className="flex items-center gap-3 type-body-md text-ink">
              <input
                type="checkbox"
                checked={verifiedOnly}
                onChange={(e) => setVerifiedOnly(e.target.checked)}
                className="size-4 accent-[var(--color-brand)]"
              />
              <span>
                Verified items only
                <span className="block type-body-sm text-ink-tertiary">
                  Leaves out anything an admin has not verified, so the file is safe to load into
                  the Transfer Credit Evaluator.
                </span>
              </span>
            </label>
            <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
              <p className="type-body-sm text-ink-secondary">
                <FileJson
                  className="mr-1 inline size-4 align-text-bottom text-ink-tertiary"
                  aria-hidden
                />
                {willExport === 0
                  ? 'Nothing matches: pick a bucket with records, or turn off "verified only".'
                  : `${pluralize(willExport, 'record')} in ${pluralize(selected.length, 'bucket')} · JSON, schema 1.0`}
              </p>
              <a
                href={href}
                download
                aria-disabled={willExport === 0 || selected.length === 0}
                onClick={(e) => {
                  if (willExport === 0 || selected.length === 0) e.preventDefault();
                }}
                className={cn(
                  'inline-flex h-9 items-center gap-2 rounded-md px-4 type-body-md font-medium transition-colors',
                  willExport === 0 || selected.length === 0
                    ? 'cursor-not-allowed bg-disabled text-disabled-fg'
                    : 'bg-primary text-primary-fg hover:bg-primary-hover',
                )}
              >
                <Download className="size-4" aria-hidden /> Download JSON
              </a>
            </div>
          </CardBody>
        </Card>
      )}
    </>
  );
}
