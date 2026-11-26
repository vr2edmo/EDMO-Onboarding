import { z } from 'zod';
import { AUDIT_ACTIONS } from '../constants.js';

/** Query for an institution's audit log: newest first, cursor on createdAt. */
export const auditQuerySchema = z.object({
  action: z.enum(AUDIT_ACTIONS).optional(),
  userId: z
    .string()
    .regex(/^[a-f\d]{24}$/i)
    .optional(),
  /** ISO timestamp; entries strictly older than this are returned. */
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;
