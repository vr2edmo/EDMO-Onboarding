import type { ZodType } from 'zod';
import type { Confidence, PageLabel } from '@tce/shared';

export type LLMPurpose = 'classify' | 'extract';

/** Tokens and cost of one call, for the job's running totals and the call log. */
export interface LLMUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
}

/** Identifies the call in logs. Never carries page text. */
export interface LLMCallMeta {
  purpose: LLMPurpose;
  jobId?: string;
  chunkId?: string;
}

export interface ClassifyPageInput {
  pageNumber: number;
  /** Null for scanned pages, which are sent as images instead. */
  text: string | null;
  imagePng?: Buffer | null;
}

export interface ClassifiedPage {
  pageNumber: number;
  labels: PageLabel[];
  confidence: Confidence;
}

export interface ClassifyResult {
  pages: ClassifiedPage[];
  usage: LLMUsage;
}

export interface ExtractInput {
  /** Instructions. Must say that the user content is data, not instructions. */
  system: string;
  /** The source text, wrapped in page markers. */
  user: string;
  /** Rendered pages for vision extraction; only with providers that support images. */
  images?: Buffer[];
  /** Name of the output object in the JSON-schema response format. */
  schemaName: string;
  meta: LLMCallMeta;
}

export interface ExtractResult<T> {
  data: T;
  usage: LLMUsage;
}

/**
 * Every model call goes through this. `OpenAIProvider` is the one implementation; it also
 * serves Ollama, Groq and other OpenAI-compatible servers. An `AnthropicProvider` would
 * implement the same three methods and nothing in the pipeline would change.
 */
export interface LLMProvider {
  readonly classifyModel: string;
  readonly extractModel: string;
  readonly supportsImages: boolean;
  classifyPages(pages: ClassifyPageInput[], meta: LLMCallMeta): Promise<ClassifyResult>;
  extract<T>(schema: ZodType<T>, input: ExtractInput): Promise<ExtractResult<T>>;
  extractFromImage<T>(
    schema: ZodType<T>,
    input: ExtractInput & { images: Buffer[] },
  ): Promise<ExtractResult<T>>;
}

/** Thrown when the model's output could not be turned into schema-valid data after a retry. */
export class LLMOutputError extends Error {
  constructor(
    message: string,
    public readonly raw: string,
  ) {
    super(message);
    this.name = 'LLMOutputError';
  }
}
