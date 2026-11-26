import { Router, type Request } from 'express';
import { ROLES, loginSchema, isActive, type LoginResponse, type MeResponse } from '@tce/shared';
import { parse } from '../lib/validate.js';
import { HttpError, badRequest, unauthorized } from '../lib/httpError.js';
import { User, toPublicUser } from '../models/User.js';
import { DUMMY_HASH, verifyPassword } from '../auth/password.js';
import { clearSessionCookie, setSessionCookie, signSession } from '../auth/session.js';
import { requireAuth } from '../auth/middleware.js';
import {
  assertLoginAllowed,
  clearLoginFailures,
  loginKeys,
  recordLoginFailure,
} from '../auth/rateLimit.js';
import { logAudit } from '../services/audit.js';

export const authRouter = Router();

authRouter.post('/login', async (req, res) => {
  const { email, password } = parse(loginSchema, req.body);
  const keys = loginKeys(email, req.ip);
  await assertLoginAllowed([keys.email, keys.ip]);

  const user = await User.findOne({ email });
  // Always run a hash comparison so a missing account is not distinguishable by timing.
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (user && !user.passwordHash) {
    // An invited delegate who has not set a password yet.
    await recordLoginFailure([keys.email, keys.ip]);
    throw new HttpError(
      403,
      'password_not_set',
      'Set your password with the invitation link first.',
    );
  }
  if (!user || !ok) {
    await recordLoginFailure([keys.email, keys.ip]);
    if (user) {
      await logAudit(toPublicUser(user), {
        institutionId: user.institutionId,
        action: 'login_failed',
        target: { type: 'session', label: user.email },
        after: { ip: req.ip ?? null },
      });
    }
    throw unauthorized('Incorrect email or password');
  }

  if (!ROLES.includes(user.role)) {
    // A role from before the console (e.g. institution_admin): the data was not migrated.
    throw new HttpError(
      503,
      'migration_required',
      'This account needs a data migration before it can sign in. Ask EDMO to run `npm run migrate`.',
    );
  }

  const publicUser = toPublicUser(user);
  if (!isActive(publicUser)) {
    // The password was right, so saying why is not an enumeration risk.
    throw new HttpError(
      403,
      'account_disabled',
      publicUser.status === 'disabled'
        ? 'This account is disabled. Contact your Client Admin or EDMO.'
        : 'Your access has expired. Ask your Client Admin to extend it.',
    );
  }

  await clearLoginFailures(keys.email);
  user.lastLoginAt = new Date();
  await user.save();
  await logAudit(publicUser, {
    institutionId: user.institutionId,
    action: 'login',
    target: { type: 'session', label: user.email },
    after: { ip: req.ip ?? null },
  });

  const token = signSession({
    sub: publicUser.id,
    role: publicUser.role,
    institutionId: publicUser.institutionId,
  });
  setSessionCookie(res, token);
  const body: LoginResponse = { user: toPublicUser(user) };
  res.json(body);
});

/** Closes a view-as session in the institution's audit log, with how long it lasted. */
async function endViewAs(req: Request): Promise<void> {
  const actor = req.realUser!;
  const started = Date.parse(req.viewAs!.startedAt);
  await logAudit(actor, {
    institutionId: req.viewAs!.institutionId,
    action: 'view_as_end',
    target: { type: 'session', id: actor.id, label: `${actor.name} viewing as Client Admin` },
    after: {
      institution: req.viewAs!.institutionName,
      minutes: Number.isFinite(started) ? Math.round((Date.now() - started) / 60_000) : null,
    },
  });
}

authRouter.post('/logout', async (req, res) => {
  if (req.viewAs) await endViewAs(req);
  const user = req.realUser ?? req.user;
  if (user) {
    await logAudit(user, {
      institutionId: user.institutionId,
      action: 'logout',
      target: { type: 'session', label: user.email },
    });
  }
  clearSessionCookie(res);
  res.status(204).end();
});

/** Back to the staff member's own console. */
authRouter.post('/view-as/end', requireAuth, async (req, res) => {
  if (!req.viewAs) throw badRequest('No view-as session is active');
  await endViewAs(req);
  const actor = req.realUser!;
  setSessionCookie(
    res,
    signSession({ sub: actor.id, role: actor.role, institutionId: actor.institutionId }),
  );
  const body: MeResponse = { user: actor, viewAs: null };
  res.json(body);
});

authRouter.get('/me', requireAuth, (req, res) => {
  const body: MeResponse = { user: req.user!, viewAs: req.viewAs ?? null };
  res.json(body);
});
