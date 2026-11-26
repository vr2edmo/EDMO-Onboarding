import { z, type ZodType } from 'zod';

type JsonObject = Record<string, unknown>;

/**
 * Zod → JSON Schema in the shape strict structured output needs: every property required,
 * `additionalProperties: false` on every object, nullable as `["type", "null"]`. Zod 4 already
 * emits that; this strips the `$schema` header and asserts the invariants so a schema change
 * that breaks strict mode fails here, not in production against a paid model.
 */
export function toStrictJsonSchema(schema: ZodType): JsonObject {
  const json = z.toJSONSchema(schema) as JsonObject;
  delete json.$schema;
  assertStrict(json, '$');
  return json;
}

function assertStrict(node: unknown, path: string): void {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return;
  const obj = node as JsonObject;
  const types = Array.isArray(obj.type)
    ? (obj.type as string[])
    : obj.type
      ? [obj.type as string]
      : [];
  if (types.includes('object') && obj.properties) {
    const props = obj.properties as JsonObject;
    const keys = Object.keys(props);
    const required = (obj.required as string[] | undefined) ?? [];
    const missing = keys.filter((k) => !required.includes(k));
    if (missing.length > 0) {
      throw new Error(
        `Schema ${path}: optional properties are not allowed in strict mode: ${missing.join(', ')}. Use .nullable().`,
      );
    }
    if (obj.additionalProperties !== false) {
      throw new Error(`Schema ${path}: additionalProperties must be false`);
    }
    for (const k of keys) assertStrict(props[k], `${path}.${k}`);
  }
  if (obj.items) assertStrict(obj.items, `${path}[]`);
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    const list = obj[key];
    if (Array.isArray(list)) list.forEach((n, i) => assertStrict(n, `${path}.${key}[${i}]`));
  }
}

/** Pulls the first JSON object out of a model reply that may be wrapped in prose or fences. */
export function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const body = fence?.[1]?.trim() ?? trimmed;
  if (body.startsWith('{')) return body;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start >= 0 && end > start) return body.slice(start, end + 1);
  return body;
}
