import { Router } from 'express';
import { Types } from 'mongoose';
import { createStaffUserSchema, updateStaffUserSchema, type StaffUser } from '@tce/shared';
import { requireAuth, requirePermission } from '../auth/middleware.js';
import { hashPassword } from '../auth/password.js';
import { badRequest, conflict, notFound } from '../lib/httpError.js';
import { objectIdParam, parse } from '../lib/validate.js';
import { Institution } from '../models/Institution.js';
import { User, toPublicUser, type UserDoc } from '../models/User.js';
import { diffFields, logAudit } from '../services/audit.js';

/** EDMO staff accounts and their institution assignments. Super Admin only. */
export const staffRouter = Router();

staffRouter.use(requireAuth, requirePermission('staff.manage'));

async function toStaffUser(docs: UserDoc[]): Promise<StaffUser[]> {
  const ids = new Set(docs.flatMap((d) => d.assignedInstitutionIds.map((id) => id.toString())));
  const institutions = await Institution.find({ _id: { $in: [...ids] } }, { name: 1 });
  const nameById = new Map(institutions.map((i) => [i._id.toString(), i.name]));
  return docs.map((d) => ({
    ...toPublicUser(d),
    assignedInstitutions: d.assignedInstitutionIds.map((id) => ({
      id: id.toString(),
      name: nameById.get(id.toString()) ?? 'Unknown institution',
    })),
  }));
}

/** Refuses ids that do not name an existing institution. */
async function checkInstitutionIds(ids: string[]): Promise<Types.ObjectId[]> {
  const unique = [...new Set(ids)];
  const found = await Institution.countDocuments({ _id: { $in: unique } });
  if (found !== unique.length) throw badRequest('One of the institutions does not exist');
  return unique.map((id) => new Types.ObjectId(id));
}

staffRouter.get('/', async (_req, res) => {
  const docs = await User.find({ role: { $in: ['super_admin', 'admin'] } }).sort({
    role: 1,
    name: 1,
  });
  res.json({ items: await toStaffUser(docs) });
});

staffRouter.post('/', async (req, res) => {
  const input = parse(createStaffUserSchema, req.body);
  if (await User.exists({ email: input.email })) {
    throw conflict('A user with that email already exists');
  }
  const assigned =
    input.role === 'admin' ? await checkInstitutionIds(input.assignedInstitutionIds) : [];
  const doc = await User.create({
    email: input.email,
    name: input.name,
    passwordHash: await hashPassword(input.password),
    passwordUpdatedAt: new Date(),
    role: input.role,
    status: 'active',
    institutionId: null,
    assignedInstitutionIds: assigned,
  });
  await logAudit(req.user!, {
    institutionId: null,
    action: 'user_create',
    target: { type: 'user', id: doc._id, label: doc.email },
    after: {
      name: doc.name,
      email: doc.email,
      role: doc.role,
      assignedInstitutionIds: assigned.map(String),
    },
  });
  const [user] = await toStaffUser([doc]);
  res.status(201).json({ user });
});

staffRouter.patch('/:userId', async (req, res) => {
  const id = objectIdParam(req, 'userId');
  const doc = await User.findOne({ _id: id, role: { $in: ['super_admin', 'admin'] } });
  if (!doc) throw notFound('Staff account not found');
  const input = parse(updateStaffUserSchema, req.body);
  const actor = req.user!;
  const self = doc._id.toString() === actor.id;

  if (self && input.status === 'disabled') throw badRequest('You cannot disable your own account');
  if (self && input.role && input.role !== 'super_admin') {
    throw badRequest('You cannot remove your own Super Admin role');
  }
  const role = input.role ?? doc.role;
  const status = input.status ?? doc.status;
  if (doc.role === 'super_admin' && (role !== 'super_admin' || status !== 'active')) {
    const others = await User.countDocuments({
      role: 'super_admin',
      status: 'active',
      _id: { $ne: doc._id },
    });
    if (others === 0) throw badRequest('At least one active Super Admin must remain');
  }

  const before = {
    name: doc.name,
    role: doc.role,
    status: doc.status,
    assignedInstitutionIds: doc.assignedInstitutionIds.map(String),
  };
  if (input.name !== undefined) doc.name = input.name;
  doc.role = role;
  doc.status = status;
  if (role === 'super_admin') {
    doc.assignedInstitutionIds = [];
  } else if (input.assignedInstitutionIds !== undefined) {
    doc.assignedInstitutionIds = await checkInstitutionIds(input.assignedInstitutionIds);
  }
  await doc.save();

  const after = {
    name: doc.name,
    role: doc.role,
    status: doc.status,
    assignedInstitutionIds: doc.assignedInstitutionIds.map(String),
  };
  const diff = diffFields(before, after);
  if (diff) {
    await logAudit(actor, {
      institutionId: null,
      action: 'user_update',
      target: { type: 'user', id: doc._id, label: doc.email },
      before: diff.before,
      after: diff.after,
    });
  }
  const [user] = await toStaffUser([doc]);
  res.json({ user });
});
