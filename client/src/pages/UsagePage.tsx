import { AlertTriangle, Gauge } from 'lucide-react';
import { SUBSCRIPTION_STATUS_LABELS, type ProductUsage } from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useUsage } from '../api/usage.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { MonthlyChart } from '../components/usage/MonthlyChart.tsx';
import { formatDate, formatDay, formatNumber, formatUsd } from '../lib/format.ts';

/** Usage per product against the contracted volume, always in business units. */
export function UsagePage() {
  const ws = useWorkspace();
  const usage = useUsage(ws.id);
  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Usage"
        description="Units used against each product's contracted volume this term. Usage keeps flowing past the volume; overage is billed at the overage rate and shown in amber."
      />
      {usage.isPending ? (
        <Card className="p-8">
          <Spinner label="Loading usage" />
        </Card>
      ) : usage.isError ? (
        <Card>
          <ErrorState error={usage.error} onRetry={() => void usage.refetch()} />
        </Card>
      ) : usage.data.products.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Gauge aria-hidden />}
            title="No usage yet"
            description="Usage appears here once a contracted product starts reporting."
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {usage.data.products.map((p) => (
            <ProductUsageCard key={p.product.id} usage={p} />
          ))}
          <p className="type-body-sm text-ink-tertiary">
            As of {formatDate(usage.data.asOf)}. Projections use the trailing 30 days.
          </p>
        </div>
      )}
    </>
  );
}

function ProductUsageCard({ usage: u }: { usage: ProductUsage }) {
  const unit = u.product.billableUnit;
  const line = u.contractLine;
  const volume = line?.contractedVolume ?? 0;
  const within = Math.min(u.used, volume);
  const overageShare = volume > 0 ? Math.min(u.overage / volume, 0.5) : 0;
  const withinShare = volume > 0 ? within / volume : 0;
  const trackScale = 1 + overageShare; // the track grows so overage sits beyond the limit mark
  return (
    <Card>
      <CardHeader
        title={u.product.name}
        description={
          line
            ? `Term ${formatDay(line.startDate)} – ${formatDay(line.endDate)} · ${formatNumber(volume)} ${unit}s contracted`
            : 'Not in the contract: usage shown for the trailing 12 months'
        }
        actions={
          <>
            {u.overage > 0 ? (
              <Badge tone="warning">
                <AlertTriangle className="size-3" aria-hidden /> Overage
              </Badge>
            ) : null}
            <Badge
              tone={u.subscriptionStatus === 'active' ? 'success' : 'neutral'}
              dot={u.subscriptionStatus === 'active'}
            >
              {SUBSCRIPTION_STATUS_LABELS[u.subscriptionStatus]}
            </Badge>
          </>
        }
      />
      <CardBody className="flex flex-col gap-5 pt-4">
        {line ? (
          <div>
            <div className="mb-1.5 flex items-baseline justify-between">
              <p className="type-h3 text-ink">
                {formatNumber(u.used)}{' '}
                <span className="type-body-md text-ink-secondary">
                  of {formatNumber(volume)} {unit}s ·{' '}
                  {u.percent === null ? '—' : `${Math.round(u.percent)}%`}
                </span>
              </p>
              <p className="type-body-sm text-ink-secondary">
                {u.overage > 0 ? (
                  <>
                    <span className="font-semibold text-warning">
                      {formatNumber(u.overage)} over
                    </span>{' '}
                    · est. {formatUsd(u.overageCost)} at {formatUsd(line.overageRate)}/{unit}
                  </>
                ) : (
                  `${formatNumber(u.remaining)} remaining`
                )}
              </p>
            </div>
            <div
              className="relative h-3 w-full overflow-hidden rounded-full bg-subtle"
              role="meter"
              aria-valuemin={0}
              aria-valuemax={volume}
              aria-valuenow={u.used}
              aria-label={`${u.product.name}: ${formatNumber(u.used)} of ${formatNumber(volume)} ${unit}s`}
            >
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-brand"
                style={{ width: `${(withinShare / trackScale) * 100}%` }}
              />
              {u.overage > 0 ? (
                <div
                  className="absolute inset-y-0 bg-warning"
                  style={{
                    left: `${(1 / trackScale) * 100}%`,
                    width: `${(overageShare / trackScale) * 100}%`,
                  }}
                />
              ) : null}
              {u.overage > 0 ? (
                <div
                  className="absolute inset-y-0 w-0.5 bg-ink"
                  style={{ left: `${(1 / trackScale) * 100}%` }}
                  aria-hidden
                />
              ) : null}
            </div>
            <dl className="mt-3 grid grid-cols-4 gap-4 type-body-sm">
              <div>
                <dt className="text-ink-tertiary">Trailing 30-day rate</dt>
                <dd className="text-ink">
                  {u.trailing30Daily} {unit}s/day
                </dd>
              </div>
              <div>
                <dt className="text-ink-tertiary">Projected run-out</dt>
                <dd className="text-ink">
                  {u.runOutState === 'exceeded'
                    ? 'Volume used up'
                    : u.runOutState === 'projected' && u.projectedRunOutDate
                      ? `${formatDay(u.projectedRunOutDate)} (before the term ends)`
                      : u.runOutState === 'ok' && u.projectedRunOutDate
                        ? `${formatDay(u.projectedRunOutDate)} (after the term)`
                        : 'Not before the term ends'}
                </dd>
              </div>
              <div>
                <dt className="text-ink-tertiary">Rate</dt>
                <dd className="text-ink">
                  {formatUsd(line.ratePerUnit)}/{unit}
                  {line.overageRate !== line.ratePerUnit
                    ? ` · overage ${formatUsd(line.overageRate)}`
                    : ''}
                </dd>
              </div>
              <div>
                <dt className="text-ink-tertiary">Alerts this term</dt>
                <dd className="text-ink">
                  {u.alerts.length === 0
                    ? 'None'
                    : u.alerts
                        .map((a) => `${a.threshold}% on ${formatDate(a.firedAt)}`)
                        .join(' · ')}
                </dd>
              </div>
            </dl>
          </div>
        ) : (
          <p className="type-body-md text-ink">
            {formatNumber(u.used)} {unit}s in the last 12 months
          </p>
        )}
        <div>
          <p className="mb-1 type-caption text-ink-secondary">Monthly {unit}s</p>
          <MonthlyChart months={u.monthly} unit={unit} />
        </div>
      </CardBody>
    </Card>
  );
}
