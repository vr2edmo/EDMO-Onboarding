import { z } from 'zod';
import { PRODUCT_USER_ROLES } from '../constants.js';
import { PERMISSIONS } from '../permissions.js';
import { passwordSchema } from './auth.js';

const grantSchema = z.object({
  permission: z.enum(PERMISSIONS),
  resourceType: z.string().trim().max(40).nullable().default(null),
  resourceId: z.string().trim().max(80).nullable().default(null),
});

const futureOrNull = z.iso
  .datetime({ offset: true })
  .nullable()
  .default(null)
  .refine((v) => v === null || Date.parse(v) > Date.now(), 'Pick a date in the future');

/** A Client Admin inviting a delegate. */
export const createInviteSchema = z.object({
  email: z.email('Enter a valid email address').transform((s) => s.trim().toLowerCase()),
  name: z.string().trim().min(1, 'Enter a name').max(120),
  grants: z.array(grantSchema).min(1, 'Grant at least one permission').max(30),
  /** When the delegate's access ends; null for no expiry. */
  expiresAt: futureOrNull,
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;

/** Editing a delegate: name, grants, expiry. */
export const updateDelegateSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(120),
    grants: z.array(grantSchema).min(1, 'Grant at least one permission').max(30),
    expiresAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .partial();
export type UpdateDelegateInput = z.infer<typeof updateDelegateSchema>;

/** The invitee sets their password from the emailed link. */
export const acceptInviteSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;

export const createProductUserSchema = z.object({
  email: z.email('Enter a valid email address').transform((s) => s.trim().toLowerCase()),
  name: z.string().trim().min(1, 'Enter a name').max(120),
  roles: z.array(z.enum(PRODUCT_USER_ROLES)).min(1, 'Pick at least one role').max(2),
});
export type CreateProductUserInput = z.infer<typeof createProductUserSchema>;

export const updateProductUserSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(120),
    roles: z.array(z.enum(PRODUCT_USER_ROLES)).min(1, 'Pick at least one role').max(2),
  })
  .partial();
export type UpdateProductUserInput = z.infer<typeof updateProductUserSchema>;
