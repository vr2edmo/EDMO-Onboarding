import { z } from 'zod';
import { POLICY_TYPES } from '@tce/shared';
import { confidenceSchema, normalizeKeyPart } from './common.js';

export const extractedTransferPolicySchema = z.object({
  policyType: z.enum(POLICY_TYPES),
  summary: z.string().nullable(),
  numericValue: z.number().nullable(),
  unit: z.string().nullable(),
  gradeValue: z.string().nullable(),
  appliesTo: z.string().nullable(),
  conditions: z.string().nullable(),
  exceptions: z.string().nullable(),
  pageNumber: z.number().int(),
  quote: z.string(),
  fieldQuotes: z.object({
    numericValue: z.string().nullable(),
    gradeValue: z.string().nullable(),
  }),
  confidence: z.object({
    overall: confidenceSchema,
    policyType: confidenceSchema,
    numericValue: confidenceSchema,
  }),
});
export type ExtractedTransferPolicy = z.infer<typeof extractedTransferPolicySchema>;

export const transferPolicyExtractionSchema = z.object({
  policies: z.array(extractedTransferPolicySchema),
});

/** Dedupe key: policy type + normalized "applies to". */
export function transferPolicyKey(policyType: string, appliesTo: string | null): string {
  return `${policyType} | ${normalizeKeyPart(appliesTo) || 'ALL'}`;
}
