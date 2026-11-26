import { Router } from 'express';
import { usageBatchSchema } from '@tce/shared';
import { requireApiKey } from '../../auth/apiKeyAuth.js';
import { parse } from '../../lib/validate.js';
import { ingestUsage } from '../../services/usage.js';

/**
 * Usage API, v1. A product sends batches of usage events; each carries an idempotency key so
 * a retried batch never double-counts. Documented in docs/openapi/usage.yaml.
 */
export const usageV1Router = Router();

usageV1Router.use(requireApiKey);

usageV1Router.post('/events', async (req, res) => {
  const input = parse(usageBatchSchema, req.body);
  const result = await ingestUsage(req.product!, input.events);
  res
    .status(result.rejected.length && result.accepted === 0 && result.duplicates === 0 ? 422 : 200)
    .json(result);
});
