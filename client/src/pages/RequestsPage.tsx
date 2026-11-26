import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Inbox, Send } from 'lucide-react';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import { useInstitutionRequests } from '../api/requests.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { RequestDialog } from '../components/products/RequestDialog.tsx';
import { RequestHistory, RequestStatusBadge } from '../components/products/RequestHistory.tsx';
import { cn } from '../lib/cn.ts';
import { formatRelativeTime } from '../lib/format.ts';
import { requestTitle } from '../lib/requests.ts';

/** The institution's requests to EDMO and the status history of each. */
export function RequestsPage() {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  const requests = useInstitutionRequests(ws.id);
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('request');
  const [creating, setCreating] = useState(false);
  const selected = requests.data?.find((r) => r.id === selectedId) ?? requests.data?.[0] ?? null;

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Requests"
        description="What you have asked EDMO for, and where each request stands. EDMO's comments appear with every status change."
        actions={
          can('requests.create') ? (
            <Button icon={<Send />} onClick={() => setCreating(true)}>
              New request
            </Button>
          ) : null
        }
      />
      {requests.isPending ? (
        <Card className="p-8">
          <Spinner label="Loading requests" />
        </Card>
      ) : requests.isError ? (
        <Card>
          <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />
        </Card>
      ) : requests.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Inbox aria-hidden />}
            title="No requests yet"
            description="Request a product outside your contract, more volume, or a sub-feature from the Products screen."
          />
        </Card>
      ) : (
        <div className="grid grid-cols-12 gap-6">
          <Card className="col-span-5 overflow-hidden">
            <ul className="divide-y divide-line-subtle">
              {requests.data.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setParams({ request: r.id })}
                    className={cn(
                      'flex w-full items-start justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-page',
                      selected?.id === r.id ? 'bg-brand-soft/40' : '',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate type-body-md font-medium text-ink">
                        {requestTitle(r)}
                      </span>
                      <span className="block type-body-sm text-ink-tertiary">
                        {r.createdBy.name} · {formatRelativeTime(r.createdAt)}
                      </span>
                    </span>
                    <RequestStatusBadge status={r.status} />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected ? (
            <Card className="col-span-7">
              <CardHeader
                title={requestTitle(selected)}
                description={`Submitted by ${selected.createdBy.name} · ${formatRelativeTime(selected.createdAt)}`}
                actions={<RequestStatusBadge status={selected.status} />}
              />
              <CardBody className="flex flex-col gap-5 pt-4">
                {selected.notes ? (
                  <p className="whitespace-pre-wrap rounded-md bg-page p-3 type-body-md text-ink">
                    {selected.notes}
                  </p>
                ) : null}
                <div>
                  <p className="mb-2 type-caption text-ink-secondary">History</p>
                  <RequestHistory request={selected} />
                </div>
              </CardBody>
            </Card>
          ) : null}
        </div>
      )}
      <RequestDialog institutionId={ws.id} open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
