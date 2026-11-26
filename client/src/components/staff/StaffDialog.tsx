import { useState, type FormEvent } from 'react';
import {
  PASSWORD_RULES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  createStaffUserSchema,
  updateStaffUserSchema,
  type StaffUser,
} from '@tce/shared';
import { useInstitutions } from '../../api/institutions.ts';
import { useCreateStaff, useUpdateStaff } from '../../api/staff.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input, Select } from '../ui/Input.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

type StaffRole = 'super_admin' | 'admin';

export interface StaffDialogProps {
  /** The account to edit, or null to create one. */
  user: StaffUser | null;
  open: boolean;
  onClose: () => void;
}

/** Create or edit an EDMO staff account: name, role, status and the institutions assigned. */
export function StaffDialog({ user, open, onClose }: StaffDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={user ? `Edit ${user.name}` : 'Add EDMO staff'}
      description={
        user
          ? 'Changes take effect on their next request.'
          : 'An EDMO Admin works with the institutions assigned to them; a Super Admin sees everything.'
      }
      width={560}
    >
      {/* The dialog renders its children only while open, so the form starts fresh each time. */}
      <StaffForm key={user?.id ?? 'new'} user={user} onClose={onClose} />
    </Dialog>
  );
}

function StaffForm({ user, onClose }: { user: StaffUser | null; onClose: () => void }) {
  const { user: me } = useAuth();
  const institutions = useInstitutions();
  const create = useCreateStaff();
  const update = useUpdateStaff();
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<StaffRole>(
    user?.role === 'super_admin' ? 'super_admin' : 'admin',
  );
  const [status, setStatus] = useState<'active' | 'disabled'>(user?.status ?? 'active');
  const [assigned, setAssigned] = useState<Set<string>>(
    () => new Set(user?.assignedInstitutionIds ?? []),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const editingSelf = Boolean(user && me && user.id === me.id);
  const pending = create.isPending || update.isPending;

  function toggle(id: string) {
    setAssigned((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const assignedInstitutionIds = role === 'admin' ? [...assigned] : [];
    try {
      if (user) {
        const parsed = updateStaffUserSchema.safeParse({
          name,
          role,
          status,
          assignedInstitutionIds,
        });
        if (!parsed.success) {
          setErrors(zodFieldErrors(parsed.error));
          return;
        }
        setErrors({});
        await update.mutateAsync({ id: user.id, ...parsed.data });
      } else {
        const parsed = createStaffUserSchema.safeParse({
          name,
          email,
          password,
          role,
          assignedInstitutionIds,
        });
        if (!parsed.success) {
          setErrors(zodFieldErrors(parsed.error));
          return;
        }
        setErrors({});
        await create.mutateAsync(parsed.data);
      }
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <form id="staff-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <Field label="Full name" htmlFor="staff-name" error={errors.name} required>
        <Input
          id="staff-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          invalid={Boolean(errors.name)}
          autoComplete="off"
        />
      </Field>
      {user ? (
        <Field label="Email" htmlFor="staff-email">
          <Input id="staff-email" value={user.email} disabled />
        </Field>
      ) : (
        <>
          <Field label="Email" htmlFor="staff-email" error={errors.email} required>
            <Input
              id="staff-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              invalid={Boolean(errors.email)}
              autoComplete="off"
              placeholder="name@goedmo.com"
            />
          </Field>
          <Field
            label="Temporary password"
            htmlFor="staff-password"
            error={errors.password}
            hint={PASSWORD_RULES}
            required
          >
            <Input
              id="staff-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              invalid={Boolean(errors.password)}
              autoComplete="new-password"
            />
          </Field>
        </>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Role" htmlFor="staff-role" error={errors.role} required>
          <Select
            id="staff-role"
            value={role}
            disabled={editingSelf}
            onChange={(e) => setRole(e.target.value as StaffRole)}
          >
            <option value="admin">{ROLE_LABELS.admin}</option>
            <option value="super_admin">{ROLE_LABELS.super_admin}</option>
          </Select>
        </Field>
        {user ? (
          <Field label="Status" htmlFor="staff-status" error={errors.status}>
            <Select
              id="staff-status"
              value={status}
              disabled={editingSelf}
              onChange={(e) => setStatus(e.target.value as 'active' | 'disabled')}
            >
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
            </Select>
          </Field>
        ) : null}
      </div>
      <p className="-mt-2 type-body-sm text-ink-tertiary">{ROLE_DESCRIPTIONS[role]}</p>

      {role === 'admin' ? (
        <fieldset>
          <legend className="type-body-md font-medium text-ink">Assigned institutions</legend>
          <p className="mb-2 type-body-sm text-ink-tertiary">
            Only these institutions appear in their list and open for them.
          </p>
          {institutions.isPending ? (
            <Spinner label="Loading institutions" />
          ) : institutions.isError ? (
            <Alert tone="error">{errorMessage(institutions.error)}</Alert>
          ) : institutions.data.length === 0 ? (
            <p className="type-body-sm text-ink-tertiary">No institutions yet.</p>
          ) : (
            <ul className="max-h-56 divide-y divide-line-subtle overflow-y-auto rounded-md border border-line">
              {institutions.data.map((inst) => (
                <li key={inst.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-page">
                    <input
                      type="checkbox"
                      className="size-4 accent-brand"
                      checked={assigned.has(inst.id)}
                      onChange={() => toggle(inst.id)}
                    />
                    <span className="min-w-0 flex-1 truncate type-body-md text-ink">
                      {inst.name}
                    </span>
                    <span className="type-body-sm text-ink-tertiary">{inst.catalogYear}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {errors.assignedInstitutionIds ? (
            <p className="mt-1 type-body-sm text-error">{errors.assignedInstitutionIds}</p>
          ) : null}
        </fieldset>
      ) : null}
      <div className="-mx-6 -mb-5 flex items-center justify-end gap-2 border-t border-line px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {user ? 'Save changes' : 'Add staff member'}
        </Button>
      </div>
    </form>
  );
}
