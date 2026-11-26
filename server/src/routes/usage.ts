import { Router } from 'express';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { objectIdParam } from '../lib/validate.js';
import { billingEstimate, usageSummary } from '../services/usage.js';

/** An institution's usage against its contract, and the billing estimate. */
export const usageRouter = Router({ mergeParams: true });

usageRouter.use(requireAuth, requireInstitutionAccess());

usageRouter.get('/', requirePermission('usage.view'), async (req, res) => {
  res.json({ summary: await usageSummary(objectIdParam(req, 'institutionId')) });
});

usageRouter.get('/estimate', requirePermission('billing.view'), async (req, res) => {
  res.json({ estimate: await billingEstimate(objectIdParam(req, 'institutionId')) });
});
