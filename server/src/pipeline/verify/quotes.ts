import type { TextBox } from '@tce/shared';

/**
 * A page's text runs flattened into a comparable string. Whitespace is removed and
 * hyphenation joined, so a quote matches no matter how the PDF broke lines; `itemAt[i]`
 * maps every kept character back to the run it came from, for highlighting.
 */
export interface PageTextIndex {
  norm: string;
  itemAt: Int32Array;
  items: TextBox[];
}

const DASHES = /[‐-―−]/g;
const QUOTES = /[‘’‚‛]/g;
const DQUOTES = /[“”„‟]/g;

function normChar(ch: string): string {
  return ch
    .toLowerCase()
    .replace(DASHES, '-')
    .replace(QUOTES, "'")
    .replace(DQUOTES, '"')
    .replace(/­/g, '');
}

export function buildPageIndex(items: TextBox[]): PageTextIndex {
  const chars: string[] = [];
  const map: number[] = [];
  items.forEach((item, idx) => {
    for (const ch of item.str) {
      const n = normChar(ch);
      if (n === '' || /\s/.test(n)) continue;
      chars.push(n);
      map.push(idx);
    }
  });
  const { text, keep } = dehyphenate(chars);
  const itemAt = new Int32Array(keep.length);
  keep.forEach((srcIdx, i) => {
    itemAt[i] = map[srcIdx]!;
  });
  return { norm: text, itemAt, items };
}

/** Drops a hyphen that sits between two letters ("require-ments" from a line break). */
function dehyphenate(chars: string[]): { text: string; keep: number[] } {
  const keep: number[] = [];
  let text = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (
      c === '-' &&
      i > 0 &&
      i + 1 < chars.length &&
      isLetter(chars[i - 1]!) &&
      isLetter(chars[i + 1]!)
    ) {
      continue;
    }
    text += c;
    keep.push(i);
  }
  return { text, keep };
}

function isLetter(c: string): boolean {
  return /[a-z]/i.test(c);
}

export function normalizeQuote(quote: string): string {
  const chars: string[] = [];
  for (const ch of quote) {
    const n = normChar(ch);
    if (n === '' || /\s/.test(n)) continue;
    chars.push(n);
  }
  return dehyphenate(chars).text;
}

export interface QuoteMatch {
  found: boolean;
  /** Boxes of the matched runs, merged per line. Empty when not found. */
  boxes: TextBox[];
  /** 'exact', 'ends' (start and end anchors matched) or 'fuzzy'. */
  how: 'exact' | 'ends' | 'fuzzy' | null;
  /** Span in the normalized page text; -1 when not found. */
  start: number;
  end: number;
}

/** A span another quote was found at, so a short quote can be looked for right after it. */
export interface NearSpan {
  start: number;
  end: number;
}

/** Quotes shorter than this (after normalization) match only next to an anchor. */
export const MIN_QUOTE = 6;
const ANCHOR = 24;
/** How far past the anchor a short quote may sit (normalized characters). */
const NEAR_WINDOW = 400;

const NOT_FOUND: QuoteMatch = { found: false, boxes: [], how: null, start: -1, end: -1 };

/**
 * Finds a quote on a page, tolerant of whitespace, hyphenation and small OCR-level noise.
 * With `near`, an occurrence at or after the anchor is preferred, and a quote too short to
 * match on its own ("4.50") is accepted only within the window right after the anchor.
 */
export function locateQuote(index: PageTextIndex, quote: string, near?: NearSpan): QuoteMatch {
  const q = normalizeQuote(quote);
  const text = index.norm;
  const hit = (start: number, end: number, how: QuoteMatch['how']): QuoteMatch => ({
    found: true,
    boxes: boxesFor(index, start, end),
    how,
    start,
    end,
  });

  if (q.length < MIN_QUOTE) {
    if (!q.length || !near) return NOT_FOUND;
    const at = text.indexOf(q, near.start);
    return at >= 0 && at <= near.end + NEAR_WINDOW ? hit(at, at + q.length, 'exact') : NOT_FOUND;
  }

  if (near) {
    const nearby = text.indexOf(q, near.start);
    if (nearby >= 0 && nearby <= near.end + NEAR_WINDOW)
      return hit(nearby, nearby + q.length, 'exact');
  }
  const exact = text.indexOf(q);
  if (exact >= 0) return hit(exact, exact + q.length, 'exact');

  if (q.length >= ANCHOR * 2) {
    const head = q.slice(0, ANCHOR);
    const tail = q.slice(-ANCHOR);
    let start = text.indexOf(head);
    while (start >= 0) {
      const end = text.indexOf(tail, start + head.length);
      if (end >= 0 && end + tail.length - start <= q.length * 1.5) {
        return hit(start, end + tail.length, 'ends');
      }
      start = text.indexOf(head, start + 1);
    }
  }

  const fuzzy = fuzzyFind(text, q);
  if (fuzzy) return hit(fuzzy.start, fuzzy.end, 'fuzzy');
  return NOT_FOUND;
}

/** Slides a window the size of the quote over candidate starts; accepts ≥ 85% similarity. */
function fuzzyFind(text: string, q: string): { start: number; end: number } | null {
  const probeLen = Math.min(10, Math.floor(q.length / 2));
  const probes = [
    q.slice(0, probeLen),
    q.slice(Math.floor(q.length / 2), Math.floor(q.length / 2) + probeLen),
  ];
  const tried = new Set<number>();
  let best: { start: number; end: number; score: number } | null = null;
  for (const [pi, probe] of probes.entries()) {
    let at = text.indexOf(probe);
    let guard = 0;
    while (at >= 0 && guard++ < 50) {
      const start = pi === 0 ? at : at - Math.floor(q.length / 2);
      if (start >= 0 && !tried.has(start)) {
        tried.add(start);
        const window = text.slice(start, start + q.length);
        const score = similarity(window, q);
        if (score >= 0.85 && (!best || score > best.score)) {
          best = { start, end: start + window.length, score };
        }
      }
      at = text.indexOf(probe, at + 1);
    }
  }
  return best;
}

/** 1 - normalized Levenshtein distance, with an early exit for long strings. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]!;
  }
  return 1 - prev[b.length]! / Math.max(a.length, b.length);
}

/** Boxes of the runs covering norm[start, end), merged when on the same line. */
function boxesFor(index: PageTextIndex, start: number, end: number): TextBox[] {
  const seen = new Set<number>();
  const runs: TextBox[] = [];
  for (let i = start; i < end; i++) {
    const idx = index.itemAt[i]!;
    if (seen.has(idx)) continue;
    seen.add(idx);
    runs.push(index.items[idx]!);
  }
  return mergeLines(runs);
}

export function mergeLines(runs: TextBox[]): TextBox[] {
  const out: TextBox[] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - r.y) < Math.max(last.h, r.h) * 0.5) {
      const x = Math.min(last.x, r.x);
      const right = Math.max(last.x + last.w, r.x + r.w);
      const y = Math.min(last.y, r.y);
      const bottom = Math.max(last.y + last.h, r.y + r.h);
      out[out.length - 1] = { str: `${last.str} ${r.str}`, x, y, w: right - x, h: bottom - y };
    } else {
      out.push({ ...r });
    }
  }
  return out;
}
