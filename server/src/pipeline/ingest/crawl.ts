import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { UPLOAD_LIMITS, type CrawlSettings } from '@tce/shared';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { Job, type JobDoc } from '../../models/Job.js';
import { lineItems, Page } from '../../models/Page.js';
import { Source, type SourceDoc } from '../../models/Source.js';
import { importPdfFile } from '../../services/pdfSource.js';
import { storage, storageKeys, UPLOAD_TMP_DIR } from '../../storage/StorageService.js';
import type { IngestHooks, IngestOutcome } from './ingestSource.js';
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

const MAX_LINKS_PER_PAGE = 500;
const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;

interface Extracted {
  title: string;
  text: string;
  links: { href: string; text: string }[];
}

/** Runs inside the page: the main content's visible text and every link. */
const EXTRACT_SCRIPT = `() => {
  const KILL = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'IFRAME', 'SVG', 'FORM', 'TEMPLATE', 'BUTTON']);
  const KILL_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'search', 'dialog']);
  const BLOCK = new Set(['P', 'DIV', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BR', 'SECTION', 'ARTICLE', 'UL', 'OL', 'TABLE', 'DT', 'DD', 'BLOCKQUOTE', 'PRE', 'HR', 'TD', 'TH', 'DETAILS', 'SUMMARY', 'MAIN', 'FIGCAPTION']);
  const root = document.querySelector('main, [role=main], article') || document.body;
  const out = [];
  const walk = (node) => {
    if (node.nodeType === 3) { out.push(node.nodeValue || ''); return; }
    if (node.nodeType !== 1) return;
    const el = node;
    if (KILL.has(el.tagName) || KILL_ROLES.has(el.getAttribute('role') || '')) return;
    const block = BLOCK.has(el.tagName);
    if (block) out.push('\\n');
    if (el.tagName === 'TD' || el.tagName === 'TH') out.push(' ');
    for (const child of el.childNodes) walk(child);
    if (block) out.push('\\n');
  };
  walk(root);
  const links = Array.from(document.querySelectorAll('a[href]')).slice(0, 2000).map((a) => ({
    href: a.href,
    text: (a.textContent || '').trim().slice(0, 200),
  }));
  return { title: document.title || '', text: out.join(''), links };
}`;

type RobotsRules = {
  isAllowed(url: string, ua: string): boolean | undefined;
  getCrawlDelay(ua: string): number | undefined;
};
// robots-parser is CommonJS with a loose type declaration; require it for a callable.
const robotsParser = createRequire(import.meta.url)('robots-parser') as (
  url: string,
  contents: string,
) => RobotsRules;

class RobotsCache {
  private readonly cache = new Map<string, RobotsRules | null>();

  async for(url: string): Promise<RobotsRules | null> {
    const origin = new URL(url).origin;
    if (this.cache.has(origin)) return this.cache.get(origin)!;
    let rules: RobotsRules | null = null;
    try {
      const res = await fetch(`${origin}/robots.txt`, {
        headers: { 'user-agent': env.CRAWL_USER_AGENT },
        signal: AbortSignal.timeout(10_000),
        redirect: 'follow',
      });
      if (res.ok) rules = robotsParser(`${origin}/robots.txt`, await res.text());
    } catch {
      rules = null; // unreachable robots.txt: crawl, politely
    }
    this.cache.set(origin, rules);
    return rules;
  }
}

/**
 * Crawls a URL source with Playwright's Chromium so JavaScript-rendered catalogs work. Links
 * are followed same-domain within the depth and page limits, relevant-looking links first,
 * robots.txt and a per-host delay are honoured, each page's cleaned text and HTML snapshot
 * are stored, and a link that serves a PDF becomes its own PDF source. Pages already stored
 * are not fetched again, so a resumed crawl continues.
 */
export async function crawlSource(
  source: SourceDoc,
  job: JobDoc,
  hooks: IngestHooks = {},
): Promise<IngestOutcome> {
  const log = logger.child({ sourceId: source.id, jobId: job.id, crawl: true });
  const settings: CrawlSettings = source.crawlSettings ?? {
    sameDomain: true,
    maxDepth: 2,
    maxPages: 200,
    includePattern: null,
    excludePattern: null,
  };
  const include = compilePattern(settings.includePattern);
  const exclude = compilePattern(settings.excludePattern);
  const seeds = source.seedUrls.map((u) => normalizeUrl(u)).filter((u): u is string => Boolean(u));
  const inScope = (url: string) =>
    seeds.some((seed) => sameDomain(url, seed)) && matchesPatterns(url, include, exclude);

  const finish = async (
    status: 'succeeded' | 'cancelled' | 'failed',
    crawled: number,
    error?: string,
  ) => {
    await Job.updateOne(
      { _id: job._id },
      {
        $set: {
          status,
          finishedAt: new Date(),
          'counts.pagesTotal': crawled,
          'counts.pagesProcessed': crawled,
        },
        ...(error ? { $push: { errorLog: { at: new Date(), message: error } } } : {}),
      },
    );
    await Source.updateOne(
      { _id: source._id },
      {
        $set: {
          status:
            status === 'succeeded' ? 'ready' : status === 'cancelled' ? 'cancelled' : 'failed',
          pageCount: crawled,
          error: error ?? null,
        },
      },
    );
    log.info({ status, crawled, error }, 'Crawl finished');
    return status;
  };
  if (seeds.length === 0) return finish('failed', 0, 'No crawlable seed URL');

  await Job.updateOne(
    { _id: job._id },
    {
      $set: {
        status: 'running',
        stage: 'ingest',
        startedAt: job.startedAt ?? new Date(),
        'counts.pagesTotal': settings.maxPages,
      },
    },
  );
  await Source.updateOne({ _id: source._id }, { $set: { status: 'ingesting', error: null } });

  // Resume: everything already stored is visited, and its links refill the frontier.
  const existing = await Page.find(
    { sourceId: source._id },
    { pageNumber: 1, url: 1, depth: 1, links: 1 },
  ).lean();
  const frontier = new Frontier(existing.map((p) => p.url).filter((u): u is string => Boolean(u)));
  let nextPage = existing.reduce((n, p) => Math.max(n, p.pageNumber), 0) + 1;
  let crawled = existing.length;
  for (const seed of seeds) frontier.push(seed, 0, 1000);
  for (const p of existing) {
    if ((p.depth ?? 0) >= settings.maxDepth) continue;
    for (const link of p.links ?? [])
      if (inScope(link)) frontier.push(link, (p.depth ?? 0) + 1, linkScore('', link));
  }
  if (crawled > 0) log.info({ crawled, frontier: frontier.size }, 'Resuming crawl');

  const robots = new RobotsCache();
  const lastHit = new Map<string, number>();
  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let lastKeepAlive = Date.now();
  const interval = hooks.progressIntervalMs ?? 250;
  let lastWrite = 0;
  const writeProgress = async (force = false) => {
    if (!force && Date.now() - lastWrite < interval) return;
    lastWrite = Date.now();
    await Job.updateOne({ _id: job._id }, { $set: { 'counts.pagesProcessed': crawled } });
  };

  try {
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      userAgent: env.CRAWL_USER_AGENT,
      viewport: { width: 1280, height: 900 },
    });
    await context.route('**/*', (route) => {
      const type = route.request().resourceType();
      if (type === 'image' || type === 'media' || type === 'font') return route.abort();
      return route.continue();
    });
    const page = await context.newPage();

    while (crawled < settings.maxPages) {
      const item = frontier.pop();
      if (!item) break;
      if (await Job.exists({ _id: job._id, cancelRequested: true })) {
        await context.close();
        return finish('cancelled', crawled);
      }
      const url = item.url;
      const rules = await robots.for(url);
      if (rules && rules.isAllowed(url, env.CRAWL_USER_AGENT) === false) {
        log.debug({ url }, 'Disallowed by robots.txt');
        continue;
      }
      const host = new URL(url).host;
      const delay = Math.min(
        10_000,
        Math.max(env.CRAWL_DELAY_MS, (rules?.getCrawlDelay(env.CRAWL_USER_AGENT) ?? 0) * 1000),
      );
      const wait = (lastHit.get(host) ?? 0) + delay - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastHit.set(host, Date.now());

      try {
        if (isLikelyPdf(url)) {
          await adoptPdf(source, url, log);
          continue;
        }
        const response = await page.goto(url, {
          waitUntil: 'domcontentloaded',
          timeout: env.CRAWL_PAGE_TIMEOUT_MS,
        });
        await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
        const contentType = response?.headers()['content-type'] ?? '';
        if (/application\/pdf/i.test(contentType)) {
          await adoptPdf(source, url, log);
          continue;
        }
        if (response && !response.ok()) {
          await Job.updateOne(
            { _id: job._id },
            {
              $push: { errorLog: { at: new Date(), message: `${url}: HTTP ${response.status()}` } },
            },
          );
          continue;
        }
        if (contentType && !/text\/html|application\/xhtml/i.test(contentType)) continue;

        const extracted = (await page.evaluate(`(${EXTRACT_SCRIPT})()`)) as Extracted;
        const text = cleanText(extracted.text);
        const html = await page.content();
        const pageNumber = nextPage++;
        const snapshotKey = storageKeys.pageSnapshot(
          source.institutionId.toString(),
          source.id,
          pageNumber,
        );
        await storage.putBuffer(
          snapshotKey,
          Buffer.from(html.slice(0, MAX_SNAPSHOT_BYTES), 'utf8'),
        );

        const outLinks: string[] = [];
        const scored: { url: string; score: number }[] = [];
        for (const link of extracted.links) {
          const normalized = normalizeUrl(link.href, url);
          if (!normalized || normalized === url || !inScope(normalized)) continue;
          if (outLinks.length < MAX_LINKS_PER_PAGE && !outLinks.includes(normalized))
            outLinks.push(normalized);
          scored.push({ url: normalized, score: linkScore(link.text, normalized) });
        }
        await Page.updateOne(
          { sourceId: source._id, pageNumber },
          {
            $set: {
              width: 0,
              height: 0,
              text,
              items: lineItems(text),
              charCount: text.replace(/\s/g, '').length,
              hasImages: false,
              isScanned: false,
              imageKey: null,
              error: null,
              url,
              title: extracted.title.slice(0, 300) || null,
              snapshotKey,
              depth: item.depth,
              links: outLinks,
            },
            $setOnInsert: { institutionId: source.institutionId },
          },
          { upsert: true },
        );
        crawled++;
        if (item.depth < settings.maxDepth) {
          for (const l of scored) frontier.push(l.url, item.depth + 1, l.score);
        }
        log.debug({ url, pageNumber, chars: text.length, links: outLinks.length }, 'Crawled page');
      } catch (err) {
        const reason = err instanceof Error ? err.message.split('\n')[0] : String(err);
        log.warn({ url, err }, 'Page could not be crawled');
        await Job.updateOne(
          { _id: job._id },
          { $push: { errorLog: { at: new Date(), message: `${url}: ${reason}` } } },
        );
      }
      await writeProgress();
      if (hooks.keepAlive && Date.now() - lastKeepAlive > 10_000) {
        await hooks.keepAlive();
        lastKeepAlive = Date.now();
      }
    }
    await writeProgress(true);
    return finish('succeeded', crawled);
  } catch (err) {
    return finish('failed', crawled, err instanceof Error ? err.message : String(err));
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

/** Downloads a PDF found while crawling and queues it as a source of its own. */
async function adoptPdf(source: SourceDoc, url: string, log: typeof logger): Promise<void> {
  const res = await fetch(url, {
    headers: { 'user-agent': env.CRAWL_USER_AGENT },
    signal: AbortSignal.timeout(env.CRAWL_PAGE_TIMEOUT_MS * 4),
    redirect: 'follow',
  });
  if (!res.ok || !res.body) throw new Error(`PDF download failed: HTTP ${res.status}`);
  const length = Number(res.headers.get('content-length') ?? 0);
  if (length > UPLOAD_LIMITS.maxFileBytes) throw new Error('PDF larger than the upload limit');
  const tmp = path.join(UPLOAD_TMP_DIR, `${randomUUID()}.pdf`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > UPLOAD_LIMITS.maxFileBytes)
    throw new Error('PDF larger than the upload limit');
  await fsp.writeFile(tmp, bytes);
  const filename = decodeURIComponent(path.basename(new URL(url).pathname)) || 'download.pdf';
  const result = await importPdfFile({
    institutionId: source.institutionId.toString(),
    userId: source.uploadedBy ? source.uploadedBy.toString() : null,
    path: tmp,
    filename,
    sizeBytes: bytes.length,
    originUrl: url,
  });
  log.info(
    { url, filename, reused: result.reused, error: result.error },
    'PDF link adopted as a source',
  );
}
