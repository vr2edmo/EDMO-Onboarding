import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Eye, Plus, Trash2, UserPlus } from 'lucide-react';
import { ROLE_LABELS, isEdmoStaff } from '@tce/shared';
import { TERM_SYSTEMS, TERM_SYSTEM_LABELS, updateInstitutionSchema, US_STATES } from '@tce/shared';
import type { InstitutionContact } from '@tce/shared';
import { useWorkspace } from '../components/layout/WorkspaceLayout.tsx';
import {
  useInstitutionStaff,
  useInstitutionUsers,
  useMetrics,
  useUpdateInstitution,
} from '../api/institutions.ts';
import { ApiError, errorMessage } from '../api/client.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { useCanIn } from '../auth/permissions.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Field } from '../components/ui/Field.tsx';
import { Input, Select } from '../components/ui/Input.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { MetricsCard } from '../components/metrics/MetricsCard.tsx';
import { Checklist } from '../components/onboarding/Checklist.tsx';
import { AccountOverview } from '../components/overview/AccountOverview.tsx';
import { CreateAdminDialog } from '../components/workspaces/CreateAdminDialog.tsx';
import { zodFieldErrors } from '../lib/forms.ts';
import { formatDate } from '../lib/format.ts';

/**
 * Home. Until go-live it is the checklist; afterwards the account overview. Below either, the
 * profile (the checklist's first step), the team and the EDMO contacts. EDMO staff also get
 * "View as client" here.
 */
export function OverviewPage() {
  const ws = useWorkspace();
  const can = useCanIn(ws.id);
  const { user, viewAs, startViewAs } = useAuth();
  const navigate = useNavigate();
  const base = `/w/${ws.id}`;
  const live = ws.onboarding.status === 'live';
  const metrics = useMetrics(ws.id);
  const [viewAsError, setViewAsError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const staff = user ? isEdmoStaff(user.role) : false;

  async function viewAsClient() {
    setStarting(true);
    setViewAsError(null);
    try {
      await startViewAs(ws.id);
      void navigate(base);
    } catch (err) {
      setViewAsError(errorMessage(err));
    } finally {
      setStarting(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={live ? 'Account overview' : 'Onboarding'}
        title={ws.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {live ? (
              <Badge tone="success" dot>
                Live since {formatDate(ws.onboarding.liveAt!)}
              </Badge>
            ) : (
              <Badge tone="info">Onboarding</Badge>
            )}
            <span>
              Catalog {ws.catalogYear} · {TERM_SYSTEM_LABELS[ws.termSystem]} system
              {ws.state ? ` · ${ws.state}` : ''}
            </span>
          </span>
        }
        actions={
          staff && can('institution.viewAs') && !viewAs ? (
            <Button
              variant="secondary"
              icon={<Eye />}
              loading={starting}
              onClick={() => void viewAsClient()}
            >
              View as client
            </Button>
          ) : null
        }
      />
      {viewAsError ? (
        <Alert tone="error" className="mb-6">
          {viewAsError}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-6">
        {live ? <AccountOverview institutionId={ws.id} /> : null}
        <Checklist institutionId={ws.id} />

        <div className="grid grid-cols-12 gap-6">
          <div className="col-span-7">
            <ProfileCard key={ws.id} canEdit={can('institution.manage') && !viewAs} />
          </div>
          <div className="col-span-5 flex flex-col gap-6">
            {can('team.view') ? <TeamCard canAdd={can('clientAdmins.manage') && !viewAs} /> : null}
            <ContactsCard />
          </div>
          {can('catalog.view') ? (
            <div className="col-span-12">
              <MetricsCard
                metrics={metrics.data ?? null}
                loading={metrics.isPending}
                error={metrics.isError ? metrics.error : null}
                onRetry={() => void metrics.refetch()}
                reviewHref={`${base}/review`}
              />
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

const emptyContact = (): InstitutionContact => ({ name: '', email: '', title: null });

function ProfileCard({ canEdit }: { canEdit: boolean }) {
  const ws = useWorkspace();
  const update = useUpdateInstitution(ws.id);
  const [name, setName] = useState(ws.name);
  const [catalogYear, setCatalogYear] = useState(ws.catalogYear);
  const [termSystem, setTermSystem] = useState<string>(ws.termSystem);
  const [state, setState] = useState(ws.state ?? '');
  const [contacts, setContacts] = useState<InstitutionContact[]>(ws.contacts);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const dirty =
    name !== ws.name ||
    catalogYear !== ws.catalogYear ||
    termSystem !== ws.termSystem ||
    (state || null) !== ws.state ||
    JSON.stringify(contacts) !== JSON.stringify(ws.contacts);

  function setContact(i: number, patch: Partial<InstitutionContact>) {
    setContacts((list) => list.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaved(false);
    const parsed = updateInstitutionSchema.safeParse({
      name,
      catalogYear,
      termSystem,
      state: state || null,
      contacts: contacts.map((c) => ({ ...c, title: c.title || null })),
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      await update.mutateAsync(parsed.data);
      setSaved(true);
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <Card id="profile">
      <CardHeader
        title="Institution profile"
        description={
          canEdit
            ? 'Used in exports and to interpret credits and terms. The main contacts are who EDMO calls.'
            : 'Only a Client Admin or EDMO can change these.'
        }
      />
      <CardBody className="pt-4">
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          {formError ? <Alert tone="error">{formError}</Alert> : null}
          {saved && !dirty ? <Alert tone="success">Profile saved.</Alert> : null}
          <fieldset disabled={!canEdit} className="contents">
            <Field label="Institution name" htmlFor="ws-name" error={errors.name} required>
              <Input
                id="ws-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                invalid={Boolean(errors.name)}
              />
            </Field>
            <div className="grid grid-cols-3 gap-4">
              <Field label="Catalog year" htmlFor="ws-year" error={errors.catalogYear} required>
                <Input
                  id="ws-year"
                  value={catalogYear}
                  onChange={(e) => setCatalogYear(e.target.value)}
                  invalid={Boolean(errors.catalogYear)}
                />
              </Field>
              <Field label="Term system" htmlFor="ws-term" error={errors.termSystem} required>
                <Select
                  id="ws-term"
                  value={termSystem}
                  onChange={(e) => setTermSystem(e.target.value)}
                >
                  {TERM_SYSTEMS.map((t) => (
                    <option key={t} value={t}>
                      {TERM_SYSTEM_LABELS[t]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="State" htmlFor="ws-state" error={errors.state}>
                <Select id="ws-state" value={state} onChange={(e) => setState(e.target.value)}>
                  <option value="">Not set</option>
                  {US_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="type-body-sm font-medium text-ink">Main contacts</p>
                {canEdit && contacts.length < 5 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon={<Plus />}
                    onClick={() => setContacts((l) => [...l, emptyContact()])}
                  >
                    Add contact
                  </Button>
                ) : null}
              </div>
              {contacts.length === 0 ? (
                <p className="type-body-sm text-ink-tertiary">
                  None yet. Add the person EDMO should call about this account.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {contacts.map((c, i) => (
                    <li key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-start gap-2">
                      <Field
                        label={i === 0 ? 'Name' : ''}
                        htmlFor={`contact-name-${i}`}
                        error={errors[`contacts.${i}.name`]}
                      >
                        <Input
                          id={`contact-name-${i}`}
                          value={c.name}
                          placeholder="Name"
                          onChange={(e) => setContact(i, { name: e.target.value })}
                          invalid={Boolean(errors[`contacts.${i}.name`])}
                        />
                      </Field>
                      <Field
                        label={i === 0 ? 'Email' : ''}
                        htmlFor={`contact-email-${i}`}
                        error={errors[`contacts.${i}.email`]}
                      >
                        <Input
                          id={`contact-email-${i}`}
                          type="email"
                          value={c.email}
                          placeholder="Email"
                          onChange={(e) => setContact(i, { email: e.target.value })}
                          invalid={Boolean(errors[`contacts.${i}.email`])}
                        />
                      </Field>
                      <Field label={i === 0 ? 'Title' : ''} htmlFor={`contact-title-${i}`}>
                        <Input
                          id={`contact-title-${i}`}
                          value={c.title ?? ''}
                          placeholder="e.g. Registrar"
                          onChange={(e) => setContact(i, { title: e.target.value })}
                        />
                      </Field>
                      {canEdit ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label="Remove contact"
                          icon={<Trash2 />}
                          className={i === 0 ? 'mt-6' : ''}
                          onClick={() => setContacts((l) => l.filter((_, j) => j !== i))}
                        />
                      ) : (
                        <span />
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </fieldset>
          <div className="flex items-center justify-between pt-1">
            <p className="type-body-sm text-ink-tertiary">
              Created {formatDate(ws.createdAt)} · Updated {formatDate(ws.updatedAt)}
            </p>
            {canEdit ? (
              <Button type="submit" disabled={!dirty} loading={update.isPending}>
                Save changes
              </Button>
            ) : null}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

function TeamCard({ canAdd }: { canAdd: boolean }) {
  const ws = useWorkspace();
  const users = useInstitutionUsers(ws.id);
  const [adding, setAdding] = useState(false);

  return (
    <Card>
      <CardHeader
        title="Team"
        description={
          <>
            Client Admins run the account; delegates do the tasks they were invited for.{' '}
            <Link to={`/w/${ws.id}/team`} className="font-medium text-ink-brand hover:underline">
              Manage the team
            </Link>
          </>
        }
        actions={
          canAdd ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<UserPlus />}
              onClick={() => setAdding(true)}
            >
              Add Client Admin
            </Button>
          ) : null
        }
      />
      <CardBody className="pt-4">
        {users.isPending ? (
          <Spinner label="Loading admins" />
        ) : users.isError ? (
          <Alert tone="error">{errorMessage(users.error)}</Alert>
        ) : users.data.length === 0 ? (
          <p className="type-body-md text-ink-tertiary">
            No one yet.{canAdd ? ' Add the Client Admin who will run this account.' : ''}
          </p>
        ) : (
          <ul className="divide-y divide-line-subtle">
            {users.data.map((u) => (
              <li
                key={u.id}
                className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate type-body-md font-medium text-ink">{u.name}</p>
                  <p className="truncate type-body-sm text-ink-tertiary">{u.email}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge tone={u.role === 'client_admin' ? 'brand' : 'neutral'}>
                    {ROLE_LABELS[u.role]}
                  </Badge>
                  {u.status === 'disabled' ? <Badge tone="warning">Disabled</Badge> : null}
                  <span className="type-body-sm text-ink-tertiary">
                    Added {formatDate(u.createdAt)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      {canAdd ? (
        <CreateAdminDialog institution={ws} open={adding} onClose={() => setAdding(false)} />
      ) : null}
    </Card>
  );
}

/** The EDMO Admins assigned to this institution: who the client contacts. */
function ContactsCard() {
  const ws = useWorkspace();
  const staff = useInstitutionStaff(ws.id);
  return (
    <Card>
      <CardHeader
        title="Your EDMO contacts"
        description="The EDMO team assigned to your account."
      />
      <CardBody className="pt-4">
        {staff.isPending ? (
          <Spinner label="Loading contacts" />
        ) : staff.isError ? (
          <Alert tone="error">{errorMessage(staff.error)}</Alert>
        ) : staff.data.length === 0 ? (
          <p className="type-body-md text-ink-tertiary">
            No EDMO Admin is assigned yet. A Super Admin assigns one on the EDMO staff screen.
          </p>
        ) : (
          <ul className="divide-y divide-line-subtle">
            {staff.data.map((u) => (
              <li
                key={u.id}
                className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
              >
                <p className="truncate type-body-md font-medium text-ink">{u.name}</p>
                <a
                  href={`mailto:${u.email}`}
                  className="truncate type-body-sm text-ink-brand hover:underline"
                >
                  {u.email}
                </a>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
