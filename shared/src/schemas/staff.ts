import { z } from 'zod';
import { passwordSchema } from './auth.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Not a valid id');

/** Creating an EDMO staff account (Super Admin only). */
export const createStaffUserSchema = z.object({
  email: z.email('Enter a valid email address').transform((s) => s.trim().toLowerCase()),
  name: z.string().trim().min(1, 'Enter a name').max(120),
  password: passwordSchema,
  role: z.enum(['super_admin', 'admin']),
  assignedInstitutionIds: z.array(objectId).max(500).default([]),
});
export type CreateStaffUserInput = z.infer<typeof createStaffUserSchema>;

/** Editing a staff account: name, role, status or the institutions assigned to an Admin. */
export const updateStaffUserSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(120),
    role: z.enum(['super_admin', 'admin']),
    status: z.enum(['active', 'disabled']),
    assignedInstitutionIds: z.array(objectId).max(500),
  })
  .partial();
export type UpdateStaffUserInput = z.infer<typeof updateStaffUserSchema>;
