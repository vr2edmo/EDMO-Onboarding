import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  ArrowRight,
  Ban,
  CalendarClock,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  FlaskConical,
  Rocket,
  UserPlus,
} from 'lucide-react';
import {
  CHECKLIST_STATUS_LABELS,
  CONNECTOR_STATUS_LABELS,
  type ChecklistStep,
  type OnboardingState,
} from '@tce/shared';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { useCanIn } from '../../auth/permissions.ts';
import { useContracts } from '../../api/contracts.ts';
import { useInstitutionStaff, useInstitutionUsers } from '../../api/institutions.ts';
import {
  useGoLive,
  useGoLiveCheck,
  useOnboarding,
  useUpdateChecklistStep,
} from '../../api/onboarding.ts';
import { errorMessage } from '../../api/client.ts';
import { Card, CardBody, CardHeader } from '../ui/Card.tsx';
import { Badge, type BadgeTone } from '../ui/Badge.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input, Select, Textarea } from '../ui/Input.tsx';
import { ProgressBar } from '../ui/ProgressBar.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { ErrorState } from '../ui/States.tsx';
import { SimulatedBadge } from '../connectors/ConnectorBadges.tsx';
import { RequestDialog } from '../products/RequestDialog.tsx';
import { DelegateDialog } from '../team/DelegateDialog.tsx';
import { cn } from '../../lib/cn.ts';
import { formatDate, formatDay, formatNumber, formatUsd, pluralize } from '../../lib/format.ts';

const STATUS_TONES: Record<ChecklistStep['status'], BadgeTone> = {
  not_started: 'neutral',
  in_progress: 'info',
  blocked: 'error',
  done: 'success',
};

function StatusIcon({ status }: { status: ChecklistStep['status'] }) {
  const cls = 'size-5 shrink-0';
  switch (status) {
    case 'done':
      return <CircleCheck className={cn(cls, 'text-success')} aria-hidden />;
    case 'in_progress':
      return <CircleDashed className={cn(cls, 'text-info')} aria-hidden />;
    case 'blocked':
      return <CircleAlert className={cn(cls, 'text-error')} aria-hidden />;
    default:
      return <Circle className={cn(cls, 'text-ink-disabled')} aria-hidden />;
  }
}

/**
 * The go-live checklist: the Client Admin's home until the institution is live. Every step's
 * status comes from the data; people set owners, due dates and blockers, and EDMO runs the
 * final check and marks the institution live.
 */
export function Checklist({ institutionId }: { institutionId: string }) {
  const onboarding = useOnboarding(institutionId);
  if (onboarding.isPending) {
    return (
      <Card className="p-8">
        <Spinner label="Loading the checklist" />
      </Card>
    );
  }
  if (onboarding.isError) {
    return (
      <Card>
        <ErrorState error={onboarding.error} onRetry={() => void onboarding.refetch()} />
      </Card>
    );
  }
  return <ChecklistCard institutionId={institutionId} state={onboarding.data} />;
}

function ChecklistCard({
  institutionId,
  state,
}: {
  institutionId: string;
  state: OnboardingState;
}) {
  const can = useCanIn(institutionId);
  const { viewAs } = useAuth();
  const canEdit = can('institution.manage') && !viewAs;
  const canGoLive = can('institution.goLive') && !viewAs;
  const live = state.status === 'live';
  const share = state.progress.total ? state.progress.done / state.progress.total : 0;
  // Once live the checklist is history: folded by default, there if anyone wants the record.
  const [showSteps, setShowSteps] = useState(false);
  const stepsVisible = !live || showSteps;

  return (
    <Card>
      <CardHeader
        title={live ? 'Onboarding' : 'Go-live checklist'}
        description={
          live
            ? `Live since ${formatDate(state.liveAt!)}${state.liveBy ? `, marked by ${state.liveBy.name}` : ''}.`
            : 'Steps can be done in any order; go-live needs the others done. Each step says who owns it and what is left.'
        }
        actions={
          <div className="flex items-center gap-2">
            {state.stuck ? (
              <Badge tone="warning">
                <CalendarClock className="size-3" aria-hidden /> Stuck
              </Badge>
            ) : null}
            <span className="type-body-sm text-ink-secondary">
              {state.progress.done} of {state.progress.total} done
            </span>
            {live ? (
              <Button size="sm" variant="ghost" onClick={() => setShowSteps((v) => !v)}>
                {showSteps ? 'Hide steps' : 'Show steps'}
              </Button>
            ) : null}
          </div>
        }
      />
      <CardBody className={cn('flex flex-col gap-1 pt-4', !stepsVisible && 'pb-4')}>
        <ProgressBar
          value={share}
          tone={live ? 'success' : 'brand'}
          label={`${state.progress.done} of ${state.progress.total} checklist steps done`}
          className={stepsVisible ? 'mb-3' : ''}
        />
        {stepsVisible ? (
          <ol className="divide-y divide-line-subtle">
            {state.steps.map((step) => (
              <StepRow
                key={step.key}
                institutionId={institutionId}
                state={state}
                step={step}
                canEdit={canEdit && !live}
                canGoLive={canGoLive}
              />
            ))}
          </ol>
        ) : null}
      </CardBody>
    </Card>
  );
}

function StepRow({
  institutionId,
  state,
  step,
  canEdit,
  canGoLive,
}: {
  institutionId: string;
  state: OnboardingState;
  step: ChecklistStep;
  canEdit: boolean;
  canGoLive: boolean;
}) {
  const update = useUpdateChecklistStep(institutionId);
  const [blocking, setBlocking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/w/${institutionId}`;
  const overdue =
    step.dueDate !== null &&
    step.status !== 'done' &&
    step.dueDate < new Date().toISOString().slice(0, 10);

  async function save(input: Parameters<typeof update.mutateAsync>[0]) {
    setError(null);
    try {
      await update.mutateAsync(input);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <li className="flex gap-3 py-4 first:pt-0 last:pb-0">
      <div className="pt-0.5">
        <StatusIcon status={step.status} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="type-body-md font-semibold text-ink">{step.label}</h3>
          <Badge tone={STATUS_TONES[step.status]}>{CHECKLIST_STATUS_LABELS[step.status]}</Badge>
          {step.stuck ? (
            <Badge tone="warning" title="No activity for two weeks">
              Stuck
            </Badge>
          ) : null}
          {step.completedManually ? (
            <span className="type-body-sm text-ink-tertiary">
              Marked done by {step.completedManually.by.name} on{' '}
              {formatDate(step.completedManually.at)}
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 type-body-sm text-ink-secondary">{step.description}</p>

        {step.status === 'blocked' && step.blockedReason ? (
          <p className="mt-2 type-body-sm text-error">
            <strong>Blocked:</strong> {step.blockedReason}
          </p>
        ) : null}
        {step.remaining.length > 0 && step.status !== 'done' ? (
          <ul className="mt-2 list-disc pl-5 type-body-sm text-ink">
            {step.remaining.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        ) : null}

        {step.key === 'contract' ? <ContractDetails institutionId={institutionId} /> : null}
        {step.connectors ? <ConnectorDetails base={base} items={step.connectors} /> : null}
        {step.productUsers ? (
          <ul className="mt-2 type-body-sm text-ink-secondary">
            {step.productUsers.map((p) => (
              <li key={p.productId}>
                {p.productName}: {pluralize(p.activeUsers, 'active user')}
              </li>
            ))}
          </ul>
        ) : null}
        {step.key === 'goLive' ? (
          <GoLiveDetails institutionId={institutionId} state={state} canGoLive={canGoLive} />
        ) : null}

        {error ? (
          <Alert tone="error" className="mt-2">
            {error}
          </Alert>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <OwnerControl
            institutionId={institutionId}
            step={step}
            canEdit={canEdit}
            onChange={(ownerId) => void save({ step: step.key, ownerId })}
          />
          <label className="flex items-center gap-2 type-body-sm text-ink-secondary">
            <span>Due</span>
            {canEdit ? (
              <Input
                type="date"
                aria-label={`${step.label} due date`}
                value={step.dueDate ?? ''}
                onChange={(e) => void save({ step: step.key, dueDate: e.target.value || null })}
                className={cn('h-8 w-40', overdue && 'text-error')}
              />
            ) : (
              <span className={cn('text-ink', overdue && 'font-semibold text-error')}>
                {step.dueDate ? formatDay(step.dueDate) : 'None'}
              </span>
            )}
            {overdue ? <span className="text-error">Overdue</span> : null}
          </label>
          <span className="flex-1" />
          {step.key === 'catalog' ? <InviteReviewer institutionId={institutionId} /> : null}
          {step.href ? (
            <Link
              to={`${base}${step.href}`}
              className="inline-flex items-center gap-1 type-body-sm font-medium text-ink-brand hover:underline"
            >
              Open {step.label.toLowerCase()} <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ) : null}
          {canEdit && step.canCompleteManually ? (
            step.completedManually ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void save({ step: step.key, completed: false })}
              >
                Undo mark done
              </Button>
            ) : step.status !== 'done' ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void save({ step: step.key, completed: true })}
              >
                {step.key === 'connectors' ? 'No connectors needed' : 'Mark done'}
              </Button>
            ) : null
          ) : null}
          {canEdit && step.status !== 'done' ? (
            step.blockedReason ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void save({ step: step.key, blockedReason: null })}
              >
                Unblock
              </Button>
            ) : (
              <Button size="sm" variant="ghost" icon={<Ban />} onClick={() => setBlocking(true)}>
                Blocked?
              </Button>
            )
          ) : null}
        </div>
      </div>
      <BlockDialog
        open={blocking}
        label={step.label}
        onClose={() => setBlocking(false)}
        onSubmit={async (reason) => {
          await save({ step: step.key, blockedReason: reason });
          setBlocking(false);
        }}
      />
    </li>
  );
}

/** Who owns the step: anyone with access to the institution, or nobody yet. */
function OwnerControl({
  institutionId,
  step,
  canEdit,
  onChange,
}: {
  institutionId: string;
  step: ChecklistStep;
  canEdit: boolean;
  onChange: (ownerId: string | null) => void;
}) {
  const users = useInstitutionUsers(institutionId);
  const staff = useInstitutionStaff(institutionId);
  const ownerLabel = step.owner ? step.owner.name : `Unassigned · usually ${step.defaultOwner}`;
  if (!canEdit) {
    return (
      <span className="type-body-sm text-ink-secondary">
        Owner: <span className="text-ink">{ownerLabel}</span>
      </span>
    );
  }
  const people = (users.data ?? []).filter((u) => u.status === 'active');
  const edmo = staff.data ?? [];
  return (
    <label className="flex items-center gap-2 type-body-sm text-ink-secondary">
      <span>Owner</span>
      <Select
        aria-label={`${step.label} owner`}
        value={step.owner?.id ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        className="h-8 w-56"
      >
        <option value="">Unassigned (usually {step.defaultOwner})</option>
        {people.length ? (
          <optgroup label="This institution">
            {people.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </optgroup>
        ) : null}
        {edmo.length ? (
          <optgroup label="EDMO">
            {edmo.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </optgroup>
        ) : null}
        {step.owner &&
        !people.some((u) => u.id === step.owner!.id) &&
        !edmo.some((u) => u.id === step.owner!.id) ? (
          <option value={step.owner.id}>{step.owner.name}</option>
        ) : null}
      </Select>
    </label>
  );
}

function BlockDialog({
  open,
  label,
  onClose,
  onSubmit,
}: {
  open: boolean;
  label: string;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return;
    setBusy(true);
    try {
      await onSubmit(reason.trim());
      setReason('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`What is blocking "${label}"?`}
      description="The step shows as blocked with this reason until someone unblocks it."
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label="Reason" htmlFor="block-reason" required>
          <Textarea
            id="block-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Waiting for IT to open the firewall for Banner"
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!reason.trim()}>
            Mark blocked
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** The contract as EDMO entered it, read-only, with "Something's wrong" creating a request. */
function ContractDetails({ institutionId }: { institutionId: string }) {
  const can = useCanIn(institutionId);
  const { viewAs } = useAuth();
  const contracts = useContracts(institutionId);
  const [asking, setAsking] = useState(false);
  const current = (contracts.data ?? []).filter((c) => c.status === 'current');
  if (!can('billing.view') || contracts.isPending || contracts.isError || current.length === 0) {
    return null;
  }
  return (
    <div className="mt-3 rounded-md border border-line bg-page p-3">
      {current.map((c) => (
        <div key={c.id}>
          <p className="type-body-sm text-ink-secondary">
            {c.sowReference} · v{c.version} · {formatDay(c.startDate)} – {formatDay(c.endDate)}
          </p>
          <ul className="mt-1 type-body-sm text-ink">
            {c.lines.map((l) => (
              <li key={l.id}>
                <strong>{l.productName}</strong>: {formatNumber(l.contractedVolume)}{' '}
                {l.billableUnit}s at {formatUsd(l.ratePerUnit)}
                {l.subFeatures.length ? ` · ${l.subFeatures.join(', ')}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {can('requests.create') && !viewAs ? (
        <>
          <button
            type="button"
            onClick={() => setAsking(true)}
            className="mt-2 type-body-sm font-medium text-ink-brand hover:underline"
          >
            Something's wrong with this?
          </button>
          <RequestDialog
            institutionId={institutionId}
            open={asking}
            onClose={() => setAsking(false)}
            preset={{
              type: 'other',
              notes: 'Contract review: the products or volumes entered do not match our SOW. ',
            }}
          />
        </>
      ) : null}
    </div>
  );
}

function ConnectorDetails({
  base,
  items,
}: {
  base: string;
  items: NonNullable<ChecklistStep['connectors']>;
}) {
  if (items.length === 0) return null;
  const tone = (c: (typeof items)[number]): BadgeTone =>
    !c.configured
      ? 'neutral'
      : c.awaitingGoLive
        ? 'warning'
        : c.status === 'healthy'
          ? 'success'
          : c.status === 'failing'
            ? 'error'
            : 'warning';
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {items.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-2 type-body-sm">
          <Link
            to={`${base}/connectors/${c.id}`}
            className="font-medium text-ink-brand hover:underline"
          >
            {c.name}
          </Link>
          <span className="text-ink-tertiary">{c.definitionName}</span>
          <SimulatedBadge simulated={c.simulated} />
          <Badge tone={tone(c)}>
            {!c.configured
              ? 'Setup incomplete'
              : c.awaitingGoLive
                ? 'Needs dry run and approval'
                : CONNECTOR_STATUS_LABELS[c.status]}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** "Invite someone to review the catalog": the usual way the catalog step gets an owner. */
function InviteReviewer({ institutionId }: { institutionId: string }) {
  const can = useCanIn(institutionId);
  const { viewAs } = useAuth();
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  if (!can('team.manage') || viewAs) return null;
  return (
    <>
      <Button size="sm" variant="ghost" icon={<UserPlus />} onClick={() => setOpen(true)}>
        Invite a reviewer
      </Button>
      <DelegateDialog
        institutionId={institutionId}
        delegate={null}
        open={open}
        onClose={() => setOpen(false)}
        onInvited={(l) => setLink(l ?? null)}
      />
      {link ? (
        <span className="basis-full type-body-sm text-ink-secondary">
          Invitation sent. If their email does not arrive, hand them this link:{' '}
          <code className="break-all font-mono text-ink">{link}</code>
        </span>
      ) : null}
    </>
  );
}

/** The simulated check and the go-live button, for EDMO. */
function GoLiveDetails({
  institutionId,
  state,
  canGoLive,
}: {
  institutionId: string;
  state: OnboardingState;
  canGoLive: boolean;
}) {
  const check = useGoLiveCheck(institutionId);
  const goLive = useGoLive(institutionId);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const result = state.goLiveCheck;
  const live = state.status === 'live';

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-3">
      {result ? (
        <div
          className={cn(
            'rounded-md border p-3',
            result.ok ? 'border-success-line bg-success-soft' : 'border-error-line bg-error-soft',
          )}
        >
          <p className="flex flex-wrap items-center gap-2 type-body-sm font-semibold text-ink">
            <FlaskConical className="size-4" aria-hidden />
            {result.ok ? 'Check passed' : 'Check failed'}
            <Badge tone="neutral">Simulated</Badge>
            <span className="font-normal text-ink-secondary">
              {formatDate(result.at)} by {result.by.name}
            </span>
          </p>
          <ul className="mt-1 type-body-sm text-ink">
            {result.results.map((r) => (
              <li key={r.productKey || r.productName}>
                {r.ok ? '✓' : '✕'} {r.productName}: {r.message}
              </li>
            ))}
          </ul>
          <p className="mt-1 type-caption text-ink-tertiary">
            No transcript was sent anywhere: the prototype simulates the products' answer.
          </p>
        </div>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {canGoLive && !live ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={<FlaskConical />}
            loading={check.isPending}
            onClick={() => void run(() => check.mutateAsync())}
          >
            {result ? 'Run the check again' : 'Run the go-live check'}
          </Button>
          <Button
            size="sm"
            icon={<Rocket />}
            disabled={!state.canGoLive}
            title={
              state.canGoLive ? undefined : 'Every other step must be done and the check must pass'
            }
            onClick={() => setConfirming(true)}
          >
            Mark live
          </Button>
        </div>
      ) : null}
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Mark this institution live?"
        description="Their home screen becomes the account overview and the checklist closes. The Client Admins are told."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Not yet
            </Button>
            <Button
              icon={<Rocket />}
              loading={goLive.isPending}
              onClick={() =>
                void run(async () => {
                  await goLive.mutateAsync();
                  setConfirming(false);
                })
              }
            >
              Go live
            </Button>
          </>
        }
      >
        <p className="type-body-md text-ink-secondary">
          This is recorded in the audit log with your name and the time.
        </p>
      </Dialog>
    </div>
  );
}
