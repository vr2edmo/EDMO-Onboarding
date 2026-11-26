import { describe, expect, it } from 'vitest';
import {
  cleanText,
  compilePattern,
  Frontier,
  isLikelyPdf,
  linkScore,
  matchesPatterns,
  normalizeUrl,
  sameDomain,
} from './crawlPolicy.js';

describe('normalizeUrl', () => {
  it('resolves relative links, drops fragments, tracking params and trailing slashes', () => {
    expect(normalizeUrl('/catalog/courses/', 'https://www.example.edu/home')).toBe(
      'https://www.example.edu/catalog/courses',
    );
    expect(normalizeUrl('https://Example.edu/a?utm_source=x&id=2#top')).toBe(
      'https://example.edu/a?id=2',
    );
    expect(normalizeUrl('https://example.edu/')).toBe('https://example.edu/');
    expect(normalizeUrl('mailto:registrar@example.edu')).toBeNull();
    expect(normalizeUrl('javascript:void(0)')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
  });
});

describe('sameDomain and patterns', () => {
  it('treats www and subdomains as the seed domain', () => {
    expect(sameDomain('https://catalog.example.edu/x', 'https://www.example.edu')).toBe(true);
    expect(sameDomain('https://example.edu/x', 'https://www.example.edu')).toBe(true);
    expect(sameDomain('https://example.com/x', 'https://example.edu')).toBe(false);
    expect(sameDomain('https://notexample.edu/x', 'https://example.edu')).toBe(false);
  });

  it('applies include and exclude to the path', () => {
    const inc = compilePattern('^/catalog');
    const exc = compilePattern('\\.(jpg|png)$|/print/');
    expect(matchesPatterns('https://e.edu/catalog/courses', inc, exc)).toBe(true);
    expect(matchesPatterns('https://e.edu/news', inc, exc)).toBe(false);
    expect(matchesPatterns('https://e.edu/catalog/print/courses', inc, exc)).toBe(false);
    expect(matchesPatterns('https://e.edu/catalog/a.png', null, exc)).toBe(false);
    expect(compilePattern('(')).toBeNull();
  });
});

describe('linkScore and Frontier', () => {
  it('prefers links that look like catalog content', () => {
    expect(linkScore('Course Descriptions', 'https://e.edu/catalog/courses')).toBeGreaterThan(
      linkScore('Campus Life', 'https://e.edu/life'),
    );
    expect(linkScore('Transfer Credit Policy', 'https://e.edu/x')).toBeGreaterThanOrEqual(2);
    expect(linkScore('Parking', 'https://e.edu/parking')).toBe(0);
    expect(linkScore('', 'https://e.edu/apply')).toBe(0); // "ap" matches only as a whole word
  });

  it('pops the best-scored, shallowest, first-seen link and never repeats a URL', () => {
    const f = new Frontier(['https://e.edu/seen']);
    expect(f.push('https://e.edu/seen', 1, 9)).toBe(false);
    f.push('https://e.edu/a', 2, 1);
    f.push('https://e.edu/b', 1, 1);
    f.push('https://e.edu/c', 1, 5);
    f.push('https://e.edu/d', 1, 1);
    expect(f.pop()?.url).toBe('https://e.edu/c');
    expect(f.pop()?.url).toBe('https://e.edu/b');
    expect(f.pop()?.url).toBe('https://e.edu/d');
    expect(f.pop()?.url).toBe('https://e.edu/a');
    expect(f.pop()).toBeUndefined();
    expect(f.has('https://e.edu/a')).toBe(true);
  });

  it('spots PDF links and cleans text', () => {
    expect(isLikelyPdf('https://e.edu/catalog.PDF?v=2')).toBe(true);
    expect(isLikelyPdf('https://e.edu/catalog')).toBe(false);
    expect(cleanText('  A  \r\n\n\n\n B\u00a0C  ')).toBe('A\n\nB C');
  });
});
