import { z } from 'zod';
import { CONNECTOR_ENVIRONMENTS, CONNECTOR_SCHEDULES, INTEGRATION_PATTERNS } from '../constants.js';

const name = z.string().trim().min(1, 'Name the connector').max(80);

/** Step 1: choose the connector (and name it). */
export const createConnectorSchema = z.object({
  definitionId: z.string().trim().min(1).max(40),
  name: name.optional(),
});
export type CreateConnectorInput = z.infer<typeof createConnectorSchema>;

/** Settings values as entered; secrets are strings, an empty string leaves a stored secret as is. */
const settingValue = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);

/** Steps 2–7, each saved on its own; the server validates settings against the definition. */
export const updateConnectorSchema = z
  .object({
    name,
    environment: z.enum(CONNECTOR_ENVIRONMENTS),
    pattern: z.enum(INTEGRATION_PATTERNS),
    settings: z.record(z.string().max(60), settingValue),
    mapping: z.record(z.string().max(60), z.string().max(120)),
    schedule: z.enum(CONNECTOR_SCHEDULES),
    scenario: z.string().trim().max(40).nullable(),
    enabled: z.boolean(),
  })
  .partial();
export type UpdateConnectorInput = z.infer<typeof updateConnectorSchema>;

/** "Invite someone to set this up": a delegate limited to this one connector. */
export const inviteConnectorDelegateSchema = z.object({
  email: z.email('Enter a valid email address').transform((s) => s.trim().toLowerCase()),
  name: z.string().trim().min(1, 'Enter a name').max(120),
});
export type InviteConnectorDelegateInput = z.infer<typeof inviteConnectorDelegateSchema>;
