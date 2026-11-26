import { z } from 'zod';
import { CONFIDENCES, COURSE_LEVELS, CREDIT_UNITS } from '@tce/shared';

/**
 * What the extraction model returns per course. Every content field is nullable: null means
 * "not stated on these pages". `courseCode` is derived deterministically, not asked for.
 */
const conf = z.enum(CONFIDENCES);

export const extractedCourseSchema = z.object({
  subjectCode: z.string().nullable(),
  courseNumber: z.string().nullable(),
  title: z.string().nullable(),
  creditsMin: z.number().nullable(),
  creditsMax: z.number().nullable(),
  creditUnit: z.enum(CREDIT_UNITS).nullable(),
  description: z.string().nullable(),
  prerequisites: z.string().nullable(),
  corequisites: z.string().nullable(),
  courseLevel: z.enum(COURSE_LEVELS).nullable(),
  genEdAttributes: z.array(z.string()).nullable(),
  crossListedWith: z.array(z.string()).nullable(),
  formerCodes: z.array(z.string()).nullable(),
  hasLab: z.boolean().nullable(),
  repeatable: z.boolean().nullable(),
  gradingBasis: z.string().nullable(),
  stateCommonNumber: z.string().nullable(),
  learningOutcomes: z.array(z.string()).nullable(),
  active: z.boolean().nullable(),
  pageNumber: z.number().int(),
  quote: z.string(),
  fieldQuotes: z.object({
    credits: z.string().nullable(),
    prerequisites: z.string().nullable(),
    corequisites: z.string().nullable(),
  }),
  confidence: z.object({
    overall: conf,
    credits: conf,
    prerequisites: conf,
  }),
});
export type ExtractedCourse = z.infer<typeof extractedCourseSchema>;

export const courseExtractionSchema = z.object({
  courses: z.array(extractedCourseSchema),
});
export type CourseExtraction = z.infer<typeof courseExtractionSchema>;

/** Record field names for the course bucket, in display order. */
export const COURSE_FIELDS = [
  'courseCode',
  'subjectCode',
  'courseNumber',
  'title',
  'creditsMin',
  'creditsMax',
  'creditUnit',
  'description',
  'prerequisites',
  'corequisites',
  'courseLevel',
  'genEdAttributes',
  'crossListedWith',
  'formerCodes',
  'hasLab',
  'repeatable',
  'gradingBasis',
  'stateCommonNumber',
  'learningOutcomes',
  'active',
] as const;
export type CourseField = (typeof COURSE_FIELDS)[number];

/** "engl-1301 " → "ENGL 1301": uppercase, punctuation stripped, one space between parts. */
export function normalizeCourseCode(subjectCode: string, courseNumber: string): string {
  const subject = subjectCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const number = courseNumber.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `${subject} ${number}`.trim();
}

/** The dedupe key for a course is its normalized code. */
export function courseKey(courseCode: string): string {
  return courseCode
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Letters then digits with an optional suffix: "ENGL 1301", "BIO 101L", "MATH 4999H". */
export const COURSE_CODE_PATTERN = /^[A-Z]{2,6} \d{2,5}[A-Z]{0,2}$/;
