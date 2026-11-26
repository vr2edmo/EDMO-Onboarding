import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Package, Power, PowerOff, Send } from 'lucide-react';
import {
  CRM_NAMES,
  DEPLOYMENT_MODE_LABELS,
  SUBSCRIPTION_STATUS_LABELS,
  disableSubscriptionSchema,
  type RequestType,
  type Subscription,
  type SubscriptionStatus,
} from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import { useCanIn } from '../auth/permissions.ts';
import {
  useDisableProduct,
  useEnableProduct,
  useSubscriptions,
  useUpdateSubscription,
} from '../api/products.ts';
import { ApiError, errorMessage } from '../api/client.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody } from '../components/ui/Card.tsx';
import { Badge, type BadgeTone } from '../components/ui/Badge.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Dialog } from '../components/ui/Dialog.tsx';
import { Field } from '../components/ui/Field.tsx';
import { Input, Select, Textarea } from '../components/ui/Input.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { Toast } from '../components/ui/Toast.tsx';
import { RequestDialog } from '../components/products/RequestDialog.tsx';
import { formatDay, formatNumber, formatRelativeTime, formatUsd } from '../lib/format.ts';
import { zodFieldErrors } from '../lib/forms.ts';

const STATUS_TONES: Record<SubscriptionStatus, BadgeTone> = {
  not_contracted: 'neutral',
  active: 'success',
  paused: 'warning',
  ended: 'neutral',
};

type Preset = { type: RequestType; productId?: string; subFeatureKey?: string };

export function ProductsPage() {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  const canManage = can('products.manage');
  const subscriptions = useSubscriptions(ws.id);
  const [request, setRequest] = useState<Preset | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Products"
        description="Products in your contract can be turned on or off here. Anything outside the contract is a request to EDMO."
        actions={
          can('requests.create') ? (
            <Button
              variant="secondary"
              icon={<Send />}
              onClick={() => setRequest({ type: 'other' })}
            >
              New request
            </Button>
          ) : null
        }
      />
      {subscriptions.isPending ? (
        <Card className="p-8">
          <Spinner label="Loading products" />
        </Card>
      ) : subscriptions.isError ? (
        <Card>
          <ErrorState error={subscriptions.error} onRetry={() => void subscriptions.refetch()} />
        </Card>
      ) : subscriptions.data.length === 0 ? (
        <Card>
          <EmptyState icon={<Package aria-hidden />} title="No products in the catalog yet" />
        </Card>
      ) : (
        <div className="grid grid-cols-12 gap-6">
          {subscriptions.data.map((s) => (
            <div key={s.product.id} className="col-span-6">
              <ProductCard
                subscription={s}
                canManage={canManage}
                canRequest={can('requests.create')}
                onRequest={(preset) => setRequest(preset)}
                onToast={setToast}
              />
            </div>
          ))}
        </div>
      )}
      <RequestDialog
        institutionId={ws.id}
        open={request !== null}
        preset={request ?? undefined}
        onClose={() => setRequest(null)}
        onCreated={() => setToast('Request sent to EDMO. Track it under Requests.')}
      />
      {toast ? <Toast message={toast} onClose={() => setToast(null)} /> : null}
    </>
  );
}

function ProductCard({
  subscription: s,
  canManage,
  canRequest,
  onRequest,
  onToast,
}: {
  subscription: Subscription;
  canManage: boolean;
  canRequest: boolean;
  onRequest: (preset: Preset) => void;
  onToast: (message: string) => void;
}) {
  const ws = useWorkspace();
  const [confirm, setConfirm] = useState<'on' | 'off' | null>(null);
  const [editMode, setEditMode] = useState(false);
  const update = useUpdateSubscription(ws.id);
  const [error, setError] = useState<string | null>(null);
  const p = s.product;
  const line = s.contractLine;

  async function toggleFeature(key: string, on: boolean) {
    setError(null);
    const next = on
      ? [...s.enabledSubFeatures, key]
      : s.enabledSubFeatures.filter((k) => k !== key);
    try {
      await update.mutateAsync({ productId: p.id, enabledSubFeatures: next });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card className="flex h-full flex-col">
      <CardBody className="flex flex-1 flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="type-h4 text-ink">{p.name}</h2>
            <p className="mt-0.5 type-body-sm text-ink-secondary">{p.shortDescription}</p>
          </div>
          <Badge tone={STATUS_TONES[s.status]} dot={s.status === 'active'}>
            {SUBSCRIPTION_STATUS_LABELS[s.status]}
          </Badge>
        </div>

        {error ? <Alert tone="error">{error}</Alert> : null}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 type-body-sm">
          <dt className="text-ink-tertiary">Contract</dt>
          <dd className="text-ink">
            {line ? (
              <>
                {formatNumber(line.contractedVolume)} {line.billableUnit}s ·{' '}
                {formatDay(line.startDate)} – {formatDay(line.endDate)}
              </>
            ) : s.status === 'ended' ? (
              'No longer in the contract'
            ) : (
              'Not in the contract'
            )}
          </dd>
          {line ? (
            <>
              <dt className="text-ink-tertiary">Rate</dt>
              <dd className="text-ink">
                {formatUsd(line.ratePerUnit)} per {line.billableUnit}
                {line.overageRate !== line.ratePerUnit
                  ? ` · overage ${formatUsd(line.overageRate)}`
                  : ''}
              </dd>
            </>
          ) : null}
          <dt className="text-ink-tertiary">Deployment</dt>
          <dd className="text-ink">
            {editMode ? (
              <DeploymentEditor
                subscription={s}
                onDone={() => setEditMode(false)}
                onError={setError}
              />
            ) : (
              <span className="flex items-center gap-2">
                {s.deploymentMode
                  ? `${DEPLOYMENT_MODE_LABELS[s.deploymentMode]}${s.crmName ? ` (${s.crmName})` : ''}`
                  : 'Not set'}
                {canManage ? (
                  <button
                    type="button"
                    className="type-body-sm font-medium text-ink-brand hover:underline"
                    onClick={() => setEditMode(true)}
                  >
                    Change
                  </button>
                ) : null}
              </span>
            )}
          </dd>
          {s.changedAt && s.changedBy ? (
            <>
              <dt className="text-ink-tertiary">Last change</dt>
              <dd className="text-ink-secondary">
                {s.changedBy.name}, {formatRelativeTime(s.changedAt)}
                {s.status === 'paused' && s.lastReason ? ` · “${s.lastReason}”` : ''}
              </dd>
            </>
          ) : null}
        </dl>

        {p.subFeatures.length > 0 ? (
          <div>
            <p className="mb-1.5 type-caption text-ink-secondary">Sub-features</p>
            <ul className="divide-y divide-line-subtle rounded-md border border-line">
              {p.subFeatures.map((f) => {
                const contracted = s.contractedSubFeatures.includes(f.key);
                const on = s.enabledSubFeatures.includes(f.key);
                return (
                  <li key={f.key} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p className="type-body-sm font-medium text-ink">{f.name}</p>
                      <p className="type-body-sm text-ink-tertiary">{f.description}</p>
                    </div>
                    {!contracted ? (
                      canRequest ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            onRequest({
                              type: 'sub_feature',
                              productId: p.id,
                              subFeatureKey: f.key,
                            })
                          }
                        >
                          Request
                        </Button>
                      ) : (
                        <Badge tone="neutral">Not in contract</Badge>
                      )
                    ) : canManage && s.status !== 'ended' ? (
                      <Button
                        size="sm"
                        variant={on ? 'secondary' : 'primary'}
                        loading={update.isPending}
                        onClick={() => void toggleFeature(f.key, !on)}
                      >
                        {on ? 'Turn off' : 'Turn on'}
                      </Button>
                    ) : (
                      <Badge tone={on ? 'success' : 'neutral'}>{on ? 'On' : 'Off'}</Badge>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="mt-auto flex items-center justify-end gap-2 pt-2">
          {!s.contracted ? (
            canRequest ? (
              <Button
                icon={<Send />}
                onClick={() => onRequest({ type: 'new_product', productId: p.id })}
              >
                Request
              </Button>
            ) : null
          ) : !canManage ? null : s.status === 'active' ? (
            <Button variant="secondary" icon={<PowerOff />} onClick={() => setConfirm('off')}>
              Turn off
            </Button>
          ) : s.status === 'paused' ? (
            <Button icon={<Power />} onClick={() => setConfirm('on')}>
              Turn on
            </Button>
          ) : null}
          {s.contracted && canRequest ? (
            <Button
              variant="ghost"
              onClick={() => onRequest({ type: 'more_volume', productId: p.id })}
              title="Ask EDMO for a volume top-up"
            >
              More volume
            </Button>
          ) : null}
        </div>
      </CardBody>
      <ToggleDialog
        subscription={s}
        mode={confirm}
        onClose={() => setConfirm(null)}
        onDone={(msg) => {
          setConfirm(null);
          onToast(msg);
        }}
      />
    </Card>
  );
}

function DeploymentEditor({
  subscription: s,
  onDone,
  onError,
}: {
  subscription: Subscription;
  onDone: () => void;
  onError: (m: string | null) => void;
}) {
  const ws = useWorkspace();
  const update = useUpdateSubscription(ws.id);
  const [mode, setMode] = useState(s.deploymentMode ?? '');
  const [crm, setCrm] = useState(s.crmName ?? '');
  async function save() {
    onError(null);
    try {
      await update.mutateAsync({
        productId: s.product.id,
        deploymentMode: mode ? (mode as Subscription['deploymentMode']) : null,
        crmName: mode === 'crm_embedded' ? crm || null : null,
      });
      onDone();
    } catch (err) {
      onError(errorMessage(err));
    }
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Select
        value={mode}
        onChange={(e) => setMode(e.target.value)}
        className="h-8 w-44"
        aria-label="Deployment mode"
      >
        <option value="">Not set</option>
        {s.product.deploymentModes.map((m) => (
          <option key={m} value={m}>
            {DEPLOYMENT_MODE_LABELS[m]}
          </option>
        ))}
      </Select>
      {mode === 'crm_embedded' ? (
        <Input
          list="crm-names"
          value={crm}
          onChange={(e) => setCrm(e.target.value)}
          placeholder="CRM name"
          className="h-8 w-36"
          aria-label="CRM name"
        />
      ) : null}
      <datalist id="crm-names">
        {CRM_NAMES.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <Button size="sm" loading={update.isPending} onClick={() => void save()}>
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={onDone}>
        Cancel
      </Button>
    </span>
  );
}

/** "Turn on" confirms; "Turn off" says what stops and asks why. */
function ToggleDialog({
  subscription: s,
  mode,
  onClose,
  onDone,
}: {
  subscription: Subscription;
  mode: 'on' | 'off' | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const ws = useWorkspace();
  const enable = useEnableProduct(ws.id);
  const disable = useDisableProduct(ws.id);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const p = s.product;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    try {
      if (mode === 'on') {
        await enable.mutateAsync(p.id);
        onDone(`${p.name} is on. The product has been told.`);
      } else {
        const parsed = disableSubscriptionSchema.safeParse({ reason });
        if (!parsed.success) {
          setErrors(zodFieldErrors(parsed.error));
          return;
        }
        setErrors({});
        await disable.mutateAsync({ productId: p.id, reason: parsed.data.reason });
        onDone(`${p.name} is off. Your EDMO contact has been notified.`);
      }
      setReason('');
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <Dialog
      open={mode !== null}
      onClose={onClose}
      title={mode === 'on' ? `Turn on ${p.name}?` : `Turn off ${p.name}?`}
      description={
        mode === 'on'
          ? 'It is in your contract, so it starts working again immediately.'
          : 'This takes effect immediately and is recorded in your audit log.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="toggle-form"
            variant={mode === 'off' ? 'destructive' : 'primary'}
            loading={enable.isPending || disable.isPending}
          >
            {mode === 'on' ? 'Turn on' : 'Turn off'}
          </Button>
        </>
      }
    >
      <form id="toggle-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {formError ? <Alert tone="error">{formError}</Alert> : null}
        {mode === 'off' ? (
          <>
            <Alert tone="warning" title="What stops working">
              {p.name} stops processing new {p.billableUnit}s for your institution
              {s.deploymentMode === 'crm_embedded' ? ` inside ${s.crmName ?? 'your CRM'}` : ''}
              {s.enabledSubFeatures.length
                ? `, including ${s.enabledSubFeatures.length} sub-feature(s)`
                : ''}
              . Work already processed stays available. Your contract and its volumes are unchanged.
            </Alert>
            <Field
              label="Why are you turning it off?"
              htmlFor="toggle-reason"
              error={errors.reason}
              required
            >
              <Textarea
                id="toggle-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                invalid={Boolean(errors.reason)}
                placeholder="e.g. Pausing between terms; switching CRM; reviewing results first."
              />
            </Field>
          </>
        ) : (
          <p className="type-body-md text-ink-secondary">
            {s.lastReason ? <>It was turned off with the reason “{s.lastReason}”. </> : null}
            The product is notified and can process again.
          </p>
        )}
        <p className="type-body-sm text-ink-tertiary">
          Need something outside the contract?{' '}
          <Link to={`/w/${ws.id}/requests`} className="font-medium text-ink-brand hover:underline">
            Send a request
          </Link>
          .
        </p>
      </form>
    </Dialog>
  );
}
