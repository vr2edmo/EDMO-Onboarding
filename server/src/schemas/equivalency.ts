import { z } from 'zod';
import { AGREEMENT_TYPES } from '@tce/shared';
import { confidenceSchema, normalizeCode, normalizeKeyPart } from './common.js';

export const extractedEquivalencySchema = z.object({
  sendingInstitution: z.string().nullable(),
  sendingCourseCode: z.string().nullable(),
  sendingCourseTitle: z.string().nullable(),
  sendingCredits: z.number().nullable(),
  receivingCourseCodes: z.array(z.string()),
  receivingCredits: z.number().nullable(),
  minGrade: z.string().nullable(),
  effectiveTerm: z.string().nullable(),
  endTerm: z.string().nullable(),
  agreementType: z.enum(AGREEMENT_TYPES).nullable(),
  notes: z.string().nullable(),
  pageNumber: z.number().int(),
  quote: z.string(),
  fieldQuotes: z.object({
    sendingCredits: z.string().nullable(),
    receivingCredits: z.string().nullable(),
    minGrade: z.string().nullable(),
  }),
  confidence: z.object({
    overall: confidenceSchema,
    receivingCourseCodes: confidenceSchema,
  }),
});
export type ExtractedEquivalency = z.infer<typeof extractedEquivalencySchema>;

export const equivalencyExtractionSchema = z.object({
  equivalencies: z.array(extractedEquivalencySchema),
});

/** Dedupe key: sending institution + sending course code. */
export function equivalencyKey(
  sendingInstitution: string | null,
  sendingCourseCode: string,
): string {
  return `${normalizeKeyPart(sendingInstitution) || 'UNKNOWN'} | ${normalizeCode(sendingCourseCode)}`;
}
