import { Router } from 'express';
import { acceptInviteSchema, type LoginResponse } from '@tce/shared';
import { z } from 'zod';
import { setSessionCookie, signSession } from '../auth/session.js';
import { parse } from '../lib/validate.js';
import { toPublicUser } from '../models/User.js';
import { logAudit } from '../services/audit.js';
import { acceptInvite, previewInvite } from '../services/team.js';

/** The public side of an invitation: preview it and set a password. No session needed. */
export const invitesRouter = Router();

const tokenSchema = z.string().min(20).max(200);

invitesRouter.get('/:token', async (req, res) => {
  const token = parse(tokenSchema, req.params.token);
  res.json({ invite: await previewInvite(token) });
});

invitesRouter.post('/accept', async (req, res) => {
  const input = parse(acceptInviteSchema, req.body);
  const user = await acceptInvite(input.token, input.password);
  const publicUser = toPublicUser(user);
  user.lastLoginAt = new Date();
  await user.save();
  await logAudit(publicUser, {
    institutionId: user.institutionId,
    action: 'login',
    target: { type: 'session', label: user.email },
  });
  setSessionCookie(
    res,
    signSession({
      sub: publicUser.id,
      role: publicUser.role,
      institutionId: publicUser.institutionId,
    }),
  );
  const body: LoginResponse = { user: publicUser };
  res.json(body);
});
