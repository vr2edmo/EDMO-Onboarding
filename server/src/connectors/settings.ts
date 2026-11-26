import { z } from 'zod';
import type { IntegrationPattern, SettingsField } from '@tce/shared';

/**
 * Builds the Zod schema for a connector's non-secret settings from its field list, so the
 * form the client generates and the validation the server runs come from one definition.
 * Secret fields are handled separately (they go to the SecretStore).
 */
export function settingsSchemaFor(fields: SettingsField[], pattern: IntegrationPattern | null) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of fields) {
    if (f.type === 'secret') continue;
    const applies = !f.patterns || (pattern !== null && f.patterns.includes(pattern));
    let s: z.ZodTypeAny;
    switch (f.type) {
      case 'number':
        s = z.coerce.number();
        break;
      case 'boolean':
        s = z.coerce.boolean();
        break;
      case 'select':
        s = z.enum((f.options ?? []).map((o) => o.value) as [string, ...string[]]);
        break;
      default:
        s = z.string().trim().max(2000);
    }
    if (f.required && applies) {
      if (f.type === 'text') s = (s as z.ZodString).min(1, `${f.label} is required`);
      shape[f.key] = s;
    } else {
      shape[f.key] = s.nullable().optional();
    }
  }
  return z.object(shape).passthrough();
}

/** Which required secrets are missing for this pattern. */
export function missingSecrets(
  fields: SettingsField[],
  pattern: IntegrationPattern | null,
  stored: Set<string>,
): SettingsField[] {
  return fields.filter(
    (f) =>
      f.type === 'secret' &&
      f.required &&
      (!f.patterns || (pattern !== null && f.patterns.includes(pattern))) &&
      !stored.has(f.key),
  );
}
