import { useState, type FormEvent } from 'react';
import { settingsInputSchema } from '@tce/shared';
import { useSettings, useUpdateSettings } from '../api/settings.ts';
import { ApiError, errorMessage } from '../api/client.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { AppShell } from '../components/layout/AppShell.tsx';
import { staffNav } from '../components/layout/staffNav.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Field } from '../components/ui/Field.tsx';
import { Input } from '../components/ui/Input.tsx';
import { Alert } from '../components/ui/Alert.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { ErrorState } from '../components/ui/States.tsx';
import { zodFieldErrors } from '../lib/forms.ts';

/** Super Admin: global settings. Phase 1 has one: forwarding requests to EDMO's CRM. */
export function SettingsPage() {
  const { user } = useAuth();
  const settings = useSettings();
  return (
    <AppShell nav={staffNav(user)}>
      <PageHeader
        eyebrow="EDMO"
        title="Settings"
        description="Console-wide settings. Changes are audited."
      />
      {settings.isPending ? (
        <Card className="p-8">
          <Spinner label="Loading settings" />
        </Card>
      ) : settings.isError ? (
        <Card>
          <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
        </Card>
      ) : (
        <CrmCard
          key={settings.data.updatedAt ?? 'initial'}
          enabled={settings.data.requestsCrmWebhook.enabled}
          url={settings.data.requestsCrmWebhook.url}
        />
      )}
    </AppShell>
  );
}

function CrmCard({
  enabled: initialEnabled,
  url: initialUrl,
}: {
  enabled: boolean;
  url: string | null;
}) {
  const update = useUpdateSettings();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [url, setUrl] = useState(initialUrl ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaved(false);
    const parsed = settingsInputSchema.safeParse({
      requestsCrmWebhook: { enabled, url: url || null },
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    if (parsed.data.requestsCrmWebhook.enabled && !parsed.data.requestsCrmWebhook.url) {
      setErrors({ requestsCrmWebhook: 'Enter the webhook URL before enabling' });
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
    <Card className="max-w-2xl">
      <CardHeader
        title="Forward requests to CRM"
        description="When enabled, every new client request is POSTed to EDMO's CRM as a signed webhook (event request.created). Off until the CRM integration exists."
      />
      <CardBody className="pt-4">
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          {formError ? <Alert tone="error">{formError}</Alert> : null}
          {saved ? <Alert tone="success">Settings saved.</Alert> : null}
          <label className="flex items-center gap-2 type-body-md text-ink">
            <input
              type="checkbox"
              className="size-4 accent-[var(--color-brand)]"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Forward new requests to the CRM
          </label>
          <Field
            label="Webhook URL"
            htmlFor="crm-url"
            error={errors.requestsCrmWebhook}
            hint="Signed with X-EDMO-Signature (HMAC-SHA256 of the body)."
          >
            <Input
              id="crm-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://crm.example.com/hooks/edmo-requests"
              className="font-mono"
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={update.isPending}>
              Save settings
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
