import { useState, type FormEvent } from 'react';
import {
  DELEGATE_PERMISSION_GROUPS,
  PERMISSION_LABELS,
  createInviteSchema,
  updateDelegateSchema,
  type Delegate,
  type Permission,
  type PermissionGrant,
} from '@tce/shared';
import { useInviteDelegate, useUpdateDelegate } from '../../api/team.ts';
import { useCanIn } from '../../auth/permissions.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input } from '../ui/Input.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

export function DelegateDialog({
  institutionId,
  delegate,
  open,
  onClose,
  onInvited,
}: {
  institutionId: string;
  /** The delegate to edit, or null to invite one. */
  delegate: Delegate | null;
  open: boolean;
  onClose: () => void;
  /** Called with the set-password link after an invitation is sent. */
  onInvited?: (link: string | undefined, email: string) => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={delegate ? `Edit ${delegate.name}` : 'Invite a delegate'}
      description={
        delegate
          ? 'Changes apply on their next request. Revoke from the list to end access immediately.'
          : 'They get an email with a link to set a password. Grant only what the task needs; you cannot grant team management or anything you do not hold.'
      }
      width={600}
    >
      <DelegateForm
        key={delegate?.id ?? 'new'}
        institutionId={institutionId}
        delegate={delegate}
        onClose={onClose}
        onInvited={onInvited}
      />
    </Dialog>
  );
}

function toDay(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '';
}

function fromDay(day: string): string | null {
  // The access ends at the end of that day, local time.
  return day ? new Date(`${day}T23:59:59`).toISOString() : null;
}

function DelegateForm({
  institutionId,
  delegate,
  onClose,
  onInvited,
}: {
  institutionId: string;
  delegate: Delegate | null;
  onClose: () => void;
  onInvited?: (link: string | undefined, email: string) => void;
}) {
  const can = useCanIn(institutionId);
  const invite = useInviteDelegate(institutionId);
  const update = useUpdateDelegate(institutionId);
  const [name, setName] = useState(delegate?.name ?? '');
  const [email, setEmail] = useState(delegate?.email ?? '');
  const [selected, setSelected] = useState<Set<Permission>>(
    () => new Set(delegate?.grants.map((g) => g.permission) ?? []),
  );
  const [expiresDay, setExpiresDay] = useState(toDay(delegate?.expiresAt ?? null));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  function toggle(p: Permission) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const grants: PermissionGrant[] = [...selected].map((permission) => ({
      permission,
      resourceType: null,
      resourceId: null,
    }));
    const expiresAt = fromDay(expiresDay);
    try {
      if (delegate) {
        const parsed = updateDelegateSchema.safeParse({ name, grants, expiresAt });
        if (!parsed.success) {
          setErrors(zodFieldErrors(parsed.error));
          return;
        }
        setErrors({});
        await update.mutateAsync({ id: delegate.id, ...parsed.data });
      } else {
        const parsed = createInviteSchema.safeParse({ name, email, grants, expiresAt });
        if (!parsed.success) {
          setErrors(zodFieldErrors(parsed.error));
          return;
        }
        setErrors({});
        const result = await invite.mutateAsync(parsed.data);
        onInvited?.(result.link, result.delegate.email);
      }
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Full name" htmlFor="del-name" error={errors.name} required>
          <Input
            id="del-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            invalid={Boolean(errors.name)}
            autoComplete="off"
          />
        </Field>
        <Field label="Email" htmlFor="del-email" error={errors.email} required>
          <Input
            id="del-email"
            type="email"
            value={email}
            disabled={Boolean(delegate)}
            onChange={(e) => setEmail(e.target.value)}
            invalid={Boolean(errors.email)}
            autoComplete="off"
            placeholder="it-staff@university.edu"
          />
        </Field>
      </div>
      <fieldset>
        <legend className="type-body-md font-medium text-ink">Permissions</legend>
        <p className="mb-2 type-body-sm text-ink-tertiary">
          Tick what they may do. Greyed-out items are ones you do not hold yourself.
        </p>
        {errors.grants ? <p className="mb-2 type-body-sm text-error">{errors.grants}</p> : null}
        <div className="grid grid-cols-2 gap-x-6 gap-y-3">
          {DELEGATE_PERMISSION_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="mb-1 type-caption text-ink-secondary">{group.label}</p>
              <ul className="flex flex-col gap-1">
                {group.permissions.map((p) => {
                  const held = can(p);
                  return (
                    <li key={p}>
                      <label
                        className={`flex items-start gap-2 type-body-sm ${held ? 'text-ink' : 'text-ink-disabled'}`}
                        title={held ? undefined : 'You do not hold this permission'}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-[var(--color-brand)]"
                          disabled={!held}
                          checked={selected.has(p)}
                          onChange={() => toggle(p)}
                        />
                        <span>
                          {PERMISSION_LABELS[p]}{' '}
                          <code className="font-mono text-ink-tertiary">{p}</code>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </fieldset>
      <Field
        label="Access ends on"
        htmlFor="del-expires"
        error={errors.expiresAt}
        hint="Optional. The account stops working at the end of that day."
      >
        <Input
          id="del-expires"
          type="date"
          value={expiresDay}
          onChange={(e) => setExpiresDay(e.target.value)}
          className="w-56"
        />
      </Field>
      <div className="-mx-6 -mb-5 flex items-center justify-end gap-2 border-t border-line px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={invite.isPending || update.isPending}>
          {delegate ? 'Save changes' : 'Send invitation'}
        </Button>
      </div>
    </form>
  );
}
