import request from 'supertest';
import mongoose from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { AGENDA_COLLECTION } from '../jobs/agenda.js';
import { Job } from '../models/Job.js';
import { Page } from '../models/Page.js';
import { Source } from '../models/Source.js';
import { ingestSource } from '../pipeline/ingest/ingestSource.js';
import { storage, storageKeys } from '../storage/StorageService.js';
import { makeMixedPdf } from '../test/fixtures/pdf.js';
import { login, makeInstitution, makeUser, type InstitutionDocLike } from '../test/helpers.js';

const app = createApp();
let inst: InstitutionDocLike;
let other: InstitutionDocLike;
let admin: string;
let otherAdmin: string;
let superAdmin: string;
let pdf: Buffer;

beforeEach(async () => {
  inst = await makeInstitution('Alpha University');
  other = await makeInstitution('Beta College');
  await makeUser('alpha@example.edu', 'client_admin', inst._id);
  await makeUser('beta@example.edu', 'client_admin', other._id);
  await makeUser('root@example.com', 'super_admin');
  admin = await login(app, 'alpha@example.edu');
  otherAdmin = await login(app, 'beta@example.edu');
  superAdmin = await login(app, 'root@example.com');
  pdf ??= await makeMixedPdf();
});

const base = () => `/api/institutions/${inst.id}/sources`;

function upload(cookie: string, files: { buf: Buffer; name: string; type?: string }[]) {
  let req = request(app).post(base()).set('Cookie', cookie);
  for (const f of files) {
    req = req.attach('files', f.buf, {
      filename: f.name,
      contentType: f.type ?? 'application/pdf',
    });
  }
  return req;
}

async function queuedAgendaJobs() {
  return mongoose.connection
    .db!.collection(AGENDA_COLLECTION)
    .find({ name: 'source.ingest' })
    .toArray();
}

describe('POST /sources', () => {
  it('stores the file, creates a queued job and enqueues it', async () => {
    const res = await upload(admin, [{ buf: pdf, name: 'catalog.pdf' }]);
    expect(res.status).toBe(201);
    const [item] = res.body.items;
    expect(item.error).toBeNull();
    expect(item.reused).toBe(false);
    expect(item.source).toMatchObject({
      status: 'queued',
      pageCount: 3,
      filename: 'catalog.pdf',
      type: 'pdf',
    });
    expect(item.source.sizeBytes).toBe(pdf.length);
    expect(item.job).toMatchObject({ status: 'queued', kind: 'ingest', stage: 'ingest' });
    expect(item.job.counts.pagesTotal).toBe(3);

    const stored = await Source.findById(item.source.id);
    expect(stored!.storageKey).toBe(storageKeys.original(inst.id, item.source.id));
    expect(await storage.exists(stored!.storageKey!)).toBe(true);

    const queued = await queuedAgendaJobs();
    expect(queued).toHaveLength(1);
    expect(queued[0]!.data).toEqual({ sourceId: item.source.id, jobId: item.job.id });
  });

  it('reuses an identical file instead of creating a second source', async () => {
    const first = await upload(admin, [{ buf: pdf, name: 'catalog.pdf' }]);
    const again = await upload(admin, [{ buf: pdf, name: 'renamed.pdf' }]);
    expect(again.status).toBe(201);
    expect(again.body.items[0].reused).toBe(true);
    expect(again.body.items[0].source.id).toBe(first.body.items[0].source.id);
    expect(await Source.countDocuments({ institutionId: inst._id })).toBe(1);
    expect(await queuedAgendaJobs()).toHaveLength(1);
  });

  it('reports a bad file per item without failing the batch', async () => {
    const res = await upload(admin, [
      { buf: Buffer.from('definitely not a pdf'), name: 'notes.pdf' },
      { buf: pdf, name: 'catalog.pdf' },
    ]);
    expect(res.status).toBe(201);
    expect(res.body.items[0]).toMatchObject({
      filename: 'notes.pdf',
      source: null,
      error: 'Not a PDF file',
    });
    expect(res.body.items[1].source.status).toBe('queued');
  });

  it('rejects files that are not PDFs by name or type', async () => {
    const res = await upload(admin, [
      { buf: Buffer.from('hi'), name: 'notes.txt', type: 'text/plain' },
    ]);
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('unsupported_type');
  });

  it('requires at least one file', async () => {
    const res = await request(app).post(base()).set('Cookie', admin);
    expect(res.status).toBe(400);
  });

  it('enforces workspace isolation', async () => {
    expect((await upload(otherAdmin, [{ buf: pdf, name: 'x.pdf' }])).status).toBe(403);
    expect((await request(app).get(base()).set('Cookie', otherAdmin)).status).toBe(403);
    expect((await request(app).get(base())).status).toBe(401);
    expect((await upload(superAdmin, [{ buf: pdf, name: 'x.pdf' }])).status).toBe(201);
  });
});

describe('a source after ingest', () => {
  it('lists, serves the file, pages and images, and supports retry, cancel and delete', async () => {
    const up = await upload(admin, [{ buf: pdf, name: 'catalog.pdf' }]);
    const { source, job } = up.body.items[0];
    expect(await ingestSource(source.id, job.id, { progressIntervalMs: 0 })).toBe('succeeded');

    const list = await request(app).get(base()).set('Cookie', admin);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({
      id: source.id,
      status: 'ready',
      scannedPageCount: 1,
    });
    expect(list.body.items[0].job).toMatchObject({ id: job.id, status: 'succeeded' });
    expect(list.body.items[0].job.counts.pagesProcessed).toBe(3);

    const one = await request(app).get(`${base()}/${source.id}`).set('Cookie', admin);
    expect(one.status).toBe(200);
    expect(one.body.source.job.status).toBe('succeeded');

    const file = await request(app)
      .get(`${base()}/${source.id}/file`)
      .set('Cookie', admin)
      .buffer(true);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(Number(file.headers['content-length'])).toBe(pdf.length);
    expect(file.headers['accept-ranges']).toBe('bytes');

    const pages = await request(app).get(`${base()}/${source.id}/pages`).set('Cookie', admin);
    expect(pages.body.items.map((p: { isScanned: boolean }) => p.isScanned)).toEqual([
      false,
      true,
      false,
    ]);
    expect(pages.body.items[1]).toMatchObject({ pageNumber: 2, hasImage: true, charCount: 0 });

    const page1 = await request(app).get(`${base()}/${source.id}/pages/1`).set('Cookie', admin);
    expect(page1.body.page.text).toContain('First page has text');
    expect(page1.body.page.items.length).toBeGreaterThan(0);
    expect(page1.body.page.width).toBe(612);

    const image = await request(app)
      .get(`${base()}/${source.id}/pages/2/image`)
      .set('Cookie', admin)
      .buffer(true);
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(
      (await request(app).get(`${base()}/${source.id}/pages/1/image`).set('Cookie', admin)).status,
    ).toBe(404);
    expect(
      (await request(app).get(`${base()}/${source.id}/pages/99`).set('Cookie', admin)).status,
    ).toBe(404);

    // Nothing is running, so there is nothing to cancel.
    expect(
      (await request(app).post(`${base()}/${source.id}/cancel`).set('Cookie', admin)).status,
    ).toBe(409);

    // Retry queues a fresh job; cancelling a queued job removes it from the queue.
    const retry = await request(app).post(`${base()}/${source.id}/retry`).set('Cookie', admin);
    expect(retry.status).toBe(201);
    expect(retry.body.source.status).toBe('queued');
    expect(retry.body.source.job.status).toBe('queued');
    expect(retry.body.source.job.id).not.toBe(job.id);
    expect(await queuedAgendaJobs()).toHaveLength(1);
    const cancel = await request(app).post(`${base()}/${source.id}/cancel`).set('Cookie', admin);
    expect(cancel.status).toBe(200);
    expect(cancel.body.source.status).toBe('cancelled');
    expect(cancel.body.source.job.status).toBe('cancelled');
    expect(await queuedAgendaJobs()).toHaveLength(0);

    // Page range must fit the document.
    const range = await request(app)
      .patch(`${base()}/${source.id}`)
      .set('Cookie', admin)
      .send({ pageRange: { from: 1, to: 2 } });
    expect(range.status).toBe(200);
    expect(range.body.source.pageRange).toEqual({ from: 1, to: 2 });
    const bad = await request(app)
      .patch(`${base()}/${source.id}`)
      .set('Cookie', admin)
      .send({ pageRange: { from: 1, to: 9 } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.issues[0].path).toBe('pageRange.to');

    // Other workspaces cannot see it, by either path.
    expect(
      (await request(app).get(`${base()}/${source.id}`).set('Cookie', otherAdmin)).status,
    ).toBe(403);
    const crossPath = `/api/institutions/${other.id}/sources/${source.id}`;
    expect((await request(app).get(crossPath).set('Cookie', otherAdmin)).status).toBe(404);

    const del = await request(app).delete(`${base()}/${source.id}`).set('Cookie', admin);
    expect(del.status).toBe(204);
    expect(await Source.countDocuments({ _id: source.id })).toBe(0);
    expect(await Page.countDocuments({ sourceId: source.id })).toBe(0);
    expect(await Job.countDocuments({ sourceId: source.id })).toBe(0);
    expect(await storage.exists(storageKeys.original(inst.id, source.id))).toBe(false);
    expect((await request(app).get(`${base()}/${source.id}`).set('Cookie', admin)).status).toBe(
      404,
    );
  });

  it('refuses to delete while a job is running', async () => {
    const up = await upload(admin, [{ buf: pdf, name: 'catalog.pdf' }]);
    const { source, job } = up.body.items[0];
    await Job.updateOne({ _id: job.id }, { $set: { status: 'running' } });
    expect((await request(app).delete(`${base()}/${source.id}`).set('Cookie', admin)).status).toBe(
      409,
    );
    // A running job is asked to stop rather than removed.
    const cancel = await request(app).post(`${base()}/${source.id}/cancel`).set('Cookie', admin);
    expect(cancel.status).toBe(200);
    expect(cancel.body.source.job).toMatchObject({ status: 'running', cancelRequested: true });
  });
});
