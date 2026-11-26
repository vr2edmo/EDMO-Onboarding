import { useState } from 'react';
import { Package, Pencil, Plus } from 'lucide-react';
import { DEPLOYMENT_MODE_LABELS, type Product } from '@tce/shared';
import { useProducts } from '../api/products.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { useCan } from '../auth/permissions.ts';
import { AppShell } from '../components/layout/AppShell.tsx';
import { staffNav } from '../components/layout/staffNav.ts';
import { PageHeader } from '../components/ui/PageHeader.tsx';
import { Card, CardBody, CardHeader } from '../components/ui/Card.tsx';
import { Button } from '../components/ui/Button.tsx';
import { Badge } from '../components/ui/Badge.tsx';
import { Spinner } from '../components/ui/Spinner.tsx';
import { EmptyState, ErrorState } from '../components/ui/States.tsx';
import { ProductDialog } from '../components/products/ProductDialog.tsx';
import { ApiKeysPanel } from '../components/products/ApiKeysPanel.tsx';
import { cn } from '../lib/cn.ts';

/** Super Admin: the product catalog, each product's API keys and webhook deliveries. */
export function ProductCatalogPage() {
  const { user } = useAuth();
  const can = useCan();
  const products = useProducts(true);
  const [editing, setEditing] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = products.data?.find((p) => p.id === selectedId) ?? products.data?.[0] ?? null;

  return (
    <AppShell nav={staffNav(user)}>
      <PageHeader
        eyebrow="EDMO"
        title="Product catalog"
        description="What EDMO sells. Each product's subscriptions, requests and contract lines refer to these entries."
        actions={
          <Button icon={<Plus />} onClick={() => setCreating(true)}>
            Add product
          </Button>
        }
      />
      {products.isPending ? (
        <Card className="p-8">
          <Spinner label="Loading products" />
        </Card>
      ) : products.isError ? (
        <Card>
          <ErrorState error={products.error} onRetry={() => void products.refetch()} />
        </Card>
      ) : products.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Package aria-hidden />}
            title="No products"
            description="Run npm run seed, or add one."
          />
        </Card>
      ) : (
        <div className="grid grid-cols-12 gap-6">
          <Card className="col-span-5 overflow-hidden">
            <ul className="divide-y divide-line-subtle">
              {products.data.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={cn(
                      'flex w-full items-start justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-page',
                      selected?.id === p.id ? 'bg-brand-soft/40' : '',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block type-body-md font-medium text-ink">{p.name}</span>
                      <span className="block type-body-sm text-ink-tertiary">
                        <code className="font-mono">{p.key}</code> · billed per {p.billableUnit} ·{' '}
                        {p.deploymentModes.map((m) => DEPLOYMENT_MODE_LABELS[m]).join(', ')}
                      </span>
                    </span>
                    {!p.active ? <Badge tone="neutral">Not offered</Badge> : null}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected ? (
            <Card className="col-span-7">
              <CardHeader
                title={selected.name}
                description={selected.shortDescription || 'No description'}
                actions={
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Pencil />}
                    onClick={() => setEditing(selected)}
                  >
                    Edit
                  </Button>
                }
              />
              <CardBody className="flex flex-col gap-5 pt-4">
                {selected.subFeatures.length > 0 ? (
                  <div>
                    <p className="mb-1 type-caption text-ink-secondary">Sub-features</p>
                    <ul className="type-body-sm text-ink">
                      {selected.subFeatures.map((f) => (
                        <li key={f.key}>
                          <span className="font-medium">{f.name}</span>{' '}
                          <code className="font-mono text-ink-tertiary">{f.key}</code>
                          {f.description ? (
                            <span className="text-ink-secondary"> · {f.description}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {can('apiKeys.manage') ? (
                  <ApiKeysPanel key={selected.id} product={selected} />
                ) : null}
              </CardBody>
            </Card>
          ) : null}
        </div>
      )}
      <ProductDialog product={null} open={creating} onClose={() => setCreating(false)} />
      <ProductDialog product={editing} open={editing !== null} onClose={() => setEditing(null)} />
    </AppShell>
  );
}
