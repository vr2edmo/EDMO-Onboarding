import { z } from 'zod';
import { DEPLOYMENT_MODES, REQUEST_STATUSES, REQUEST_TYPES } from '../constants.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Not a valid id');
const slug = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, 'Use lowercase letters, digits and underscores');
const isoDate = z.iso.date('Use a date like 2026-07-01');

export const subFeatureSchema = z.object({
  key: slug,
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
});

/** Creating or editing a product in the catalog (Super Admin). */
export const productInputSchema = z.object({
  key: slug,
  name: z.string().trim().min(1, 'Enter a name').max(80),
  shortDescription: z.string().trim().max(300).default(''),
  billableUnit: z.string().trim().min(1).max(40).default('transcript'),
  deploymentModes: z.array(z.enum(DEPLOYMENT_MODES)).min(1, 'Pick at least one deployment mode'),
  subFeatures: z.array(subFeatureSchema).max(20).default([]),
  webhookUrl: z.url('Enter a full URL').nullable().default(null),
  provisioningUrl: z.url('Enter a full URL').nullable().default(null),
  intakeUrl: z.url('Enter a full URL').nullable().default(null),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(100),
});
export type ProductInput = z.infer<typeof productInputSchema>;

export const contractLineInputSchema = z.object({
  productId: objectId,
  billableUnit: z.string().trim().min(1).max(40).optional(),
  contractedVolume: z.number().int().min(0, 'Volume cannot be negative'),
  ratePerUnit: z.number().min(0, 'Rate cannot be negative'),
  /** Defaults to the rate per unit. */
  overageRate: z.number().min(0).nullable().default(null),
  /** Default to the contract dates. */
  startDate: isoDate.nullable().default(null),
  endDate: isoDate.nullable().default(null),
  subFeatures: z.array(slug).default([]),
  notes: z.string().trim().max(500).nullable().default(null),
});
export type ContractLineInput = z.infer<typeof contractLineInputSchema>;

/** Entering a contract (a new SOW) or amending one (a new version). */
export const contractInputSchema = z
  .object({
    sowReference: z.string().trim().min(1, 'Enter the SOW reference').max(80),
    startDate: isoDate,
    endDate: isoDate,
    notes: z.string().trim().max(2000).nullable().default(null),
    amendmentNote: z.string().trim().max(500).nullable().default(null),
    lines: z.array(contractLineInputSchema).max(50),
  })
  .refine((c) => c.endDate > c.startDate, {
    message: 'The end date must be after the start date',
    path: ['endDate'],
  })
  .refine((c) => new Set(c.lines.map((l) => l.productId)).size === c.lines.length, {
    message: 'Each product can appear once',
    path: ['lines'],
  });
export type ContractInput = z.infer<typeof contractInputSchema>;

/** Turning a product off: the client says why. */
export const disableSubscriptionSchema = z.object({
  reason: z.string().trim().min(3, 'Say briefly why').max(500),
});

/** Deployment mode, CRM and sub-features. */
export const updateSubscriptionSchema = z
  .object({
    deploymentMode: z.enum(DEPLOYMENT_MODES).nullable(),
    crmName: z.string().trim().max(60).nullable(),
    enabledSubFeatures: z.array(slug).max(20),
  })
  .partial();
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;

export const createRequestSchema = z
  .object({
    type: z.enum(REQUEST_TYPES),
    productId: objectId.nullable().default(null),
    subFeatureKey: slug.nullable().default(null),
    quantity: z.number().int().positive().nullable().default(null),
    notes: z.string().trim().max(2000).default(''),
  })
  .refine((r) => r.type === 'other' || r.productId !== null, {
    message: 'Pick the product',
    path: ['productId'],
  })
  .refine((r) => r.type !== 'sub_feature' || r.subFeatureKey !== null, {
    message: 'Pick the sub-feature',
    path: ['subFeatureKey'],
  })
  .refine((r) => r.type !== 'other' || r.notes.length > 0, {
    message: 'Describe what you need',
    path: ['notes'],
  });
export type CreateRequestInput = z.infer<typeof createRequestSchema>;

/** EDMO moves a request along, with a comment the client sees. */
export const updateRequestSchema = z.object({
  status: z.enum(REQUEST_STATUSES),
  comment: z.string().trim().max(2000).default(''),
});
export type UpdateRequestInput = z.infer<typeof updateRequestSchema>;

export const requestListQuerySchema = z.object({
  status: z.enum(REQUEST_STATUSES).optional(),
  open: z.enum(['1']).optional(),
  institutionId: objectId.optional(),
});

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1, 'Name the key, e.g. "Production"').max(80),
});

export const settingsInputSchema = z.object({
  requestsCrmWebhook: z.object({
    enabled: z.boolean(),
    url: z.url('Enter a full URL').nullable(),
  }),
});
export type SettingsInput = z.infer<typeof settingsInputSchema>;
