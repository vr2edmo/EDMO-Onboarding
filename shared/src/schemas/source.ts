import { z } from 'zod';
import { UPLOAD_LIMITS } from '../constants.js';

export const pageRangeSchema = z
  .object({
    from: z.number().int().min(1, 'Pages start at 1'),
    to: z.number().int().min(1).max(UPLOAD_LIMITS.maxPages),
  })
  .refine((r) => r.from <= r.to, {
    message: 'The first page must not be after the last',
    path: ['to'],
  });

export const updateSourceSchema = z.object({
  pageRange: pageRangeSchema.nullable(),
});
export type UpdateSourceInput = z.infer<typeof updateSourceSchema>;

export const CRAWL_DEFAULTS = { maxDepth: 2, maxPages: 200 } as const;
export const CRAWL_LIMITS = { maxDepth: 5, maxPages: 2000, maxSeeds: 20 } as const;

const urlSchema = z
  .string()
  .trim()
  .url('Enter a full URL, starting with http:// or https://')
  .refine((u) => /^https?:\/\//i.test(u), 'Only http and https URLs can be crawled');

const patternSchema = z
  .string()
  .trim()
  .max(200)
  .refine(
    (p) => {
      try {
        new RegExp(p);
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Not a valid regular expression' },
  )
  .nullable();

export const crawlSettingsSchema = z.object({
  sameDomain: z.boolean().default(true),
  maxDepth: z.number().int().min(0).max(CRAWL_LIMITS.maxDepth).default(CRAWL_DEFAULTS.maxDepth),
  maxPages: z.number().int().min(1).max(CRAWL_LIMITS.maxPages).default(CRAWL_DEFAULTS.maxPages),
  includePattern: patternSchema.default(null),
  excludePattern: patternSchema.default(null),
});

export const createUrlSourceSchema = z.object({
  seedUrls: z.array(urlSchema).min(1, 'Add at least one URL').max(CRAWL_LIMITS.maxSeeds),
  settings: crawlSettingsSchema.default(() => crawlSettingsSchema.parse({})),
});
export type CreateUrlSourceInput = z.infer<typeof createUrlSourceSchema>;
