import { Router } from 'express';
import { Types, type QueryFilter } from 'mongoose';
import {
  createInstitutionSchema,
  createInstitutionUserSchema,
  exportQuerySchema,
  updateInstitutionSchema,
  type Institution as InstitutionDto,
  type InstitutionSummary,
  type PublicUser,
} from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { hashPassword } from '../auth/password.js';
import { conflict, notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import {
  Institution,
  toInstitutionDto,
  type InstitutionDoc,
  type InstitutionFields,
} from '../models/Institution.js';
import { User, toPublicUser } from '../models/User.js';
import { progressByInstitution, workspaceMetrics } from '../services/metrics.js';
import { exportFilename, writeExport } from '../services/export.js';
import { diffFields, logAudit } from '../services/audit.js';
import { portfolioRows } from '../services/onboarding.js';
import { setSessionCookie, signSession } from '../auth/session.js';
import { forbidden } from '../lib/httpError.js';

export const institutionsRouter = Router();

institutionsRouter.use(requireAuth);

/** The institutions a user may see: all, the assigned ones, or their own. */
function visibleInstitutions(user: PublicUser): QueryFilter<InstitutionFields> {
  switch (user.role) {
    case 'super_admin':
      return {};
    case 'admin':
      return { _id: { $in: user.assignedInstitutionIds.map((id) => new Types.ObjectId(id)) } };
    default:
      return { _id: new Types.ObjectId(user.institutionId ?? undefined) };
  }
}

/** List institutions. Tenant isolation is the filter: nothing outside it is returned. */
institutionsRouter.get('/', async (req, res) => {
  const user = req.user!;
  const docs = await Institution.find(visibleInstitutions(user)).sort({ createdAt: -1 });
  const ids = docs.map((d) => d._id);
  const counts = await User.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { institutionId: { $in: ids }, role: 'client_admin', status: 'active' } },
    { $group: { _id: '$institutionId', count: { $sum: 1 } } },
  ]);
  const countById = new Map(counts.map((c) => [c._id.toString(), c.count]));
  const progress = await progressByInstitution(ids);
  const items: InstitutionSummary[] = docs.map((d) => ({
    ...toInstitutionDto(d),
    adminCount: countById.get(d._id.toString()) ?? 0,
    recordCount: progress.get(d._id.toString())?.recordCount ?? 0,
    verifiedCount: progress.get(d._id.toString())?.verifiedCount ?? 0,
  }));
  res.json({ items });
});

/** The EDMO portfolio: every visible institution with checklist progress, usage, alerts and stuck flags. */
institutionsRouter.get('/portfolio', requirePermission('portfolio.view'), async (req, res) => {
  const docs = await Institution.find(visibleInstitutions(req.user!)).sort({ createdAt: -1 });
  res.json({ items: await portfolioRows(docs) });
});

institutionsRouter.post('/', requirePermission('institutions.create'), async (req, res) => {
  const input = parse(createInstitutionSchema, req.body);
  const actor = req.user!;
  const doc = await Institution.create({ ...input, createdBy: new Types.ObjectId(actor.id) });
  // An EDMO Admin works with the institutions assigned to them; the one they create is one.
  if (actor.role === 'admin') {
    await User.updateOne({ _id: actor.id }, { $addToSet: { assignedInstitutionIds: doc._id } });
  }
  await logAudit(actor, {
    institutionId: doc._id,
    action: 'institution_create',
    target: { type: 'institution', id: doc._id, label: doc.name },
    after: input,
  });
  const body: { institution: InstitutionDto } = { institution: toInstitutionDto(doc) };
  res.status(201).json(body);
});

// Everything below is about one institution: tenant access first, then the permission.
institutionsRouter.use('/:institutionId', requireInstitutionAccess());

async function loadInstitution(id: string): Promise<InstitutionDoc> {
  const doc = await Institution.findById(id);
  if (!doc) throw notFound('Institution not found');
  return doc;
}

/** The metrics card: per-bucket and total figures plus job time and LLM cost. */
institutionsRouter.get(
  '/:institutionId/metrics',
  requirePermission('catalog.view'),
  async (req, res) => {
    const institutionId = objectIdParam(req, 'institutionId');
    await loadInstitution(institutionId);
    res.json({ metrics: await workspaceMetrics(institutionId) });
  },
);

/** The JSON export, streamed as a download. See docs/SCHEMA.md. */
institutionsRouter.get(
  '/:institutionId/export',
  requirePermission('catalog.manage'),
  async (req, res) => {
    const doc = await loadInstitution(objectIdParam(req, 'institutionId'));
    const q = parse(exportQuerySchema, req.query);
    const options = { verifiedOnly: q.verifiedOnly === '1', buckets: q.buckets };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(doc, options)}"`);
    res.setHeader('Cache-Control', 'no-store');
    await writeExport(doc, options, res);
    res.end();
  },
);

/** The institution's name and profile basics: every screen's shell needs them, so tenant access is enough. */
institutionsRouter.get('/:institutionId', async (req, res) => {
  const doc = await loadInstitution(objectIdParam(req, 'institutionId'));
  res.json({ institution: toInstitutionDto(doc) });
});

institutionsRouter.patch(
  '/:institutionId',
  requirePermission('institution.manage'),
  async (req, res) => {
    const doc = await loadInstitution(objectIdParam(req, 'institutionId'));
    const input = parse(updateInstitutionSchema, req.body);
    const before = toInstitutionDto(doc);
    doc.set(input);
    await doc.save();
    const diff = diffFields(
      {
        name: before.name,
        catalogYear: before.catalogYear,
        termSystem: before.termSystem,
        state: before.state,
        contacts: before.contacts,
      },
      input,
    );
    if (diff) {
      await logAudit(req.user!, {
        institutionId: doc._id,
        action: 'institution_update',
        target: { type: 'institution', id: doc._id, label: doc.name },
        before: diff.before,
        after: diff.after,
      });
    }
    res.json({ institution: toInstitutionDto(doc) });
  },
);

/** The institution's own people: Client Admins and delegates. */
institutionsRouter.get(
  '/:institutionId/users',
  requirePermission('team.view'),
  async (req, res) => {
    const id = objectIdParam(req, 'institutionId');
    const docs = await User.find({ institutionId: id }).sort({ createdAt: 1 });
    const items: PublicUser[] = docs.map(toPublicUser);
    res.json({ items });
  },
);

/** The EDMO Admins assigned to this institution, so the client knows who to contact. */
institutionsRouter.get(
  '/:institutionId/staff',
  requirePermission('institution.view'),
  async (req, res) => {
    const id = objectIdParam(req, 'institutionId');
    const docs = await User.find({
      role: 'admin',
      status: 'active',
      assignedInstitutionIds: id,
    }).sort({
      name: 1,
    });
    res.json({ items: docs.map((d) => ({ id: d._id.toString(), name: d.name, email: d.email })) });
  },
);

/**
 * "View as": the staff member's session becomes the client's view of this institution,
 * read-only, until they end it. Both ends of the session are in the institution's audit log.
 */
institutionsRouter.post(
  '/:institutionId/view-as',
  requirePermission('institution.viewAs'),
  async (req, res) => {
    const doc = await loadInstitution(objectIdParam(req, 'institutionId'));
    const actor = req.realUser ?? req.user!;
    if (req.viewAs) throw forbidden('End the current view-as session first');
    const startedAt = new Date();
    await logAudit(actor, {
      institutionId: doc._id,
      action: 'view_as_start',
      target: { type: 'session', id: actor.id, label: `${actor.name} viewing as Client Admin` },
      after: { institution: doc.name, readOnly: true },
    });
    setSessionCookie(
      res,
      signSession({
        sub: actor.id,
        role: actor.role,
        institutionId: actor.institutionId,
        viewAs: { institutionId: doc._id.toString(), startedAt: startedAt.toISOString() },
      }),
    );
    res.json({
      viewAs: {
        institutionId: doc._id.toString(),
        institutionName: doc.name,
        startedAt: startedAt.toISOString(),
      },
    });
  },
);

/** Provision a Client Admin (EDMO staff). */
institutionsRouter.post(
  '/:institutionId/users',
  requirePermission('clientAdmins.manage'),
  async (req, res) => {
    const institution = await loadInstitution(objectIdParam(req, 'institutionId'));
    const input = parse(createInstitutionUserSchema, req.body);
    const existing = await User.findOne({ email: input.email });
    if (existing) throw conflict('A user with that email already exists');
    const doc = await User.create({
      email: input.email,
      name: input.name,
      passwordHash: await hashPassword(input.password),
      passwordUpdatedAt: new Date(),
      role: 'client_admin',
      status: 'active',
      institutionId: institution._id,
    });
    await logAudit(req.user!, {
      institutionId: institution._id,
      action: 'user_create',
      target: { type: 'user', id: doc._id, label: doc.email },
      after: { name: doc.name, email: doc.email, role: doc.role },
    });
    res.status(201).json({ user: toPublicUser(doc) });
  },
);
