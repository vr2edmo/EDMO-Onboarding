import { Types } from 'mongoose';
import type { InvoiceInput, InvoiceUpdateInput } from '@tce/shared';
import { Invoice, toInvoiceDto, type InvoiceDoc } from '../models/Invoice.js';
import { conflict, notFound } from '../lib/httpError.js';
import { storage } from '../storage/StorageService.js';
import { diffFields, logAudit, type Actor } from './audit.js';
import { notifyClientAdmins } from './notifications.js';

const parseDay = (s: string) => new Date(`${s}T00:00:00.000Z`);

export async function listInvoices(institutionId: string): Promise<InvoiceDoc[]> {
  return Invoice.find({ institutionId }).sort({ periodStart: -1, createdAt: -1 });
}

export async function loadInvoice(institutionId: string, invoiceId: string): Promise<InvoiceDoc> {
  const doc = await Invoice.findOne({ _id: invoiceId, institutionId });
  if (!doc) throw notFound('Invoice not found');
  return doc;
}

export function invoiceStorageKey(institutionId: string, invoiceId: string): string {
  return `institutions/${institutionId}/invoices/${invoiceId}.pdf`;
}

export async function createInvoice(
  institutionId: string,
  input: InvoiceInput,
  file: { path: string; filename: string; sizeBytes: number } | null,
  actor: Actor,
): Promise<InvoiceDoc> {
  if (await Invoice.exists({ institutionId, number: input.number })) {
    throw conflict(`Invoice ${input.number} already exists for this institution`);
  }
  const doc = new Invoice({
    institutionId: new Types.ObjectId(institutionId),
    number: input.number,
    periodStart: parseDay(input.periodStart),
    periodEnd: parseDay(input.periodEnd),
    amount: input.amount,
    status: input.status,
    notes: input.notes,
    createdBy: new Types.ObjectId(actor.id),
    createdByName: actor.name,
  });
  if (file) {
    const key = invoiceStorageKey(institutionId, doc._id.toString());
    await storage.importFile(key, file.path);
    doc.file = {
      filename: file.filename,
      sizeBytes: file.sizeBytes,
      storageKey: key,
      uploadedAt: new Date(),
    };
  }
  await doc.save();
  await logAudit(actor, {
    institutionId,
    action: 'invoice_create',
    target: { type: 'invoice', id: doc._id, label: doc.number },
    after: {
      number: doc.number,
      amount: doc.amount,
      status: doc.status,
      period: `${input.periodStart} – ${input.periodEnd}`,
    },
  });
  await notifyClientAdmins(institutionId, {
    kind: 'invoice_create',
    title: `Invoice ${doc.number} is available`,
    body: `$${doc.amount.toFixed(2)} for ${input.periodStart} – ${input.periodEnd}.`,
    href: `/w/${institutionId}/billing`,
  });
  return doc;
}

export async function updateInvoice(
  doc: InvoiceDoc,
  input: InvoiceUpdateInput,
  actor: Actor,
): Promise<InvoiceDoc> {
  const before = { status: doc.status, notes: doc.notes ?? null };
  if (input.status !== undefined) doc.status = input.status;
  if (input.notes !== undefined) doc.notes = input.notes;
  const diff = diffFields(before, { status: doc.status, notes: doc.notes ?? null });
  if (!diff) return doc;
  await doc.save();
  await logAudit(actor, {
    institutionId: doc.institutionId,
    action: 'invoice_update',
    target: { type: 'invoice', id: doc._id, label: doc.number },
    before: diff.before,
    after: diff.after,
  });
  return doc;
}

export { toInvoiceDto };
