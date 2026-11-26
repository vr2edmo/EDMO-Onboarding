import { describe, expect, it } from 'vitest';
import { BUCKETS, BUCKET_FIELDS, FIELD_KINDS } from '@tce/shared';
import { fieldValueSchema, parseFieldValue, recordKeyFor } from './fields.js';
import { HttpError } from '../lib/httpError.js';

describe('field value schemas', () => {
  it('cover every record field of every bucket, with an editor kind for each', () => {
    for (const bucket of BUCKETS) {
      for (const field of BUCKET_FIELDS[bucket]) {
        expect(fieldValueSchema(bucket, field), `${bucket}.${field}`).not.toBeNull();
        expect(FIELD_KINDS[field], `kind of ${field}`).toBeDefined();
      }
    }
    expect(fieldValueSchema('course', 'pageNumber')).toBeNull();
    expect(fieldValueSchema('course', 'totalCredits')).toBeNull();
  });

  it('tidies text and lists and holds values to the extraction shape', () => {
    expect(parseFieldValue('course', 'title', '  Composition I ')).toBe('Composition I');
    expect(parseFieldValue('course', 'title', '')).toBeNull();
    expect(parseFieldValue('course', 'genEdAttributes', [' Core ', '', 'Writing'])).toEqual([
      'Core',
      'Writing',
    ]);
    expect(parseFieldValue('course', 'creditsMin', 3)).toBe(3);
    expect(() => parseFieldValue('course', 'creditsMin', '3')).toThrow(HttpError);
    expect(() => parseFieldValue('course', 'courseLevel', 'bogus')).toThrow(/courseLevel/);
    expect(() => parseFieldValue('course', 'nope', 1)).toThrow(/not a field/);
    expect(parseFieldValue('program', 'requirementGroups', [])).toEqual([]);
    expect(() => parseFieldValue('program', 'requirementGroups', null)).toThrow(HttpError);
  });

  it('derives dedupe keys and names the missing identity', () => {
    expect(recordKeyFor('course', { courseCode: 'engl-1301' })).toBe('ENGL 1301');
    expect(recordKeyFor('course', { subjectCode: 'math', courseNumber: '2413' })).toBe('MATH 2413');
    expect(() => recordKeyFor('course', { title: 'x' })).toThrow(/course code/i);
    expect(recordKeyFor('program', { name: 'B.S. Nursing', degreeType: 'BS' })).toBe(
      'B S NURSING | BS',
    );
    expect(() => recordKeyFor('program', {})).toThrow(/program name/i);
    expect(recordKeyFor('transfer_policy', { policyType: 'max_transfer_credits' })).toBe(
      'max_transfer_credits | ALL',
    );
    expect(recordKeyFor('credit_by_exam', { examProgram: 'AP', minScore: 4 })).toBe(
      'AP | GENERAL | 4',
    );
    expect(
      recordKeyFor('equivalency', {
        sendingInstitution: 'Lone Star',
        sendingCourseCode: 'engl 1301',
      }),
    ).toBe('LONE STAR | ENGL 1301');
  });
});
