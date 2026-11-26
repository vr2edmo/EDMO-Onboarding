import { z } from 'zod';
import { AWARD_LEVELS, REQUIREMENT_GROUP_TYPES } from '@tce/shared';
import { confidenceSchema, normalizeKeyPart } from './common.js';

export const requirementGroupSchema = z.object({
  name: z.string().nullable(),
  type: z.enum(REQUIREMENT_GROUP_TYPES),
  /** Courses or credits to choose for the choose types; the credit total for a credit bucket. */
  n: z.number().nullable(),
  courses: z.array(z.string()),
  minGrade: z.string().nullable(),
  notes: z.string().nullable(),
});
export type RequirementGroup = z.infer<typeof requirementGroupSchema>;

export const extractedProgramSchema = z.object({
  name: z.string().nullable(),
  degreeType: z.string().nullable(),
  awardLevel: z.enum(AWARD_LEVELS).nullable(),
  /** Set when these requirements are for one named concentration of the program. */
  concentration: z.string().nullable(),
  college: z.string().nullable(),
  department: z.string().nullable(),
  concentrations: z.array(z.string()).nullable(),
  totalCredits: z.number().nullable(),
  minGPA: z.number().nullable(),
  programResidencyCredits: z.number().nullable(),
  upperDivisionCreditsMin: z.number().nullable(),
  genEdFramework: z.string().nullable(),
  electiveCredits: z.number().nullable(),
  requirementGroups: z.array(requirementGroupSchema),
  notes: z.string().nullable(),
  programUrl: z.string().nullable(),
  pageNumber: z.number().int(),
  quote: z.string(),
  fieldQuotes: z.object({
    totalCredits: z.string().nullable(),
    minGPA: z.string().nullable(),
    programResidencyCredits: z.string().nullable(),
    upperDivisionCreditsMin: z.string().nullable(),
  }),
  confidence: z.object({
    overall: confidenceSchema,
    totalCredits: confidenceSchema,
    requirementGroups: confidenceSchema,
  }),
});
export type ExtractedProgram = z.infer<typeof extractedProgramSchema>;

export const programExtractionSchema = z.object({ programs: z.array(extractedProgramSchema) });

/** Dedupe key: normalized name + degree type + concentration. */
export function programKey(
  name: string,
  degreeType: string | null,
  concentration: string | null,
): string {
  const parts = [
    normalizeKeyPart(name),
    normalizeKeyPart(degreeType),
    normalizeKeyPart(concentration),
  ];
  return parts.filter(Boolean).join(' | ');
}
