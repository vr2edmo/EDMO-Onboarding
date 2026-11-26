import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Building2, CalendarClock, Eye, Plus, UserPlus } from 'lucide-react';
import type { PortfolioRow } from '@tce/shared';
import { usePortfolio } from '../api/onboarding.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { useCan } from '../auth/permissions.ts';
import { errorMessage } from '../api/client.ts';
import { AppShell } from '../components/layout/AppShell.tsx';
import { staffNav } from '../components/layout/staffNav.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Card } from '../components/ui/Card.tsx';
import { Table, Td, Th, Tr } from '../components/ui/Table.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { Badge, type BadgeTone } from '../components/ui/Badge.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { ProgressBar } from '../components/ui/ProgressBar.tsx';
import { CreateInstitutionDialog } from '../components/workspaces/CreateInstitutionDialog.tsx';
import { CreateAdminDialog } from '../components/workspaces/CreateAdminDialog.tsx';
import { cn } from '../lib/cn.ts';
import { formatDate, formatRelativeTime, pluralize } from '../lib/format.ts';

type Filter = 'all' | 'onboarding' | 'live' | 'stuck';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'onboarding', label: 'Onboarding' },
  { key: 'live', label: 'Live' },
  { key: 'stuck', label: 'Stuck' },
];

function matches(row: PortfolioRow, filter: Filter): boolean {
  switch (filter) {
    case 'onboarding':
      return row.onboarding.status !== 'live';
    case 'live':
      return row.onboarding.status === 'live';
    case 'stuck':
      return row.stuckSteps.length > 0;
    default:
      return true;
  }
}

/**
 * EDMO staff home: the portfolio. Every institution a Super Admin can see, or the ones
 * assigned to an Admin, with checklist progress, go-live date, usage, alerts, open requests,
 * connector health and a "stuck" flag for steps idle over two weeks.
 */
export function InstitutionsPage() {
  const { user, startViewAs } = useAuth();
  const can = useCan();
  const navigate = useNavigate();
  const portfolio = usePortfolio();
  const [creating, setCreating] = useState(false);
  const [adminFor, setAdminFor] = useState<PortfolioRow | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [viewAsError, setViewAsError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const canCreate = can('institutions.create');
  const isSuper = user?.role === 'super_admin';

  const rows = portfolio.data ?? [];
  const visible = rows.filter((r) => matches(r, filter));
  const counts = {
    all: rows.length,
    onboarding: rows.filter((r) => matches(r, 'onboarding')).length,
    live: rows.filter((r) => matches(r, 'live')).length,
    stuck: rows.filter((r) => matches(r, 'stuck')).length,
  };

  async function viewAs(row: PortfolioRow) {
    setViewing(row.id);
    setViewAsError(null);
    try {
      await startViewAs(row.id);
      void navigate(`/w/${row.id}`);
    } catch (err) {
      setViewAsError(errorMessage(err));
    } finally {
      setViewing(null);
    }
  }

  return (
    <AppShell nav={staffNav(user)}>
      <PageHeader
        eyebrow="EDMO"
        title="Portfolio"
        description={
          isSuper
            ? 'Every institution onboarding to or running on EDMO. Create the institution, then provision its Client Admin.'
            : 'The institutions assigned to you. Ask a Super Admin to assign more.'
        }
        actions={
          canCreate ? (
            <Button icon={<Plus />} onClick={() => setCreating(true)}>
              New institution
            </Button>
          ) : null
        }
      />
      {viewAsError ? (
        <Alert tone="error" className="mb-4">
          {viewAsError}
        </Alert>
      ) : null}

      <div className="mb-4 flex items-center gap-1" role="tablist" aria-label="Filter institutions">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md px-3 type-body-sm font-medium transition-colors',
              filter === f.key
                ? 'bg-brand-soft text-ink-brand'
                : 'text-ink-secondary hover:bg-ghost-hover hover:text-ink',
            )}
          >
            {f.label}
            <span
              className={cn(
                'type-caption',
                filter === f.key ? 'text-ink-brand' : 'text-ink-tertiary',
              )}
            >
              {counts[f.key]}
            </span>
          </button>
        ))}
      </div>

      <Card>
        {portfolio.isPending ? (
          <div className="flex justify-center py-16">
            <Spinner label="Loading the portfolio" />
          </div>
        ) : portfolio.isError ? (
          <ErrorState error={portfolio.error} onRetry={() => void portfolio.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Building2 aria-hidden />}
            title={isSuper ? 'No institutions yet' : 'No institutions assigned to you'}
            description={
              isSuper
                ? 'Create the first institution to start its onboarding.'
                : 'A Super Admin assigns institutions on the EDMO staff screen.'
            }
            action={
              canCreate ? (
                <Button icon={<Plus />} onClick={() => setCreating(true)}>
                  New institution
                </Button>
              ) : null
            }
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<CalendarClock aria-hidden />}
            title={filter === 'stuck' ? 'Nothing is stuck' : `No ${filter} institutions`}
            description={
              filter === 'stuck'
                ? 'Every onboarding step has had activity in the last two weeks.'
                : 'Try another filter.'
            }
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Institution</Th>
                <Th>Onboarding</Th>
                <Th>Go-live</Th>
                <Th>Usage</Th>
                <Th>Alerts</Th>
                <Th>Requests</Th>
                <Th>Connectors</Th>
                <Th>Last activity</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <Tr key={row.id}>
                  <Td>
                    <div className="flex flex-col gap-0.5">
                      <span className="flex items-center gap-2">
                        <Link
                          to={`/w/${row.id}`}
                          className="font-semibold text-ink-brand hover:underline"
                        >
                          {row.name}
                        </Link>
                        {row.demo ? <Badge tone="neutral">Demo</Badge> : null}
                      </span>
                      <span className="type-body-sm text-ink-tertiary">
                        {row.state ?? '—'} · {row.catalogYear} ·{' '}
                        {row.adminCount === 0 ? (
                          <span className="text-warning">no Client Admin yet</span>
                        ) : (
                          pluralize(row.adminCount, 'Client Admin')
                        )}
                      </span>
                    </div>
                  </Td>
                  <Td>
                    <OnboardingCell row={row} />
                  </Td>
                  <Td className="text-ink-secondary">
                    {row.onboarding.liveAt ? formatDate(row.onboarding.liveAt) : '—'}
                  </Td>
                  <Td>
                    <UsageCell row={row} />
                  </Td>
                  <Td>
                    {row.alerts > 0 ? (
                      <Badge tone="warning">{pluralize(row.alerts, 'alert')}</Badge>
                    ) : (
                      <span className="text-ink-tertiary">None</span>
                    )}
                  </Td>
                  <Td>
                    {row.openRequests > 0 ? (
                      <Link
                        to={`/requests?institutionId=${row.id}`}
                        className="font-medium text-ink-brand hover:underline"
                      >
                        {pluralize(row.openRequests, 'open request')}
                      </Link>
                    ) : (
                      <span className="text-ink-tertiary">None</span>
                    )}
                  </Td>
                  <Td>
                    <ConnectorsCell row={row} />
                  </Td>
                  <Td className="text-ink-tertiary">
                    {row.lastActivityAt ? formatRelativeTime(row.lastActivityAt) : 'Nothing yet'}
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-1">
                      {can('clientAdmins.manage', { institutionId: row.id }) ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<UserPlus />}
                          title="Add Client Admin"
                          aria-label={`Add a Client Admin to ${row.name}`}
                          onClick={() => setAdminFor(row)}
                        />
                      ) : null}
                      {can('institution.viewAs', { institutionId: row.id }) ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Eye />}
                          title="View as client"
                          aria-label={`View ${row.name} as the client`}
                          loading={viewing === row.id}
                          onClick={() => void viewAs(row)}
                        />
                      ) : null}
                      <Link
                        to={`/w/${row.id}`}
                        className="inline-flex h-8 items-center rounded-md border border-secondary-line bg-secondary px-3 type-body-sm font-medium text-secondary-fg transition-colors hover:bg-secondary-hover"
                      >
                        Open
                      </Link>
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <CreateInstitutionDialog open={creating} onClose={() => setCreating(false)} />
      {adminFor ? (
        <CreateAdminDialog institution={adminFor} open onClose={() => setAdminFor(null)} />
      ) : null}
    </AppShell>
  );
}

function OnboardingCell({ row }: { row: PortfolioRow }) {
  if (row.onboarding.status === 'live') {
    return (
      <Badge tone="success" dot>
        Live
      </Badge>
    );
  }
  const share = row.progress.total ? row.progress.done / row.progress.total : 0;
  return (
    <div className="flex min-w-40 flex-col gap-1">
      <span className="flex items-center gap-2 type-body-sm text-ink">
        {row.progress.done} of {row.progress.total} steps
        {row.stuckSteps.length > 0 ? (
          <Badge
            tone="warning"
            title={row.stuckSteps.map((s) => `${s.label}: idle ${s.idleDays} days`).join('\n')}
          >
            <CalendarClock className="size-3" aria-hidden />
            Stuck · {row.stuckSteps.map((s) => s.label).join(', ')}
          </Badge>
        ) : null}
      </span>
      <ProgressBar
        value={share}
        tone={row.stuckSteps.length > 0 ? 'warning' : 'brand'}
        label={`${row.name}: ${row.progress.done} of ${row.progress.total} steps done`}
      />
    </div>
  );
}

function UsageCell({ row }: { row: PortfolioRow }) {
  if (!row.usage) return <span className="text-ink-tertiary">No contract line</span>;
  const pct = row.usage.percent;
  const tone: BadgeTone = pct >= 100 ? 'error' : pct >= 80 ? 'warning' : 'neutral';
  return (
    <span className="flex items-center gap-2">
      <Badge tone={tone}>{Math.round(pct)}%</Badge>
      <span className="type-body-sm text-ink-tertiary">{row.usage.productName}</span>
    </span>
  );
}

function ConnectorsCell({ row }: { row: PortfolioRow }) {
  const c = row.connectors;
  if (c.total === 0) return <span className="text-ink-tertiary">None</span>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {c.healthy > 0 ? (
        <Badge tone="success" dot>
          {c.healthy} healthy
        </Badge>
      ) : null}
      {c.failing > 0 ? <Badge tone="error">{c.failing} failing</Badge> : null}
      {c.notConfigured > 0 ? <Badge tone="neutral">{c.notConfigured} in setup</Badge> : null}
    </span>
  );
}
