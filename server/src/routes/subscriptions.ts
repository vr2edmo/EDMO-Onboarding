import { Router } from 'express';
import { disableSubscriptionSchema, updateSubscriptionSchema } from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requireReadWrite } from '../auth/middleware.js';
import { objectIdParam, parse } from '../lib/validate.js';
import {
  disableProduct,
  enableProduct,
  listSubscriptions,
  updateSubscription,
} from '../services/subscriptions.js';

/** An institution's products: status, deployment mode and the on/off switches. */
export const subscriptionsRouter = Router({ mergeParams: true });

subscriptionsRouter.use(
  requireAuth,
  requireInstitutionAccess(),
  requireReadWrite({ read: 'products.view', write: 'products.manage' }),
);

subscriptionsRouter.get('/', async (req, res) => {
  res.json({ items: await listSubscriptions(objectIdParam(req, 'institutionId')) });
});

subscriptionsRouter.post('/:productId/enable', async (req, res) => {
  const subscription = await enableProduct(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'productId'),
    req.user!,
  );
  res.json({ subscription });
});

subscriptionsRouter.post('/:productId/disable', async (req, res) => {
  const { reason } = parse(disableSubscriptionSchema, req.body);
  const subscription = await disableProduct(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'productId'),
    reason,
    req.user!,
  );
  res.json({ subscription });
});

subscriptionsRouter.patch('/:productId', async (req, res) => {
  const input = parse(updateSubscriptionSchema, req.body);
  const subscription = await updateSubscription(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'productId'),
    input,
    req.user!,
  );
  res.json({ subscription });
});
