import { Router } from 'express';
import { createApiKeySchema, productInputSchema } from '@tce/shared';
import { requireAuth, requirePermission } from '../auth/middleware.js';
import { notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { ApiKey, toApiKeyDto } from '../models/ApiKey.js';
import { toProductDto } from '../models/Product.js';
import { WebhookDelivery, toWebhookDeliveryDto } from '../models/WebhookDelivery.js';
import { createApiKey, revokeApiKey } from '../services/apiKeys.js';
import { diffFields, logAudit } from '../services/audit.js';
import {
  createProduct,
  listProducts,
  loadProduct,
  updateProduct,
} from '../services/productCatalog.js';

/** The product catalog (Super Admin edits; every signed-in user may read the active list). */
export const productsRouter = Router();

productsRouter.use(requireAuth);

productsRouter.get('/', async (req, res) => {
  const all = req.query.all === '1' && req.user!.permissions.includes('productCatalog.manage');
  const docs = await listProducts({ activeOnly: !all });
  res.json({ items: docs.map(toProductDto) });
});

productsRouter.post('/', requirePermission('productCatalog.manage'), async (req, res) => {
  const input = parse(productInputSchema, req.body);
  const doc = await createProduct(input);
  await logAudit(req.user!, {
    institutionId: null,
    action: 'product_catalog_update',
    target: { type: 'product', id: doc._id, label: doc.name },
    after: input,
  });
  res.status(201).json({ product: toProductDto(doc) });
});

productsRouter.patch(
  '/:productId',
  requirePermission('productCatalog.manage'),
  async (req, res) => {
    const doc = await loadProduct(objectIdParam(req, 'productId'));
    const input = parse(productInputSchema.partial(), req.body);
    const before = toProductDto(doc);
    await updateProduct(doc, input);
    const after = toProductDto(doc);
    const diff = diffFields(
      before as unknown as Record<string, unknown>,
      Object.fromEntries(
        Object.keys(input).map((k) => [k, (after as unknown as Record<string, unknown>)[k]]),
      ),
    );
    if (diff) {
      await logAudit(req.user!, {
        institutionId: null,
        action: 'product_catalog_update',
        target: { type: 'product', id: doc._id, label: doc.name },
        before: diff.before,
        after: diff.after,
      });
    }
    res.json({ product: after });
  },
);

productsRouter.get('/:productId/keys', requirePermission('apiKeys.manage'), async (req, res) => {
  const product = await loadProduct(objectIdParam(req, 'productId'));
  const docs = await ApiKey.find({ productId: product._id }).sort({ createdAt: -1 });
  res.json({ items: docs.map(toApiKeyDto) });
});

/** Creates a key and returns the secret once. */
productsRouter.post('/:productId/keys', requirePermission('apiKeys.manage'), async (req, res) => {
  const product = await loadProduct(objectIdParam(req, 'productId'));
  const input = parse(createApiKeySchema, req.body);
  const created = await createApiKey(product, input.name, req.user!);
  await logAudit(req.user!, {
    institutionId: null,
    action: 'api_key_create',
    target: { type: 'api_key', id: created.key.id, label: `${product.name}: ${input.name}` },
    after: { prefix: created.key.prefix },
  });
  res.status(201).json(created);
});

productsRouter.delete(
  '/:productId/keys/:keyId',
  requirePermission('apiKeys.manage'),
  async (req, res) => {
    const product = await loadProduct(objectIdParam(req, 'productId'));
    const key = await ApiKey.findOne({ _id: objectIdParam(req, 'keyId'), productId: product._id });
    if (!key) throw notFound('API key not found');
    await revokeApiKey(key);
    await logAudit(req.user!, {
      institutionId: null,
      action: 'api_key_revoke',
      target: { type: 'api_key', id: key._id, label: `${product.name}: ${key.name}` },
      after: { prefix: key.prefix },
    });
    res.json({ key: toApiKeyDto(key) });
  },
);

/** Recent webhook deliveries, so a demo can show the product received the change. */
productsRouter.get(
  '/:productId/deliveries',
  requirePermission('productCatalog.manage'),
  async (req, res) => {
    const product = await loadProduct(objectIdParam(req, 'productId'));
    const docs = await WebhookDelivery.find({ productId: product._id })
      .sort({ attemptedAt: -1 })
      .limit(20);
    res.json({ items: docs.map(toWebhookDeliveryDto) });
  },
);
