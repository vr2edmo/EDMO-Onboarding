import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { INVOICE_STATUSES, type Invoice as InvoiceDto, type InvoiceStatus } from '@tce/shared';

/** An invoice EDMO issued, uploaded by EDMO staff as a PDF. The invoice is authoritative. */
export interface InvoiceFields {
  institutionId: Types.ObjectId;
  number: string;
  periodStart: Date;
  periodEnd: Date;
  amount: number;
  status: InvoiceStatus;
  file: { filename: string; sizeBytes: number; storageKey: string; uploadedAt: Date } | null;
  notes: string | null;
  createdBy: Types.ObjectId | null;
  createdByName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type InvoiceDoc = HydratedDocument<InvoiceFields>;

const invoiceSchema = new Schema<InvoiceFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    number: { type: String, required: true, trim: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    amount: { type: Number, required: true, min: 0 },
    status: { type: String, enum: INVOICE_STATUSES, required: true },
    file: {
      type: new Schema(
        {
          filename: { type: String, required: true },
          sizeBytes: { type: Number, required: true },
          storageKey: { type: String, required: true },
          uploadedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    notes: { type: String, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdByName: { type: String, default: null },
  },
  { timestamps: true, collection: 'invoices' },
);

invoiceSchema.index({ institutionId: 1, periodStart: -1 });
invoiceSchema.index({ institutionId: 1, number: 1 }, { unique: true });

export const Invoice = model<InvoiceFields>('Invoice', invoiceSchema);

const day = (d: Date) => d.toISOString().slice(0, 10);

export function toInvoiceDto(doc: InvoiceDoc): InvoiceDto {
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    number: doc.number,
    periodStart: day(doc.periodStart),
    periodEnd: day(doc.periodEnd),
    amount: doc.amount,
    status: doc.status,
    file: doc.file
      ? {
          filename: doc.file.filename,
          sizeBytes: doc.file.sizeBytes,
          uploadedAt: doc.file.uploadedAt.toISOString(),
        }
      : null,
    notes: doc.notes ?? null,
    createdBy:
      doc.createdBy && doc.createdByName
        ? { id: doc.createdBy.toString(), name: doc.createdByName }
        : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
