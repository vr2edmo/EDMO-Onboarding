import { CONFIDENCE_RANK, type Confidence, type FieldFlag, type TextBox } from '@tce/shared';
import {
  COURSE_CODE_PATTERN,
  COURSE_FIELDS,
  courseKey,
  normalizeCourseCode,
  type CourseField,
  type ExtractedCourse,
} from '../../schemas/course.js';
import {
  locateQuote,
  MIN_QUOTE,
  normalizeQuote,
  type NearSpan,
  type PageTextIndex,
} from './quotes.js';

export interface VerifiedField {
  value: unknown;
  confidence: Confidence;
  flags: FieldFlag[];
  quote: string;
  page: number;
  found: boolean;
  boxes: TextBox[] | null;
}

export interface VerifiedCourse {
  key: string;
  courseCode: string;
  fields: Record<CourseField, VerifiedField>;
}

export type VerifyOutcome = { ok: true; course: VerifiedCourse } | { ok: false; reason: string };

/** Credits as printed: "3", "3 credit hours", "1-3 units", "4.5 quarter units". */
const CREDITS_RE =
  /(\d+(?:\.\d+)?)\s*(?:(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(?:credit|cr\b|units?\b|hours?\b|hrs?\b|sem\b|semester|quarter)/i;

export function creditsFromQuote(quote: string | null): { min: number; max: number } | null {
  if (!quote) return null;
  const m = CREDITS_RE.exec(quote);
  if (!m) return null;
  const min = Number(m[1]);
  const max = m[2] !== undefined ? Number(m[2]) : min;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return min <= max ? { min, max } : { min: max, max: min };
}

export function plausibleCredits(min: number | null, max: number | null): boolean {
  if (min === null && max === null) return true;
  if (min === null || max === null) return false;
  return min >= 0 && max >= min && max <= 30;
}

function lower(a: Confidence, b: Confidence): Confidence {
  return CONFIDENCE_RANK[a] <= CONFIDENCE_RANK[b] ? a : b;
}

/**
 * Deterministic checks on one extracted course. Locates its quotes on the page (dropping
 * confidence to low when a quote is not found), checks the code pattern, re-derives credits
 * from the credit quote, and caps every field's confidence by the checks. No model calls.
 */
export function verifyCourse(
  course: ExtractedCourse,
  pages: Map<number, PageTextIndex>,
): VerifyOutcome {
  if (!course.subjectCode?.trim() || !course.courseNumber?.trim()) {
    return {
      ok: false,
      reason: `Course without a code on page ${course.pageNumber} (${course.title ?? 'untitled'})`,
    };
  }
  const courseCode = normalizeCourseCode(course.subjectCode, course.courseNumber);
  const key = courseKey(courseCode);

  // The record quote anchors every field that has no quote of its own.
  const record = locate(pages, course.pageNumber, course.quote);
  // Short field quotes (a bare "4.50") are looked for right after the heading, not anywhere.
  const anchor: NearSpan | null = record.found ? { start: record.start, end: record.end } : null;
  const locateField = (quote: string): Located => {
    const own = locate(pages, record.page, quote, anchor);
    if (own.found) return own;
    if (normalizeQuote(quote).length < MIN_QUOTE && record.found) return record;
    return own;
  };
  const recordFlags: FieldFlag[] = record.found ? [] : ['source_not_found'];
  const recordConfidence: Confidence = record.found ? course.confidence.overall : 'low';

  const fields = {} as Record<CourseField, VerifiedField>;
  const plain = (
    name: CourseField,
    value: unknown,
    extraFlags: FieldFlag[] = [],
    cap?: Confidence,
  ) => {
    fields[name] = {
      value: value ?? null,
      confidence: cap ? lower(recordConfidence, cap) : recordConfidence,
      flags: [...recordFlags, ...extraFlags],
      quote: course.quote,
      page: record.page,
      found: record.found,
      boxes: record.found ? record.boxes : null,
    };
  };

  const codeOk = COURSE_CODE_PATTERN.test(courseCode);
  plain('courseCode', courseCode, codeOk ? [] : ['code_pattern'], codeOk ? undefined : 'low');
  plain('subjectCode', course.subjectCode.trim());
  plain('courseNumber', course.courseNumber.trim());
  plain(
    'title',
    course.title?.trim() || null,
    course.title?.trim() ? [] : ['missing_identity'],
    course.title?.trim() ? undefined : 'low',
  );
  plain('description', course.description);
  plain('creditUnit', course.creditUnit);
  plain('courseLevel', course.courseLevel);
  plain('genEdAttributes', course.genEdAttributes);
  plain('crossListedWith', course.crossListedWith);
  plain('formerCodes', course.formerCodes);
  plain('hasLab', course.hasLab);
  plain('repeatable', course.repeatable);
  plain('gradingBasis', course.gradingBasis);
  plain('stateCommonNumber', course.stateCommonNumber);
  plain('learningOutcomes', course.learningOutcomes);
  plain('active', course.active);

  // Credits: numeric, plausible, and consistent with the quoted span.
  {
    const quote = course.fieldQuotes.credits;
    const match = quote ? locateField(quote) : record;
    const derived = creditsFromQuote(quote);
    let min = course.creditsMin;
    let max = course.creditsMax;
    let confidence = lower(course.confidence.credits, match.found ? 'high' : 'low');
    const flags: FieldFlag[] = match.found ? [] : ['source_not_found'];
    if (min === null && max !== null) min = max;
    if (max === null && min !== null) max = min;
    if (derived && min === null) {
      min = derived.min;
      max = derived.max;
      flags.push('credits_derived');
      confidence = lower(confidence, 'medium');
    } else if (derived && (derived.min !== min || derived.max !== max)) {
      flags.push('credits_mismatch');
      confidence = 'low';
    }
    if (!plausibleCredits(min, max)) {
      flags.push('credits_implausible');
      confidence = 'low';
    }
    const base = {
      confidence,
      flags,
      quote: quote ?? course.quote,
      page: match.page,
      found: match.found,
      boxes: match.found ? match.boxes : null,
    };
    fields.creditsMin = { value: min, ...base };
    fields.creditsMax = { value: max, ...base, flags: [...flags] };
  }

  for (const [name, value, quote, selfConfidence] of [
    [
      'prerequisites',
      course.prerequisites,
      course.fieldQuotes.prerequisites,
      course.confidence.prerequisites,
    ],
    [
      'corequisites',
      course.corequisites,
      course.fieldQuotes.corequisites,
      course.confidence.overall,
    ],
  ] as const) {
    if (value === null) {
      plain(name, null);
      continue;
    }
    const match = quote ? locateField(quote) : record;
    fields[name] = {
      value,
      confidence: lower(selfConfidence, match.found ? 'high' : 'low'),
      flags: match.found ? [] : ['source_not_found'],
      quote: quote ?? course.quote,
      page: match.page,
      found: match.found,
      boxes: match.found ? match.boxes : null,
    };
  }

  for (const name of COURSE_FIELDS) {
    if (!(name in fields)) plain(name, null);
  }
  return { ok: true, course: { key, courseCode, fields } };
}

interface Located {
  found: boolean;
  page: number;
  boxes: TextBox[];
  start: number;
  end: number;
}

/** Looks on the stated page first, then its neighbours; the anchor applies on the stated page. */
function locate(
  pages: Map<number, PageTextIndex>,
  pageNumber: number,
  quote: string,
  near: NearSpan | null = null,
): Located {
  for (const n of [pageNumber, pageNumber + 1, pageNumber - 1]) {
    const index = pages.get(n);
    if (!index) continue;
    const match = locateQuote(index, quote, n === pageNumber && near ? near : undefined);
    if (match.found)
      return { found: true, page: n, boxes: match.boxes, start: match.start, end: match.end };
  }
  return { found: false, page: pageNumber, boxes: [], start: -1, end: -1 };
}
