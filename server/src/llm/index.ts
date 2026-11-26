import { env } from '../config/env.js';
import { OpenAIProvider } from './OpenAIProvider.js';
import type { LLMProvider } from './types.js';

export * from './types.js';

let provider: LLMProvider | null = null;

/** Why extraction cannot run, or null when the models are configured. */
export function llmBlockedReason(): string | null {
  if (!env.LLM_MODEL_CLASSIFY || !env.LLM_MODEL_EXTRACT) {
    return 'Set LLM_MODEL_CLASSIFY and LLM_MODEL_EXTRACT in .env to enable extraction';
  }
  return null;
}

export function getLLMProvider(): LLMProvider {
  if (provider) return provider;
  const blocked = llmBlockedReason();
  if (blocked) throw new Error(blocked);
  provider = new OpenAIProvider({
    baseURL: env.LLM_BASE_URL,
    apiKey: env.LLM_API_KEY, // read here and nowhere else; never logged, never sent to the client
    classifyModel: env.LLM_MODEL_CLASSIFY,
    extractModel: env.LLM_MODEL_EXTRACT,
    supportsImages: env.LLM_IMAGE_INPUT,
    reasoningEffort: env.LLM_REASONING_EFFORT,
    timeoutMs: env.LLM_TIMEOUT_MS,
    prices: {
      classify: { input: env.LLM_PRICE_CLASSIFY_INPUT, output: env.LLM_PRICE_CLASSIFY_OUTPUT },
      extract: { input: env.LLM_PRICE_EXTRACT_INPUT, output: env.LLM_PRICE_EXTRACT_OUTPUT },
    },
  });
  return provider;
}

/** Tests swap in a scripted provider. */
export function setLLMProviderForTests(p: LLMProvider | null): void {
  provider = p;
}

/** What the client may know about the configuration: models and host, never the key. */
export function llmSettings(): {
  classifyModel: string;
  extractModel: string;
  imageInput: boolean;
  host: string;
} {
  let host = env.LLM_BASE_URL;
  try {
    host = new URL(env.LLM_BASE_URL).host;
  } catch {
    // keep the raw value
  }
  return {
    classifyModel: env.LLM_MODEL_CLASSIFY,
    extractModel: env.LLM_MODEL_EXTRACT,
    imageInput: env.LLM_IMAGE_INPUT,
    host,
  };
}
