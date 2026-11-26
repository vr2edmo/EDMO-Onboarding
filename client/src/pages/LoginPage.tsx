import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { loginSchema } from '@tce/shared';
import { useAuth } from '../auth/AuthProvider.tsx';
import { homePathFor } from '../auth/paths.ts';
import { ApiError, errorMessage } from '../api/client.ts';
import { Logo } from '../components/ui/Logo.tsx';
import { Field } from '../components/ui/Field.tsx';
import { Input } from '../components/ui/Input.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { FullPageSpinner } from '../components/ui/Spinner.tsx';

export function LoginPage() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to={homePathFor(user)} replace />;

  const from = (location.state as { from?: string } | null)?.from;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (!(key in errs)) errs[key] = issue.message;
      }
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      const signedIn = await login(parsed.data.email, parsed.data.password);
      navigate(from && from !== '/login' ? from : homePathFor(signedIn), { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setFieldErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-page p-6">
      <div className="w-full max-w-[400px]">
        <Logo className="mb-8 justify-center" />
        <div className="rounded-xl border border-line bg-surface p-8 shadow-card">
          <h1 className="type-h3 text-ink">Sign in</h1>
          <p className="mt-1 type-body-md text-ink-secondary">
            The EDMO Admin Console for institutions and EDMO staff.
          </p>
          <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4" noValidate>
            {formError ? <Alert tone="error">{formError}</Alert> : null}
            <Field label="Email" htmlFor="email" error={fieldErrors.email}>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                autoFocus
                value={email}
                invalid={Boolean(fieldErrors.email)}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@university.edu"
              />
            </Field>
            <Field label="Password" htmlFor="password" error={fieldErrors.password}>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                invalid={Boolean(fieldErrors.password)}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Button type="submit" loading={submitting} className="mt-2 w-full">
              Sign in
            </Button>
          </form>
        </div>
        <p className="mt-6 text-center type-body-sm text-ink-tertiary">
          Accounts are created by EDMO or by your institution's Client Admin.
        </p>
      </div>
    </div>
  );
}
