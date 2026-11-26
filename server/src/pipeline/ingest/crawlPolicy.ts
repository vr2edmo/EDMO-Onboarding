/**
 * Pure crawl rules: URL normalisation, scope, patterns, link priority and the frontier.
 * Nothing here touches the network, so it is unit-tested without a browser.
 */

/** Words in a link's text or path that suggest transfer-credit content. */
export const RELEVANT_WORDS = [
  'course',
  'courses',
  'catalog',
  'catalogue',
  'bulletin',
  'program',
  'programs',
  'degree',
  'degrees',
  'major',
  'majors',
  'minor',
  'transfer',
  'credit',
  'credits',
  'ap',
  'clep',
  'ib',
  'articulation',
  'equivalenc',
  'curriculum',
  'requirements',
  'academic',
  'undergraduate',
  'graduate',
];

const DROP_PARAMS = /^(utm_|fbclid|gclid|mc_cid|mc_eid|ref$|session|sid$|phpsessid)/i;

/** Absolute http(s) URL without fragment or tracking params, or null when not crawlable. */
export function normalizeUrl(href: string, base?: string): string | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  for (const key of [...url.searchParams.keys()]) {
    if (DROP_PARAMS.test(key)) url.searchParams.delete(key);
  }
  if (url.pathname.length > 1 && url.pathname.endsWith('/'))
    url.pathname = url.pathname.slice(0, -1);
  if (url.username || url.password) return null;
  return url.toString();
}

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

/** Same host as the seed, ignoring a leading "www.", or a subdomain of it. */
export function sameDomain(url: string, seedUrl: string): boolean {
  try {
    const a = bareHost(new URL(url).hostname);
    const b = bareHost(new URL(seedUrl).hostname);
    return a === b || a.endsWith(`.${b}`);
  } catch {
    return false;
  }
}

export function compilePattern(pattern: string | null | undefined): RegExp | null {
  if (!pattern) return null;
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

/** Include/exclude apply to the path plus query, not the host. */
export function matchesPatterns(
  url: string,
  include: RegExp | null,
  exclude: RegExp | null,
): boolean {
  let path: string;
  try {
    const u = new URL(url);
    path = u.pathname + u.search;
  } catch {
    return false;
  }
  if (include && !include.test(path)) return false;
  if (exclude && exclude.test(path)) return false;
  return true;
}

/** Higher for links whose text or path mention catalog content; 0 for everything else. */
export function linkScore(text: string, url: string): number {
  const path = safePath(url);
  const haystack = `${text} ${path}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const words = new Set(haystack.split(' ').filter(Boolean));
  let score = 0;
  for (const w of RELEVANT_WORDS) {
    if (w.endsWith('equivalenc') ? haystack.includes(w) : words.has(w)) score++;
  }
  return score;
}

function safePath(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return '';
  }
}

export function isLikelyPdf(url: string): boolean {
  try {
    return /\.pdf$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export interface FrontierItem {
  url: string;
  depth: number;
  score: number;
  /** Insertion order, for FIFO among equals. */
  seq: number;
}

/** Links to visit: best score first, then shallowest, then first seen. */
export class Frontier {
  private readonly items: FrontierItem[] = [];
  private readonly known = new Set<string>();
  private seq = 0;

  constructor(visited: Iterable<string> = []) {
    for (const u of visited) this.known.add(u);
  }

  /** True when the URL was added (not seen before). */
  push(url: string, depth: number, score: number): boolean {
    if (this.known.has(url)) return false;
    this.known.add(url);
    this.items.push({ url, depth, score, seq: this.seq++ });
    return true;
  }

  pop(): FrontierItem | undefined {
    if (this.items.length === 0) return undefined;
    let best = 0;
    for (let i = 1; i < this.items.length; i++) {
      const a = this.items[i]!;
      const b = this.items[best]!;
      if (
        a.score > b.score ||
        (a.score === b.score && (a.depth < b.depth || (a.depth === b.depth && a.seq < b.seq)))
      ) {
        best = i;
      }
    }
    return this.items.splice(best, 1)[0];
  }

  get size(): number {
    return this.items.length;
  }

  has(url: string): boolean {
    return this.known.has(url);
  }
}

/** Collapses whitespace the way a reader sees the page: single spaces, at most one blank line. */
export function cleanText(raw: string): string {
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
