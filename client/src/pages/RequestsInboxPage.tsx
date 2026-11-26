import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Inbox } from 'lucide-react';
import {
  REQUEST_STATUSES,
  REQUEST_STATUS_LABELS,
  updateRequestSchema,
  type ProductRequest,
  type RequestStatus,
} from '@tce/shared';
import { useRequestsInbox, useUpdateRequest } from '../api/requests.ts';
import { ApiError, errorMessage } from '../api/client.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { AppShell } from '../components/layout/AppShell.tsx';
import { staffNav } from '../components/layout/staffNav.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Field } from '../components/ui/Field.tsx';
import { Select, Textarea } from '../components/ui/Input.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { RequestHistory, RequestStatusBadge } from '../components/products/RequestHistory.tsx';
import { requestTitle } from '../lib/requests.ts';
import { cn } from '../lib/cn.ts';
import { formatRelativeTime } from '../lib/format.ts';
import { zodFieldErrors } from '../lib/forms.ts';

/** EDMO's inbox: requests across the institutions this staff member works with. */
export function RequestsInboxPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') ?? '') as RequestStatus | '';
  const showAll = params.get('all') === '1';
  const institutionId = params.get('institutionId') ?? undefined;
  const requests = useRequestsInbox({ status, open: !showAll && !status, institutionId });
  const selectedId = params.get('request');
  const selected = requests.data?.find((r) => r.id === selectedId) ?? requests.data?.[0] ?? null;

  function setFilter(next: Record<string, string | null>) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === '') p.delete(k);
      else p.set(k, v);
    }
    setParams(p);
  }

  return (
    <AppShell nav={staffNav(user)}>
      <PageHeader
        eyebrow="EDMO"
        title="Requests inbox"
        description="What clients are asking for. Move each request along with a comment; approving one does not change access until the contract is amended."
      />
      <div className="mb-4 flex items-center gap-3">
        <Select
          value={status}
          onChange={(e) => setFilter({ status: e.target.value, all: null })}
          className="h-8 w-48"
          aria-label="Status"
        >
          <option value="">{showAll ? 'All statuses' : 'Open requests'}</option>
          {REQUEST_STATUSES.map((s) => (
            <option key={s} value={s}>
              {REQUEST_STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 type-body-sm text-ink-secondary">
          <input
            type="checkbox"
            className="size-4 accent-[var(--color-brand)]"
            checked={showAll}
            onChange={(e) => setFilter({ all: e.target.checked ? '1' : null, status: null })}
          />
          Include closed
        </label>
        {institutionId ? (
          <Button variant="ghost" size="sm" onClick={() => setFilter({ institutionId: null })}>
            Clear institution filter
          </Button>
        ) : null}
      </div>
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
            title="Nothing waiting"
            description="No requests match this filter."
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
                    onClick={() => setFilter({ request: r.id })}
                    className={cn(
                      'flex w-full items-start justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-page',
                      selected?.id === r.id ? 'bg-brand-soft/40' : '',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate type-body-md font-medium text-ink">
                        {requestTitle(r)}
                      </span>
                      <span className="block truncate type-body-sm text-ink-tertiary">
                        {r.institutionName} · {r.createdBy.name} · {formatRelativeTime(r.createdAt)}
                      </span>
                    </span>
                    <RequestStatusBadge status={r.status} />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected ? <RequestDetail key={selected.id} request={selected} /> : null}
        </div>
      )}
    </AppShell>
  );
}

function RequestDetail({ request: r }: { request: ProductRequest }) {
  const update = useUpdateRequest();
  const [status, setStatus] = useState<RequestStatus>(r.status);
  const [comment, setComment] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = updateRequestSchema.safeParse({ status, comment });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      await update.mutateAsync({ id: r.id, ...parsed.data });
      setComment('');
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <Card className="col-span-7">
      <CardHeader
        title={requestTitle(r)}
        description={
          <>
            <Link
              to={`/w/${r.institutionId}/products`}
              className="font-medium text-ink-brand hover:underline"
            >
              {r.institutionName}
            </Link>{' '}
            · {r.createdBy.name} · {formatRelativeTime(r.createdAt)}
          </>
        }
        actions={<RequestStatusBadge status={r.status} />}
      />
      <CardBody className="flex flex-col gap-5 pt-4">
        {r.notes ? (
          <p className="whitespace-pre-wrap rounded-md bg-page p-3 type-body-md text-ink">
            {r.notes}
          </p>
        ) : null}
        <form
          onSubmit={onSubmit}
          className="flex flex-col gap-3 rounded-md border border-line p-4"
          noValidate
        >
          {formError ? <Alert tone="error">{formError}</Alert> : null}
          <div className="grid grid-cols-3 gap-3">
            <Field label="Status" htmlFor="req-status">
              <Select
                id="req-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as RequestStatus)}
              >
                {REQUEST_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {REQUEST_STATUS_LABELS[s]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Comment to the client"
              htmlFor="req-comment"
              error={errors.comment}
              className="col-span-2"
            >
              <Textarea
                id="req-comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="min-h-9"
                placeholder="The client sees this with the status change."
              />
            </Field>
          </div>
          {status === 'approved' ? (
            <Alert tone="info">
              Approving records the decision. To enable the product, amend the institution's
              contract on its{' '}
              <Link to={`/w/${r.institutionId}/contract`} className="font-medium underline">
                Contract screen
              </Link>
              .
            </Alert>
          ) : null}
          <div className="flex justify-end">
            <Button type="submit" loading={update.isPending}>
              Update request
            </Button>
          </div>
        </form>
        <div>
          <p className="mb-2 type-caption text-ink-secondary">History</p>
          <RequestHistory request={r} />
        </div>
      </CardBody>
    </Card>
  );
}
