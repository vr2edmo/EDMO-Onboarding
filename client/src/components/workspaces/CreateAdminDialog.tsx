import { useState, type FormEvent } from 'react';
import { PASSWORD_RULES, createInstitutionUserSchema, type Institution } from '@tce/shared';
import { useCreateInstitutionUser } from '../../api/institutions.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input } from '../ui/Input.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

export interface CreateAdminDialogProps {
  institution: Pick<Institution, 'id' | 'name'>;
  open: boolean;
  onClose: () => void;
}

export function CreateAdminDialog({ institution, open, onClose }: CreateAdminDialogProps) {
  const create = useCreateInstitutionUser(institution.id);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  function close() {
    setName('');
    setEmail('');
    setPassword('');
    setErrors({});
    setFormError(null);
    setCreated(null);
    create.reset();
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = createInstitutionUserSchema.safeParse({ name, email, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      const user = await create.mutateAsync(parsed.data);
      setCreated(user.email);
      setName('');
      setEmail('');
      setPassword('');
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Add Client Admin"
      description={`The business stakeholder who runs ${institution.name}'s account. Share the password with them directly.`}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {created ? 'Done' : 'Cancel'}
          </Button>
          <Button type="submit" form="create-admin" loading={create.isPending}>
            {created ? 'Add another' : 'Add Client Admin'}
          </Button>
        </>
      }
    >
      <form id="create-admin" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        {created ? <Alert tone="success">Added {created}. They can sign in now.</Alert> : null}
        {formError ? <Alert tone="error">{formError}</Alert> : null}
        <Field label="Full name" htmlFor="admin-name" error={errors.name} required>
          <Input
            id="admin-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            invalid={Boolean(errors.name)}
            autoComplete="off"
          />
        </Field>
        <Field label="Email" htmlFor="admin-email" error={errors.email} required>
          <Input
            id="admin-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            invalid={Boolean(errors.email)}
            autoComplete="off"
            placeholder="registrar@university.edu"
          />
        </Field>
        <Field
          label="Temporary password"
          htmlFor="admin-password"
          error={errors.password}
          hint={PASSWORD_RULES}
          required
        >
          <Input
            id="admin-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            invalid={Boolean(errors.password)}
            autoComplete="new-password"
          />
        </Field>
      </form>
    </Dialog>
  );
}
