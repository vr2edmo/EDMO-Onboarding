import type { ExtractionEstimate } from '@tce/shared';
import { env } from '../config/env.js';
import { llmBlockedReason, llmSettings } from '../llm/index.js';
import { Page } from '../models/Page.js';
import type { SourceDoc } from '../models/Source.js';
import { CLASSIFY_CHARS_PER_PAGE } from '../llm/prompts/index.js';

/** Share of pages assumed relevant before classification has run. Deliberately generous. */
const ASSUMED_RELEVANT_SHARE = 0.6;
const CHARS_PER_TOKEN = 4;
const CLASSIFY_CALL_OVERHEAD = 450; // system prompt + schema
const EXTRACT_CALL_OVERHEAD = 1400; // system prompt + the course schema
const IMAGE_INPUT_TOKENS = 1100;

/** Token and cost estimate for one source, from its stored page text. No model calls. */
export async function estimateExtraction(source: SourceDoc): Promise<ExtractionEstimate> {
  const range = pageRangeOf(source);
  const rows = (await Page.find(
    { sourceId: source._id, pageNumber: { $gte: range.from, $lte: range.to } },
    { charCount: 1, isScanned: 1, imageKey: 1 },
  ).lean()) as unknown as { charCount: number; isScanned: boolean; imageKey: string | null }[];

  const settings = llmSettings();
  const pages = rows.length;
  const scanned = rows.filter((r) => r.isScanned);
  const scannedUsable = settings.imageInput ? scanned.filter((r) => r.imageKey).length : 0;
  const textChars = rows.filter((r) => !r.isScanned).reduce((n, r) => n + r.charCount, 0);
  const classifyChars = rows
    .filter((r) => !r.isScanned)
    .reduce((n, r) => n + Math.min(r.charCount, CLASSIFY_CHARS_PER_PAGE), 0);

  const classifyBatches = Math.ceil((pages - scanned.length) / env.CLASSIFY_BATCH_PAGES);
  const classifyInput =
    classifyChars / CHARS_PER_TOKEN +
    classifyBatches * CLASSIFY_CALL_OVERHEAD +
    scannedUsable * (IMAGE_INPUT_TOKENS + CLASSIFY_CALL_OVERHEAD);
  const classifyOutput = pages * 20;

  const relevantChars = textChars * ASSUMED_RELEVANT_SHARE;
  const overlap = 1 + 1 / env.CHUNK_PAGES;
  const chunks = Math.ceil((pages * ASSUMED_RELEVANT_SHARE) / env.CHUNK_PAGES);
  const extractInput =
    (relevantChars / CHARS_PER_TOKEN) * overlap +
    chunks * EXTRACT_CALL_OVERHEAD +
    scannedUsable * (IMAGE_INPUT_TOKENS + EXTRACT_CALL_OVERHEAD);
  const extractOutput = (relevantChars / CHARS_PER_TOKEN) * 0.8 + scannedUsable * 400;

  const cost =
    (classifyInput * env.LLM_PRICE_CLASSIFY_INPUT +
      classifyOutput * env.LLM_PRICE_CLASSIFY_OUTPUT +
      extractInput * env.LLM_PRICE_EXTRACT_INPUT +
      extractOutput * env.LLM_PRICE_EXTRACT_OUTPUT) /
    1_000_000;

  return {
    pages,
    scannedPages: scanned.length,
    scannedSkipped: scanned.length - scannedUsable,
    pageRange: source.pageRange ? { from: source.pageRange.from, to: source.pageRange.to } : null,
    classifyModel: settings.classifyModel,
    extractModel: settings.extractModel,
    tokens: {
      classifyInput: Math.round(classifyInput),
      classifyOutput: Math.round(classifyOutput),
      extractInput: Math.round(extractInput),
      extractOutput: Math.round(extractOutput),
    },
    estimatedCostUsd: Math.round(cost * 100) / 100,
    estimatedSeconds: Math.round(pages * env.LLM_EST_SECONDS_PER_PAGE),
    budgetUsd: env.MAX_JOB_COST_USD,
    overBudget: env.MAX_JOB_COST_USD > 0 && cost > env.MAX_JOB_COST_USD,
    blocked: llmBlockedReason(),
  };
}

export function pageRangeOf(source: SourceDoc): { from: number; to: number } {
  const total = source.pageCount ?? 0;
  if (!source.pageRange) return { from: 1, to: total };
  return { from: source.pageRange.from, to: Math.min(source.pageRange.to, total) };
}
