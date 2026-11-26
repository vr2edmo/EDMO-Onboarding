import { z, type ZodType } from 'zod';
import { BUCKET_FIELDS, type Bucket } from '@tce/shared';
import { badRequest } from '../lib/httpError.js';
import { courseKey, extractedCourseSchema, normalizeCourseCode } from './course.js';
import { extractedProgramSchema, programKey } from './program.js';
import { extractedTransferPolicySchema, transferPolicyKey } from './transferPolicy.js';
import { creditByExamKey, extractedCreditByExamSchema } from './creditByExam.js';
import { equivalencyKey, extractedEquivalencySchema } from './equivalency.js';

/**
 * The value schema of every record field, taken from the extraction schemas so an edit is
 * held to the same shape the model is. `courseCode` is derived during extraction, so it has
 * its own entry.
 */
const SHAPES: Record<Bucket, Record<string, ZodType>> = {
  course: { courseCode: z.string().min(1), ...extractedCourseSchema.shape },
  program: extractedProgramSchema.shape,
  transfer_policy: extractedTransferPolicySchema.shape,
  credit_by_exam: extractedCreditByExamSchema.shape,
  equivalency: extractedEquivalencySchema.shape,
};

/** Trims text, turns an empty string into null and drops empty list entries before parsing. */
function tidy(v: unknown): unknown {
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' ? null : t;
  }
  if (Array.isArray(v)) {
    return v
      .map((x) => (typeof x === 'string' ? x.trim() : x))
      .filter((x) => x !== '' && x !== null && x !== undefined);
  }
  return v;
}

/** The schema an edited value of `field` must satisfy, or null for a field the bucket lacks. */
export function fieldValueSchema(bucket: Bucket, field: string): ZodType | null {
  if (!BUCKET_FIELDS[bucket].includes(field)) return null;
  const inner = SHAPES[bucket][field];
  if (!inner) return null;
  return z.preprocess(tidy, inner);
}

/** Parses an edited value or throws a 400 that names the field. */
export function parseFieldValue(bucket: Bucket, field: string, raw: unknown): unknown {
  const schema = fieldValueSchema(bucket, field);
  if (!schema) throw badRequest(`"${field}" is not a field of ${bucket} records`);
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw badRequest(`Invalid value for ${field}: ${issue?.message ?? 'not accepted'}`, [
      { path: field, message: issue?.message ?? 'Not accepted' },
    ]);
  }
  return result.data ?? null;
}

const text = (values: Record<string, unknown>, k: string): string | null => {
  const v = values[k];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
};

/** The dedupe key a record with these values has; throws a 400 when the identity is missing. */
export function recordKeyFor(bucket: Bucket, values: Record<string, unknown>): string {
  switch (bucket) {
    case 'course': {
      let code = text(values, 'courseCode');
      const subject = text(values, 'subjectCode');
      const number = text(values, 'courseNumber');
      if (!code && subject && number) code = normalizeCourseCode(subject, number);
      if (!code) throw badRequest('A course code is required');
      return courseKey(code);
    }
    case 'program': {
      const name = text(values, 'name');
      if (!name) throw badRequest('A program name is required');
      return programKey(name, text(values, 'degreeType'), text(values, 'concentration'));
    }
    case 'transfer_policy': {
      const type = text(values, 'policyType');
      if (!type) throw badRequest('A policy type is required');
      return transferPolicyKey(type, text(values, 'appliesTo'));
    }
    case 'credit_by_exam': {
      const program = text(values, 'examProgram');
      if (!program) throw badRequest('An exam program is required');
      const minScore = typeof values.minScore === 'number' ? values.minScore : null;
      return creditByExamKey(program, text(values, 'examName') ?? 'general', minScore);
    }
    case 'equivalency': {
      const code = text(values, 'sendingCourseCode');
      if (!code) throw badRequest('A sending course code is required');
      return equivalencyKey(text(values, 'sendingInstitution'), code);
    }
  }
}
