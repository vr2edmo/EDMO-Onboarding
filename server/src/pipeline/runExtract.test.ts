import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { setLLMProviderForTests } from '../llm/index.js';
import { Job, emptyCounts, type JobDoc } from '../models/Job.js';
import { Page } from '../models/Page.js';
import { RecordModel } from '../models/Record.js';
import { Source, type SourceDoc } from '../models/Source.js';
import { storage, storageKeys } from '../storage/StorageService.js';
import { ingestSource } from './ingest/ingestSource.js';
import { runExtractJob } from './runExtract.js';
import { makeTextPdf } from '../test/fixtures/pdf.js';
import { login, makeInstitution, makeUser, type InstitutionDocLike } from '../test/helpers.js';
import { ScriptedProvider, coursesByRegex } from '../test/scriptedProvider.js';
import { AGENDA_COLLECTION } from '../jobs/agenda.js';

// A small catalog: a calendar page, three pages of courses (one course straddles pages 3-4).
const CATALOG = [
  [
    'Academic Calendar 2026-2027',
    'Fall classes begin August 24',
    'Thanksgiving holiday November 26',
  ],
  [
    'ENGL 1301 Composition I 3 Credit Hours',
    'Intensive study of and practice in writing processes.',
    'ENGL 1302 Composition II 3 Credit Hours',
    'Research-based expository and persuasive texts.',
  ],
  [
    'MATH 1314 College Algebra 3 Credit Hours',
    'Quadratic equations, functions, and systems of equations.',
    'HIST 1301 United States History I 3 Credit Hours',
    'United States history from the colonial period',
  ],
  [
    'through the Civil War and Reconstruction.',
    'BIOL 1406 Biology for Science Majors I 4 Credit Hours',
    'Cell structure, genetics, and evolution; includes laboratory.',
  ],
];

const app = createApp();
let inst: InstitutionDocLike;
let admin: string;
let source: SourceDoc;
let provider: ScriptedProvider;

function labelFor(text: string) {
  return /Credit Hours/.test(text) ? (['course_descriptions'] as const) : (['irrelevant'] as const);
}

/** Uploads a generated PDF as a source of the test institution and reads its pages. */
async function ingestCatalog(pages: string[][], filename: string, hashChar: string) {
  const pdf = await makeTextPdf(pages);
  const doc = await Source.create({
    institutionId: inst._id,
    type: 'pdf',
    filename,
    fileHash: hashChar.repeat(64),
    sizeBytes: pdf.length,
    pageCount: pages.length,
    status: 'queued',
  });
  const tmp = path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'tce-x-')), 'c.pdf');
  await fsp.writeFile(tmp, pdf);
  const key = storageKeys.original(inst.id, doc.id);
  await storage.importFile(key, tmp);
  doc.storageKey = key;
  await doc.save();
  const ingest = await Job.create({
    institutionId: inst._id,
    sourceId: doc._id,
    kind: 'ingest',
    counts: emptyCounts(pages.length),
  });
  expect(await ingestSource(doc.id, ingest.id, { progressIntervalMs: 0 })).toBe('succeeded');
  return (await Source.findById(doc._id))!;
}

beforeEach(async () => {
  inst = await makeInstitution('Extract U');
  await makeUser('x@example.edu', 'client_admin', inst._id);
  admin = await login(app, 'x@example.edu');
  source = await ingestCatalog(CATALOG, 'catalog.pdf', 'h');
  provider = new ScriptedProvider({
    labelFor: (t) => [...labelFor(t)],
    coursesFor: coursesByRegex,
  });
  setLLMProviderForTests(provider);
});

afterEach(() => setLLMProviderForTests(null));

async function makeExtractJob(
  extra: Partial<{ budgetUsd: number; source: SourceDoc }> = {},
): Promise<JobDoc> {
  const { source: src = source, ...rest } = extra;
  return Job.create({
    institutionId: inst._id,
    sourceId: src._id,
    kind: 'extract',
    stage: 'classify',
    counts: emptyCounts(src.pageCount ?? 0),
    budgetUsd: 10,
    ...rest,
  });
}

describe('runExtractJob', () => {
  it('classifies, chunks, extracts, verifies and merges courses', async () => {
    const job = await makeExtractJob();
    expect(await runExtractJob(job.id)).toBe('succeeded');

    const done = await Job.findById(job._id);
    expect(done!.status).toBe('succeeded');
    expect(done!.stage).toBe('extract');
    expect(done!.counts.pagesClassified).toBe(4);
    expect(done!.counts.pagesByLabel.course_descriptions).toBe(3);
    expect(done!.counts.pagesByLabel.irrelevant).toBe(1);
    expect(done!.chunks).toHaveLength(1);
    expect(done!.chunks[0]).toMatchObject({
      id: 'course:2-4',
      from: 2,
      to: 4,
      status: 'done',
      records: 5,
    });
    expect(done!.counts.chunksDone).toBe(1);
    expect(done!.counts.recordsByBucket.course).toBe(5);
    expect(done!.tokens.input).toBeGreaterThan(0);

    const pages = await Page.find({ sourceId: source._id }).sort({ pageNumber: 1 });
    expect(pages.map((p) => p.labels)).toEqual([
      ['irrelevant'],
      ['course_descriptions'],
      ['course_descriptions'],
      ['course_descriptions'],
    ]);

    const records = await RecordModel.find({ institutionId: inst._id, bucket: 'course' }).sort({
      key: 1,
    });
    expect(records.map((r) => r.key)).toEqual([
      'BIOL 1406',
      'ENGL 1301',
      'ENGL 1302',
      'HIST 1301',
      'MATH 1314',
    ]);
    const engl = records.find((r) => r.key === 'ENGL 1301')!;
    const title = engl.fields.get('title')!;
    expect(title.value).toBe('Composition I');
    expect(title.confidence).toBe('high');
    expect(title.provenance[0]).toMatchObject({
      page: 2,
      found: true,
      quote: 'ENGL 1301 Composition I 3 Credit Hours',
    });
    expect(title.provenance[0]!.boxes!.length).toBeGreaterThan(0);
    expect(engl.fields.get('creditsMin')!.value).toBe(3);
    expect(engl.rollup).toMatchObject({
      confidence: 'high',
      hasConflict: false,
      sourceNotFound: false,
    });
    expect(engl.reviewStatus).toBe('unreviewed');
  });

  it('stops at the budget cap and marks the remaining chunks skipped', async () => {
    provider = new ScriptedProvider({
      labelFor: (t) => [...labelFor(t)],
      coursesFor: coursesByRegex,
      costPerCall: 4,
    });
    setLLMProviderForTests(provider);
    const job = await makeExtractJob({ budgetUsd: 5 });
    expect(await runExtractJob(job.id)).toBe('failed');
    const done = await Job.findById(job._id);
    expect(done!.errorLog.at(-1)!.message).toMatch(/Budget of \$5\.00 exceeded/);
    expect(done!.actualCostUsd).toBeGreaterThan(5);
    // One classify batch ($4) fit; the first chunk's call pushed it over, before any merge.
    expect(provider.calls.filter((c) => c.purpose === 'extract')).toHaveLength(1);
    expect(done!.chunks[0]).toMatchObject({ status: 'skipped', error: 'Budget exceeded' });
    expect(await RecordModel.countDocuments({ institutionId: inst._id })).toBe(0);
  });

  it('honours a cancel request', async () => {
    const job = await makeExtractJob();
    await Job.updateOne({ _id: job._id }, { $set: { cancelRequested: true } });
    expect(await runExtractJob(job.id)).toBe('cancelled');
  });

  it('records a failed chunk, then retries only that chunk', async () => {
    provider = new ScriptedProvider({
      labelFor: (t) => [...labelFor(t)],
      coursesFor: coursesByRegex,
      failExtractCall: 1,
    });
    setLLMProviderForTests(provider);
    const job = await makeExtractJob();
    expect(await runExtractJob(job.id)).toBe('succeeded');
    let doc = await Job.findById(job._id);
    expect(doc!.chunks[0]).toMatchObject({ status: 'failed', error: 'scripted failure' });
    expect(doc!.counts.chunksFailed).toBe(1);

    expect(await runExtractJob(job.id, { chunkIds: ['course:2-4'] })).toBe('succeeded');
    doc = await Job.findById(job._id);
    expect(doc!.chunks[0]).toMatchObject({ status: 'done', records: 5 });
    expect(provider.calls.filter((c) => c.purpose === 'classify')).toHaveLength(1); // not re-classified
    expect(await RecordModel.countDocuments({ institutionId: inst._id })).toBe(5);
  });

  it('re-running the same source does not duplicate records', async () => {
    const first = await makeExtractJob();
    await runExtractJob(first.id);
    const second = await makeExtractJob();
    await runExtractJob(second.id);
    expect(await RecordModel.countDocuments({ institutionId: inst._id })).toBe(5);
    const done = await Job.findById(second._id);
    expect(done!.counts.recordsByBucket.course).toBe(0); // nothing new
    expect(provider.calls.filter((c) => c.purpose === 'classify')).toHaveLength(1); // labels kept
  });
});

describe('other buckets', () => {
  it('extracts policies and exam rows into their buckets, in order after courses', async () => {
    const extra = await makeTextPdf([
      [
        'Transfer Credit Policies',
        'A maximum of 135 quarter units of transfer credit may be applied toward a bachelor degree.',
      ],
      [
        'Advanced Placement Credit',
        'AP Biology Score of 4 BIO 100 4.5 units',
        'AP Calculus AB Score of 3 MTH 220 4.5 units',
      ],
    ]);
    const extraSource = await Source.create({
      institutionId: inst._id,
      type: 'pdf',
      filename: 'policies.pdf',
      fileHash: 'p'.repeat(64),
      sizeBytes: extra.length,
      pageCount: 2,
      status: 'queued',
    });
    const tmp = path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'tce-x-')), 'p.pdf');
    await fsp.writeFile(tmp, extra);
    const key = storageKeys.original(inst.id, extraSource.id);
    await storage.importFile(key, tmp);
    extraSource.storageKey = key;
    await extraSource.save();
    const ingest = await Job.create({
      institutionId: inst._id,
      sourceId: extraSource._id,
      kind: 'ingest',
      counts: emptyCounts(2),
    });
    expect(await ingestSource(extraSource.id, ingest.id, { progressIntervalMs: 0 })).toBe(
      'succeeded',
    );

    provider = new ScriptedProvider({
      labelFor: (t) =>
        /transfer credit/i.test(t)
          ? ['transfer_policy']
          : /Score of/.test(t)
            ? ['credit_by_exam']
            : ['irrelevant'],
      coursesFor: coursesByRegex,
      outputFor: (schemaName, pages) => {
        if (schemaName === 'transfer_policies') {
          const line = pages[0]!.text.split('\n').find((l) => /maximum of/.test(l))!;
          return {
            policies: [
              {
                policyType: 'max_transfer_credits',
                summary: 'At most 135 quarter units transfer.',
                numericValue: 135,
                unit: 'quarter units',
                gradeValue: null,
                appliesTo: 'bachelor degree',
                conditions: null,
                exceptions: null,
                pageNumber: pages[0]!.pageNumber,
                quote: line,
                fieldQuotes: { numericValue: '135 quarter units', gradeValue: null },
                confidence: { overall: 'high', policyType: 'high', numericValue: 'high' },
              },
            ],
          };
        }
        if (schemaName === 'credit_by_exam') {
          const rows = pages[0]!.text
            .split('\n')
            .filter((l) => /Score of/.test(l))
            .map((line) => {
              const m = /^AP (.+?) Score of (\d) ([A-Z]{3} \d{3}) ([\d.]+) units$/.exec(line)!;
              return {
                examProgram: 'AP',
                examName: m[1],
                minScore: Number(m[2]),
                equivalentCourses: [m[3]],
                creditsAwarded: Number(m[4]),
                genEdSatisfied: null,
                expiration: null,
                notes: null,
                pageNumber: pages[0]!.pageNumber,
                quote: line,
                fieldQuotes: { minScore: `Score of ${m[2]}`, creditsAwarded: `${m[4]} units` },
                confidence: { overall: 'high', minScore: 'high', creditsAwarded: 'high' },
              };
            });
          return { rows };
        }
        return { programs: [] };
      },
    });
    setLLMProviderForTests(provider);

    const job = await Job.create({
      institutionId: inst._id,
      sourceId: extraSource._id,
      kind: 'extract',
      stage: 'classify',
      counts: emptyCounts(2),
      budgetUsd: 10,
    });
    expect(await runExtractJob(job.id)).toBe('succeeded');
    const done = await Job.findById(job._id);
    expect(done!.chunks.map((c) => c.id)).toEqual(['transfer_policy:1-1', 'credit_by_exam:2-2']);
    expect(done!.chunks.every((c) => c.status === 'done')).toBe(true);
    expect(done!.counts.recordsByBucket).toMatchObject({
      transfer_policy: 1,
      credit_by_exam: 2,
      course: 0,
    });

    const policy = await RecordModel.findOne({
      institutionId: inst._id,
      bucket: 'transfer_policy',
    });
    expect(policy!.key).toBe('max_transfer_credits | BACHELOR DEGREE');
    expect(policy!.fields.get('numericValue')).toMatchObject({ value: 135, confidence: 'high' });
    expect(policy!.fields.get('summary')!.provenance[0]!.found).toBe(true);

    const rows = await RecordModel.find({ institutionId: inst._id, bucket: 'credit_by_exam' }).sort(
      { key: 1 },
    );
    expect(rows.map((r) => r.key)).toEqual(['AP | BIOLOGY | 4', 'AP | CALCULUS AB | 3']);
    expect(rows[0]!.fields.get('equivalentCourses')!.value).toEqual(['BIO 100']);
    expect(rows[0]!.rollup.confidence).toBe('high');

    const keys = await request(app)
      .get(`/api/institutions/${inst.id}/records/keys?bucket=credit_by_exam`)
      .set('Cookie', admin);
    expect(Object.keys(keys.body.keys)).toEqual(['AP | BIOLOGY | 4', 'AP | CALCULUS AB | 3']);
    const list = await request(app)
      .get(`/api/institutions/${inst.id}/records?bucket=transfer_policy`)
      .set('Cookie', admin);
    expect(list.body.items[0].values).toMatchObject({
      policyType: 'max_transfer_credits',
      numericValue: 135,
      unit: 'quarter units',
    });
  });
});

describe('extraction routes', () => {
  const base = () => `/api/institutions/${inst.id}/sources/${source.id}`;

  it('estimates, starts and queues an extraction, then serves records', async () => {
    const est = await request(app).get(`${base()}/estimate`).set('Cookie', admin);
    expect(est.status).toBe(200);
    expect(est.body.estimate).toMatchObject({
      pages: 4,
      scannedPages: 0,
      blocked: null,
      overBudget: false,
    });
    expect(est.body.estimate.tokens.classifyInput).toBeGreaterThan(0);

    const start = await request(app).post(`${base()}/extract`).set('Cookie', admin);
    expect(start.status).toBe(201);
    expect(start.body.source.job).toMatchObject({
      kind: 'extract',
      status: 'queued',
      stage: 'classify',
    });
    expect(start.body.source.job.estimatedCostUsd).toBe(0);
    const queued = await mongoose.connection
      .db!.collection(AGENDA_COLLECTION)
      .find({ name: 'source.extract' })
      .toArray();
    expect(queued).toHaveLength(1);
    expect((await request(app).post(`${base()}/extract`).set('Cookie', admin)).status).toBe(409);

    await runExtractJob(start.body.source.job.id);
    const counts = await request(app)
      .get(`/api/institutions/${inst.id}/records/counts`)
      .set('Cookie', admin);
    expect(counts.body.counts.course).toMatchObject({
      total: 5,
      highConfidence: 5,
      verified: 0,
      conflicts: 0,
    });
    const list = await request(app)
      .get(`/api/institutions/${inst.id}/records?bucket=course&q=engl`)
      .set('Cookie', admin);
    expect(list.status).toBe(200);
    expect(list.body.items.map((r: { key: string }) => r.key)).toEqual(['ENGL 1301', 'ENGL 1302']);
    expect(list.body.items[0]).toMatchObject({ confidence: 'high', page: 2, sourceId: source.id });
    expect(list.body.items[0].values).toMatchObject({
      courseCode: 'ENGL 1301',
      title: 'Composition I',
      creditsMin: 3,
    });
    const one = await request(app)
      .get(`/api/institutions/${inst.id}/records/${list.body.items[0].id}`)
      .set('Cookie', admin);
    expect(one.body.record.fields.description.value).toBe(
      'Intensive study of and practice in writing processes.',
    );
    expect(one.body.record.fields.title.provenance[0].boxes.length).toBeGreaterThan(0);
  });

  it('refuses to delete nothing and cascades records when a source is deleted', async () => {
    const job = await makeExtractJob();
    await runExtractJob(job.id);
    expect(await RecordModel.countDocuments({ institutionId: inst._id })).toBe(5);
    const del = await request(app).delete(base()).set('Cookie', admin);
    expect(del.status).toBe(204);
    expect(await RecordModel.countDocuments({ institutionId: inst._id })).toBe(0);
  });
});

describe('interleaved classification and extraction', () => {
  // Courses on pages 1-2 and 4-5 with other pages between and after: two runs that close
  // while later pages are still being classified.
  const SPLIT_CATALOG = [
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
    ['Academic Calendar 2026-2027', 'Fall classes begin August 24'],
    [
      'BIOL 1406 Biology for Science Majors I 4 Credit Hours',
      'Cell structure, genetics, and evolution; includes laboratory.',
    ],
    [
      'HIST 1301 United States History I 3 Credit Hours',
      'United States history from the colonial period.',
    ],
    ['Final Examination Schedule', 'Examinations run December 7 to 11'],
  ];
  const batchPages = env.CLASSIFY_BATCH_PAGES;
  let split: SourceDoc;

  beforeEach(async () => {
    split = await ingestCatalog(SPLIT_CATALOG, 'split.pdf', 's');
    env.CLASSIFY_BATCH_PAGES = 1; // one page per batch, so runs close one page at a time
  });
  afterEach(() => {
    env.CLASSIFY_BATCH_PAGES = batchPages;
  });

  const courses = () => RecordModel.countDocuments({ institutionId: inst._id, bucket: 'course' });
  /** Polls `check` for up to five seconds. */
  async function until(check: () => Promise<boolean>): Promise<void> {
    for (let i = 0; i < 250; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('Timed out waiting for the condition');
  }
  const classifyCalls = () => provider.calls.filter((c) => c.purpose === 'classify');
  const extractCalls = () => provider.calls.filter((c) => c.purpose === 'extract');

  it('merges records from an early closed run before the later pages are classified', async () => {
    const job = await makeExtractJob({ source: split });
    // What Review would show at the moment page 5 goes to the classifier.
    const seen: { records: number; chunk: unknown; pagesClassified: number; stage: string }[] = [];
    provider = new ScriptedProvider({
      labelFor: (t) => [...labelFor(t)],
      coursesFor: coursesByRegex,
      beforeClassify: async (pages) => {
        if (pages[0]!.pageNumber !== 5) return;
        // Pages 1-2 closed when page 3 was labelled irrelevant; give their chunk time to land.
        await until(async () => (await courses()) >= 3);
        const doc = (await Job.findById(job._id))!;
        const chunk = doc.chunks.find((c) => c.id === 'course:1-2');
        seen.push({
          records: await courses(),
          chunk: chunk ? { status: chunk.status, records: chunk.records } : null,
          pagesClassified: doc.counts.pagesClassified,
          stage: doc.stage,
        });
      },
    });
    setLLMProviderForTests(provider);

    expect(await runExtractJob(job.id)).toBe('succeeded');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      records: 3,
      pagesClassified: 4,
      stage: 'classify',
      chunk: { status: 'done', records: 3 },
    });
    const calls = provider.calls;
    expect(calls.findIndex((c) => c.chunkId === 'course:1-2')).toBeLessThan(
      calls.findIndex((c) => c.purpose === 'classify' && c.pages?.[0] === 5),
    );

    const done = (await Job.findById(job._id))!;
    expect(done.status).toBe('succeeded');
    expect(done.stage).toBe('extract');
    expect(done.chunks.map((c) => [c.id, c.status])).toEqual([
      ['course:1-2', 'done'],
      ['course:4-5', 'done'],
    ]);
    expect(done.counts).toMatchObject({ pagesClassified: 6, chunksTotal: 2, chunksDone: 2 });
    expect(done.counts.recordsByBucket.course).toBe(5);
    expect(classifyCalls().map((c) => c.pages)).toEqual([[1], [2], [3], [4], [5], [6]]);
    expect(await courses()).toBe(5);
  });

  it('resumes an interrupted run without repeating classification or finished chunks', async () => {
    const job = await makeExtractJob({ source: split });
    provider = new ScriptedProvider({
      labelFor: (t) => [...labelFor(t)],
      coursesFor: coursesByRegex,
      beforeClassify: async (pages) => {
        if (pages[0]!.pageNumber !== 5) return;
        // The first chunk has landed; now the run is cut short (a cancel here leaves the same
        // job state as a worker crash: labels and chunks so far, the rest untouched).
        await until(async () => (await courses()) >= 3);
        await Job.updateOne({ _id: job._id }, { $set: { cancelRequested: true } });
      },
    });
    setLLMProviderForTests(provider);

    expect(await runExtractJob(job.id)).toBe('cancelled');
    let doc = (await Job.findById(job._id))!;
    expect(doc.stage).toBe('classify');
    expect(doc.counts.pagesClassified).toBe(5);
    expect(doc.chunks.map((c) => [c.id, c.status])).toEqual([['course:1-2', 'done']]);
    expect(classifyCalls()).toHaveLength(5);

    // Retry re-queues the whole run, not named chunks, because classification was cut short.
    const retry = await request(app)
      .post(`/api/institutions/${inst.id}/sources/${split.id}/retry`)
      .set('Cookie', admin);
    expect(retry.status).toBe(201);
    const queued = await mongoose.connection
      .db!.collection(AGENDA_COLLECTION)
      .find({ name: 'source.extract' })
      .toArray();
    expect(queued).toHaveLength(1);
    expect(queued[0]!.data).toEqual({ sourceId: split.id, jobId: job.id });

    expect(await runExtractJob(job.id)).toBe('succeeded');
    doc = (await Job.findById(job._id))!;
    expect(classifyCalls().map((c) => c.pages)).toEqual([[1], [2], [3], [4], [5], [6]]);
    expect(extractCalls().map((c) => c.chunkId)).toEqual(['course:1-2', 'course:4-5']);
    expect(doc.chunks.map((c) => [c.id, c.status])).toEqual([
      ['course:1-2', 'done'],
      ['course:4-5', 'done'],
    ]);
    expect(doc.counts).toMatchObject({ pagesClassified: 6, chunksTotal: 2, chunksDone: 2 });
    expect(await courses()).toBe(5);
  });

  it('stops classifying too once a chunk passes the budget cap', async () => {
    const job = await makeExtractJob({ source: split, budgetUsd: 3 });
    provider = new ScriptedProvider({
      labelFor: (t) => [...labelFor(t)],
      coursesFor: coursesByRegex,
      extractCostPerCall: 4,
      beforeClassify: async (pages) => {
        if (pages[0]!.pageNumber !== 5) return;
        // Let the first chunk's call land (and pass the cap) before classification goes on.
        await until(async () => (await Job.findById(job._id))!.actualCostUsd >= 4);
      },
    });
    setLLMProviderForTests(provider);

    expect(await runExtractJob(job.id)).toBe('failed');
    const doc = (await Job.findById(job._id))!;
    expect(doc.errorLog.at(-1)!.message).toMatch(/Budget of \$3\.00 exceeded/);
    expect(extractCalls()).toHaveLength(1);
    expect(classifyCalls().length).toBeLessThan(6); // page 6 was never sent
    expect(doc.chunks.map((c) => [c.id, c.status, c.error])).toEqual([
      ['course:1-2', 'skipped', 'Budget exceeded'],
    ]);
    expect(await courses()).toBe(0);
  });
});
