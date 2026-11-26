import fsp from 'node:fs/promises';
import type { JobChunk, TextBox } from '@tce/shared';
import { Page } from '../../models/Page.js';
import { storage } from '../../storage/StorageService.js';
import { COURSES_SYSTEM, imagePageUserContent, pagesUserContent } from '../../llm/prompts/index.js';
import { courseExtractionSchema } from '../../schemas/course.js';
import { mergeRecord, type IncomingField } from '../merge.js';
import { verifyCourse } from '../verify/courses.js';
import { buildPageIndex, type PageTextIndex } from '../verify/quotes.js';
import { recordUsage, type RunContext } from '../context.js';

export interface ChunkOutcome {
  created: number;
  updated: number;
  dropped: string[];
}

/** Extract → verify → merge for one chunk of course-description pages. */
export async function extractCourseChunk(ctx: RunContext, chunk: JobChunk): Promise<ChunkOutcome> {
  const pages = (await Page.find(
    { sourceId: ctx.sourceId, pageNumber: { $gte: chunk.from, $lte: chunk.to } },
    { pageNumber: 1, text: 1, items: 1, imageKey: 1, isScanned: 1, url: 1 },
  )
    .sort({ pageNumber: 1 })
    .lean()) as unknown as {
    pageNumber: number;
    text: string;
    items: TextBox[];
    imageKey: string | null;
    isScanned: boolean;
    url: string | null;
  }[];
  if (pages.length === 0) throw new Error(`No pages ${chunk.from}-${chunk.to} for this source`);

  const meta = { purpose: 'extract' as const, jobId: ctx.jobId.toString(), chunkId: chunk.id };
  let result;
  if (chunk.image) {
    const page = pages[0]!;
    const abs = page.imageKey ? storage.localPath(page.imageKey) : null;
    if (!abs) throw new Error(`Page ${page.pageNumber} has no rendered image`);
    result = await ctx.provider.extractFromImage(courseExtractionSchema, {
      system: COURSES_SYSTEM,
      user: imagePageUserContent(page.pageNumber),
      images: [await fsp.readFile(abs)],
      schemaName: 'courses',
      meta,
    });
  } else {
    result = await ctx.provider.extract(courseExtractionSchema, {
      system: COURSES_SYSTEM,
      user: pagesUserContent(pages.filter((p) => !p.isScanned)),
      schemaName: 'courses',
      meta,
    });
  }
  await recordUsage(ctx, result.usage);

  const index = new Map<number, PageTextIndex>();
  const urlByPage = new Map<number, string | null>();
  for (const p of pages) {
    index.set(p.pageNumber, buildPageIndex(p.items));
    urlByPage.set(p.pageNumber, p.url ?? null);
  }

  const outcome: ChunkOutcome = { created: 0, updated: 0, dropped: [] };
  for (const course of result.data.courses) {
    if (course.pageNumber < chunk.from || course.pageNumber > chunk.to) {
      // The model mis-stated the page; verification searches neighbours, so clamp.
      course.pageNumber = Math.min(Math.max(course.pageNumber, chunk.from), chunk.to);
    }
    const verified = verifyCourse(course, index);
    if (!verified.ok) {
      outcome.dropped.push(verified.reason);
      continue;
    }
    const fields: Record<string, IncomingField> = {};
    for (const [name, f] of Object.entries(verified.course.fields)) {
      fields[name] = {
        value: f.value,
        confidence: f.confidence,
        flags: f.flags,
        quote: f.quote,
        page: f.page,
        url: urlByPage.get(f.page) ?? null,
        found: f.found,
        boxes: f.boxes,
      };
    }
    const merged = await mergeRecord({
      institutionId: ctx.institutionId,
      bucket: 'course',
      key: verified.course.key,
      sourceId: ctx.sourceId,
      jobId: ctx.jobId,
      fields,
    });
    if (merged === 'created') outcome.created++;
    else if (merged === 'updated') outcome.updated++;
  }
  return outcome;
}
