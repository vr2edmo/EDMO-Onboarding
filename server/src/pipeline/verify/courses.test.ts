import { describe, expect, it } from 'vitest';
import type { TextBox } from '@tce/shared';
import { creditsFromQuote, plausibleCredits, verifyCourse } from './courses.js';
import { buildPageIndex } from './quotes.js';
import type { ExtractedCourse } from '../../schemas/course.js';

function pageOf(lines: string[]): ReturnType<typeof buildPageIndex> {
  const items: TextBox[] = lines.map((str, i) => ({
    str,
    x: 72,
    y: 72 + i * 20,
    w: str.length * 6,
    h: 14,
  }));
  return buildPageIndex(items);
}

const pages = new Map([
  [
    12,
    pageOf([
      'ENGL 1301 Composition I (3-0) 3 Credit Hours',
      'Intensive study of writing. Prerequisite: Placement by testing or completion of INRW 0420.',
    ]),
  ],
]);

const base: ExtractedCourse = {
  subjectCode: 'ENGL',
  courseNumber: '1301',
  title: 'Composition I',
  creditsMin: 3,
  creditsMax: 3,
  creditUnit: null,
  description: 'Intensive study of writing.',
  prerequisites: 'Placement by testing or completion of INRW 0420.',
  corequisites: null,
  courseLevel: null,
  genEdAttributes: null,
  crossListedWith: null,
  formerCodes: null,
  hasLab: null,
  repeatable: null,
  gradingBasis: null,
  stateCommonNumber: null,
  learningOutcomes: null,
  active: null,
  pageNumber: 12,
  quote: 'ENGL 1301 Composition I (3-0) 3 Credit Hours',
  fieldQuotes: {
    credits: '(3-0) 3 Credit Hours',
    prerequisites: 'Prerequisite: Placement by testing or completion of INRW 0420.',
    corequisites: null,
  },
  confidence: { overall: 'high', credits: 'high', prerequisites: 'high' },
};

describe('creditsFromQuote', () => {
  it('reads single values, ranges and the (lecture-lab) notation', () => {
    expect(creditsFromQuote('(3-0) 3 Credit Hours')).toEqual({ min: 3, max: 3 });
    expect(creditsFromQuote('1-3 credit hours')).toEqual({ min: 1, max: 3 });
    expect(creditsFromQuote('4.5 quarter units')).toEqual({ min: 4.5, max: 4.5 });
    expect(creditsFromQuote('3 sem. hrs.')).toEqual({ min: 3, max: 3 });
    expect(creditsFromQuote('no credit value here')).toBeNull();
    expect(creditsFromQuote(null)).toBeNull();
  });
  it('plausibility bounds', () => {
    expect(plausibleCredits(3, 3)).toBe(true);
    expect(plausibleCredits(3, 0)).toBe(false);
    expect(plausibleCredits(0, 45)).toBe(false);
    expect(plausibleCredits(null, null)).toBe(true);
  });
});

describe('verifyCourse', () => {
  it('keeps high confidence and attaches boxes when every quote is found', () => {
    const out = verifyCourse(base, pages);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.course.key).toBe('ENGL 1301');
    expect(out.course.fields.courseCode).toMatchObject({
      value: 'ENGL 1301',
      confidence: 'high',
      found: true,
    });
    expect(out.course.fields.courseCode.boxes).toHaveLength(1);
    expect(out.course.fields.creditsMin).toMatchObject({ value: 3, confidence: 'high', flags: [] });
    expect(out.course.fields.prerequisites).toMatchObject({ confidence: 'high', found: true });
    expect(out.course.fields.corequisites.value).toBeNull();
  });

  it('drops to low confidence and flags a quote that is not on the page', () => {
    const out = verifyCourse({ ...base, quote: 'HIST 1301 United States History I' }, pages);
    if (!out.ok) throw new Error(out.reason);
    expect(out.course.fields.title).toMatchObject({ confidence: 'low', found: false });
    expect(out.course.fields.title.flags).toContain('source_not_found');
    // The credits quote is still found, so credits keep their own confidence.
    expect(out.course.fields.creditsMin.confidence).toBe('high');
  });

  it('derives missing credits from the quote and flags a mismatch', () => {
    const derived = verifyCourse({ ...base, creditsMin: null, creditsMax: null }, pages);
    if (!derived.ok) throw new Error(derived.reason);
    expect(derived.course.fields.creditsMin).toMatchObject({ value: 3, confidence: 'medium' });
    expect(derived.course.fields.creditsMin.flags).toContain('credits_derived');

    const mismatch = verifyCourse({ ...base, creditsMin: 4, creditsMax: 4 }, pages);
    if (!mismatch.ok) throw new Error(mismatch.reason);
    expect(mismatch.course.fields.creditsMax).toMatchObject({ value: 4, confidence: 'low' });
    expect(mismatch.course.fields.creditsMax.flags).toContain('credits_mismatch');

    const zero = verifyCourse(
      {
        ...base,
        creditsMin: 3,
        creditsMax: 0,
        fieldQuotes: { ...base.fieldQuotes, credits: null },
      },
      pages,
    );
    if (!zero.ok) throw new Error(zero.reason);
    expect(zero.course.fields.creditsMin.flags).toContain('credits_implausible');
  });

  it('normalises the code, flags odd patterns, and rejects a course without a code', () => {
    const odd = verifyCourse({ ...base, subjectCode: 'engl-', courseNumber: '1301' }, pages);
    if (!odd.ok) throw new Error(odd.reason);
    expect(odd.course.courseCode).toBe('ENGL 1301');
    const weird = verifyCourse({ ...base, subjectCode: 'X', courseNumber: '1' }, pages);
    if (!weird.ok) throw new Error(weird.reason);
    expect(weird.course.fields.courseCode.flags).toContain('code_pattern');
    expect(weird.course.fields.courseCode.confidence).toBe('low');
    const none = verifyCourse({ ...base, subjectCode: null }, pages);
    expect(none.ok).toBe(false);
  });

  it('anchors a bare numeric credit quote next to the heading instead of flagging it', () => {
    const out = verifyCourse(
      { ...base, creditsMin: 3, creditsMax: 3, fieldQuotes: { ...base.fieldQuotes, credits: '3' } },
      pages,
    );
    if (!out.ok) throw new Error(out.reason);
    expect(out.course.fields.creditsMin.found).toBe(true);
    expect(out.course.fields.creditsMin.flags).not.toContain('source_not_found');
    expect(out.course.fields.creditsMin.confidence).toBe('high');
    expect(out.course.fields.creditsMin.boxes!.length).toBeGreaterThan(0);
  });

  it('looks on the neighbouring page for a heading near a page break', () => {
    const two = new Map(pages);
    two.set(13, pageOf(['ENGL 1302 Composition II 3 Credit Hours']));
    const out = verifyCourse(
      {
        ...base,
        subjectCode: 'ENGL',
        courseNumber: '1302',
        pageNumber: 12,
        quote: 'ENGL 1302 Composition II 3 Credit Hours',
        fieldQuotes: { credits: null, prerequisites: null, corequisites: null },
      },
      two,
    );
    if (!out.ok) throw new Error(out.reason);
    expect(out.course.fields.title).toMatchObject({ found: true, page: 13 });
  });
});
