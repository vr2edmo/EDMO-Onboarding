import OpenAI, { APIError, type ClientOptions } from 'openai';
import { Agent, fetch as undiciFetch } from 'undici';
import type {
  ChatCompletion,
  ChatCompletionContentPart,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';
import { z, type ZodType } from 'zod';
import { CONFIDENCES, PAGE_LABELS } from '@tce/shared';
import { logger } from '../lib/logger.js';
import { extractJsonObject, toStrictJsonSchema } from './jsonSchema.js';
import { CLASSIFY_SYSTEM, classifyImageContent, classifyUserContent } from './prompts/index.js';
import {
  LLMOutputError,
  type ClassifyPageInput,
  type ClassifyResult,
  type ExtractInput,
  type ExtractResult,
  type LLMCallMeta,
  type LLMProvider,
  type LLMPurpose,
  type LLMUsage,
} from './types.js';

export interface ModelPrice {
  /** USD per 1M tokens. */
  input: number;
  output: number;
}

export interface OpenAIProviderConfig {
  baseURL: string;
  apiKey: string;
  classifyModel: string;
  extractModel: string;
  supportsImages: boolean;
  reasoningEffort: '' | 'none' | 'minimal' | 'low' | 'medium' | 'high';
  timeoutMs: number;
  prices: { classify: ModelPrice; extract: ModelPrice };
}

const classifyOutputSchema = z.object({
  pages: z.array(
    z.object({
      pageNumber: z.number().int(),
      labels: z.array(z.enum(PAGE_LABELS)),
      confidence: z.enum(CONFIDENCES),
    }),
  ),
});

/**
 * Chat-completions client for OpenAI and any OpenAI-compatible server (Ollama, Groq, vLLM).
 * Structured output uses a strict JSON schema generated from the Zod schema; when a server
 * rejects that mode the provider falls back to JSON mode with the schema in the prompt and
 * validates with Zod either way. A malformed reply is sent back once for repair.
 */
export class OpenAIProvider implements LLMProvider {
  private readonly client: OpenAI;
  /**
   * Request options each model has turned down (learned from 400s, remembered for its later
   * calls). Per model: a reasoning model that takes neither `temperature` nor
   * `reasoning_effort: none` must not strip them from the classifier's calls as well.
   */
  private readonly options = new Map<string, ModelOptions>();

  constructor(private readonly cfg: OpenAIProviderConfig) {
    // A non-streaming completion sends no response headers until it is finished, and Node's
    // fetch gives up on headers after 5 minutes by default. Local models can take longer per
    // chunk, so the dispatcher's limits follow LLM_TIMEOUT_MS as well.
    const dispatcher = new Agent({ headersTimeout: cfg.timeoutMs, bodyTimeout: cfg.timeoutMs });
    // The npm undici Agent only works with the npm undici fetch; Node's global fetch rejects it.
    const fetchWithDispatcher = (url: string | URL, init?: object) =>
      undiciFetch(url, { ...(init as object), dispatcher } as Parameters<typeof undiciFetch>[1]);
    this.client = new OpenAI({
      apiKey: cfg.apiKey || 'not-set',
      baseURL: cfg.baseURL,
      maxRetries: 3, // 429 and 5xx with exponential backoff
      timeout: cfg.timeoutMs,
      fetch: fetchWithDispatcher as unknown as ClientOptions['fetch'],
    });
  }

  get classifyModel(): string {
    return this.cfg.classifyModel;
  }
  get extractModel(): string {
    return this.cfg.extractModel;
  }
  get supportsImages(): boolean {
    return this.cfg.supportsImages;
  }

  async classifyPages(pages: ClassifyPageInput[], meta: LLMCallMeta): Promise<ClassifyResult> {
    const result: ClassifyResult = { pages: [], usage: emptyUsage(this.cfg.classifyModel) };
    const textPages = pages.filter(
      (p): p is ClassifyPageInput & { text: string } => p.text !== null,
    );
    const imagePages = pages.filter((p) => p.text === null && p.imagePng);

    if (textPages.length > 0) {
      const out = await this.complete(
        'classify',
        classifyOutputSchema,
        {
          system: CLASSIFY_SYSTEM,
          user: classifyUserContent(textPages),
          schemaName: 'page_labels',
          meta,
        },
        textPages.map((p) => p.pageNumber),
      );
      result.pages.push(...out.data.pages);
      addUsage(result.usage, out.usage);
    }
    for (const page of imagePages) {
      if (!this.cfg.supportsImages) continue;
      const out = await this.complete(
        'classify',
        classifyOutputSchema,
        {
          system: CLASSIFY_SYSTEM,
          user: classifyImageContent(page.pageNumber),
          images: [page.imagePng!],
          schemaName: 'page_labels',
          meta,
        },
        [page.pageNumber],
      );
      result.pages.push(...out.data.pages);
      addUsage(result.usage, out.usage);
    }
    return result;
  }

  extract<T>(schema: ZodType<T>, input: ExtractInput): Promise<ExtractResult<T>> {
    return this.complete('extract', schema, input);
  }

  extractFromImage<T>(
    schema: ZodType<T>,
    input: ExtractInput & { images: Buffer[] },
  ): Promise<ExtractResult<T>> {
    if (!this.cfg.supportsImages) {
      throw new Error('The configured model has no image input (LLM_IMAGE_INPUT=false)');
    }
    return this.complete('extract', schema, input);
  }

  /** One structured call with usage accounting, strict-mode fallback and a repair retry. */
  private async complete<T>(
    purpose: LLMPurpose,
    schema: ZodType<T>,
    input: ExtractInput,
    expectedPages?: number[],
  ): Promise<ExtractResult<T>> {
    const model = purpose === 'classify' ? this.cfg.classifyModel : this.cfg.extractModel;
    const price = purpose === 'classify' ? this.cfg.prices.classify : this.cfg.prices.extract;
    const jsonSchema = toStrictJsonSchema(schema);
    const base: ChatCompletionMessageParam[] = [
      { role: 'system', content: input.system },
      { role: 'user', content: userContent(input) },
    ];
    const usage = emptyUsage(model);
    const started = Date.now();
    let messages = base;
    let lastRaw = '';
    let lastError = '';

    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = await this.create(model, messages, input.schemaName, jsonSchema);
      const inTok = res.usage?.prompt_tokens ?? 0;
      const outTok = res.usage?.completion_tokens ?? 0;
      usage.inputTokens += inTok;
      usage.outputTokens += outTok;
      usage.costUsd += (inTok * price.input + outTok * price.output) / 1_000_000;
      usage.latencyMs = Date.now() - started;
      const raw = res.choices[0]?.message?.content ?? '';
      const parsed = parseWith(schema, raw, expectedPages);
      logger.info(
        {
          llm: purpose,
          model,
          jobId: input.meta.jobId,
          chunkId: input.meta.chunkId,
          attempt,
          mode: this.optionsFor(model).strictSchema ? 'json_schema' : 'json_object',
          inputTokens: inTok,
          outputTokens: outTok,
          costUsd: Number(usage.costUsd.toFixed(6)),
          ms: usage.latencyMs,
          ok: parsed.ok,
          finishReason: res.choices[0]?.finish_reason,
        },
        'LLM call',
      );
      if (parsed.ok) return { data: parsed.data, usage };
      lastRaw = raw;
      lastError = parsed.error;
      messages = [
        ...base,
        { role: 'assistant', content: raw || '(empty reply)' },
        {
          role: 'user',
          content: `That reply was not valid: ${parsed.error}\nReply again with only a JSON object that matches the schema. Do not add prose.`,
        },
      ];
    }
    throw new LLMOutputError(`Model output did not match the schema: ${lastError}`, lastRaw);
  }

  /**
   * Sends the request, dropping an option the server rejects and retrying. What a model
   * rejects is remembered, so each downgrade costs one failed call per model per process.
   */
  private async create(
    model: string,
    messages: ChatCompletionMessageParam[],
    schemaName: string,
    jsonSchema: Record<string, unknown>,
  ): Promise<ChatCompletion> {
    const opts = this.optionsFor(model);
    for (let i = 0; i < 5; i++) {
      // What this attempt sends; concurrent calls that fail the same way downgrade once.
      const sent = { ...opts };
      const params: ChatCompletionCreateParamsNonStreaming = {
        model,
        ...(sent.temperature ? { temperature: 0 } : {}),
        messages: sent.strictSchema ? messages : withSchemaInPrompt(messages, jsonSchema),
        response_format: sent.strictSchema
          ? {
              type: 'json_schema',
              json_schema: { name: schemaName, strict: true, schema: jsonSchema },
            }
          : { type: 'json_object' },
        ...(sent.reasoningEffort ? { reasoning_effort: sent.reasoningEffort } : {}),
      };
      try {
        return await this.client.chat.completions.create(params);
      } catch (err) {
        if (!(err instanceof APIError) || err.status !== 400) throw err;
        const msg = err.message.toLowerCase();
        if (sent.strictSchema && /response_format|json_schema|structured|schema/.test(msg)) {
          if (opts.strictSchema) {
            logger.warn(
              { model },
              'Server rejected json_schema output; falling back to json_object',
            );
            opts.strictSchema = false;
          }
          continue;
        }
        if (sent.reasoningEffort && /reasoning/.test(msg)) {
          if (opts.reasoningEffort === sent.reasoningEffort) {
            // A reasoning-only model has no "none"; its lowest effort is the nearest thing.
            const low = sent.reasoningEffort === 'none' || sent.reasoningEffort === 'minimal';
            opts.reasoningEffort = low ? 'low' : '';
            logger.warn(
              { model, rejected: sent.reasoningEffort, next: opts.reasoningEffort || null },
              low
                ? 'Server rejected reasoning_effort; trying its lowest level'
                : 'Server rejected reasoning_effort; sending without it',
            );
          }
          continue;
        }
        if (sent.temperature && /temperature/.test(msg)) {
          if (opts.temperature) {
            logger.warn({ model }, 'Server rejected temperature; using its default');
            opts.temperature = false;
          }
          continue;
        }
        throw err;
      }
    }
    throw new Error('LLM request could not be made with any supported option set');
  }

  private optionsFor(model: string): ModelOptions {
    let opts = this.options.get(model);
    if (!opts) {
      opts = { strictSchema: true, temperature: true, reasoningEffort: this.cfg.reasoningEffort };
      this.options.set(model, opts);
    }
    return opts;
  }
}

/** Request options one model still accepts; see `OpenAIProvider.options`. */
interface ModelOptions {
  /** Strict JSON-schema response format, else JSON mode with the schema in the prompt. */
  strictSchema: boolean;
  /** `temperature: 0`; reasoning models take only their default. */
  temperature: boolean;
  reasoningEffort: OpenAIProviderConfig['reasoningEffort'];
}

function emptyUsage(model: string): LLMUsage {
  return { model, inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0 };
}

function addUsage(into: LLMUsage, add: LLMUsage): void {
  into.inputTokens += add.inputTokens;
  into.outputTokens += add.outputTokens;
  into.costUsd += add.costUsd;
  into.latencyMs += add.latencyMs;
}

function userContent(input: ExtractInput): string | ChatCompletionContentPart[] {
  if (!input.images?.length) return input.user;
  return [
    { type: 'text', text: input.user },
    ...input.images.map((png): ChatCompletionContentPart => ({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${png.toString('base64')}` },
    })),
  ];
}

function withSchemaInPrompt(
  messages: ChatCompletionMessageParam[],
  jsonSchema: Record<string, unknown>,
): ChatCompletionMessageParam[] {
  const [system, ...rest] = messages;
  const content = typeof system?.content === 'string' ? system.content : '';
  return [
    {
      role: 'system',
      content: `${content}\n\nReply with a single JSON object that matches this JSON Schema exactly (every property present, null where unknown):\n${JSON.stringify(jsonSchema)}`,
    },
    ...rest,
  ];
}

function parseWith<T>(
  schema: ZodType<T>,
  raw: string,
  expectedPages?: number[],
): { ok: true; data: T } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(extractJsonObject(raw));
  } catch (err) {
    return { ok: false, error: `not JSON (${(err as Error).message})` };
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '$'}: ${i.message}`)
      .join('; ');
    return { ok: false, error: issues };
  }
  if (expectedPages) {
    const got = new Set(
      (result.data as { pages: { pageNumber: number }[] }).pages.map((p) => p.pageNumber),
    );
    const missing = expectedPages.filter((n) => !got.has(n));
    if (missing.length > 0) return { ok: false, error: `missing pages ${missing.join(', ')}` };
  }
  return { ok: true, data: result.data };
}
