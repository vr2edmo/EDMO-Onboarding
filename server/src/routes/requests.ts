import { Router } from 'express';
import {
  canAccessInstitution,
  createRequestSchema,
  requestListQuerySchema,
  updateRequestSchema,
} from '@tce/shared';
import {
  requireAuth,
  requireInstitutionAccess,
  requirePermission,
  requirePermissionAnywhere,
} from '../auth/middleware.js';
import { forbidden, notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { Institution } from '../models/Institution.js';
import { ProductRequestModel, toRequestDto } from '../models/ProductRequest.js';
import {
  createRequest,
  listRequestsForStaff,
  loadRequest,
  updateRequest,
} from '../services/requests.js';

/** An institution's requests to EDMO. */
export const institutionRequestsRouter = Router({ mergeParams: true });

institutionRequestsRouter.use(requireAuth, requireInstitutionAccess());

institutionRequestsRouter.get('/', requirePermission('requests.view'), async (req, res) => {
  const docs = await ProductRequestModel.find({
    institutionId: objectIdParam(req, 'institutionId'),
  }).sort({
    createdAt: -1,
  });
  res.json({ items: docs.map(toRequestDto) });
});

institutionRequestsRouter.post('/', requirePermission('requests.create'), async (req, res) => {
  const institution = await Institution.findById(objectIdParam(req, 'institutionId'));
  if (!institution) throw notFound('Institution not found');
  const input = parse(createRequestSchema, req.body);
  const doc = await createRequest(institution, input, req.user!);
  res.status(201).json({ request: toRequestDto(doc) });
});

institutionRequestsRouter.get(
  '/:requestId',
  requirePermission('requests.view'),
  async (req, res) => {
    const doc = await ProductRequestModel.findOne({
      _id: objectIdParam(req, 'requestId'),
      institutionId: objectIdParam(req, 'institutionId'),
    });
    if (!doc) throw notFound('Request not found');
    res.json({ request: toRequestDto(doc) });
  },
);

/** The EDMO inbox across institutions. */
export const requestsInboxRouter = Router();

requestsInboxRouter.use(requireAuth, requirePermissionAnywhere('requests.manage'));

requestsInboxRouter.get('/', async (req, res) => {
  const query = parse(requestListQuerySchema, req.query);
  if (query.institutionId && !canAccessInstitution(req.user!, query.institutionId))
    throw forbidden();
  const docs = await listRequestsForStaff(req.user!, query);
  res.json({ items: docs.map(toRequestDto) });
});

requestsInboxRouter.patch('/:requestId', async (req, res) => {
  const doc = await loadRequest(objectIdParam(req, 'requestId'));
  if (!canAccessInstitution(req.user!, doc.institutionId.toString())) throw forbidden();
  const input = parse(updateRequestSchema, req.body);
  await updateRequest(doc, input, req.user!);
  res.json({ request: toRequestDto(doc) });
});
