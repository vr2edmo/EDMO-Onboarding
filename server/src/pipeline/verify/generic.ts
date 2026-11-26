import { CONFIDENCE_RANK, type Confidence, type FieldFlag, type TextBox } from '@tce/shared';
import { COURSE_CODE_PATTERN } from '../../schemas/course.js';
import { normalizeCode } from '../../schemas/common.js';
import {
  locateQuote,
  MIN_QUOTE,
  normalizeQuote,
  type NearSpan,
  type PageTextIndex,
} from './quotes.js';
import type { VerifiedField } from './courses.js';

export interface GenericSpec {
  /** Field names to emit, in order; values are read from `values`. */
  fields: readonly string[];
  values: Record<string, unknown>;
  pageNumber: number;
  quote: string;
  fieldQuotes: Record<string, string | null | undefined>;
  confidence: Record<string, Confidence | undefined> & { overall: Confidence };
  /** Plausible ranges for numeric fields; outside them the field is flagged and set low. */
  numeric?: Record<string, { min: number; max: number }>;
  /** Fields holding a course code or a list of codes at this institution. */
  codeFields?: readonly string[];
}

export interface GenericResult {
  fields: Record<string, VerifiedField>;
  recordFound: boolean;
  page: number;
}

export type GenericOutcome =
  { ok: true; key: string; fields: Record<string, VerifiedField> } | { ok: false; reason: string };

function lower(a: Confidence, b: Confidence): Confidence {
  return CONFIDENCE_RANK[a] <= CONFIDENCE_RANK[b] ? a : b;
}

/**
 * The deterministic checks shared by every bucket: locate the record quote, locate each field
 * quote next to it (short ones only there), cap confidence by what was found, check numeric
 * ranges, and normalise course codes. Bucket modules add identity checks and the key.
 */
export function verifyGeneric(spec: GenericSpec, pages: Map<number, PageTextIndex>): GenericResult {
  const record = locate(pages, spec.pageNumber, spec.quote);
  const anchor: NearSpan | null = record.found ? { start: record.start, end: record.end } : null;
  const recordFlags: FieldFlag[] = record.found ? [] : ['source_not_found'];
  const recordConfidence: Confidence = record.found ? spec.confidence.overall : 'low';

  const locateField = (quote: string): Located => {
    const own = locate(pages, record.page, quote, anchor);
    if (own.found) return own;
    if (normalizeQuote(quote).length < MIN_QUOTE && record.found) return record;
    return own;
  };

  const fields: Record<string, VerifiedField> = {};
  for (const name of spec.fields) {
    let value = spec.values[name] ?? null;
    const flags: FieldFlag[] = [];
    const own = spec.fieldQuotes[name];
    const match = own && value !== null ? locateField(own) : record;
    let confidence = lower(
      spec.confidence[name] ?? spec.confidence.overall,
      match.found ? 'high' : 'low',
    );
    if (!match.found) flags.push('source_not_found');
    if (!own && !record.found) confidence = lower(confidence, 'low');

    const range = spec.numeric?.[name];
    if (range && value !== null) {
      const n = typeof value === 'number' ? value : Number.NaN;
      if (!Number.isFinite(n) || n < range.min || n > range.max) {
        flags.push('value_implausible');
        confidence = 'low';
      }
    }

    if (spec.codeFields?.includes(name) && value !== null) {
      const codes = Array.isArray(value) ? value.map(String) : [String(value)];
      const normalized = codes.map(normalizeCode);
      if (normalized.some((c) => !COURSE_CODE_PATTERN.test(c))) flags.push('code_pattern');
      value = Array.isArray(value) ? normalized : (normalized[0] ?? null);
    }

    fields[name] = {
      value,
      confidence,
      flags: own ? flags : [...recordFlags, ...flags.filter((f) => f !== 'source_not_found')],
      quote: own ?? spec.quote,
      page: match.page,
      found: match.found,
      boxes: match.found ? match.boxes : null,
    };
    if (!own) fields[name]!.confidence = lower(fields[name]!.confidence, recordConfidence);
  }
  return { fields, recordFound: record.found, page: record.page };
}

interface Located {
  found: boolean;
  page: number;
  boxes: TextBox[];
  start: number;
  end: number;
}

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
