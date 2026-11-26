import { z } from 'zod';
import { INVOICE_STATUSES, USAGE_BATCH_MAX } from '../constants.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Not a valid id');
const isoDate = z.iso.date('Use a date like 2026-07-01');

/**
 * One usage event from a product. No student data: `reference` is at most an opaque or
 * hashed id the product can correlate on. The idempotency key makes retries safe.
 */
export const usageEventSchema = z.object({
  idempotencyKey: z.string().trim().min(1).max(200),
  institutionId: objectId,
  quantity: z.number().int().positive().max(100_000),
  /** Defaults to the product's billable unit. */
  unit: z.string().trim().min(1).max(40).optional(),
  occurredAt: z.iso.datetime({ offset: true }),
  reference: z.string().trim().max(200).optional(),
});
export type UsageEventInput = z.infer<typeof usageEventSchema>;

export const usageBatchSchema = z.object({
  events: z.array(usageEventSchema).min(1).max(USAGE_BATCH_MAX),
});
export type UsageBatchInput = z.infer<typeof usageBatchSchema>;

export const invoiceInputSchema = z
  .object({
    number: z.string().trim().min(1, 'Enter the invoice number').max(60),
    periodStart: isoDate,
    periodEnd: isoDate,
    amount: z.number().min(0, 'Amount cannot be negative'),
    status: z.enum(INVOICE_STATUSES).default('issued'),
    notes: z.string().trim().max(1000).nullable().default(null),
  })
  .refine((i) => i.periodEnd >= i.periodStart, {
    message: 'The period must end on or after it starts',
    path: ['periodEnd'],
  });
export type InvoiceInput = z.infer<typeof invoiceInputSchema>;

export const invoiceUpdateSchema = z
  .object({
    status: z.enum(INVOICE_STATUSES),
    notes: z.string().trim().max(1000).nullable(),
  })
  .partial();
export type InvoiceUpdateInput = z.infer<typeof invoiceUpdateSchema>;
