import { Router } from 'express';
import { createInviteSchema, updateDelegateSchema } from '@tce/shared';
import { requireAuth, requireInstitutionAccess, requirePermission } from '../auth/middleware.js';
import { objectIdParam, parse } from '../lib/validate.js';
import {
  inviteDelegate,
  listDelegates,
  resendInvite,
  setDelegateStatus,
  updateDelegate,
} from '../services/team.js';

/** An institution's delegates: invite, edit, revoke, reinstate, re-send the link. */
export const teamRouter = Router({ mergeParams: true });

teamRouter.use(requireAuth, requireInstitutionAccess());

teamRouter.get('/delegates', requirePermission('team.view'), async (req, res) => {
  res.json({ items: await listDelegates(objectIdParam(req, 'institutionId')) });
});

teamRouter.post('/delegates', requirePermission('team.manage'), async (req, res) => {
  const input = parse(createInviteSchema, req.body);
  // The link is also returned so the inviter can hand it over when email is not available.
  const { delegate, link } = await inviteDelegate(
    objectIdParam(req, 'institutionId'),
    input,
    req.user!,
  );
  res.status(201).json({ delegate, link });
});

teamRouter.patch('/delegates/:userId', requirePermission('team.manage'), async (req, res) => {
  const input = parse(updateDelegateSchema, req.body);
  const delegate = await updateDelegate(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'userId'),
    input,
    req.user!,
  );
  res.json({ delegate });
});

teamRouter.post('/delegates/:userId/revoke', requirePermission('team.manage'), async (req, res) => {
  const delegate = await setDelegateStatus(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'userId'),
    'disabled',
    req.user!,
  );
  res.json({ delegate });
});

teamRouter.post(
  '/delegates/:userId/reinstate',
  requirePermission('team.manage'),
  async (req, res) => {
    const delegate = await setDelegateStatus(
      objectIdParam(req, 'institutionId'),
      objectIdParam(req, 'userId'),
      'active',
      req.user!,
    );
    res.json({ delegate });
  },
);

teamRouter.post('/delegates/:userId/resend', requirePermission('team.manage'), async (req, res) => {
  const { delegate } = await resendInvite(
    objectIdParam(req, 'institutionId'),
    objectIdParam(req, 'userId'),
    req.user!,
  );
  res.json({ delegate });
});
