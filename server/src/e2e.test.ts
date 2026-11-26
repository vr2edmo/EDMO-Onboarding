import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { exportDocumentSchema, type ExportDocument } from '@tce/shared';
import { createApp } from './app.js';
import { setLLMProviderForTests } from './llm/index.js';
import { ingestSource } from './pipeline/ingest/ingestSource.js';
import { runExtractJob } from './pipeline/runExtract.js';
import { makeTextPdf } from './test/fixtures/pdf.js';
import { login, makeInstitution, makeUser, type InstitutionDocLike } from './test/helpers.js';
import { ScriptedProvider, coursesByRegex } from './test/scriptedProvider.js';

/**
 * The whole journey through the HTTP API: upload a catalog, read it, extract courses with a
 * scripted model, review (edit one field, verify one record), check the metrics against a
 * hand count, and export, validating the file against the documented schema.
 */
const CATALOG = [
  ['Academic Calendar 2026-2027', 'Fall classes begin August 24'],
  [
    'ENGL 1301 Composition I 3 Credit Hours',
    'Intensive study of and practice in writing processes.',
    'ENGL 1302 Composition II 3 Credit Hours',
    'Research-based expository and persuasive texts.',
  ],
  [
    'MATH 1314 College Algebra 3 Credit Hours',
    'Quadratic equations, functions, and systems of equations.',
  ],
];

const app = createApp();
let inst: InstitutionDocLike;
let admin: string;

beforeEach(async () => {
  inst = await makeInstitution('End to End University');
  await makeUser('e2e@example.edu', 'client_admin', inst._id);
  admin = await login(app, 'e2e@example.edu');
  setLLMProviderForTests(
    new ScriptedProvider({
      labelFor: (t) => (/Credit Hours/.test(t) ? ['course_descriptions'] : ['irrelevant']),
      coursesFor: coursesByRegex,
    }),
  );
});

describe('upload → extract → review → export', () => {
  it('works end to end and the export validates against the schema', async () => {
    const base = `/api/institutions/${inst.id}`;

    // 1. Upload and read the PDF.
    const pdf = await makeTextPdf(CATALOG);
    const up = await request(app)
      .post(`${base}/sources`)
      .set('Cookie', admin)
      .attach('files', pdf, { filename: 'catalog.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    const { source, job: ingestJob } = up.body.items[0];
    expect(await ingestSource(source.id, ingestJob.id, { progressIntervalMs: 0 })).toBe(
      'succeeded',
    );

    // 2. Estimate, start and run the extraction.
    const est = await request(app)
      .get(`${base}/sources/${source.id}/estimate`)
      .set('Cookie', admin);
    expect(est.body.estimate.blocked).toBeNull();
    const start = await request(app)
      .post(`${base}/sources/${source.id}/extract`)
      .set('Cookie', admin);
    expect(start.status).toBe(201);
    expect(await runExtractJob(start.body.source.job.id)).toBe('succeeded');

    // 3. Review: three courses came out; edit one field and verify one record.
    const list = await request(app).get(`${base}/records?bucket=course`).set('Cookie', admin);
    const keys = list.body.items.map((r: { key: string }) => r.key);
    expect(keys).toEqual(['ENGL 1301', 'ENGL 1302', 'MATH 1314']);
    const [engl1301, engl1302] = list.body.items as { id: string }[];
    const edit = await request(app)
      .patch(`${base}/records/${engl1301!.id}/fields/creditsMin`)
      .set('Cookie', admin)
      .send({ value: 4 });
    expect(edit.status).toBe(200);
    const verify = await request(app)
      .post(`${base}/records/${engl1302!.id}/verify`)
      .set('Cookie', admin);
    expect(verify.body.record.reviewStatus).toBe('verified');

    // 4. Metrics against a hand count: 3 courses, 1 verified, 2 reviewed (edited + verified),
    //    all high confidence, one AI value changed out of the values the model produced.
    const metrics = await request(app).get(`${base}/metrics`).set('Cookie', admin);
    expect(metrics.status).toBe(200);
    const m = metrics.body.metrics;
    expect(m.buckets.course).toMatchObject({
      extracted: 3,
      manual: 0,
      highConfidencePct: 100,
      openConflicts: 0,
      correctedFields: 1,
    });
    expect(m.buckets.course.reviewedPct).toBeCloseTo((2 / 3) * 100, 5);
    expect(m.buckets.course.verifiedPct).toBeCloseTo((1 / 3) * 100, 5);
    expect(m.buckets.course.aiFields).toBeGreaterThan(3);
    expect(m.buckets.course.correctionRatePct).toBeCloseTo(
      (1 / m.buckets.course.aiFields) * 100,
      5,
    );
    expect(m.total.extracted).toBe(3);
    expect(m.buckets.program.extracted).toBe(0);
    expect(m.jobs.extractionRuns).toBe(1);
    expect(m.jobs.totalSeconds).toBeGreaterThanOrEqual(0);
    expect(m.jobs.llmCostUsd).toBe(0);

    // 5. Export everything, then verified only; both validate against the schema.
    const all = await request(app).get(`${base}/export`).set('Cookie', admin);
    expect(all.status).toBe(200);
    expect(all.headers['content-disposition']).toMatch(
      /attachment; filename="end-to-end-university-2026-2027\.json"/,
    );
    const doc = exportDocumentSchema.parse(JSON.parse(all.text)) as ExportDocument;
    expect(doc.schemaVersion).toBe('1.0');
    expect(doc.institution.name).toBe('End to End University');
    expect(doc.sources).toHaveLength(1);
    expect(doc.counts.course).toBe(3);
    expect(doc.courses).toHaveLength(3);
    expect(doc.programs).toEqual([]);
    const exported = doc.courses.find((c) => c.key === 'ENGL 1301')!;
    expect(exported.values.creditsMin).toBe(4);
    expect(exported.fields.creditsMin).toMatchObject({ status: 'edited', extractedValue: 3 });
    expect(exported.fields.title!.provenance[0]).toMatchObject({
      sourceId: source.id,
      page: 2,
      url: null,
    });
    expect(exported.fields.title!.provenance[0]!.quote.length).toBeGreaterThan(0);

    const verifiedOnly = await request(app)
      .get(`${base}/export?verifiedOnly=1&buckets=course,program`)
      .set('Cookie', admin);
    expect(verifiedOnly.headers['content-disposition']).toMatch(/-verified\.json"/);
    const vdoc = exportDocumentSchema.parse(JSON.parse(verifiedOnly.text));
    expect(vdoc.options).toEqual({ verifiedOnly: true, buckets: ['course', 'program'] });
    expect(vdoc.courses.map((c) => c.key)).toEqual(['ENGL 1302']);
    expect(vdoc.courses[0]!.reviewStatus).toBe('verified');
    expect(vdoc.counts).toEqual({
      course: 1,
      program: 0,
      transfer_policy: 0,
      credit_by_exam: 0,
      equivalency: 0,
    });

    // 6. Another workspace sees none of it.
    const other = await makeInstitution('Other');
    await makeUser('other@example.edu', 'client_admin', other._id);
    const otherAdmin = await login(app, 'other@example.edu');
    expect((await request(app).get(`${base}/export`).set('Cookie', otherAdmin)).status).toBe(403);
    const theirs = await request(app)
      .get(`/api/institutions/${other.id}/export`)
      .set('Cookie', otherAdmin);
    expect(exportDocumentSchema.parse(JSON.parse(theirs.text)).courses).toEqual([]);
  });

  it('refuses a bad export query', async () => {
    const res = await request(app)
      .get(`/api/institutions/${inst.id}/export?buckets=nope`)
      .set('Cookie', admin);
    expect(res.status).toBe(400);
  });
});
