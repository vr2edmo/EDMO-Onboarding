import { describe, expect, it } from 'vitest';
import type { TextBox } from '@tce/shared';
import { toStrictJsonSchema } from '../../llm/jsonSchema.js';
import { courseExtractionSchema } from '../../schemas/course.js';
import {
  creditByExamExtractionSchema,
  type ExtractedCreditByExam,
} from '../../schemas/creditByExam.js';
import {
  equivalencyExtractionSchema,
  type ExtractedEquivalency,
} from '../../schemas/equivalency.js';
import { programExtractionSchema, type ExtractedProgram } from '../../schemas/program.js';
import {
  transferPolicyExtractionSchema,
  type ExtractedTransferPolicy,
} from '../../schemas/transferPolicy.js';
import { normalizeCode } from '../../schemas/common.js';
import {
  verifyCreditByExam,
  verifyEquivalency,
  verifyProgram,
  verifyTransferPolicy,
} from './buckets.js';
import { buildPageIndex } from './quotes.js';

function pageOf(lines: string[]) {
  const items: TextBox[] = lines.map((str, i) => ({
    str,
    x: 72,
    y: 72 + i * 20,
    w: str.length * 6,
    h: 14,
  }));
  return buildPageIndex(items);
}

describe('bucket schemas', () => {
  it('are all valid strict JSON schemas', () => {
    for (const schema of [
      courseExtractionSchema,
      programExtractionSchema,
      transferPolicyExtractionSchema,
      creditByExamExtractionSchema,
      equivalencyExtractionSchema,
    ]) {
      expect(() => toStrictJsonSchema(schema)).not.toThrow();
    }
  });

  it('normalizeCode handles the usual spellings', () => {
    expect(normalizeCode('engl-1301')).toBe('ENGL 1301');
    expect(normalizeCode('ENGL1301')).toBe('ENGL 1301');
    expect(normalizeCode(' bio 101L ')).toBe('BIO 101L');
    expect(normalizeCode('Composition I')).toBe('COMPOSITION I');
  });
});

describe('verifyTransferPolicy', () => {
  const pages = new Map([
    [
      60,
      pageOf([
        'Transfer Credit',
        'A maximum of 135 quarter units of transfer credit may be applied toward a bachelor degree.',
        'Transfer courses must have a grade of C- or better.',
      ]),
    ],
  ]);
  const policy: ExtractedTransferPolicy = {
    policyType: 'max_transfer_credits',
    summary: 'At most 135 quarter units of transfer credit count toward a bachelor degree.',
    numericValue: 135,
    unit: 'quarter units',
    gradeValue: null,
    appliesTo: 'bachelor degree',
    conditions: null,
    exceptions: null,
    pageNumber: 60,
    quote:
      'A maximum of 135 quarter units of transfer credit may be applied toward a bachelor degree.',
    fieldQuotes: { numericValue: '135 quarter units', gradeValue: null },
    confidence: { overall: 'high', policyType: 'high', numericValue: 'high' },
  };

  it('keys by type and scope, and locates the quote and the number', () => {
    const out = verifyTransferPolicy(policy, pages);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.key).toBe('max_transfer_credits | BACHELOR DEGREE');
    expect(out.fields.summary!).toMatchObject({ confidence: 'high', found: true, page: 60 });
    expect(out.fields.numericValue!).toMatchObject({ value: 135, confidence: 'high', found: true });
    expect(out.fields.numericValue!.boxes!.length).toBeGreaterThan(0);
    expect(out.fields.policyType!.value).toBe('max_transfer_credits');
  });

  it('drops confidence when the quote is not on the page and flags a wild number', () => {
    const out = verifyTransferPolicy(
      {
        ...policy,
        quote: 'Students must apply by March.',
        numericValue: 99999,
        fieldQuotes: { numericValue: null, gradeValue: null },
      },
      pages,
    );
    if (!out.ok) throw new Error(out.reason);
    expect(out.fields.summary!).toMatchObject({ confidence: 'low', found: false });
    expect(out.fields.summary!.flags).toContain('source_not_found');
    expect(out.fields.numericValue!.flags).toContain('value_implausible');
    expect(out.fields.numericValue!.confidence).toBe('low');
  });

  it('keys general policies as ALL', () => {
    const out = verifyTransferPolicy({ ...policy, appliesTo: null }, pages);
    if (!out.ok) throw new Error(out.reason);
    expect(out.key).toBe('max_transfer_credits | ALL');
  });
});

describe('verifyProgram', () => {
  const pages = new Map([
    [
      404,
      pageOf([
        'Bachelor of Business Administration',
        'To receive a BBA, students must complete at least 180 quarter units as articulated below,',
        'Preparation for the Major (7 courses; 31.5 quarter units)',
        'MNS 205 Intro to Quantitative Methods 4.50',
      ]),
    ],
  ]);
  const program: ExtractedProgram = {
    name: 'Bachelor of Business Administration',
    degreeType: 'BBA',
    awardLevel: 'bachelor',
    concentration: null,
    college: null,
    department: null,
    concentrations: ['Finance', 'Marketing'],
    totalCredits: 180,
    minGPA: null,
    programResidencyCredits: 45,
    upperDivisionCreditsMin: 76.5,
    genEdFramework: null,
    electiveCredits: null,
    requirementGroups: [
      {
        name: 'Preparation for the Major (7 courses; 31.5 quarter units)',
        type: 'all_of',
        n: 7,
        courses: ['mns-205', 'MTH210', 'ECO 203'],
        minGrade: null,
        notes: null,
      },
    ],
    notes: null,
    programUrl: null,
    pageNumber: 404,
    quote: 'Bachelor of Business Administration',
    fieldQuotes: {
      totalCredits: 'at least 180 quarter units',
      minGPA: null,
      programResidencyCredits: null,
      upperDivisionCreditsMin: null,
    },
    confidence: { overall: 'high', totalCredits: 'high', requirementGroups: 'medium' },
  };

  it('keys by name, degree and concentration and normalises group codes', () => {
    const out = verifyProgram(program, pages);
    if (!out.ok) throw new Error(out.reason);
    expect(out.key).toBe('BACHELOR OF BUSINESS ADMINISTRATION | BBA');
    const groups = out.fields.requirementGroups!.value as { courses: string[] }[];
    expect(groups[0]!.courses).toEqual(['MNS 205', 'MTH 210', 'ECO 203']);
    expect(out.fields.requirementGroups!.confidence).toBe('medium');
    expect(out.fields.totalCredits!).toMatchObject({ value: 180, confidence: 'high', found: true });
    expect(verifyProgram({ ...program, concentration: 'Finance' }, pages)).toMatchObject({
      key: 'BACHELOR OF BUSINESS ADMINISTRATION | BBA | FINANCE',
    });
  });

  it('rejects a program without a name and flags an impossible GPA', () => {
    expect(verifyProgram({ ...program, name: null }, pages).ok).toBe(false);
    const out = verifyProgram({ ...program, minGPA: 7 }, pages);
    if (!out.ok) throw new Error(out.reason);
    expect(out.fields.minGPA!.flags).toContain('value_implausible');
  });
});

describe('verifyCreditByExam and verifyEquivalency', () => {
  const pages = new Map([
    [277, pageOf(['AP Biology 4 BIO 100 4.5', 'CLEP College Composition 50 ENG 100, ENG 101 9'])],
  ]);

  it('keys exam rows by program, exam and score, and normalises course codes', () => {
    const row: ExtractedCreditByExam = {
      examProgram: 'AP',
      examName: 'Biology',
      minScore: 4,
      equivalentCourses: ['bio100'],
      creditsAwarded: 4.5,
      genEdSatisfied: null,
      expiration: null,
      notes: null,
      pageNumber: 277,
      quote: 'AP Biology 4 BIO 100 4.5',
      fieldQuotes: { minScore: '4', creditsAwarded: '4.5' },
      confidence: { overall: 'high', minScore: 'high', creditsAwarded: 'high' },
    };
    const out = verifyCreditByExam(row, pages);
    if (!out.ok) throw new Error(out.reason);
    expect(out.key).toBe('AP | BIOLOGY | 4');
    expect(out.fields.equivalentCourses!.value).toEqual(['BIO 100']);
    expect(out.fields.minScore!).toMatchObject({ value: 4, found: true, confidence: 'high' });
    const odd = verifyCreditByExam({ ...row, equivalentCourses: ['Elective credit'] }, pages);
    if (!odd.ok) throw new Error(odd.reason);
    expect(odd.fields.equivalentCourses!.flags).toContain('code_pattern');
  });

  it('keys equivalencies by sending institution and course', () => {
    const eq: ExtractedEquivalency = {
      sendingInstitution: 'San Diego Mesa College',
      sendingCourseCode: 'engl-101',
      sendingCourseTitle: 'Composition',
      sendingCredits: 3,
      receivingCourseCodes: ['eng100'],
      receivingCredits: 4.5,
      minGrade: 'C',
      effectiveTerm: null,
      endTerm: null,
      agreementType: 'equivalency_table',
      notes: null,
      pageNumber: 277,
      quote: 'not on this page at all',
      fieldQuotes: { sendingCredits: null, receivingCredits: null, minGrade: null },
      confidence: { overall: 'high', receivingCourseCodes: 'high' },
    };
    const out = verifyEquivalency(eq, pages);
    if (!out.ok) throw new Error(out.reason);
    expect(out.key).toBe('SAN DIEGO MESA COLLEGE | ENGL 101');
    expect(out.fields.sendingCourseCode!.value).toBe('ENGL 101');
    expect(out.fields.receivingCourseCodes!.value).toEqual(['ENG 100']);
    expect(out.fields.receivingCourseCodes!.confidence).toBe('low'); // quote not found
    expect(verifyEquivalency({ ...eq, sendingCourseCode: null }, pages).ok).toBe(false);
  });
});
