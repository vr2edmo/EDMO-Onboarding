import { useRef, useState, type FormEvent } from 'react';
import {
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
  invoiceInputSchema,
  type InvoiceStatus,
} from '@tce/shared';
import { useCreateInvoice } from '../../api/usage.ts';
import { ApiError, errorMessage } from '../../api/client.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { Input, Select, Textarea } from '../ui/Input.tsx';
import { Button } from '../ui/Button.tsx';
import { Alert } from '../ui/Alert.tsx';
import { zodFieldErrors } from '../../lib/forms.ts';

export function InvoiceDialog({
  institutionId,
  open,
  onClose,
}: {
  institutionId: string;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Upload an invoice"
      description="The invoice is authoritative; the estimate on the Billing screen is only a guide."
      width={560}
    >
      <InvoiceForm institutionId={institutionId} onClose={onClose} />
    </Dialog>
  );
}

function InvoiceForm({ institutionId, onClose }: { institutionId: string; onClose: () => void }) {
  const create = useCreateInvoice(institutionId);
  const [number, setNumber] = useState('');
  const [periodStart, setStart] = useState('');
  const [periodEnd, setEnd] = useState('');
  const [amount, setAmount] = useState('');
  const [status, setStatus] = useState<InvoiceStatus>('issued');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = invoiceInputSchema.safeParse({
      number,
      periodStart,
      periodEnd,
      amount: amount === '' ? NaN : Number(amount),
      status,
      notes: notes || null,
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    try {
      await create.mutateAsync({ ...parsed.data, file });
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(err.fieldErrors);
      setFormError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {formError ? <Alert tone="error">{formError}</Alert> : null}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Invoice number" htmlFor="inv-number" error={errors.number} required>
          <Input
            id="inv-number"
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            invalid={Boolean(errors.number)}
            placeholder="INV-2026-014"
          />
        </Field>
        <Field label="Amount ($)" htmlFor="inv-amount" error={errors.amount} required>
          <Input
            id="inv-amount"
            type="number"
            min={0}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            invalid={Boolean(errors.amount)}
          />
        </Field>
        <Field label="Period start" htmlFor="inv-start" error={errors.periodStart} required>
          <Input
            id="inv-start"
            type="date"
            value={periodStart}
            onChange={(e) => setStart(e.target.value)}
            invalid={Boolean(errors.periodStart)}
          />
        </Field>
        <Field label="Period end" htmlFor="inv-end" error={errors.periodEnd} required>
          <Input
            id="inv-end"
            type="date"
            value={periodEnd}
            onChange={(e) => setEnd(e.target.value)}
            invalid={Boolean(errors.periodEnd)}
          />
        </Field>
        <Field label="Status" htmlFor="inv-status">
          <Select
            id="inv-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as InvoiceStatus)}
          >
            {INVOICE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {INVOICE_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="PDF"
          htmlFor="inv-file"
          hint={file ? file.name : 'Optional; the client can download it.'}
        >
          <Button
            id="inv-file"
            variant="secondary"
            onClick={() => picker.current?.click()}
            className="w-full"
          >
            {file ? 'Change file' : 'Choose PDF'}
          </Button>
          <input
            ref={picker}
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            aria-label="Choose the invoice PDF"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
      </div>
      <Field label="Notes" htmlFor="inv-notes" error={errors.notes}>
        <Textarea
          id="inv-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="min-h-14"
        />
      </Field>
      <div className="-mx-6 -mb-5 flex items-center justify-end gap-2 border-t border-line px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending}>
          Upload invoice
        </Button>
      </div>
    </form>
  );
}
