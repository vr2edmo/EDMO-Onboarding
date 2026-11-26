import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Check,
  ChevronLeft,
  CircleDashed,
  ShieldCheck,
  FlaskConical,
  Pause,
  Play,
  PlugZap,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  CONNECTOR_SCHEDULES,
  CONNECTOR_SCHEDULE_LABELS,
  CONNECTOR_SETUP_STEPS,
  INTEGRATION_PATTERN_LABELS,
  type Connector,
  type ConnectorDefinition,
  type ConnectorRun,
  type ConnectorSetupStep,
  type IntegrationPattern,
  type SettingsField,
  isEdmoStaff,
} from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import {
  useApproveConnector,
  useClearSecret,
  useCompleteConnector,
  useConnector,
  useConnectorDefinitions,
  useConnectorRun,
  useConnectorRuns,
  useDeleteConnector,
  useInviteConnectorDelegate,
  useRunConnector,
  useTestConnector,
  useUpdateConnector,
} from '../api/connectors.ts';
import { ApiError, errorMessage } from '../api/client.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Dialog } from '../components/ui/Dialog.tsx';
import { Field } from '../components/ui/Field.tsx';
import { Input, Select, Textarea } from '../components/ui/Input.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { Table, Td, Th, Tr } from '../components/ui/Table.tsx';
import { ErrorState } from '../components/ui/States.tsx';
import { ConnectorStatusBadge, SimulatedBadge } from '../components/connectors/ConnectorBadges.tsx';
import { cn } from '../lib/cn.ts';
import { formatDate, formatRelativeTime } from '../lib/format.ts';

const STEP_LABELS: Record<ConnectorSetupStep, string> = {
  connector: 'Connector',
  environment: 'Environment',
  pattern: 'Integration pattern',
  settings: 'Settings and credentials',
  test: 'Test the connection',
  mapping: 'Map fields',
  schedule: 'Schedule',
  review: 'Review and save',
  done: 'Done',
};
const WIZARD_STEPS: ConnectorSetupStep[] = CONNECTOR_SETUP_STEPS.filter((s) => s !== 'done');
const stepIndex = (s: ConnectorSetupStep) => CONNECTOR_SETUP_STEPS.indexOf(s);

/** One connector: the setup wizard until it is configured, then its health and runs. */
export function ConnectorPage() {
  const ws = useWorkspace();
  const { connectorId = '' } = useParams();
  const can = useCanIn(ws.id);
  const canManage = can('connectors.manage');
  const connector = useConnector(ws.id, connectorId);
  const definitions = useConnectorDefinitions(ws.id);
  const [editing, setEditing] = useState(false);

  if (connector.isPending || definitions.isPending)
    return <Spinner label="Loading connector" className="m-6" />;
  if (connector.isError)
    return <ErrorState error={connector.error} onRetry={() => void connector.refetch()} />;
  if (definitions.isError)
    return <ErrorState error={definitions.error} onRetry={() => void definitions.refetch()} />;
  const c = connector.data;
  const def = definitions.data.find((d) => d.id === c.definitionId);
  if (!def) return <ErrorState error={new Error('This connector type is not installed')} />;
  const showWizard = !c.configured || editing;

  return (
    <>
      <Link
        to={`/w/${ws.id}/connectors`}
        className="mb-3 inline-flex items-center gap-1 type-body-sm font-medium text-ink-tertiary hover:text-ink"
      >
        <ChevronLeft className="size-3.5" aria-hidden /> All connectors
      </Link>
      <PageHeader
        eyebrow={def.vendor}
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SimulatedBadge simulated={def.simulated} />
            <ConnectorStatusBadge status={c.status} />
            <Badge tone={c.environment === 'production' ? 'brand' : 'neutral'}>
              {c.environment}
            </Badge>
            {c.pattern ? <Badge tone="info">{INTEGRATION_PATTERN_LABELS[c.pattern]}</Badge> : null}
            {c.assignedTo ? (
              <span className="type-body-sm text-ink-secondary">
                Setup assigned to {c.assignedTo.name}
              </span>
            ) : null}
          </span>
        }
        actions={
          c.configured && !editing ? (
            <DetailActions connector={c} canManage={canManage} onEdit={() => setEditing(true)} />
          ) : null
        }
      />
      {showWizard ? (
        <Wizard
          connector={c}
          definition={def}
          canManage={canManage}
          onDone={() => setEditing(false)}
        />
      ) : (
        <Detail connector={c} />
      )}
    </>
  );
}

function DetailActions({
  connector: c,
  canManage,
  onEdit,
}: {
  connector: Connector;
  canManage: boolean;
  onEdit: () => void;
}) {
  const ws = useWorkspace();
  const test = useTestConnector(ws.id);
  const run = useRunConnector(ws.id);
  const update = useUpdateConnector(ws.id);
  const remove = useDeleteConnector(ws.id);
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = (p: Promise<unknown>) => {
    setError(null);
    p.catch((err) => setError(errorMessage(err)));
  };
  if (!canManage) return null;
  return (
    <>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        variant="secondary"
        size="sm"
        loading={test.isPending}
        onClick={() => go(test.mutateAsync(c.id))}
      >
        Test
      </Button>
      <Button
        variant="secondary"
        size="sm"
        icon={<FlaskConical />}
        loading={run.isPending}
        onClick={() => go(run.mutateAsync({ id: c.id, kind: 'dry_run' }))}
      >
        Dry run
      </Button>
      <Button
        size="sm"
        icon={<Play />}
        loading={run.isPending}
        disabled={
          !c.enabled || (c.environment === 'production' && c.goLive !== null && !c.goLive.live)
        }
        title={
          c.environment === 'production' && c.goLive && !c.goLive.live
            ? 'Needs a dry run and an approval before it runs in production'
            : undefined
        }
        onClick={() => go(run.mutateAsync({ id: c.id, kind: 'run' }))}
      >
        Run now
      </Button>
      <Button
        variant="secondary"
        size="sm"
        icon={c.enabled ? <Pause /> : <Play />}
        loading={update.isPending}
        onClick={() => go(update.mutateAsync({ id: c.id, enabled: !c.enabled }))}
        title={c.enabled ? 'Kill switch: stop scheduled runs immediately' : 'Resume scheduled runs'}
      >
        {c.enabled ? 'Pause' : 'Resume'}
      </Button>
      <Button variant="ghost" size="sm" onClick={onEdit}>
        Edit setup
      </Button>
      <Button
        variant="ghost"
        size="sm"
        icon={<Trash2 />}
        aria-label="Remove connector"
        onClick={() => setConfirmDelete(true)}
      />
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Remove ${c.name}?`}
        description="Its credentials are deleted and scheduled runs stop. The run history is kept in the audit log."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                go(remove.mutateAsync(c.id).then(() => navigate(`/w/${ws.id}/connectors`)))
              }
            >
              Remove connector
            </Button>
          </>
        }
      >
        <p className="type-body-md text-ink-secondary">
          You can set it up again later from scratch.
        </p>
      </Dialog>
    </>
  );
}

function Detail({ connector: c }: { connector: Connector }) {
  const ws = useWorkspace();
  const runs = useConnectorRuns(ws.id, c.id);
  const [runId, setRunId] = useState<string | null>(null);
  const selectedId = runId ?? runs.data?.[0]?.id ?? null;
  const run = useConnectorRun(ws.id, c.id, selectedId);
  return (
    <div className="grid grid-cols-12 gap-6">
      <Card className="col-span-12">
        <CardBody>
          <dl className="grid grid-cols-5 gap-4 type-body-sm">
            <div>
              <dt className="text-ink-tertiary">Schedule</dt>
              <dd className="text-ink">{CONNECTOR_SCHEDULE_LABELS[c.schedule]}</dd>
            </div>
            <div>
              <dt className="text-ink-tertiary">Last run</dt>
              <dd className="text-ink">
                {c.lastRun
                  ? `${formatRelativeTime(c.lastRun.startedAt)} · ${c.lastRun.status}`
                  : 'Never'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-tertiary">Next run</dt>
              <dd className="text-ink">
                {c.nextRunAt
                  ? formatRelativeTime(c.nextRunAt).replace(' ago', '')
                  : c.enabled
                    ? 'Manual'
                    : 'Paused'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-tertiary">Recent error rate</dt>
              <dd className="text-ink">
                {Math.round(c.recentErrorRate * 100)}% of the last 10 runs
              </dd>
            </div>
            <div>
              <dt className="text-ink-tertiary">Last connection test</dt>
              <dd className="text-ink">
                {c.lastTest
                  ? `${c.lastTest.ok ? 'OK' : 'Failed'} · ${formatRelativeTime(c.lastTest.at)}`
                  : 'Never'}
              </dd>
            </div>
          </dl>
          {Object.entries(c.secrets).some(([, s]) => s.rotationDue) ? (
            <Alert tone="warning" className="mt-4">
              A credential was set more than 90 days ago. Rotate it under Edit setup.
            </Alert>
          ) : null}
        </CardBody>
      </Card>
      {c.goLive ? <GoLiveChecklist connector={c} goLive={c.goLive} /> : null}
      <Card className="col-span-5">
        <CardHeader title="Runs" description="Tests, dry runs and runs, newest first." />
        <CardBody className="pt-3">
          {runs.isPending ? (
            <Spinner label="Loading runs" />
          ) : runs.isError ? (
            <Alert tone="error">{errorMessage(runs.error)}</Alert>
          ) : runs.data.length === 0 ? (
            <p className="type-body-sm text-ink-tertiary">No runs yet.</p>
          ) : (
            <ul className="divide-y divide-line-subtle">
              {runs.data.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setRunId(r.id)}
                    className={cn(
                      'flex w-full items-start justify-between gap-3 py-2 text-left',
                      selectedId === r.id ? 'text-ink' : 'text-ink-secondary',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block type-body-sm font-medium">
                        {r.kind === 'dry_run' ? 'Dry run' : r.kind === 'test' ? 'Test' : 'Run'} ·{' '}
                        {formatRelativeTime(r.startedAt)}
                      </span>
                      <span className="block truncate type-body-sm">{r.summary}</span>
                    </span>
                    <Badge
                      tone={
                        r.status === 'succeeded'
                          ? 'success'
                          : r.status === 'failed'
                            ? 'error'
                            : r.status === 'partial'
                              ? 'warning'
                              : 'info'
                      }
                    >
                      {r.status}
                    </Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      <Card className="col-span-7">
        <CardHeader
          title="Run detail"
          description="What was read, written, skipped and failed, and the log. Credentials are never logged."
        />
        <CardBody className="pt-3">
          {selectedId === null ? (
            <p className="type-body-sm text-ink-tertiary">Pick a run.</p>
          ) : run.isPending ? (
            <Spinner label="Loading run" />
          ) : run.isError ? (
            <Alert tone="error">{errorMessage(run.error)}</Alert>
          ) : (
            <RunDetail run={run.data} />
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function RunDetail({ run }: { run: ConnectorRun }) {
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-4 gap-3 type-body-sm">
        {(['read', 'written', 'skipped', 'failed'] as const).map((k) => (
          <div key={k} className="rounded-md bg-page p-2">
            <dt className="text-ink-tertiary capitalize">{k}</dt>
            <dd className="type-h4 text-ink">{run.counts[k]}</dd>
          </div>
        ))}
      </dl>
      {run.errors.length > 0 ? (
        <Alert tone="error" title={`${run.errors.length} error(s)`}>
          <ul className="list-disc pl-5">
            {run.errors.slice(0, 10).map((e, i) => (
              <li key={i}>
                {e.record ? <span className="font-medium">{e.record}: </span> : null}
                {e.message}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {run.records.length > 0 ? (
        <div>
          <p className="mb-1 type-caption text-ink-secondary">Records ({run.records.length})</p>
          <div className="max-h-56 overflow-auto rounded-md border border-line">
            <Table>
              <thead>
                <tr>
                  {Object.keys(run.records[0]!).map((k) => (
                    <Th key={k}>{k}</Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {run.records.map((r, i) => (
                  <Tr key={i}>
                    {Object.keys(run.records[0]!).map((k) => (
                      <Td key={k} className="text-ink-secondary">
                        {String(r[k] ?? '')}
                      </Td>
                    ))}
                  </Tr>
                ))}
              </tbody>
            </Table>
          </div>
        </div>
      ) : null}
      <div>
        <p className="mb-1 type-caption text-ink-secondary">Log</p>
        <pre className="max-h-64 overflow-auto rounded-md bg-page p-3 font-mono type-body-sm text-ink-secondary">
          {run.log.map((l) => `${l.at.slice(11, 19)}  ${l.message}`).join('\n') || 'No log lines.'}
        </pre>
      </div>
    </div>
  );
}

function Wizard({
  connector: c,
  definition: def,
  canManage,
  onDone,
}: {
  connector: Connector;
  definition: ConnectorDefinition;
  canManage: boolean;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  const [step, setStep] = useState<ConnectorSetupStep>(
    c.setupStep === 'done' ? 'review' : c.setupStep,
  );
  const [inviting, setInviting] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const reached = stepIndex(c.setupStep);

  return (
    <div className="grid grid-cols-12 gap-6">
      <Card className="col-span-3">
        <CardBody className="p-3">
          <ol className="flex flex-col gap-0.5">
            {WIZARD_STEPS.map((s, i) => {
              const idx = stepIndex(s);
              const done = idx < reached || c.setupStep === 'done';
              const reachable = idx <= reached || c.setupStep === 'done';
              return (
                <li key={s}>
                  <button
                    type="button"
                    disabled={!reachable}
                    onClick={() => setStep(s)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left type-body-sm',
                      step === s
                        ? 'bg-brand-soft font-semibold text-ink-brand'
                        : reachable
                          ? 'text-ink-secondary hover:bg-page'
                          : 'text-ink-disabled',
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-5 shrink-0 items-center justify-center rounded-full type-caption',
                        done ? 'bg-success text-ink-on-brand' : 'bg-subtle text-ink-secondary',
                      )}
                    >
                      {done ? <Check className="size-3" aria-hidden /> : i + 1}
                    </span>
                    {STEP_LABELS[s]}
                  </button>
                </li>
              );
            })}
          </ol>
          {canManage && can('team.manage') && !c.assignedTo ? (
            <div className="mt-4 border-t border-line pt-3">
              <Button
                variant="secondary"
                size="sm"
                icon={<UserPlus />}
                className="w-full"
                onClick={() => setInviting(true)}
              >
                Invite someone to set this up
              </Button>
              <p className="mt-1.5 type-caption text-ink-tertiary">
                They get a delegate account limited to this connector.
              </p>
            </div>
          ) : null}
          {c.assignedTo ? (
            <p className="mt-4 border-t border-line pt-3 type-body-sm text-ink-secondary">
              Assigned to {c.assignedTo.name} ({c.assignedTo.email}).
            </p>
          ) : null}
        </CardBody>
      </Card>
      <div className="col-span-9 flex flex-col gap-4">
        {inviteLink ? (
          <Alert tone="success" title="Invitation sent">
            If the email does not arrive, hand over this link:{' '}
            <code className="break-all font-mono type-body-sm">{inviteLink}</code>
          </Alert>
        ) : null}
        <Card>
          <CardHeader
            title={`${WIZARD_STEPS.indexOf(step) + 1}. ${STEP_LABELS[step]}`}
            description={stepHelp(step, def)}
          />
          <CardBody className="pt-4">
            {!canManage ? (
              <p className="type-body-md text-ink-tertiary">
                You can view this connector but not change its setup.
              </p>
            ) : step === 'connector' ? (
              <StepConnector connector={c} definition={def} onNext={() => setStep('environment')} />
            ) : step === 'environment' ? (
              <StepEnvironment connector={c} onNext={() => setStep('pattern')} />
            ) : step === 'pattern' ? (
              <StepPattern connector={c} definition={def} onNext={() => setStep('settings')} />
            ) : step === 'settings' ? (
              <StepSettings connector={c} definition={def} onNext={() => setStep('test')} />
            ) : step === 'test' ? (
              <StepTest connector={c} onNext={() => setStep('mapping')} />
            ) : step === 'mapping' ? (
              <StepMapping connector={c} definition={def} onNext={() => setStep('schedule')} />
            ) : step === 'schedule' ? (
              <StepSchedule connector={c} definition={def} onNext={() => setStep('review')} />
            ) : (
              <StepReview connector={c} definition={def} onDone={onDone} />
            )}
          </CardBody>
        </Card>
      </div>
      <InviteDialog
        connector={c}
        open={inviting}
        onClose={() => setInviting(false)}
        onInvited={(link) => setInviteLink(link)}
      />
    </div>
  );
}

function stepHelp(step: ConnectorSetupStep, def: ConnectorDefinition): string {
  switch (step) {
    case 'connector':
      return def.description;
    case 'environment':
      return 'Sandbox first. Production is for the live campus system; a write connector must prove itself in sandbox and in a dry run before it goes live.';
    case 'pattern':
      return 'How EDMO reaches the system.';
    case 'settings':
      return 'Credentials are encrypted at rest and never shown again after saving.';
    case 'test':
      return 'EDMO connects and checks what it was told to reach. The result is in plain language.';
    case 'mapping':
      return "The external system's fields and the EDMO fields they feed. Defaults are filled in; required EDMO fields must be mapped.";
    case 'schedule':
      return 'When the connector runs on its own. You can always run it by hand.';
    default:
      return 'Check the setup and save it. Scheduled runs start once saved.';
  }
}

function StepConnector({
  connector: c,
  definition: def,
  onNext,
}: {
  connector: Connector;
  definition: ConnectorDefinition;
  onNext: () => void;
}) {
  const ws = useWorkspace();
  const update = useUpdateConnector(ws.id);
  const [name, setName] = useState(c.name);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        update
          .mutateAsync({ id: c.id, name })
          .then(onNext)
          .catch((err) => setError(errorMessage(err)));
      }}
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      <p className="type-body-md text-ink">
        {def.name} <span className="text-ink-tertiary">· {def.vendor}</span>{' '}
        <SimulatedBadge simulated={def.simulated} />
      </p>
      <Field
        label="Name"
        htmlFor="cw-name"
        hint="How it appears in the list, e.g. “Registrar SFTP drop”."
        required
      >
        <Input id="cw-name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <WizardFooter loading={update.isPending} />
    </form>
  );
}

function StepEnvironment({ connector: c, onNext }: { connector: Connector; onNext: () => void }) {
  const ws = useWorkspace();
  const update = useUpdateConnector(ws.id);
  const [env, setEnv] = useState(c.environment);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        update
          .mutateAsync({ id: c.id, environment: env })
          .then(onNext)
          .catch((err) => setError(errorMessage(err)));
      }}
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="grid grid-cols-2 gap-3">
        {(['sandbox', 'production'] as const).map((e) => (
          <label
            key={e}
            className={cn(
              'flex cursor-pointer gap-3 rounded-md border p-3',
              env === e ? 'border-line-focus bg-brand-soft/40' : 'border-line',
            )}
          >
            <input
              type="radio"
              name="env"
              className="mt-1 accent-[var(--color-brand)]"
              checked={env === e}
              onChange={() => setEnv(e)}
            />
            <span>
              <span className="block type-body-md font-medium text-ink capitalize">{e}</span>
              <span className="block type-body-sm text-ink-secondary">
                {e === 'sandbox'
                  ? 'A test copy of the campus system, or test folders. Nothing here is real.'
                  : 'The live system. Reads are safe; writes need a dry run and an approval first.'}
              </span>
            </span>
          </label>
        ))}
      </div>
      <WizardFooter loading={update.isPending} />
    </form>
  );
}

function StepPattern({
  connector: c,
  definition: def,
  onNext,
}: {
  connector: Connector;
  definition: ConnectorDefinition;
  onNext: () => void;
}) {
  const ws = useWorkspace();
  const update = useUpdateConnector(ws.id);
  const [pattern, setPattern] = useState<IntegrationPattern | null>(
    c.pattern ?? def.patterns[0] ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const help: Record<IntegrationPattern, string> = {
    api: "EDMO calls the system's API with credentials the institution provisions.",
    sftp_file: 'Files are exchanged through an SFTP server the institution runs.',
    onprem_agent:
      'A small EDMO agent installed on campus reaches systems that are not exposed to the internet. Needs the agent installed by campus IT; its status is simulated here.',
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pattern) return;
        setError(null);
        update
          .mutateAsync({ id: c.id, pattern })
          .then(onNext)
          .catch((err) => setError(errorMessage(err)));
      }}
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-col gap-2">
        {def.patterns.map((p) => (
          <label
            key={p}
            className={cn(
              'flex cursor-pointer gap-3 rounded-md border p-3',
              pattern === p ? 'border-line-focus bg-brand-soft/40' : 'border-line',
            )}
          >
            <input
              type="radio"
              name="pattern"
              className="mt-1 accent-[var(--color-brand)]"
              checked={pattern === p}
              onChange={() => setPattern(p)}
            />
            <span>
              <span className="flex items-center gap-2 type-body-md font-medium text-ink">
                {INTEGRATION_PATTERN_LABELS[p]}
                {p === 'onprem_agent' && c.agent ? (
                  <Badge tone={c.agent.status === 'connected' ? 'success' : 'neutral'}>
                    Agent {c.agent.status.replace('_', ' ')} (simulated)
                  </Badge>
                ) : null}
              </span>
              <span className="block type-body-sm text-ink-secondary">{help[p]}</span>
            </span>
          </label>
        ))}
      </div>
      <WizardFooter loading={update.isPending} />
    </form>
  );
}

function StepSettings({
  connector: c,
  definition: def,
  onNext,
}: {
  connector: Connector;
  definition: ConnectorDefinition;
  onNext: () => void;
}) {
  const ws = useWorkspace();
  const update = useUpdateConnector(ws.id);
  const clear = useClearSecret(ws.id);
  const fields = def.settingsFields.filter(
    (f) => !f.patterns || (c.pattern && f.patterns.includes(c.pattern)),
  );
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields.map((f) => [
        f.key,
        f.type === 'secret' ? '' : String(c.settings[f.key] ?? f.defaultValue ?? ''),
      ]),
    ),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const settings: Record<string, string | number | boolean | null> = {};
    for (const f of fields) {
      const v = values[f.key] ?? '';
      if (f.type === 'number') settings[f.key] = v === '' ? null : Number(v);
      else if (f.type === 'boolean') settings[f.key] = v === 'true';
      else settings[f.key] = v;
    }
    try {
      await update.mutateAsync({ id: c.id, settings });
      setErrors({});
      onNext();
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <div className="grid grid-cols-2 gap-4">
        {fields.map((f) => (
          <SettingInput
            key={f.key}
            field={f}
            value={values[f.key] ?? ''}
            secret={c.secrets[f.key]}
            error={errors[f.key]}
            onChange={(v) => setValues({ ...values, [f.key]: v })}
            onClear={() =>
              clear
                .mutateAsync({ id: c.id, key: f.key })
                .catch((err) => setFormError(errorMessage(err)))
            }
          />
        ))}
      </div>
      <WizardFooter loading={update.isPending} label="Save and test" />
    </form>
  );
}

function SettingInput({
  field: f,
  value,
  secret,
  error,
  onChange,
  onClear,
}: {
  field: SettingsField;
  value: string;
  secret?: Connector['secrets'][string];
  error?: string;
  onChange: (v: string) => void;
  onClear: () => void;
}) {
  const id = `cw-${f.key}`;
  const hint =
    f.type === 'secret' && secret?.set
      ? `Set ${secret.setAt ? formatDate(secret.setAt) : ''}${secret.rotationDue ? ' · rotation due' : ''}. Leave empty to keep it.`
      : (f.help ?? undefined);
  return (
    <Field
      label={f.label}
      htmlFor={id}
      error={error}
      hint={hint}
      required={f.required}
      className={f.type === 'secret' && f.key === 'privateKey' ? 'col-span-2' : undefined}
    >
      {f.type === 'select' ? (
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {(f.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      ) : f.type === 'boolean' ? (
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="false">No</option>
          <option value="true">Yes</option>
        </Select>
      ) : f.type === 'secret' && f.key === 'privateKey' ? (
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={secret?.set ? '••••••••  (stored)' : (f.placeholder ?? undefined)}
          className="font-mono"
          autoComplete="off"
        />
      ) : (
        <span className="flex gap-2">
          <Input
            id={id}
            type={f.type === 'secret' ? 'password' : f.type === 'number' ? 'number' : 'text'}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={
              f.type === 'secret' && secret?.set
                ? '••••••••  (stored)'
                : (f.placeholder ?? undefined)
            }
            invalid={Boolean(error)}
            autoComplete={f.type === 'secret' ? 'new-password' : 'off'}
          />
          {f.type === 'secret' && secret?.set ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onClear}
              title="Forget the stored credential"
            >
              Clear
            </Button>
          ) : null}
        </span>
      )}
    </Field>
  );
}

function StepTest({ connector: c, onNext }: { connector: Connector; onNext: () => void }) {
  const ws = useWorkspace();
  const test = useTestConnector(ws.id);
  const [result, setResult] = useState<ConnectorRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-4">
      {error ? <Alert tone="error">{error}</Alert> : null}
      {c.lastTest ? (
        <Alert
          tone={c.lastTest.ok ? 'success' : 'error'}
          title={c.lastTest.ok ? 'Connection OK' : 'Connection failed'}
        >
          {c.lastTest.summary}{' '}
          <span className="text-ink-tertiary">· {formatRelativeTime(c.lastTest.at)}</span>
        </Alert>
      ) : (
        <p className="type-body-md text-ink-secondary">Not tested yet.</p>
      )}
      {result ? <RunDetail run={result} /> : null}
      <div className="flex items-center justify-between">
        <Button
          variant="secondary"
          icon={<PlugZap />}
          loading={test.isPending}
          onClick={() => {
            setError(null);
            test
              .mutateAsync(c.id)
              .then((r) => setResult(r.run))
              .catch((err) => setError(errorMessage(err)));
          }}
        >
          Test connection
        </Button>
        <Button onClick={onNext} disabled={!c.lastTest?.ok}>
          Continue
        </Button>
      </div>
    </div>
  );
}

function StepMapping({
  connector: c,
  definition: def,
  onNext,
}: {
  connector: Connector;
  definition: ConnectorDefinition;
  onNext: () => void;
}) {
  const ws = useWorkspace();
  const update = useUpdateConnector(ws.id);
  const [mapping, setMapping] = useState<Record<string, string>>(() => ({
    ...def.mapping.defaults,
    ...c.mapping,
  }));
  const [error, setError] = useState<string | null>(null);
  const unmapped = def.mapping.edmo.filter((f) => f.required && !mapping[f.key]);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        update
          .mutateAsync({ id: c.id, mapping })
          .then(onNext)
          .catch((err) => setError(errorMessage(err)));
      }}
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Table>
        <thead>
          <tr>
            <Th>EDMO field</Th>
            <Th>External field</Th>
            <Th>Notes</Th>
          </tr>
        </thead>
        <tbody>
          {def.mapping.edmo.map((f) => (
            <Tr key={f.key}>
              <Td className="font-medium text-ink">
                {f.label}
                {f.required ? <span className="ml-0.5 text-error">*</span> : null}
              </Td>
              <Td>
                <Input
                  list={`ext-${c.id}`}
                  value={mapping[f.key] ?? ''}
                  onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}
                  invalid={f.required && !mapping[f.key]}
                  className="h-8 font-mono"
                  aria-label={`External field for ${f.label}`}
                />
              </Td>
              <Td className="text-ink-tertiary">
                {f.help ?? def.mapping.external.find((x) => x.key === mapping[f.key])?.help ?? ''}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <datalist id={`ext-${c.id}`}>
        {def.mapping.external.map((x) => (
          <option key={x.key} value={x.key} />
        ))}
      </datalist>
      {unmapped.length ? (
        <p className="type-body-sm text-error">
          Map {unmapped.map((f) => f.label).join(', ')} before saving.
        </p>
      ) : null}
      <WizardFooter loading={update.isPending} disabled={unmapped.length > 0} />
    </form>
  );
}

function StepSchedule({
  connector: c,
  definition: def,
  onNext,
}: {
  connector: Connector;
  definition: ConnectorDefinition;
  onNext: () => void;
}) {
  const ws = useWorkspace();
  const update = useUpdateConnector(ws.id);
  const [schedule, setSchedule] = useState(c.schedule);
  const [scenario, setScenario] = useState(c.scenario ?? '');
  const { user } = useAuth();
  // The scenario is an EDMO-only control: institutions see the connector behave, not the dial.
  const showScenarios = def.scenarios !== null && user !== null && isEdmoStaff(user.role);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        update
          .mutateAsync({
            id: c.id,
            schedule,
            ...(showScenarios ? { scenario: scenario || null } : {}),
          })
          .then(onNext)
          .catch((err) => setError(errorMessage(err)));
      }}
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-col gap-2">
        {CONNECTOR_SCHEDULES.map((s) => (
          <label
            key={s}
            className={cn(
              'flex cursor-pointer items-center gap-3 rounded-md border p-3',
              schedule === s ? 'border-line-focus bg-brand-soft/40' : 'border-line',
            )}
          >
            <input
              type="radio"
              name="schedule"
              className="accent-[var(--color-brand)]"
              checked={schedule === s}
              onChange={() => setSchedule(s)}
            />
            <span className="type-body-md text-ink">{CONNECTOR_SCHEDULE_LABELS[s]}</span>
          </label>
        ))}
      </div>
      {showScenarios && def.scenarios ? (
        <Field
          label="Simulation scenario (EDMO only)"
          htmlFor="cw-scenario"
          hint="Picks the outcome a simulated run produces, so demos are deterministic."
        >
          <Select id="cw-scenario" value={scenario} onChange={(e) => setScenario(e.target.value)}>
            <option value="">Default (success)</option>
            {def.scenarios.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <WizardFooter loading={update.isPending} />
    </form>
  );
}

function StepReview({
  connector: c,
  definition: def,
  onDone,
}: {
  connector: Connector;
  definition: ConnectorDefinition;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const complete = useCompleteConnector(ws.id);
  const [error, setError] = useState<string | null>(null);
  const rows: [string, string][] = [
    ['Connector', `${def.name} (${def.vendor})${def.simulated ? ' · Simulated' : ''}`],
    ['Environment', c.environment],
    ['Pattern', c.pattern ? INTEGRATION_PATTERN_LABELS[c.pattern] : '—'],
    ...Object.entries(c.settings).map(([k, v]): [string, string] => [
      def.settingsFields.find((f) => f.key === k)?.label ?? k,
      String(v ?? '—'),
    ]),
    ...Object.entries(c.secrets).map(([k, s]): [string, string] => [
      def.settingsFields.find((f) => f.key === k)?.label ?? k,
      s.set ? `Set ${s.setAt ? formatDate(s.setAt) : ''}` : 'Not set',
    ]),
    [
      'Connection test',
      c.lastTest ? `${c.lastTest.ok ? 'OK' : 'Failed'} · ${c.lastTest.summary}` : 'Not tested',
    ],
    [
      'Mapping',
      Object.entries(c.mapping)
        .filter(([, v]) => v)
        .map(([k, v]) => `${k} ← ${v}`)
        .join(', ') || '—',
    ],
    ['Schedule', CONNECTOR_SCHEDULE_LABELS[c.schedule]],
  ];
  return (
    <div className="flex flex-col gap-4">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 type-body-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-tertiary">{k}</dt>
            <dd className="text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex justify-end">
        <Button
          loading={complete.isPending}
          onClick={() => {
            setError(null);
            complete
              .mutateAsync(c.id)
              .then(onDone)
              .catch((err) => setError(errorMessage(err)));
          }}
        >
          {c.configured ? 'Save changes' : 'Save connector'}
        </Button>
      </div>
    </div>
  );
}

function WizardFooter({
  loading,
  label = 'Save and continue',
  disabled,
}: {
  loading: boolean;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex justify-end border-t border-line pt-4">
      <Button type="submit" loading={loading} disabled={disabled}>
        {label}
      </Button>
    </div>
  );
}

function InviteDialog({
  connector: c,
  open,
  onClose,
  onInvited,
}: {
  connector: Connector;
  open: boolean;
  onClose: () => void;
  onInvited: (link: string) => void;
}) {
  const ws = useWorkspace();
  const invite = useInviteConnectorDelegate(ws.id);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Invite someone to set this up"
      description={`They get a delegate account that can configure “${c.name}” and nothing else.`}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          invite
            .mutateAsync({ id: c.id, name, email })
            .then((r) => {
              onInvited(r.link);
              onClose();
            })
            .catch((err) => setError(errorMessage(err)));
        }}
      >
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Field label="Full name" htmlFor="ci-name" required>
          <Input id="ci-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" htmlFor="ci-email" required>
          <Input
            id="ci-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="it-staff@university.edu"
          />
        </Field>
        <div className="-mx-6 -mb-5 flex justify-end gap-2 border-t border-line px-6 py-4">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={invite.isPending}>
            Send invitation
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * The guardrails for a connector that writes to a campus system: sandbox, dry run, approval
 * by a second person, then live. Any settings or mapping change starts the list over.
 */
function GoLiveChecklist({
  connector: c,
  goLive,
}: {
  connector: Connector;
  goLive: NonNullable<Connector['goLive']>;
}) {
  const ws = useWorkspace();
  const { user } = useAuth();
  const can = useCanIn(ws.id);
  const approve = useApproveConnector(ws.id);
  const [error, setError] = useState<string | null>(null);
  const configuredByMe = goLive.configuredBy?.id === user?.id;
  const fourEyes = goLive.eligibleApprovers > 1;
  const canApprove =
    can('connectors.approve') &&
    goLive.dryRun !== null &&
    !goLive.live &&
    !(fourEyes && configuredByMe);
  const items: { label: string; done: boolean; detail: string }[] = [
    {
      label: 'Tested in the sandbox (recommended)',
      done: goLive.sandboxTested,
      detail: goLive.sandboxTested
        ? 'A sandbox test or run succeeded.'
        : 'Run it in the sandbox environment first.',
    },
    {
      label: 'Dry run of this configuration',
      done: goLive.dryRun !== null,
      detail: goLive.dryRun
        ? `Succeeded ${formatRelativeTime(goLive.dryRun.at)}. Nothing was written.`
        : 'Use Dry run above: it shows what would be written without writing it.',
    },
    {
      label: fourEyes ? 'Approved by a second person' : 'Approved',
      done: goLive.approvedBy !== null,
      detail: goLive.approvedBy
        ? `${goLive.approvedBy.name}, ${goLive.approvedAt ? formatRelativeTime(goLive.approvedAt) : ''}`
        : fourEyes
          ? `Someone other than ${goLive.configuredBy?.name ?? 'the person who configured it'} must approve (the four-eyes rule).`
          : 'You are the only eligible approver here, so you may approve your own setup.',
    },
  ];
  return (
    <Card className="col-span-12">
      <CardHeader
        title="Go-live"
        description={
          c.environment === 'production'
            ? 'This connector writes to a campus system. In production it only runs after a dry run and an approval; changing its settings or mapping starts over.'
            : 'This connector writes to a campus system. These guardrails apply once it is switched to production.'
        }
        actions={
          goLive.live ? (
            <Badge tone="success" dot>
              Live
            </Badge>
          ) : canApprove ? (
            <Button
              size="sm"
              icon={<ShieldCheck />}
              loading={approve.isPending}
              onClick={() => {
                setError(null);
                approve.mutateAsync(c.id).catch((err) => setError(errorMessage(err)));
              }}
            >
              Approve go-live
            </Button>
          ) : (
            <Badge tone="warning">Not live</Badge>
          )
        }
      />
      <CardBody className="pt-3">
        {error ? (
          <Alert tone="error" className="mb-3">
            {error}
          </Alert>
        ) : null}
        <ol className="flex flex-col gap-2">
          {items.map((it) => (
            <li key={it.label} className="flex items-start gap-3">
              {it.done ? (
                <Check className="mt-0.5 size-4 shrink-0 text-success" aria-label="Done" />
              ) : (
                <CircleDashed
                  className="mt-0.5 size-4 shrink-0 text-ink-tertiary"
                  aria-label="Not done"
                />
              )}
              <span>
                <span className={cn('type-body-md', it.done ? 'text-ink' : 'text-ink-secondary')}>
                  {it.label}
                </span>
                <span className="block type-body-sm text-ink-tertiary">{it.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      </CardBody>
    </Card>
  );
}
