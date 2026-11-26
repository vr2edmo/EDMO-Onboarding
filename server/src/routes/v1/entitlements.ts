import { Router } from 'express';
import { Types } from 'mongoose';
import { requireApiKey } from '../../auth/apiKeyAuth.js';
import { notFound } from '../../lib/httpError.js';
import { Subscription } from '../../models/Subscription.js';
import { entitlementFor, entitlementsFor } from '../../services/entitlements.js';

/**
 * Entitlements API, v1. A product reads which institutions have it, whether it is on, the
 * deployment mode and the enabled sub-features. Documented in docs/openapi/entitlements.yaml.
 */
export const entitlementsV1Router = Router();

entitlementsV1Router.use(requireApiKey);

entitlementsV1Router.get('/', async (req, res) => {
  const items = await entitlementsFor(req.product!);
  res.json({ product: req.product!.key, items });
});

entitlementsV1Router.get('/:institutionId', async (req, res) => {
  const id = req.params.institutionId;
  if (typeof id !== 'string' || !Types.ObjectId.isValid(id))
    throw notFound('Institution not found');
  const sub = await Subscription.findOne({
    institutionId: id,
    productId: req.product!._id,
    status: { $in: ['active', 'paused', 'ended'] },
  });
  if (!sub) throw notFound('This institution has no subscription to the product');
  res.json({ product: req.product!.key, item: await entitlementFor(req.product!, sub) });
});
