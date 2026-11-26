/**
 * Removes secret values from text that may reach a log, a run record or an API response. Any
 * occurrence of a secret (4+ characters, to avoid blanking common short strings) becomes
 * "[redacted]". Applied to every connector log line, error and sample record.
 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) {
    if (!s || s.length < 4) continue;
    out = out.split(s).join('[redacted]');
  }
  return out;
}

/** Deep copy of a value with every string redacted. */
export function redactDeep<T>(value: T, secrets: readonly string[]): T {
  if (typeof value === 'string') return redactSecrets(value, secrets) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, secrets)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = redactDeep(v, secrets);
    return out as T;
  }
  return value;
}
