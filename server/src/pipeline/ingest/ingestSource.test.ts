import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { ingestSource } from './ingestSource.js';
import { Job, emptyCounts, type JobDoc } from '../../models/Job.js';
import { Page } from '../../models/Page.js';
import { Source, type SourceDoc } from '../../models/Source.js';
import { storage, storageKeys } from '../../storage/StorageService.js';
import { makeInstitution } from '../../test/helpers.js';
import { makeMixedPdf } from '../../test/fixtures/pdf.js';

async function seedSource(pdf: Buffer): Promise<{ source: SourceDoc; job: JobDoc }> {
  const institution = await makeInstitution('Ingest U');
  const source = await Source.create({
    institutionId: institution._id,
    type: 'pdf',
    filename: 'mixed.pdf',
    fileHash: new Types.ObjectId().toString(),
    sizeBytes: pdf.length,
    pageCount: 3,
    status: 'queued',
  });
  const tmp = path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'tce-ing-')), 'u.pdf');
  await fsp.writeFile(tmp, pdf);
  const key = storageKeys.original(institution._id.toString(), source._id.toString());
  await storage.importFile(key, tmp);
  source.storageKey = key;
  await source.save();
  const job = await Job.create({
    institutionId: institution._id,
    sourceId: source._id,
    kind: 'ingest',
    counts: emptyCounts(3),
  });
  return { source, job };
}

let pdf: Buffer;
beforeEach(async () => {
  pdf ??= await makeMixedPdf();
});

describe('ingestSource', () => {
  it('reads every page, renders scanned ones and marks the source ready', async () => {
    const { source, job } = await seedSource(pdf);
    const outcome = await ingestSource(source.id, job.id, { progressIntervalMs: 0 });
    expect(outcome).toBe('succeeded');

    const pages = await Page.find({ sourceId: source._id }).sort({ pageNumber: 1 });
    expect(pages.map((p) => p.pageNumber)).toEqual([1, 2, 3]);
    expect(pages.map((p) => p.isScanned)).toEqual([false, true, false]);
    expect(pages[0]!.text).toContain('First page has text');
    expect(pages[0]!.items.length).toBeGreaterThan(0);
    expect(pages[1]!.imageKey).toBe(
      storageKeys.pageImage(source.institutionId.toString(), source.id, 2),
    );
    expect(await storage.exists(pages[1]!.imageKey!)).toBe(true);
    expect(pages[2]!.imageKey).toBeNull();

    const finished = await Job.findById(job._id);
    expect(finished!.status).toBe('succeeded');
    expect(finished!.counts.pagesTotal).toBe(3);
    expect(finished!.counts.pagesProcessed).toBe(3);
    expect(finished!.counts.pagesScanned).toBe(1);
    expect(finished!.finishedAt).toBeInstanceOf(Date);

    const updated = await Source.findById(source._id);
    expect(updated!.status).toBe('ready');
    expect(updated!.scannedPageCount).toBe(1);
  });

  it('resumes: pages already read are kept, the rest are processed', async () => {
    const { source, job } = await seedSource(pdf);
    await Page.create({
      institutionId: source.institutionId,
      sourceId: source._id,
      pageNumber: 1,
      width: 1,
      height: 1,
      text: 'KEEP ME',
      charCount: 6,
    });
    const outcome = await ingestSource(source.id, job.id, { progressIntervalMs: 0 });
    expect(outcome).toBe('succeeded');
    const pages = await Page.find({ sourceId: source._id }).sort({ pageNumber: 1 });
    expect(pages).toHaveLength(3);
    expect(pages[0]!.text).toBe('KEEP ME');
    expect(pages[2]!.text).toContain('Third page has text');
    const finished = await Job.findById(job._id);
    expect(finished!.counts.pagesProcessed).toBe(3);
  });

  it('stops when a cancel is requested and keeps the pages read so far', async () => {
    const { source, job } = await seedSource(pdf);
    await Job.updateOne({ _id: job._id }, { $set: { cancelRequested: true } });
    const outcome = await ingestSource(source.id, job.id, { progressIntervalMs: 0 });
    expect(outcome).toBe('cancelled');
    expect(await Page.countDocuments({ sourceId: source._id })).toBe(0);
    expect((await Job.findById(job._id))!.status).toBe('cancelled');
    expect((await Source.findById(source._id))!.status).toBe('cancelled');
  });

  it('fails cleanly when the file is missing', async () => {
    const { source, job } = await seedSource(pdf);
    await storage.remove(source.storageKey!);
    const outcome = await ingestSource(source.id, job.id, { progressIntervalMs: 0 });
    expect(outcome).toBe('failed');
    const failed = await Job.findById(job._id);
    expect(failed!.status).toBe('failed');
    expect(failed!.errorLog[0]!.message).toBeTruthy();
    expect((await Source.findById(source._id))!.status).toBe('failed');
  });
});
