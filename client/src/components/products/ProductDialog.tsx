import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  DEPLOYMENT_MODES,
  DEPLOYMENT_MODE_LABELS,
  productInputSchema,
  type DeploymentMode,
  type Product,
} from '@tce/shared';
import { useCreateProduct, useUpdateProduct } from '../../api/products.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input, Textarea } from '../ui/Input.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

export function ProductDialog({
  product,
  open,
  onClose,
}: {
  product: Product | null;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={product ? `Edit ${product.name}` : 'Add a product'}
      description="Products are data: a new one here appears on every institution's Products screen as 'Not in contract'."
      width={640}
    >
      <ProductForm key={product?.id ?? 'new'} product={product} onClose={onClose} />
    </Dialog>
  );
}

function ProductForm({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const create = useCreateProduct();
  const update = useUpdateProduct();
  const [key, setKey] = useState(product?.key ?? '');
  const [name, setName] = useState(product?.name ?? '');
  const [shortDescription, setDesc] = useState(product?.shortDescription ?? '');
  const [billableUnit, setUnit] = useState(product?.billableUnit ?? 'transcript');
  const [modes, setModes] = useState<DeploymentMode[]>(
    product?.deploymentModes ?? ['crm_embedded', 'standalone'],
  );
  const [subFeatures, setSubFeatures] = useState(product?.subFeatures ?? []);
  const [webhookUrl, setWebhookUrl] = useState(product?.webhookUrl ?? '');
  const [active, setActive] = useState(product?.active ?? true);
  const [sortOrder, setSortOrder] = useState(String(product?.sortOrder ?? 100));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = productInputSchema.safeParse({
      key,
      name,
      shortDescription,
      billableUnit,
      deploymentModes: modes,
      subFeatures,
      webhookUrl: webhookUrl || null,
      active,
      sortOrder: Number(sortOrder),
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      if (product) await update.mutateAsync({ id: product.id, ...parsed.data });
      else await create.mutateAsync(parsed.data);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <div className="grid grid-cols-3 gap-4">
        <Field label="Name" htmlFor="p-name" error={errors.name} required className="col-span-2">
          <Input
            id="p-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            invalid={Boolean(errors.name)}
          />
        </Field>
        <Field label="Key" htmlFor="p-key" error={errors.key} hint="Used by the APIs" required>
          <Input
            id="p-key"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            invalid={Boolean(errors.key)}
            placeholder="tce"
            className="font-mono"
          />
        </Field>
      </div>
      <Field label="Short description" htmlFor="p-desc" error={errors.shortDescription}>
        <Textarea
          id="p-desc"
          value={shortDescription}
          onChange={(e) => setDesc(e.target.value)}
          className="min-h-14"
        />
      </Field>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Billable unit" htmlFor="p-unit" error={errors.billableUnit} required>
          <Input id="p-unit" value={billableUnit} onChange={(e) => setUnit(e.target.value)} />
        </Field>
        <Field label="Sort order" htmlFor="p-sort" error={errors.sortOrder}>
          <Input
            id="p-sort"
            type="number"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
          />
        </Field>
        <Field label="Status" htmlFor="p-active">
          <label className="flex h-9 items-center gap-2 type-body-md text-ink">
            <input
              id="p-active"
              type="checkbox"
              className="size-4 accent-[var(--color-brand)]"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
            />
            Offered
          </label>
        </Field>
      </div>
      <Field label="Deployment modes" htmlFor="p-modes" error={errors.deploymentModes} required>
        <div className="flex gap-4">
          {DEPLOYMENT_MODES.map((m) => (
            <label key={m} className="flex items-center gap-2 type-body-md text-ink">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-brand)]"
                checked={modes.includes(m)}
                onChange={(e) =>
                  setModes(e.target.checked ? [...modes, m] : modes.filter((x) => x !== m))
                }
              />
              {DEPLOYMENT_MODE_LABELS[m]}
            </label>
          ))}
        </div>
      </Field>
      <Field
        label="Entitlements webhook URL"
        htmlFor="p-webhook"
        error={errors.webhookUrl}
        hint="The console POSTs a signed event here when an institution's entitlement changes."
      >
        <Input
          id="p-webhook"
          value={webhookUrl}
          onChange={(e) => setWebhookUrl(e.target.value)}
          placeholder="https://product.example.com/webhooks/edmo"
          className="font-mono"
        />
      </Field>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <p className="type-body-md font-medium text-ink">Sub-features</p>
          <Button
            variant="ghost"
            size="sm"
            icon={<Plus />}
            onClick={() => setSubFeatures([...subFeatures, { key: '', name: '', description: '' }])}
          >
            Add
          </Button>
        </div>
        {errors.subFeatures ? (
          <p className="mb-2 type-body-sm text-error">{errors.subFeatures}</p>
        ) : null}
        {subFeatures.length === 0 ? (
          <p className="type-body-sm text-ink-tertiary">
            None. Sub-features are contracted per line and switched on or off like the product.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {subFeatures.map((f, i) => (
              <li key={i} className="grid grid-cols-12 items-center gap-2">
                <Input
                  className="col-span-3 font-mono"
                  value={f.key}
                  placeholder="key"
                  aria-label="Sub-feature key"
                  onChange={(e) =>
                    setSubFeatures(
                      subFeatures.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)),
                    )
                  }
                />
                <Input
                  className="col-span-3"
                  value={f.name}
                  placeholder="Name"
                  aria-label="Sub-feature name"
                  onChange={(e) =>
                    setSubFeatures(
                      subFeatures.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                    )
                  }
                />
                <Input
                  className="col-span-5"
                  value={f.description}
                  placeholder="Description"
                  aria-label="Sub-feature description"
                  onChange={(e) =>
                    setSubFeatures(
                      subFeatures.map((x, j) =>
                        j === i ? { ...x, description: e.target.value } : x,
                      ),
                    )
                  }
                />
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Trash2 />}
                  aria-label="Remove sub-feature"
                  onClick={() => setSubFeatures(subFeatures.filter((_, j) => j !== i))}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="-mx-6 -mb-5 flex items-center justify-end gap-2 border-t border-line px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending || update.isPending}>
          {product ? 'Save product' : 'Add product'}
        </Button>
      </div>
    </form>
  );
}
