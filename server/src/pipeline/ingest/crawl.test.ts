import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { crawlSource } from './crawl.js';
import { Job, emptyCounts } from '../../models/Job.js';
import { Page } from '../../models/Page.js';
import { Source } from '../../models/Source.js';
import { storage } from '../../storage/StorageService.js';
import { makeInstitution } from '../../test/helpers.js';
import { makeTextPdf } from '../../test/fixtures/pdf.js';

/** A tiny catalog site: a JavaScript-rendered home page, a course page, a private page, a PDF. */
let server: http.Server;
let base: string;
let pdf: Buffer;
const hits: string[] = [];

beforeAll(async () => {
  pdf = await makeTextPdf([['Transfer Guide', 'ENGL 1301 Composition I 3 Credit Hours']]);
  server = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    const send = (type: string, body: string | Buffer) => {
      res.writeHead(200, { 'content-type': type });
      res.end(body);
    };
    switch (req.url) {
      case '/robots.txt':
        return send('text/plain', 'User-agent: *\nDisallow: /private\n');
      case '/':
        // Links are injected by script, so a plain fetch would see none of them.
        return send(
          'text/html',
          `<html><head><title>Catalog Home</title></head><body><nav><a href="/private/staff">Staff</a></nav>
           <main><h1>Welcome</h1><p>Our catalog.</p><div id="links"></div></main>
           <script>document.getElementById('links').innerHTML =
             '<a href="/courses">Course Descriptions</a> <a href="/campus-life">Campus Life</a> <a href="/transfer-guide.pdf">Transfer guide (PDF)</a> <a href="https://other.example.com/x">Elsewhere</a>';
           </script></body></html>`,
        );
      case '/courses':
        return send(
          'text/html',
          `<html><head><title>Courses</title></head><body><header>Header junk</header><main>
           <h2>ENGL 1301 Composition I 3 Credit Hours</h2><p>Intensive study of writing.</p>
           <a href="/courses/engl-1302">ENGL 1302</a></main><footer>Footer junk</footer></body></html>`,
        );
      case '/courses/engl-1302':
        return send(
          'text/html',
          '<html><head><title>ENGL 1302</title></head><body><main>ENGL 1302 Composition II 3 Credit Hours</main></body></html>',
        );
      case '/campus-life':
        return send(
          'text/html',
          '<html><head><title>Life</title></head><body><main>Clubs and events.</main></body></html>',
        );
      case '/private/staff':
        return send('text/html', '<html><body><main>SECRET</main></body></html>');
      case '/transfer-guide.pdf':
        return send('application/pdf', pdf);
      default:
        res.writeHead(404);
        return res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(() => {
  hits.length = 0;
});

async function seedUrlSource(
  settings: Partial<{
    maxDepth: number;
    maxPages: number;
    includePattern: string | null;
    excludePattern: string | null;
  }> = {},
) {
  const institution = await makeInstitution('Crawl U');
  const source = await Source.create({
    institutionId: institution._id,
    type: 'url',
    seedUrl: `${base}/`,
    seedUrls: [`${base}/`],
    crawlSettings: {
      sameDomain: true,
      maxDepth: 2,
      maxPages: 50,
      includePattern: null,
      excludePattern: null,
      ...settings,
    },
    status: 'queued',
  });
  const job = await Job.create({
    institutionId: institution._id,
    sourceId: source._id,
    kind: 'ingest',
    counts: emptyCounts(50),
  });
  return { institution, source, job };
}

describe('crawlSource', () => {
  it('crawls rendered links in priority order, honours robots.txt and scope, and adopts a PDF', async () => {
    const { institution, source, job } = await seedUrlSource();
    const outcome = await crawlSource(source, job, { progressIntervalMs: 0 });
    expect(outcome).toBe('succeeded');

    const pages = await Page.find({ sourceId: source._id }).sort({ pageNumber: 1 });
    expect(pages.map((p) => p.url)).toEqual([
      `${base}/`,
      `${base}/courses`,
      `${base}/courses/engl-1302`,
      `${base}/campus-life`,
    ]);
    const courses = pages[1]!;
    expect(courses.title).toBe('Courses');
    expect(courses.text).toContain('ENGL 1301 Composition I 3 Credit Hours');
    expect(courses.text).not.toContain('Header junk');
    expect(courses.items.length).toBeGreaterThan(0);
    expect(courses.depth).toBe(1);
    expect(await storage.exists(courses.snapshotKey!)).toBe(true);
    expect(pages.every((p) => !p.url?.includes('/private'))).toBe(true);
    expect(hits).not.toContain('/private/staff');
    expect(hits.some((h) => h.startsWith('/robots.txt'))).toBe(true);

    // The PDF link became a PDF source of its own, queued for ingest.
    const adopted = await Source.findOne({ institutionId: institution._id, type: 'pdf' });
    expect(adopted).not.toBeNull();
    expect(adopted!.filename).toBe('transfer-guide.pdf');
    expect(adopted!.seedUrl).toBe(`${base}/transfer-guide.pdf`);
    expect(adopted!.pageCount).toBe(1);

    const done = await Job.findById(job._id);
    expect(done!.status).toBe('succeeded');
    expect(done!.counts.pagesProcessed).toBe(4);
    expect(done!.counts.pagesTotal).toBe(4);
    expect((await Source.findById(source._id))!.status).toBe('ready');
    expect((await Source.findById(source._id))!.pageCount).toBe(4);
  }, 60_000);

  it('stops at maxPages and respects depth and exclude patterns', async () => {
    const limited = await seedUrlSource({ maxPages: 2 });
    expect(await crawlSource(limited.source, limited.job, { progressIntervalMs: 0 })).toBe(
      'succeeded',
    );
    expect(await Page.countDocuments({ sourceId: limited.source._id })).toBe(2);

    const shallow = await seedUrlSource({ maxDepth: 1, excludePattern: 'campus' });
    expect(await crawlSource(shallow.source, shallow.job, { progressIntervalMs: 0 })).toBe(
      'succeeded',
    );
    const urls = (await Page.find({ sourceId: shallow.source._id })).map((p) => p.url);
    expect(urls).toContain(`${base}/courses`);
    expect(urls).not.toContain(`${base}/courses/engl-1302`); // depth 2
    expect(urls).not.toContain(`${base}/campus-life`); // excluded
  }, 60_000);

  it('resumes without refetching stored pages', async () => {
    const { source, job } = await seedUrlSource();
    await Page.create({
      institutionId: source.institutionId,
      sourceId: source._id,
      pageNumber: 1,
      width: 0,
      height: 0,
      text: 'already here',
      url: `${base}/`,
      depth: 0,
      links: [`${base}/courses`],
    });
    expect(await crawlSource(source, job, { progressIntervalMs: 0 })).toBe('succeeded');
    expect(hits.filter((h) => h === '/')).toHaveLength(0);
    const pages = await Page.find({ sourceId: source._id }).sort({ pageNumber: 1 });
    expect(pages[0]!.text).toBe('already here');
    expect(pages.map((p) => p.url)).toContain(`${base}/courses`);
  }, 60_000);

  it('honours a cancel request', async () => {
    const { source, job } = await seedUrlSource();
    await Job.updateOne({ _id: job._id }, { $set: { cancelRequested: true } });
    expect(await crawlSource(source, job, { progressIntervalMs: 0 })).toBe('cancelled');
    expect(await Page.countDocuments({ sourceId: source._id })).toBe(0);
    expect(new Types.ObjectId(source.id).equals(source._id)).toBe(true);
  }, 60_000);
});
