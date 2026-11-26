import { useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { contractInputSchema, type Contract, type ContractInput, type Product } from '@tce/shared';
import { useProducts } from '../../api/products.ts';
import { useAmendContract, useCreateContract } from '../../api/contracts.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input, Select, Textarea } from '../ui/Input.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

interface LineDraft {
  productId: string;
  contractedVolume: string;
  ratePerUnit: string;
  overageRate: string;
  startDate: string;
  endDate: string;
  subFeatures: string[];
  notes: string;
}

export interface ContractDialogProps {
  institutionId: string;
  /** The current version to amend, or null to enter a new SOW. */
  amending: Contract | null;
  open: boolean;
  onClose: () => void;
}

/** Enter a SOW or amend the current version: dates, notes and one line per product. */
export function ContractDialog({ institutionId, amending, open, onClose }: ContractDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        amending
          ? `Amend ${amending.sowReference} (v${amending.version} → v${amending.version + 1})`
          : 'Enter a contract'
      }
      description={
        amending
          ? 'The amendment becomes the current version; the previous one is kept. Products added here are enabled; products removed are ended.'
          : 'One contract per SOW. Products on a line can be turned on by the Client Admin; everything else becomes a request.'
      }
      width={760}
    >
      <ContractForm
        key={amending?.id ?? 'new'}
        institutionId={institutionId}
        amending={amending}
        onClose={onClose}
      />
    </Dialog>
  );
}

function fromContract(c: Contract): LineDraft[] {
  return c.lines.map((l) => ({
    productId: l.productId,
    contractedVolume: String(l.contractedVolume),
    ratePerUnit: String(l.ratePerUnit),
    overageRate: l.overageRate === l.ratePerUnit ? '' : String(l.overageRate),
    startDate: l.startDate === c.startDate ? '' : l.startDate,
    endDate: l.endDate === c.endDate ? '' : l.endDate,
    subFeatures: l.subFeatures,
    notes: l.notes ?? '',
  }));
}

function ContractForm({ institutionId, amending, onClose }: Omit<ContractDialogProps, 'open'>) {
  const products = useProducts();
  const create = useCreateContract(institutionId);
  const amend = useAmendContract(institutionId);
  const [sowReference, setSow] = useState(amending?.sowReference ?? '');
  const [startDate, setStart] = useState(amending?.startDate ?? '');
  const [endDate, setEnd] = useState(amending?.endDate ?? '');
  const [notes, setNotes] = useState(amending?.notes ?? '');
  const [amendmentNote, setAmendmentNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(amending ? fromContract(amending) : []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const pending = create.isPending || amend.isPending;
  const productById = new Map((products.data ?? []).map((p) => [p.id, p]));
  const unused = (products.data ?? []).filter((p) => !lines.some((l) => l.productId === p.id));

  function patch(i: number, next: Partial<LineDraft>) {
    setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...next } : l)));
  }

  function addLine(product: Product) {
    setLines((prev) => [
      ...prev,
      {
        productId: product.id,
        contractedVolume: '',
        ratePerUnit: '',
        overageRate: '',
        startDate: '',
        endDate: '',
        subFeatures: product.subFeatures.map((f) => f.key),
        notes: '',
      },
    ]);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
    const input = {
      sowReference,
      startDate,
      endDate,
      notes: notes || null,
      amendmentNote: amendmentNote || null,
      lines: lines.map((l) => ({
        productId: l.productId,
        contractedVolume: num(l.contractedVolume),
        ratePerUnit: num(l.ratePerUnit),
        overageRate: l.overageRate.trim() === '' ? null : num(l.overageRate),
        startDate: l.startDate || null,
        endDate: l.endDate || null,
        subFeatures: l.subFeatures,
        notes: l.notes || null,
      })),
    };
    const parsed = contractInputSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      const data: ContractInput = parsed.data;
      if (amending) await amend.mutateAsync({ contractId: amending.id, ...data });
      else await create.mutateAsync(data);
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
        <Field label="SOW reference" htmlFor="c-sow" error={errors.sowReference} required>
          <Input
            id="c-sow"
            value={sowReference}
            disabled={Boolean(amending)}
            onChange={(e) => setSow(e.target.value)}
            invalid={Boolean(errors.sowReference)}
            placeholder="SOW-2026-014"
          />
        </Field>
        <Field label="Start date" htmlFor="c-start" error={errors.startDate} required>
          <Input
            id="c-start"
            type="date"
            value={startDate}
            onChange={(e) => setStart(e.target.value)}
            invalid={Boolean(errors.startDate)}
          />
        </Field>
        <Field label="End date" htmlFor="c-end" error={errors.endDate} required>
          <Input
            id="c-end"
            type="date"
            value={endDate}
            onChange={(e) => setEnd(e.target.value)}
            invalid={Boolean(errors.endDate)}
          />
        </Field>
      </div>
      <Field label="Notes" htmlFor="c-notes" error={errors.notes}>
        <Textarea
          id="c-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="min-h-14"
        />
      </Field>
      {amending ? (
        <Field
          label="What this amendment changes"
          htmlFor="c-amend"
          error={errors.amendmentNote}
          hint="Shown in the version history and the audit log."
        >
          <Input
            id="c-amend"
            value={amendmentNote}
            onChange={(e) => setAmendmentNote(e.target.value)}
            placeholder="e.g. Adds ID Verification, 500 checks"
          />
        </Field>
      ) : null}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <p className="type-body-md font-medium text-ink">Lines</p>
          {unused.length > 0 ? (
            <Select
              value=""
              onChange={(e) => {
                const p = productById.get(e.target.value);
                if (p) addLine(p);
              }}
              className="h-8 w-56"
              aria-label="Add a product line"
            >
              <option value="">Add a product…</option>
              {unused.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          ) : null}
        </div>
        {errors.lines ? <p className="mb-2 type-body-sm text-error">{errors.lines}</p> : null}
        {lines.length === 0 ? (
          <p className="rounded-md border border-dashed border-line px-4 py-6 text-center type-body-sm text-ink-tertiary">
            No lines yet. A contract with no lines leaves every product as "not in contract".
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {lines.map((l, i) => {
              const product = productById.get(l.productId);
              if (!product) return null;
              return (
                <li key={l.productId} className="rounded-md border border-line p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="type-body-md font-semibold text-ink">{product.name}</p>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Trash2 />}
                      aria-label={`Remove ${product.name}`}
                      onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}
                    />
                  </div>
                  <div className="grid grid-cols-5 gap-3">
                    <Field
                      label={`Volume (${product.billableUnit}s)`}
                      htmlFor={`l-${i}-vol`}
                      required
                    >
                      <Input
                        id={`l-${i}-vol`}
                        type="number"
                        min={0}
                        value={l.contractedVolume}
                        onChange={(e) => patch(i, { contractedVolume: e.target.value })}
                      />
                    </Field>
                    <Field label="Rate per unit ($)" htmlFor={`l-${i}-rate`} required>
                      <Input
                        id={`l-${i}-rate`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={l.ratePerUnit}
                        onChange={(e) => patch(i, { ratePerUnit: e.target.value })}
                      />
                    </Field>
                    <Field
                      label="Overage rate ($)"
                      htmlFor={`l-${i}-over`}
                      hint="Default: the rate"
                    >
                      <Input
                        id={`l-${i}-over`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={l.overageRate}
                        onChange={(e) => patch(i, { overageRate: e.target.value })}
                      />
                    </Field>
                    <Field label="Line start" htmlFor={`l-${i}-start`} hint="Default: contract">
                      <Input
                        id={`l-${i}-start`}
                        type="date"
                        value={l.startDate}
                        onChange={(e) => patch(i, { startDate: e.target.value })}
                      />
                    </Field>
                    <Field label="Line end" htmlFor={`l-${i}-end`} hint="Default: contract">
                      <Input
                        id={`l-${i}-end`}
                        type="date"
                        value={l.endDate}
                        onChange={(e) => patch(i, { endDate: e.target.value })}
                      />
                    </Field>
                  </div>
                  {product.subFeatures.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-4">
                      {product.subFeatures.map((f) => (
                        <label
                          key={f.key}
                          className="flex items-center gap-2 type-body-sm text-ink"
                        >
                          <input
                            type="checkbox"
                            className="size-4 accent-[var(--color-brand)]"
                            checked={l.subFeatures.includes(f.key)}
                            onChange={(e) =>
                              patch(i, {
                                subFeatures: e.target.checked
                                  ? [...l.subFeatures, f.key]
                                  : l.subFeatures.filter((k) => k !== f.key),
                              })
                            }
                          />
                          {f.name}
                        </label>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="-mx-6 -mb-5 flex items-center justify-end gap-2 border-t border-line px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {amending ? 'Save amendment' : 'Enter contract'}
        </Button>
      </div>
    </form>
  );
}
