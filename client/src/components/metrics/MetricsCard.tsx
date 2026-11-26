import { Link } from 'react-router';
import { BUCKETS, BUCKET_LABELS, type BucketMetrics, type WorkspaceMetrics } from '@tce/shared';
import { Card, CardBody, CardHeader } from '../ui/Card.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { Alert } from '../ui/Alert.tsx';
import { Button } from '../ui/Button.tsx';
import { formatDuration, formatTokens, formatUsd } from '../../lib/format.ts';
import { cn } from '../../lib/cn.ts';

const EMPTY_BUCKET: BucketMetrics = {
  extracted: 0,
  manual: 0,
  highConfidencePct: null,
  reviewedPct: null,
  verifiedPct: null,
  openConflicts: 0,
  aiFields: 0,
  correctedFields: 0,
  correctionRatePct: null,
};

function pct(value: number | null): string {
  if (value === null) return '—';
  if (value > 0 && value < 1) return '<1%';
  return `${Math.round(value)}%`;
}

/**
 * The metrics card on the workspace overview: what was extracted, how much has been
 * reviewed and verified, what the admin changed, and what the runs cost.
 */
export function MetricsCard({
  metrics,
  loading,
  error,
  onRetry,
  reviewHref,
}: {
  metrics: WorkspaceMetrics | null;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  reviewHref?: string;
}) {
  const hasData = metrics !== null && metrics.total.extracted > 0;
  const total = metrics?.total ?? EMPTY_BUCKET;
  const jobs = metrics?.jobs;

  return (
    <Card>
      <CardHeader
        title="Extraction metrics"
        description={
          hasData
            ? 'Items extracted, how much has been reviewed, and what the admin changed.'
            : 'Fills in as soon as the first extraction run starts.'
        }
        actions={
          hasData && reviewHref ? (
            <Link
              to={reviewHref}
              className="type-body-sm font-medium text-ink-brand hover:underline"
            >
              Open review
            </Link>
          ) : null
        }
      />
      <CardBody className="pt-4">
        {error ? (
          <Alert tone="error">
            <span className="flex items-center justify-between gap-3">
              The metrics could not be loaded.
              {onRetry ? (
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
            </span>
          </Alert>
        ) : null}
        {loading && !metrics ? <Spinner label="Loading metrics" className="mb-4" /> : null}
        <div className="grid grid-cols-6 gap-4">
          <Kpi label="Items extracted" value={hasData ? total.extracted.toLocaleString() : '—'} />
          <Kpi label="High confidence" value={hasData ? pct(total.highConfidencePct) : '—'} />
          <Kpi label="Reviewed" value={hasData ? pct(total.reviewedPct) : '—'} />
          <Kpi label="Verified" value={hasData ? pct(total.verifiedPct) : '—'} />
          <Kpi
            label="Open conflicts"
            value={hasData ? total.openConflicts.toLocaleString() : '—'}
          />
          <Kpi
            label="Correction rate"
            value={hasData ? pct(total.correctionRatePct) : '—'}
            hint={
              hasData
                ? `${total.correctedFields.toLocaleString()} of ${total.aiFields.toLocaleString()} AI values changed`
                : undefined
            }
          />
        </div>

        <div className="mt-6 overflow-hidden rounded-md border border-line">
          <table className="w-full type-body-sm">
            <thead>
              <tr className="bg-subtle text-ink-secondary">
                <th className="h-8 px-3 text-left font-semibold">Bucket</th>
                <th className="h-8 px-3 text-right font-semibold">Extracted</th>
                <th className="h-8 px-3 text-right font-semibold">High conf.</th>
                <th className="h-8 px-3 text-right font-semibold">Reviewed</th>
                <th className="h-8 px-3 text-right font-semibold">Verified</th>
                <th className="h-8 px-3 text-right font-semibold">Conflicts</th>
                <th className="h-8 px-3 text-right font-semibold">Corrected</th>
              </tr>
            </thead>
            <tbody>
              {BUCKETS.map((bucket) => {
                const m = metrics?.buckets[bucket] ?? EMPTY_BUCKET;
                const empty = m.extracted === 0;
                return (
                  <tr key={bucket} className="border-t border-line-subtle">
                    <td className="h-9 px-3 font-medium text-ink">
                      {BUCKET_LABELS[bucket]}
                      {m.manual > 0 ? (
                        <span className="ml-1 type-caption text-ink-tertiary">
                          ({m.manual} by hand)
                        </span>
                      ) : null}
                    </td>
                    <Num value={empty ? '—' : m.extracted.toLocaleString()} muted={empty} />
                    <Num value={empty ? '—' : pct(m.highConfidencePct)} muted={empty} />
                    <Num value={empty ? '—' : pct(m.reviewedPct)} muted={empty} />
                    <Num value={empty ? '—' : pct(m.verifiedPct)} muted={empty} />
                    <Num value={empty ? '—' : m.openConflicts.toLocaleString()} muted={empty} />
                    <Num
                      value={empty ? '—' : pct(m.correctionRatePct)}
                      muted={empty}
                      title={
                        empty
                          ? undefined
                          : `${m.correctedFields} of ${m.aiFields} AI values changed`
                      }
                    />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 type-body-sm text-ink-tertiary">
          <Stat label="Extraction runs" value={jobs ? jobs.extractionRuns.toLocaleString() : '—'} />
          <Stat label="Total job time" value={jobs ? formatDuration(jobs.totalSeconds) : '—'} />
          <Stat label="LLM cost" value={jobs ? formatUsd(jobs.llmCostUsd) : '—'} />
          <Stat
            label="Tokens"
            value={
              jobs
                ? `${formatTokens(jobs.tokens.input)} in · ${formatTokens(jobs.tokens.output)} out`
                : '—'
            }
          />
        </div>
      </CardBody>
    </Card>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md bg-page px-4 py-3" title={hint}>
      <p className="type-caption text-ink-tertiary">{label}</p>
      <p className={cn('mt-1 type-metric', value === '—' ? 'text-ink-disabled' : 'text-ink')}>
        {value}
      </p>
    </div>
  );
}

function Num({ value, muted, title }: { value: string; muted: boolean; title?: string }) {
  return (
    <td
      className={cn('h-9 px-3 text-right tabular-nums', muted ? 'text-ink-disabled' : 'text-ink')}
      title={title}
    >
      {value}
    </td>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span>
      {label}: <span className="font-medium text-ink-secondary">{value}</span>
    </span>
  );
}
