import { Router } from 'express';
import { createProductUserSchema, updateProductUserSchema } from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requireReadWrite } from '../auth/middleware.js';
import { objectIdParam, parse } from '../lib/validate.js';
import {
  createProductUser,
  listProductUsers,
  retryProductUserSync,
  setProductUserStatus,
  updateProductUser,
} from '../services/productUsers.js';

/** Users of a standalone product, mounted at /api/institutions/:institutionId/products/:productId/users. */
export const productUsersRouter = Router({ mergeParams: true });

productUsersRouter.use(
  requireAuth,
  requireInstitutionAccess(),
  requireReadWrite({ read: 'team.view', write: 'productUsers.manage' }),
);

const ids = (req: Parameters<typeof objectIdParam>[0]) => ({
  institutionId: objectIdParam(req, 'institutionId'),
  productId: objectIdParam(req, 'productId'),
});

productUsersRouter.get('/', async (req, res) => {
  const { institutionId, productId } = ids(req);
  res.json({ items: await listProductUsers(institutionId, productId) });
});

productUsersRouter.post('/', async (req, res) => {
  const { institutionId, productId } = ids(req);
  const input = parse(createProductUserSchema, req.body);
  res
    .status(201)
    .json({ user: await createProductUser(institutionId, productId, input, req.user!) });
});

productUsersRouter.patch('/:userId', async (req, res) => {
  const { institutionId, productId } = ids(req);
  const input = parse(updateProductUserSchema, req.body);
  res.json({
    user: await updateProductUser(
      institutionId,
      productId,
      objectIdParam(req, 'userId'),
      input,
      req.user!,
    ),
  });
});

productUsersRouter.post('/:userId/deactivate', async (req, res) => {
  const { institutionId, productId } = ids(req);
  res.json({
    user: await setProductUserStatus(
      institutionId,
      productId,
      objectIdParam(req, 'userId'),
      'deactivated',
      req.user!,
    ),
  });
});

productUsersRouter.post('/:userId/reactivate', async (req, res) => {
  const { institutionId, productId } = ids(req);
  res.json({
    user: await setProductUserStatus(
      institutionId,
      productId,
      objectIdParam(req, 'userId'),
      'active',
      req.user!,
    ),
  });
});

productUsersRouter.post('/:userId/sync', async (req, res) => {
  const { institutionId, productId } = ids(req);
  res.json({
    user: await retryProductUserSync(institutionId, productId, objectIdParam(req, 'userId')),
  });
});
