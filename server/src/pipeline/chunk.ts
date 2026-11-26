import type { Bucket, JobChunk, PageLabel } from '@tce/shared';

export interface PageForChunking {
  pageNumber: number;
  labels: PageLabel[];
  isScanned: boolean;
  hasImage: boolean;
}

/** A page while classification runs: `labels` is null until the classifier has seen it. */
export interface ClassifiedPage extends Omit<PageForChunking, 'labels'> {
  labels: PageLabel[] | null;
}

export interface ChunkOptions {
  bucket: Bucket;
  label: PageLabel;
  /** Pages per text chunk. Consecutive chunks share one page. */
  chunkPages: number;
  /** Whether scanned pages can be sent as images. */
  images: boolean;
}

/**
 * Groups consecutive pages carrying a label into chunks of `chunkPages` with a one-page
 * overlap, so an item that straddles a page break is seen whole by at least one chunk.
 * Scanned pages become single-page image chunks, or skipped chunks when images are off.
 */
export function buildChunks(pages: PageForChunking[], opts: ChunkOptions): JobChunk[] {
  const labelled = pages
    .filter((p) => p.labels.includes(opts.label))
    .sort((a, b) => a.pageNumber - b.pageNumber);
  const chunks: JobChunk[] = [];
  // Size 1 means no overlap (slow local models); otherwise consecutive chunks share a page.
  const size = Math.max(1, opts.chunkPages);

  let run: PageForChunking[] = [];
  const flushRun = () => {
    if (run.length === 0) return;
    const first = run[0]!.pageNumber;
    const last = run[run.length - 1]!.pageNumber;
    let from = first;
    for (;;) {
      const to = Math.min(from + size - 1, last);
      chunks.push(textChunk(opts.bucket, from, to));
      if (to >= last) break;
      from = size === 1 ? to + 1 : to; // overlap by one page when chunks are 2+ pages
    }
    run = [];
  };

  for (const page of labelled) {
    const prev = run[run.length - 1];
    if (page.isScanned) {
      flushRun();
      chunks.push(imageChunk(opts.bucket, page, opts.images));
      continue;
    }
    if (prev && page.pageNumber !== prev.pageNumber + 1) flushRun();
    run.push(page);
  }
  flushRun();
  return chunks;
}

/**
 * The runs of consecutive pages carrying `label` that are closed on both sides: the page
 * before and the page after are classified without the label, or the range ends there. No
 * label that lands later can extend such a run, so it can be chunked while the rest of the
 * document is still being classified. A page not yet classified leaves the runs touching it
 * open; a missing page number is a boundary.
 */
export function closedRuns(pages: ClassifiedPage[], label: PageLabel): PageForChunking[][] {
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const runs: PageForChunking[][] = [];
  let run: PageForChunking[] = [];
  let leftSettled = true; // whether the page before the current run is classified
  let prev: number | null = null;
  const end = (settled: boolean) => {
    if (run.length > 0 && settled && leftSettled) runs.push(run);
    run = [];
    leftSettled = settled;
  };
  for (const page of sorted) {
    if (prev !== null && page.pageNumber !== prev + 1) end(true);
    prev = page.pageNumber;
    if (page.labels === null) end(false);
    else if (page.labels.includes(label)) run.push({ ...page, labels: page.labels });
    else end(true);
  }
  end(true);
  return runs;
}

/**
 * Chunks for the closed runs only. Their ids are the ones `buildChunks` yields for the same
 * pages once every page is classified, so a chunk planned early is never planned again.
 */
export function closedChunks(pages: ClassifiedPage[], opts: ChunkOptions): JobChunk[] {
  return closedRuns(pages, opts.label).flatMap((run) => buildChunks(run, opts));
}

function textChunk(bucket: Bucket, from: number, to: number): JobChunk {
  return {
    id: `${bucket}:${from}-${to}`,
    bucket,
    from,
    to,
    image: false,
    status: 'pending',
    records: 0,
    error: null,
    ms: null,
  };
}

function imageChunk(bucket: Bucket, page: PageForChunking, images: boolean): JobChunk {
  const usable = images && page.hasImage;
  return {
    id: `${bucket}:${page.pageNumber}-${page.pageNumber}:img`,
    bucket,
    from: page.pageNumber,
    to: page.pageNumber,
    image: true,
    status: usable ? 'pending' : 'skipped',
    records: 0,
    error: usable
      ? null
      : images
        ? 'Scanned page has no rendered image'
        : 'Scanned page skipped: the configured model has no image input',
    ms: null,
  };
}
