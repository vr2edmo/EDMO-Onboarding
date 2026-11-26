import { z } from 'zod';
import { TERM_SYSTEMS } from '../constants.js';
import { passwordSchema } from './auth.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

export const institutionContactSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  email: z.email('Enter a valid email address').transform((s) => s.trim().toLowerCase()),
  title: z.string().trim().max(120).nullable().default(null),
});
export type InstitutionContactInput = z.infer<typeof institutionContactSchema>;

const catalogYear = z
  .string()
  .trim()
  .regex(/^\d{4}(-\d{4})?$/, 'Use a year like 2026 or a range like 2026-2027');

const stateCode = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter state code'))
  .nullable();

export const createInstitutionSchema = z.object({
  name: z.string().trim().min(2, 'Name is too short').max(200),
  catalogYear,
  termSystem: z.enum(TERM_SYSTEMS),
  state: stateCode.optional().default(null),
});
export type CreateInstitutionInput = z.infer<typeof createInstitutionSchema>;

export const updateInstitutionSchema = z
  .object({
    name: z.string().trim().min(2, 'Name is too short').max(200),
    catalogYear,
    termSystem: z.enum(TERM_SYSTEMS),
    state: stateCode,
    contacts: z.array(institutionContactSchema).max(5, 'Up to five contacts'),
  })
  .partial();
export type UpdateInstitutionInput = z.infer<typeof updateInstitutionSchema>;

const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31');

/** Editing one checklist step: owner, due date, blocked reason, or marking it done by hand. */
export const updateChecklistStepSchema = z
  .object({
    ownerId: objectId.nullable(),
    dueDate: dayString.nullable(),
    blockedReason: z.string().trim().max(500).nullable(),
    completed: z.boolean(),
  })
  .partial();
export type UpdateChecklistStepInput = z.infer<typeof updateChecklistStepSchema>;

/** Creating a Client Admin for an institution (EDMO staff with clientAdmins.manage). */
export const createInstitutionUserSchema = z.object({
  email: z.email('Enter a valid email address').transform((s) => s.trim().toLowerCase()),
  name: z.string().trim().min(1, 'Enter a name').max(120),
  password: passwordSchema,
});
export type CreateInstitutionUserInput = z.infer<typeof createInstitutionUserSchema>;
