import { useState, type FormEvent } from 'react';
import {
  REQUEST_TYPES,
  REQUEST_TYPE_LABELS,
  createRequestSchema,
  type Product,
  type RequestType,
} from '@tce/shared';
import { useProducts } from '../../api/products.ts';
import { useCreateRequest } from '../../api/requests.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input, Select, Textarea } from '../ui/Input.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

export interface RequestDialogProps {
  institutionId: string;
  open: boolean;
  onClose: () => void;
  /** Pre-fills the form, e.g. "Request" on a product card or "Something's wrong" on the contract. */
  preset?: { type: RequestType; productId?: string; subFeatureKey?: string; notes?: string };
  onCreated?: () => void;
}

/** The request form: a product outside the contract, more volume, a sub-feature, or anything. */
export function RequestDialog({
  institutionId,
  open,
  onClose,
  preset,
  onCreated,
}: RequestDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Request from EDMO"
      description="Anything outside your contract is a request. EDMO replies here and in your requests list; nothing changes until the contract is amended."
    >
      <RequestForm
        key={`${preset?.type ?? 'x'}-${preset?.productId ?? ''}-${preset?.subFeatureKey ?? ''}`}
        institutionId={institutionId}
        preset={preset}
        onClose={onClose}
        onCreated={onCreated}
      />
    </Dialog>
  );
}

function RequestForm({
  institutionId,
  preset,
  onClose,
  onCreated,
}: Omit<RequestDialogProps, 'open'>) {
  const products = useProducts();
  const create = useCreateRequest(institutionId);
  const [type, setType] = useState<RequestType>(preset?.type ?? 'new_product');
  const [productId, setProductId] = useState(preset?.productId ?? '');
  const [subFeatureKey, setSubFeatureKey] = useState(preset?.subFeatureKey ?? '');
  const [quantity, setQuantity] = useState('');
  const [notes, setNotes] = useState(preset?.notes ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const product: Product | undefined = products.data?.find((p) => p.id === productId);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = createRequestSchema.safeParse({
      type,
      productId: productId || null,
      subFeatureKey: type === 'sub_feature' ? subFeatureKey || null : null,
      quantity: type === 'more_volume' && quantity ? Number(quantity) : null,
      notes,
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      await create.mutateAsync(parsed.data);
      onCreated?.();
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <Field label="What do you need?" htmlFor="req-type" required>
        <Select id="req-type" value={type} onChange={(e) => setType(e.target.value as RequestType)}>
          {REQUEST_TYPES.map((t) => (
            <option key={t} value={t}>
              {REQUEST_TYPE_LABELS[t]}
            </option>
          ))}
        </Select>
      </Field>
      {type !== 'other' ? (
        <Field label="Product" htmlFor="req-product" error={errors.productId} required>
          <Select
            id="req-product"
            value={productId}
            invalid={Boolean(errors.productId)}
            onChange={(e) => {
              setProductId(e.target.value);
              setSubFeatureKey('');
            }}
          >
            <option value="">Choose a product</option>
            {(products.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {type === 'sub_feature' ? (
        <Field label="Sub-feature" htmlFor="req-feature" error={errors.subFeatureKey} required>
          <Select
            id="req-feature"
            value={subFeatureKey}
            invalid={Boolean(errors.subFeatureKey)}
            disabled={!product}
            onChange={(e) => setSubFeatureKey(e.target.value)}
          >
            <option value="">
              {product?.subFeatures.length
                ? 'Choose a sub-feature'
                : 'This product has no sub-features'}
            </option>
            {(product?.subFeatures ?? []).map((f) => (
              <option key={f.key} value={f.key}>
                {f.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {type === 'more_volume' ? (
        <Field
          label={`Additional ${product?.billableUnit ?? 'unit'}s`}
          htmlFor="req-quantity"
          error={errors.quantity}
          hint="How many more you expect to need this term."
        >
          <Input
            id="req-quantity"
            type="number"
            min={1}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            invalid={Boolean(errors.quantity)}
          />
        </Field>
      ) : null}
      <Field label="Notes" htmlFor="req-notes" error={errors.notes} required={type === 'other'}>
        <Textarea
          id="req-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          invalid={Boolean(errors.notes)}
          placeholder="When you need it, expected volumes, anything EDMO should know."
        />
      </Field>
      <div className="-mx-6 -mb-5 flex items-center justify-end gap-2 border-t border-line px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending}>
          Send request
        </Button>
      </div>
    </form>
  );
}
