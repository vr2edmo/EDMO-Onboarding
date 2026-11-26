import type { Job } from '@tce/shared';

export interface ExtractionEta {
  /** 0..1 across both stages: classification counts for the first fifth. */
  fraction: number;
  elapsedSeconds: number;
  /** Null until there is something to base it on. */
  remainingSeconds: number | null;
  /** Pages are still being labelled; chunks can already be running meanwhile. */
  classifying: boolean;
  chunksDone: number;
  /** Chunks known so far, skipped ones excluded. Grows while classification runs. */
  chunksTotal: number;
  /** Chunks the whole run is likely to have: the ones found so far scaled over the pages left. */
  chunksExpected: number;
}

const CLASSIFY_SHARE = 0.2;

/**
 * Progress and time-left for an extraction job. Classification and extraction overlap: chunks
 * are queued as runs of same-label pages close, so the chunk total grows during the run. The
 * bar weights classification by pages and extraction by chunks done over the projected total;
 * time left is the longer of the two stages' own estimates, since they run side by side. The
 * extraction estimate comes from the chunk throughput so far (which already reflects both the
 * parallel workers and how fast classification feeds them), from the pre-run estimate before
 * a chunk has finished.
 */
export function extractionEta(
  job: Job,
  nowMs: number,
  estimatedSeconds: number | null,
): ExtractionEta {
  const c = job.counts;
  const started = job.startedAt ? Date.parse(job.startedAt) : nowMs;
  const end = job.finishedAt ? Date.parse(job.finishedAt) : nowMs;
  const elapsed = Math.max(0, (end - started) / 1000);
  const chunksFinished = c.chunksDone + c.chunksFailed;
  const skipped = job.chunks.filter((ch) => ch.status === 'skipped').length;
  const chunksTotal = Math.max(0, c.chunksTotal - skipped);
  const classifyFraction = c.pagesTotal ? Math.min(1, c.pagesClassified / c.pagesTotal) : 0;
  const active = job.status === 'running' || job.status === 'queued';
  const classifying = active && job.stage === 'classify';
  const chunksExpected =
    classifying && classifyFraction > 0
      ? Math.max(chunksTotal, Math.round(chunksTotal / classifyFraction))
      : chunksTotal;

  if (!active) {
    return {
      fraction: 1,
      elapsedSeconds: elapsed,
      remainingSeconds: 0,
      classifying: false,
      chunksDone: chunksFinished,
      chunksTotal,
      chunksExpected: chunksTotal,
    };
  }

  const chunkFraction = chunksExpected ? Math.min(1, chunksFinished / chunksExpected) : 0;
  const fraction = classifying
    ? CLASSIFY_SHARE * classifyFraction + (1 - CLASSIFY_SHARE) * chunkFraction
    : CLASSIFY_SHARE + (1 - CLASSIFY_SHARE) * chunkFraction;

  let classifyRemaining: number | null = 0;
  if (classifying) {
    classifyRemaining =
      c.pagesClassified > 0
        ? (elapsed / c.pagesClassified) * Math.max(0, c.pagesTotal - c.pagesClassified)
        : null;
  }
  let extractRemaining: number | null;
  if (chunksFinished > 0) {
    extractRemaining = ((chunksExpected - chunksFinished) * elapsed) / chunksFinished;
  } else if (estimatedSeconds !== null) {
    extractRemaining = Math.max(0, estimatedSeconds - elapsed);
  } else {
    extractRemaining = null;
  }
  const remaining =
    classifyRemaining === null && extractRemaining === null
      ? null
      : Math.max(classifyRemaining ?? 0, extractRemaining ?? 0);

  return {
    fraction,
    elapsedSeconds: elapsed,
    remainingSeconds: remaining,
    classifying,
    chunksDone: chunksFinished,
    chunksTotal,
    chunksExpected,
  };
}

export function formatRemaining(seconds: number | null): string {
  if (seconds === null) return 'estimating time left';
  if (seconds < 45) return 'under a minute left';
  const m = Math.round(seconds / 60);
  if (m < 60) return `about ${m} min left`;
  const h = Math.floor(m / 60);
  return `about ${h} h ${m - h * 60} min left`;
}
