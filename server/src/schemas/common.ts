import { z } from 'zod';
import { CONFIDENCES } from '@tce/shared';

export const confidenceSchema = z.enum(CONFIDENCES);

/** Uppercase, punctuation stripped, single spaces: the normal form for dedupe keys. */
export function normalizeKeyPart(value: string | null | undefined): string {
  return (value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** "engl-1301" → "ENGL 1301"; keeps letters and digits only, one space between the parts. */
export function normalizeCode(code: string): string {
  const m = /^\s*([A-Za-z&]+)[\s-]*([0-9][0-9A-Za-z-]*)\s*$/.exec(code);
  if (m)
    return `${m[1]!.toUpperCase().replace(/[^A-Z]/g, '')} ${m[2]!.toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
  return normalizeKeyPart(code);
}
