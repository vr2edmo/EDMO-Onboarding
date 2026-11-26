/** A loose regex for a quote: words in order, any whitespace between them. */
export function quoteRegex(quote: string): RegExp | null {
  const parts = quote.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  const escaped = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  try {
    return new RegExp(escaped, 'i');
  } catch {
    return null;
  }
}

export interface QuoteSplit {
  before: string;
  hit: string | null;
  after: string;
  found: boolean;
}

/** Splits page text around the first match of the quote, for rendering a highlight. */
export function splitByQuote(text: string, quote: string | null): QuoteSplit {
  const re = quote ? quoteRegex(quote) : null;
  const m = re ? re.exec(text) : null;
  if (!m) return { before: text, hit: null, after: '', found: false };
  return {
    before: text.slice(0, m.index),
    hit: m[0],
    after: text.slice(m.index + m[0].length),
    found: true,
  };
}
