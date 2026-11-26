import { describe, expect, it } from 'vitest';
import type { TextBox } from '@tce/shared';
import { buildPageIndex, locateQuote, mergeLines, normalizeQuote, similarity } from './quotes.js';

/** Lays runs out as lines of 14pt text, 20pt apart. */
function runs(lines: string[][]): TextBox[] {
  const out: TextBox[] = [];
  lines.forEach((line, li) => {
    let x = 72;
    for (const str of line) {
      out.push({ str, x, y: 72 + li * 20, w: str.length * 6, h: 14 });
      x += str.length * 6 + 4;
    }
  });
  return out;
}

const page = buildPageIndex(
  runs([
    ['ENGL 1301', 'Composition I', '(3-0)', '3 Credit Hours'],
    ['Intensive study of and practice in writing processes, from invention and re-'],
    ['searching to drafting, revising, and editing. Prerequisite: INRW 0420.'],
    ['ENGL 1302', 'Composition II', '3 Credit Hours'],
  ]),
);

describe('normalizeQuote', () => {
  it('drops whitespace, joins hyphenation and unifies dashes and quotes', () => {
    expect(normalizeQuote('re-\nsearching')).toBe('researching');
    expect(normalizeQuote('ENGL – 1301 “Comp”')).toBe('engl-1301"comp"');
    expect(normalizeQuote('(3-0) 3 Credit Hours')).toBe('(3-0)3credithours');
  });
});

describe('locateQuote', () => {
  it('finds an exact heading and returns one merged box per line', () => {
    const m = locateQuote(page, 'ENGL 1301 Composition I (3-0) 3 Credit Hours');
    expect(m.found).toBe(true);
    expect(m.how).toBe('exact');
    expect(m.boxes).toHaveLength(1);
    expect(m.boxes[0]).toMatchObject({ x: 72, y: 72, h: 14 });
    expect(m.boxes[0]!.w).toBeGreaterThan(100);
  });

  it('matches across a hyphenated line break and returns two line boxes', () => {
    const m = locateQuote(page, 'from invention and researching to drafting');
    expect(m.found).toBe(true);
    expect(m.boxes).toHaveLength(2);
    expect(m.boxes.map((b) => b.y)).toEqual([92, 112]);
  });

  it('tolerates small differences with the fuzzy pass', () => {
    const m = locateQuote(
      page,
      'Intensive study of and practise in writing proceses, from invention',
    );
    expect(m.found).toBe(true);
    expect(m.how).toBe('fuzzy');
  });

  it('matches a long quote by its ends when the middle differs', () => {
    const long =
      'Intensive study of and practice in writing XXXXXXXXXX from invention and researching to drafting, revising, and editing.';
    const m = locateQuote(page, long);
    expect(m.found).toBe(true);
    expect(m.how).toBe('ends');
  });

  it('reports a quote that is not on the page', () => {
    const m = locateQuote(page, 'HIST 2301 United States History');
    expect(m.found).toBe(false);
    expect(m.boxes).toEqual([]);
  });

  it('ignores quotes too short to be meaningful, unless anchored near a longer match', () => {
    expect(locateQuote(page, 'ENGL').found).toBe(false);
    const heading = locateQuote(page, 'ENGL 1302 Composition II');
    expect(heading.found).toBe(true);
    // "3 Credit Hours" right after the heading: short, but found next to its anchor.
    const near = locateQuote(page, '3 Cr', { start: heading.start, end: heading.end });
    expect(near.found).toBe(true);
    expect(near.start).toBeGreaterThanOrEqual(heading.end);
    // Not found when the short text is nowhere near the anchor.
    expect(locateQuote(page, 'zzzz', { start: heading.start, end: heading.end }).found).toBe(false);
  });
});

describe('helpers', () => {
  it('similarity is 1 for equal strings and drops with edits', () => {
    expect(similarity('abc', 'abc')).toBe(1);
    expect(similarity('abcd', 'abxd')).toBeCloseTo(0.75);
  });
  it('mergeLines keeps separate lines apart', () => {
    const merged = mergeLines(runs([['a', 'b'], ['c']]));
    expect(merged).toHaveLength(2);
    expect(merged[0]!.str).toBe('a b');
  });
});
