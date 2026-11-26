import { Link } from 'react-router';
import { AlertTriangle, ArrowRight, Gauge, Package, Send } from 'lucide-react';
import {
  REQUEST_OPEN_STATUSES,
  REQUEST_STATUS_LABELS,
  SUBSCRIPTION_STATUS_LABELS,
  type ProductUsage,
} from '@tce/shared';
import { useCanIn } from '../../auth/permissions.ts';
import { useSubscriptions } from '../../api/products.ts';
import { useInstitutionRequests } from '../../api/requests.ts';
import { useUsage } from '../../api/usage.ts';
import { errorMessage } from '../../api/client.ts';
import { Card, CardBody, CardHeader } from '../ui/Card.tsx';
import { Badge, type BadgeTone } from '../ui/Badge.tsx';
import { Alert } from '../ui/Alert.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { formatDate, formatDay, formatNumber } from '../../lib/format.ts';
import { requestTitle } from '../../lib/requests.ts';

/**
 * The home screen after go-live: product status, usage against the contract, and what is
 * open (alerts and requests). Each card links to its full screen.
 */
export function AccountOverview({ institutionId }: { institutionId: string }) {
  const can = useCanIn(institutionId);
  return (
    <div className="grid grid-cols-12 gap-6">
      {can('products.view') ? (
        <div className="col-span-4">
          <ProductsCard institutionId={institutionId} />
        </div>
      ) : null}
      {can('usage.view') ? (
        <div className="col-span-4">
          <UsageCard institutionId={institutionId} />
        </div>
      ) : null}
      {can('requests.view') ? (
        <div className="col-span-4">
          <OpenItemsCard institutionId={institutionId} />
        </div>
      ) : null}
    </div>
  );
}

const subscriptionTone: Record<string, BadgeTone> = {
  active: 'success',
  paused: 'warning',
  ended: 'neutral',
  not_contracted: 'neutral',
};

function ProductsCard({ institutionId }: { institutionId: string }) {
  const subs = useSubscriptions(institutionId);
  const contracted = (subs.data ?? []).filter((s) => s.contracted || s.status !== 'not_contracted');
  return (
    <Card className="h-full">
      <CardHeader
        title="Products"
        description="What is on, and how each is deployed."
        actions={<MoreLink to={`/w/${institutionId}/products`} />}
      />
      <CardBody className="pt-4">
        {subs.isPending ? (
          <Spinner label="Loading products" />
        ) : subs.isError ? (
          <Alert tone="error">{errorMessage(subs.error)}</Alert>
        ) : contracted.length === 0 ? (
          <Empty icon={<Package aria-hidden />} text="Nothing in the contract yet." />
        ) : (
          <ul className="divide-y divide-line-subtle">
            {contracted.map((s) => (
              <li
                key={s.product.id}
                className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate type-body-md font-medium text-ink">{s.product.name}</p>
                  <p className="truncate type-body-sm text-ink-tertiary">
                    {s.deploymentMode === 'standalone'
                      ? 'Standalone'
                      : s.deploymentMode === 'crm_embedded'
                        ? `In ${s.crmName || 'the CRM'}`
                        : 'Deployment not set'}
                  </p>
                </div>
                <Badge tone={subscriptionTone[s.status] ?? 'neutral'} dot={s.status === 'active'}>
                  {SUBSCRIPTION_STATUS_LABELS[s.status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function usageTone(p: ProductUsage): BadgeTone {
  if (p.overage > 0 || p.runOutState === 'exceeded') return 'error';
  if ((p.percent ?? 0) >= 80 || p.runOutState === 'projected') return 'warning';
  return 'success';
}

function UsageCard({ institutionId }: { institutionId: string }) {
  const usage = useUsage(institutionId);
  const withLine = (usage.data?.products ?? []).filter((p) => p.contractLine !== null);
  return (
    <Card className="h-full">
      <CardHeader
        title="Usage vs. contract"
        description="This term, against each contracted volume."
        actions={<MoreLink to={`/w/${institutionId}/usage`} />}
      />
      <CardBody className="pt-4">
        {usage.isPending ? (
          <Spinner label="Loading usage" />
        ) : usage.isError ? (
          <Alert tone="error">{errorMessage(usage.error)}</Alert>
        ) : withLine.length === 0 ? (
          <Empty icon={<Gauge aria-hidden />} text="No contracted volume to measure against yet." />
        ) : (
          <ul className="flex flex-col gap-3">
            {withLine.map((p) => {
              const volume = p.contractLine!.contractedVolume;
              const share = volume > 0 ? Math.min(p.used / volume, 1) : 0;
              const tone = usageTone(p);
              return (
                <li key={p.product.id}>
                  <div className="mb-1 flex items-baseline justify-between gap-2">
                    <p className="truncate type-body-md font-medium text-ink">{p.product.name}</p>
                    <p className="shrink-0 type-body-sm text-ink-secondary">
                      {formatNumber(p.used)} / {formatNumber(volume)} ·{' '}
                      <span className={tone === 'success' ? '' : 'font-semibold text-warning'}>
                        {p.percent === null ? '—' : `${Math.round(p.percent)}%`}
                      </span>
                    </p>
                  </div>
                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-subtle"
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={volume}
                    aria-valuenow={p.used}
                    aria-label={`${p.product.name}: ${formatNumber(p.used)} of ${formatNumber(volume)}`}
                  >
                    <div
                      className={
                        tone === 'error'
                          ? 'h-full rounded-full bg-error-solid'
                          : tone === 'warning'
                            ? 'h-full rounded-full bg-warning-solid'
                            : 'h-full rounded-full bg-brand'
                      }
                      style={{ width: `${share * 100}%` }}
                    />
                  </div>
                  {p.overage > 0 ? (
                    <p className="mt-1 type-body-sm text-error">
                      {formatNumber(p.overage)} over the contracted volume
                    </p>
                  ) : p.runOutState === 'projected' && p.projectedRunOutDate ? (
                    <p className="mt-1 type-body-sm text-warning">
                      Runs out around {formatDay(p.projectedRunOutDate)} at the current rate
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function OpenItemsCard({ institutionId }: { institutionId: string }) {
  const requests = useInstitutionRequests(institutionId);
  const usage = useUsage(institutionId);
  const open = (requests.data ?? []).filter((r) => REQUEST_OPEN_STATUSES.includes(r.status));
  const alerts = (usage.data?.products ?? []).flatMap((p) =>
    p.alerts.map((a) => ({ ...a, product: p.product.name })),
  );
  return (
    <Card className="h-full">
      <CardHeader
        title="Open alerts and requests"
        description="What needs a look from you or from EDMO."
        actions={<MoreLink to={`/w/${institutionId}/requests`} />}
      />
      <CardBody className="pt-4">
        {requests.isPending || usage.isPending ? (
          <Spinner label="Loading" />
        ) : requests.isError ? (
          <Alert tone="error">{errorMessage(requests.error)}</Alert>
        ) : alerts.length === 0 && open.length === 0 ? (
          <Empty
            icon={<Send aria-hidden />}
            text="Nothing open. Alerts and requests appear here."
          />
        ) : (
          <ul className="divide-y divide-line-subtle">
            {alerts.map((a) => (
              <li
                key={`${a.product}-${a.threshold}`}
                className="flex items-start gap-2 py-2 first:pt-0 last:pb-0"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                <div className="min-w-0">
                  <p className="type-body-md text-ink">
                    {a.product} passed {a.threshold}% of its volume
                  </p>
                  <p className="type-body-sm text-ink-tertiary">{formatDate(a.firedAt)}</p>
                </div>
              </li>
            ))}
            {open.map((r) => (
              <li
                key={r.id}
                className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <Link
                    to={`/w/${institutionId}/requests?request=${r.id}`}
                    className="type-body-md font-medium text-ink-brand hover:underline"
                  >
                    {requestTitle(r)}
                  </Link>
                  <p className="type-body-sm text-ink-tertiary">Sent {formatDate(r.createdAt)}</p>
                </div>
                <Badge tone="info">{REQUEST_STATUS_LABELS[r.status]}</Badge>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function MoreLink({ to }: { to: string }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 type-body-sm font-medium text-ink-brand hover:underline"
    >
      Open <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  );
}

function Empty({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex items-center gap-3 type-body-md text-ink-tertiary">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-subtle [&>svg]:size-4">
        {icon}
      </span>
      {text}
    </div>
  );
}
