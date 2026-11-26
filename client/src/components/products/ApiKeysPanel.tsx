import { useState, type FormEvent } from 'react';
import { Copy, KeyRound, Plus } from 'lucide-react';
import type { Product } from '@tce/shared';
import {
  useApiKeys,
  useCreateApiKey,
  useRevokeApiKey,
  useWebhookDeliveries,
} from '../../api/products.ts';
import { errorMessage } from '../../api/client.ts';
import { Button } from '../ui/Button.tsx';
import { Badge } from '../ui/Badge.tsx';
import { Input } from '../ui/Input.tsx';
import { Alert } from '../ui/Alert.tsx';
import { Spinner } from '../ui/Spinner.tsx';
import { Table, Td, Th, Tr } from '../ui/Table.tsx';
import { formatDate, formatRelativeTime } from '../../lib/format.ts';

/** A product's API keys (secret shown once) and its recent webhook deliveries. */
export function ApiKeysPanel({ product }: { product: Product }) {
  const keys = useApiKeys(product.id);
  const create = useCreateApiKey(product.id);
  const revoke = useRevokeApiKey(product.id);
  const deliveries = useWebhookDeliveries(product.id);
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await create.mutateAsync(name.trim() || 'Production');
      setSecret(created.secret);
      setName('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <section>
        <h3 className="mb-2 flex items-center gap-2 type-h5 text-ink">
          <KeyRound className="size-4 text-ink-tertiary" aria-hidden /> API keys
        </h3>
        <p className="mb-3 type-body-sm text-ink-secondary">
          The product sends its key as <code className="font-mono">Authorization: Bearer …</code> to
          the entitlements API. Keys are stored hashed; a secret is shown once, here.
        </p>
        {error ? (
          <Alert tone="error" className="mb-3">
            {error}
          </Alert>
        ) : null}
        {secret ? (
          <Alert
            tone="success"
            title="Copy this key now; it will not be shown again."
            className="mb-3"
          >
            <span className="flex items-center gap-2">
              <code className="break-all font-mono type-body-sm">{secret}</code>
              <Button
                size="sm"
                variant="secondary"
                icon={<Copy />}
                onClick={() => {
                  void navigator.clipboard?.writeText(secret).then(() => setCopied(true));
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </span>
          </Alert>
        ) : null}
        <form onSubmit={onCreate} className="mb-3 flex items-center gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Key name, e.g. Production"
            className="h-8 w-64"
            aria-label="Key name"
          />
          <Button type="submit" size="sm" icon={<Plus />} loading={create.isPending}>
            Create key
          </Button>
        </form>
        {keys.isPending ? (
          <Spinner label="Loading keys" />
        ) : keys.isError ? (
          <Alert tone="error">{errorMessage(keys.error)}</Alert>
        ) : keys.data.length === 0 ? (
          <p className="type-body-sm text-ink-tertiary">No keys yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Prefix</Th>
                <Th>Created</Th>
                <Th>Last used</Th>
                <Th>Status</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {keys.data.map((k) => (
                <Tr key={k.id}>
                  <Td className="font-medium text-ink">{k.name}</Td>
                  <Td className="font-mono text-ink-secondary">{k.prefix}…</Td>
                  <Td className="text-ink-tertiary">
                    {formatDate(k.createdAt)}
                    {k.createdBy ? ` · ${k.createdBy.name}` : ''}
                  </Td>
                  <Td className="text-ink-tertiary">
                    {k.lastUsedAt ? formatRelativeTime(k.lastUsedAt) : 'Never'}
                  </Td>
                  <Td>
                    {k.revokedAt ? (
                      <Badge tone="neutral">Revoked</Badge>
                    ) : (
                      <Badge tone="success" dot>
                        Active
                      </Badge>
                    )}
                  </Td>
                  <Td className="text-right">
                    {!k.revokedAt ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={revoke.isPending}
                        onClick={() =>
                          void revoke.mutateAsync(k.id).catch((err) => setError(errorMessage(err)))
                        }
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>
      <section>
        <h3 className="mb-1 type-h5 text-ink">Recent webhook deliveries</h3>
        <p className="mb-3 type-body-sm text-ink-secondary">
          {product.webhookUrl ? (
            <>
              Entitlement changes are POSTed to{' '}
              <code className="font-mono">{product.webhookUrl}</code>.
            </>
          ) : (
            'No webhook URL set; the product only learns of changes by polling the entitlements API.'
          )}
        </p>
        {deliveries.isPending ? (
          <Spinner label="Loading deliveries" />
        ) : deliveries.isError ? (
          <Alert tone="error">{errorMessage(deliveries.error)}</Alert>
        ) : deliveries.data.length === 0 ? (
          <p className="type-body-sm text-ink-tertiary">Nothing delivered yet.</p>
        ) : (
          <ul className="divide-y divide-line-subtle rounded-md border border-line">
            {deliveries.data.map((d) => (
              <li
                key={d.id}
                className="flex items-center justify-between gap-3 px-3 py-2 type-body-sm"
              >
                <span className="text-ink-secondary">
                  {formatRelativeTime(d.attemptedAt)} · {d.event}
                  {d.error ? <span className="text-error"> · {d.error}</span> : null}
                </span>
                <Badge
                  tone={
                    d.status === 'delivered'
                      ? 'success'
                      : d.status === 'failed'
                        ? 'error'
                        : 'neutral'
                  }
                >
                  {d.status}
                  {d.responseStatus ? ` (${d.responseStatus})` : ''}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
