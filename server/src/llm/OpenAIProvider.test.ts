import { describe, expect, it } from 'vitest';
import { APIError } from 'openai';
import { z } from 'zod';
import { OpenAIProvider } from './OpenAIProvider.js';

interface Params {
  model: string;
  temperature?: number;
  reasoning_effort?: string;
  response_format: { type: string; json_schema?: { name: string } };
  messages: unknown;
}
type Create = (params: Params) => Promise<unknown>;

const schema = z.object({ ok: z.boolean() });
const input = {
  system: 'sys',
  user: 'data',
  schemaName: 'probe',
  meta: { purpose: 'extract' as const },
};
const classifyReply = JSON.stringify({
  pages: [{ pageNumber: 1, labels: ['irrelevant'], confidence: 'high' }],
});

function badRequest(message: string): APIError {
  return APIError.generate(400, { error: { message } }, message, new Headers());
}

/**
 * A provider whose SDK call is scripted: `decide` returns the server's 400 message for a
 * request, or null to answer it. `calls` records what every attempt sent.
 */
function scripted(decide: (p: Params) => string | null) {
  const calls: Params[] = [];
  const provider = new OpenAIProvider({
    baseURL: 'http://localhost:1',
    apiKey: 'test',
    classifyModel: 'fast',
    extractModel: 'strong',
    supportsImages: false,
    reasoningEffort: 'none',
    timeoutMs: 1000,
    prices: { classify: { input: 0, output: 0 }, extract: { input: 0, output: 0 } },
  });
  const create: Create = async (p) => {
    calls.push(p);
    const rejection = decide(p);
    if (rejection) throw badRequest(rejection);
    const content =
      p.response_format.json_schema?.name === 'page_labels' ? classifyReply : '{"ok":true}';
    return {
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    };
  };
  (
    provider as unknown as { client: { chat: { completions: { create: Create } } } }
  ).client.chat.completions.create = create;
  return { provider, calls };
}

const sent = (p: Params) => [p.model, p.temperature ?? null, p.reasoning_effort ?? null];

describe('OpenAIProvider option downgrades', () => {
  it('drops what one model rejects without touching the other model', async () => {
    const { provider, calls } = scripted((p) => {
      if (p.model !== 'strong') return null;
      if (p.reasoning_effort === 'none')
        return "Unsupported value: 'reasoning_effort' does not support 'none' with this model.";
      if (p.temperature === 0)
        return "Unsupported value: 'temperature' does not support 0 with this model.";
      return null;
    });
    await provider.extract(schema, input);
    await provider.extract(schema, input);
    await provider.classifyPages([{ pageNumber: 1, text: 'Page one' }], { purpose: 'classify' });
    expect(calls.map(sent)).toEqual([
      ['strong', 0, 'none'],
      ['strong', 0, 'low'],
      ['strong', null, 'low'],
      ['strong', null, 'low'],
      ['fast', 0, 'none'],
    ]);
  });

  it('sends no reasoning_effort to a model that refuses every level', async () => {
    const { provider, calls } = scripted((p) =>
      p.reasoning_effort ? "Unsupported parameter: 'reasoning_effort' is not supported." : null,
    );
    await provider.extract(schema, input);
    expect(calls.map(sent)).toEqual([
      ['strong', 0, 'none'],
      ['strong', 0, 'low'],
      ['strong', 0, null],
    ]);
  });

  it('downgrades once when concurrent calls are rejected together', async () => {
    const { provider, calls } = scripted((p) =>
      p.reasoning_effort === 'none' ? "'reasoning_effort' does not support 'none'." : null,
    );
    await Promise.all([1, 2, 3].map(() => provider.extract(schema, input)));
    expect(calls.map((p) => p.reasoning_effort)).toEqual([
      'none',
      'none',
      'none',
      'low',
      'low',
      'low',
    ]);
  });

  it('falls back to JSON mode with the schema in the prompt when json_schema is refused', async () => {
    const { provider, calls } = scripted((p) =>
      p.response_format.type === 'json_schema'
        ? "'response_format' of type 'json_schema' is not supported with this model."
        : null,
    );
    const out = await provider.extract(schema, input);
    expect(out.data).toEqual({ ok: true });
    expect(calls.map((p) => p.response_format.type)).toEqual(['json_schema', 'json_object']);
    const system = (calls[1]!.messages as { content: string }[])[0]!.content;
    expect(system).toContain('"ok"');
  });
});
