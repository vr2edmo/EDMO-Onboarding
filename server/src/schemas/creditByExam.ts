import { z } from 'zod';
import { EXAM_PROGRAMS } from '@tce/shared';
import { confidenceSchema, normalizeKeyPart } from './common.js';

export const extractedCreditByExamSchema = z.object({
  examProgram: z.enum(EXAM_PROGRAMS),
  examName: z.string().nullable(),
  minScore: z.number().nullable(),
  equivalentCourses: z.array(z.string()).nullable(),
  creditsAwarded: z.number().nullable(),
  genEdSatisfied: z.string().nullable(),
  expiration: z.string().nullable(),
  notes: z.string().nullable(),
  pageNumber: z.number().int(),
  quote: z.string(),
  fieldQuotes: z.object({
    minScore: z.string().nullable(),
    creditsAwarded: z.string().nullable(),
  }),
  confidence: z.object({
    overall: confidenceSchema,
    minScore: confidenceSchema,
    creditsAwarded: confidenceSchema,
  }),
});
export type ExtractedCreditByExam = z.infer<typeof extractedCreditByExamSchema>;

export const creditByExamExtractionSchema = z.object({
  rows: z.array(extractedCreditByExamSchema),
});

/** Dedupe key: exam program + exam name + minimum score. */
export function creditByExamKey(
  examProgram: string,
  examName: string,
  minScore: number | null,
): string {
  return `${examProgram} | ${normalizeKeyPart(examName)} | ${minScore ?? '-'}`;
}
