import type { ZodType } from 'zod';
import type { PageLabel } from '@tce/shared';
import type {
  ClassifyPageInput,
  ClassifyResult,
  ExtractInput,
  ExtractResult,
  LLMCallMeta,
  LLMProvider,
  LLMUsage,
} from '../llm/types.js';
import type { ExtractedCourse } from '../schemas/course.js';

export interface ScriptedOptions {
  labelFor: (text: string) => PageLabel[];
  coursesFor: (pages: { pageNumber: number; text: string }[]) => ExtractedCourse[];
  /** Full output objects for other buckets, keyed by schema name ("transfer_policies", ...). */
  outputFor?: (schemaName: string, pages: { pageNumber: number; text: string }[]) => unknown;
  costPerCall?: number;
  /** Cost of an extract call when it differs from `costPerCall`. */
  extractCostPerCall?: number;
  /** Throw on the nth extract call (1-based), once. */
  failExtractCall?: number;
  supportsImages?: boolean;
  /** Runs before a classify call is recorded; a test can wait for or change job state here. */
  beforeClassify?: (pages: ClassifyPageInput[]) => Promise<void>;
}

/** A deterministic LLMProvider for tests: labels and courses come from simple rules. */
export class ScriptedProvider implements LLMProvider {
  readonly classifyModel = 'scripted-classify';
  readonly extractModel = 'scripted-extract';
  readonly supportsImages: boolean;
  calls: { purpose: string; chunkId?: string; pages?: number[] }[] = [];
  private extractCalls = 0;

  constructor(private readonly opts: ScriptedOptions) {
    this.supportsImages = opts.supportsImages ?? false;
  }

  private usage(model: string, costUsd: number): LLMUsage {
    return { model, inputTokens: 100, outputTokens: 20, costUsd, latencyMs: 1 };
  }

  async classifyPages(pages: ClassifyPageInput[], meta: LLMCallMeta): Promise<ClassifyResult> {
    await this.opts.beforeClassify?.(pages);
    this.calls.push({
      purpose: 'classify',
      chunkId: meta.chunkId,
      pages: pages.map((p) => p.pageNumber),
    });
    return {
      pages: pages.map((p) => ({
        pageNumber: p.pageNumber,
        labels: this.opts.labelFor(p.text ?? ''),
        confidence: 'high' as const,
      })),
      usage: this.usage(this.classifyModel, this.opts.costPerCall ?? 0),
    };
  }

  async extract<T>(schema: ZodType<T>, input: ExtractInput): Promise<ExtractResult<T>> {
    this.calls.push({ purpose: 'extract', chunkId: input.meta.chunkId });
    this.extractCalls++;
    if (this.opts.failExtractCall === this.extractCalls) throw new Error('scripted failure');
    const pages = [...input.user.matchAll(/<page number="(\d+)">\n([\s\S]*?)\n<\/page>/g)].map(
      (m) => ({
        pageNumber: Number(m[1]),
        text: m[2]!,
      }),
    );
    const raw =
      input.schemaName === 'courses' || !this.opts.outputFor
        ? { courses: this.opts.coursesFor(pages) }
        : this.opts.outputFor(input.schemaName, pages);
    const data = schema.parse(raw);
    return {
      data,
      usage: this.usage(
        this.extractModel,
        this.opts.extractCostPerCall ?? this.opts.costPerCall ?? 0,
      ),
    };
  }

  extractFromImage<T>(
    schema: ZodType<T>,
    input: ExtractInput & { images: Buffer[] },
  ): Promise<ExtractResult<T>> {
    return this.extract(schema, input);
  }
}

/** Reads "SUBJ 1234 Title 3 Credit Hours" headings, with the next line as the description. */
export function coursesByRegex(pages: { pageNumber: number; text: string }[]): ExtractedCourse[] {
  const out: ExtractedCourse[] = [];
  for (const page of pages) {
    const lines = page.text.split('\n');
    lines.forEach((line, i) => {
      const m = /^([A-Z]{4}) (\d{4}) (.+?) (\d) Credit Hours$/.exec(line.trim());
      if (!m) return;
      out.push({
        subjectCode: m[1]!,
        courseNumber: m[2]!,
        title: m[3]!,
        creditsMin: Number(m[4]),
        creditsMax: Number(m[4]),
        creditUnit: 'semester',
        description: lines[i + 1]?.trim() || null,
        prerequisites: null,
        corequisites: null,
        courseLevel: null,
        genEdAttributes: null,
        crossListedWith: null,
        formerCodes: null,
        hasLab: null,
        repeatable: null,
        gradingBasis: null,
        stateCommonNumber: null,
        learningOutcomes: null,
        active: null,
        pageNumber: page.pageNumber,
        quote: line.trim(),
        fieldQuotes: { credits: `${m[4]} Credit Hours`, prerequisites: null, corequisites: null },
        confidence: { overall: 'high', credits: 'high', prerequisites: 'high' },
      });
    });
  }
  return out;
}
