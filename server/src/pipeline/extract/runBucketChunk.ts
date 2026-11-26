import fsp from 'node:fs/promises';
import type { JobChunk, TextBox } from '@tce/shared';
import { Page } from '../../models/Page.js';
import { storage } from '../../storage/StorageService.js';
import { imagePageUserContent, pagesUserContent } from '../../llm/prompts/index.js';
import { mergeRecord, type IncomingField } from '../merge.js';
import { buildPageIndex, type PageTextIndex } from '../verify/quotes.js';
import { recordUsage, type RunContext } from '../context.js';
import type { BucketConfig } from './buckets.js';
import type { ChunkOutcome } from './courses.js';

/** Extract → verify → merge for one chunk of any bucket described by a BucketConfig. */
export async function runBucketChunk<TOut, TItem>(
  ctx: RunContext,
  chunk: JobChunk,
  cfg: BucketConfig<TOut, TItem>,
): Promise<ChunkOutcome> {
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
    result = await ctx.provider.extractFromImage(cfg.schema, {
      system: cfg.system,
      user: imagePageUserContent(page.pageNumber),
      images: [await fsp.readFile(abs)],
      schemaName: cfg.schemaName,
      meta,
    });
  } else {
    result = await ctx.provider.extract(cfg.schema, {
      system: cfg.system,
      user: pagesUserContent(pages.filter((p) => !p.isScanned)),
      schemaName: cfg.schemaName,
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
  for (const item of cfg.items(result.data)) {
    const stated = cfg.pageOf(item);
    if (stated < chunk.from || stated > chunk.to) {
      cfg.setPage(item, Math.min(Math.max(stated, chunk.from), chunk.to));
    }
    const verified = cfg.verify(item, index);
    if (!verified.ok) {
      outcome.dropped.push(verified.reason);
      continue;
    }
    const fields: Record<string, IncomingField> = {};
    for (const [name, f] of Object.entries(verified.fields)) {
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
      bucket: cfg.bucket,
      key: verified.key,
      sourceId: ctx.sourceId,
      jobId: ctx.jobId,
      fields,
    });
    if (merged === 'created') outcome.created++;
    else if (merged === 'updated') outcome.updated++;
  }
  return outcome;
}
