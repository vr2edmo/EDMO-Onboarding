import { describe, expect, it } from 'vitest';
import {
  buildChunks,
  closedChunks,
  closedRuns,
  type ClassifiedPage,
  type PageForChunking,
} from './chunk.js';

const page = (n: number, labels: PageForChunking['labels'], scanned = false): PageForChunking => ({
  pageNumber: n,
  labels,
  isScanned: scanned,
  hasImage: scanned,
});

describe('buildChunks', () => {
  it('splits a run into overlapping chunks', () => {
    const pages = Array.from({ length: 25 }, (_, i) => page(10 + i, ['course_descriptions']));
    const chunks = buildChunks(pages, {
      bucket: 'course',
      label: 'course_descriptions',
      chunkPages: 10,
      images: true,
    });
    expect(chunks.map((c) => [c.from, c.to])).toEqual([
      [10, 19],
      [19, 28],
      [28, 34],
    ]);
    expect(chunks[0]!.id).toBe('course:10-19');
    expect(chunks.every((c) => c.status === 'pending' && !c.image)).toBe(true);
  });

  it('makes one chunk per page, without overlap, at size 1', () => {
    const pages = [1, 2, 3].map((n) => page(n, ['course_descriptions']));
    const chunks = buildChunks(pages, {
      bucket: 'course',
      label: 'course_descriptions',
      chunkPages: 1,
      images: true,
    });
    expect(chunks.map((c) => [c.from, c.to])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
  });

  it('starts a new run at a gap and ignores other labels', () => {
    const pages = [
      page(1, ['course_descriptions']),
      page(2, ['course_descriptions']),
      page(3, ['irrelevant']),
      page(4, ['program_requirements']),
      page(7, ['course_descriptions', 'program_requirements']),
      page(8, ['course_descriptions']),
    ];
    const chunks = buildChunks(pages, {
      bucket: 'course',
      label: 'course_descriptions',
      chunkPages: 10,
      images: true,
    });
    expect(chunks.map((c) => [c.from, c.to])).toEqual([
      [1, 2],
      [7, 8],
    ]);
  });

  it('turns scanned pages into image chunks, skipped when images are off', () => {
    const pages = [
      page(1, ['course_descriptions']),
      page(2, ['course_descriptions'], true),
      page(3, ['course_descriptions']),
    ];
    const withImages = buildChunks(pages, {
      bucket: 'course',
      label: 'course_descriptions',
      chunkPages: 10,
      images: true,
    });
    expect(withImages.map((c) => [c.from, c.to, c.image, c.status])).toEqual([
      [1, 1, false, 'pending'],
      [2, 2, true, 'pending'],
      [3, 3, false, 'pending'],
    ]);
    const without = buildChunks(pages, {
      bucket: 'course',
      label: 'course_descriptions',
      chunkPages: 10,
      images: false,
    });
    expect(without[1]).toMatchObject({ image: true, status: 'skipped' });
    expect(without[1]!.error).toMatch(/image input/);
  });
});

describe('closedRuns', () => {
  const course = (n: number): ClassifiedPage => page(n, ['course_descriptions']);
  const other = (n: number): ClassifiedPage => page(n, ['irrelevant']);
  const unseen = (n: number): ClassifiedPage => ({ ...page(n, []), labels: null });
  const spans = (pages: ClassifiedPage[]) =>
    closedRuns(pages, 'course_descriptions').map((run) => [
      run[0]!.pageNumber,
      run[run.length - 1]!.pageNumber,
    ]);

  it('closes a run once the page after it has another label, and at the end of the range', () => {
    expect(spans([course(1), course(2), other(3), unseen(4)])).toEqual([[1, 2]]);
    expect(spans([other(1), course(2), course(3)])).toEqual([[2, 3]]);
    expect(spans([course(1), course(2), unseen(3)])).toEqual([]);
  });

  it('keeps a run open while the page before it is not classified yet', () => {
    // Batches finished out of order: pages 3-4 are known, page 2 is still in flight.
    expect(spans([course(1), unseen(2), course(3), course(4), other(5)])).toEqual([]);
    expect(spans([course(1), other(2), course(3), course(4), other(5)])).toEqual([
      [1, 1],
      [3, 4],
    ]);
  });

  it('treats a missing page number and a never-classified page as boundaries', () => {
    expect(spans([course(1), course(2), course(4), other(5)])).toEqual([
      [1, 2],
      [4, 4],
    ]);
    // A scanned page the model cannot read is settled with no labels.
    expect(spans([course(1), { ...page(2, [], true), labels: [] }, course(3), other(4)])).toEqual([
      [1, 1],
      [3, 3],
    ]);
  });

  it('plans the same chunk ids early as a full plan gives once every page is classified', () => {
    const opts = {
      bucket: 'course' as const,
      label: 'course_descriptions' as const,
      chunkPages: 2,
      images: true,
    };
    const all = [course(1), course(2), course(3), other(4), course(5), other(6)];
    const partial = [course(1), course(2), course(3), other(4), unseen(5), unseen(6)];
    const early = closedChunks(partial, opts).map((c) => c.id);
    const full = buildChunks(all as PageForChunking[], opts).map((c) => c.id);
    expect(early).toEqual(['course:1-2', 'course:2-3']);
    expect(full).toEqual([...early, 'course:5-5']);
  });
});
