import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { PASSWORD_RULES, PERMISSION_LABELS, acceptInviteSchema } from '@tce/shared';
import { useAcceptInvite, useInvitePreview } from '../api/team.ts';
import { ApiError, errorMessage } from '../api/client.ts';
import { homePathFor } from '../auth/paths.ts';
import { Logo } from '../components/ui/Logo.tsx';
import { Field } from '../components/ui/Field.tsx';
import { Input } from '../components/ui/Input.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { zodFieldErrors } from '../lib/forms.ts';
import { formatDate } from '../lib/format.ts';

/** The emailed link: shows what the invitation grants and sets the delegate's password. */
export function InvitePage() {
  const { token = '' } = useParams();
  const preview = useInvitePreview(token);
  const accept = useAcceptInvite();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (password !== confirm) {
      setErrors({ confirm: 'The passwords do not match' });
      return;
    }
    const parsed = acceptInviteSchema.safeParse({ token, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      const user = await accept.mutateAsync(parsed.data);
      qc.setQueryData(['me'], user);
      navigate(homePathFor(user), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-page p-6">
      <div className="w-full max-w-[440px]">
        <Logo className="mb-8 justify-center" />
        <div className="rounded-xl border border-line bg-surface p-8 shadow-card">
          {preview.isPending ? (
            <Spinner label="Checking your invitation" />
          ) : preview.isError ? (
            <>
              <h1 className="type-h3 text-ink">This link does not work</h1>
              <p className="mt-2 type-body-md text-ink-secondary">{errorMessage(preview.error)}</p>
            </>
          ) : (
            <>
              <h1 className="type-h3 text-ink">You're invited</h1>
              <p className="mt-1 type-body-md text-ink-secondary">
                {preview.data.invitedBy} invited you to help with{' '}
                <span className="font-medium text-ink">{preview.data.institutionName}</span> on the
                EDMO Admin Console.
              </p>
              <div className="mt-4 rounded-md bg-page p-3 type-body-sm text-ink-secondary">
                <p>
                  Signing in as <span className="font-medium text-ink">{preview.data.email}</span>
                </p>
                <p className="mt-1">You will be able to:</p>
                <ul className="mt-1 list-disc pl-5">
                  {preview.data.grants.map((g) => (
                    <li key={`${g.permission}-${g.resourceId ?? ''}`}>
                      {PERMISSION_LABELS[g.permission]}
                    </li>
                  ))}
                </ul>
                {preview.data.accessExpiresAt ? (
                  <p className="mt-1">Access ends on {formatDate(preview.data.accessExpiresAt)}.</p>
                ) : null}
              </div>
              <form onSubmit={onSubmit} className="mt-5 flex flex-col gap-4" noValidate>
                {formError ? <Alert tone="error">{formError}</Alert> : null}
                <Field
                  label="Choose a password"
                  htmlFor="inv-password"
                  error={errors.password}
                  hint={PASSWORD_RULES}
                  required
                >
                  <Input
                    id="inv-password"
                    type="password"
                    autoComplete="new-password"
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    invalid={Boolean(errors.password)}
                  />
                </Field>
                <Field
                  label="Confirm password"
                  htmlFor="inv-confirm"
                  error={errors.confirm}
                  required
                >
                  <Input
                    id="inv-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    invalid={Boolean(errors.confirm)}
                  />
                </Field>
                <Button type="submit" loading={accept.isPending} className="mt-2 w-full">
                  Set password and sign in
                </Button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
