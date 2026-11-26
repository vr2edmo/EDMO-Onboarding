import { Router } from 'express';
import { Types, type QueryFilter } from 'mongoose';
import { auditQuerySchema, type AuditListResponse } from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { AuditLog, toAuditEntry, type AuditLogFields } from '../models/AuditLog.js';

/** An institution's audit log: everything that happened in its account, newest first. */
export const auditRouter = Router({ mergeParams: true });

auditRouter.use(requireAuth, requireInstitutionAccess(), requirePermission('audit.view'));

auditRouter.get('/', async (req, res) => {
  const institutionId = objectIdParam(req, 'institutionId');
  const q = parse(auditQuerySchema, req.query);
  const filter: QueryFilter<AuditLogFields> = { institutionId: new Types.ObjectId(institutionId) };
  if (q.action) filter.action = q.action;
  if (q.userId) filter.userId = new Types.ObjectId(q.userId);
  if (q.before) filter.createdAt = { $lt: new Date(q.before) };
  const docs = await AuditLog.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(q.limit + 1);
  const page = docs.slice(0, q.limit);
  const body: AuditListResponse = {
    entries: page.map(toAuditEntry),
    nextBefore: docs.length > q.limit ? page[page.length - 1]!.createdAt.toISOString() : null,
  };
  res.json(body);
});
