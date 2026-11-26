import { createHash, randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import {
  refusedGrants,
  type CreateInviteInput,
  type Delegate,
  type InvitePreview,
  type Permission,
  type PermissionGrant,
  type PublicUser,
  type UpdateDelegateInput,
} from '@tce/shared';
import { env } from '../config/env.js';
import { hashPassword } from '../auth/password.js';
import { Institution } from '../models/Institution.js';
import { Invite, type InviteDoc } from '../models/Invite.js';
import { User, toPublicUser, type UserDoc } from '../models/User.js';
import { HttpError, badRequest, conflict, notFound } from '../lib/httpError.js';
import { diffFields, logAudit } from './audit.js';
import { sendMail } from './mailer.js';

/**
 * Delegates: a Client Admin invites someone for specific tasks. The invite creates the
 * account at once (so it can be edited or revoked before it is accepted) with no password;
 * the emailed link sets one. A delegate never gets `team.manage` or a permission the
 * inviter lacks, and never outlives `expiresAt`.
 */

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Throws 400 naming every grant the inviter may not hand out. */
export function assertGrantable(
  inviter: PublicUser,
  institutionId: string,
  grants: PermissionGrant[],
): void {
  const permissions = grants.map((g) => g.permission);
  if (permissions.includes('team.manage')) {
    throw badRequest('A delegate can never be granted team management');
  }
  const refused = refusedGrants(inviter, institutionId, permissions as Permission[]);
  if (refused.length > 0) {
    throw badRequest(`You cannot grant what you do not hold: ${refused.join(', ')}`);
  }
}

async function issueInvite(
  user: UserDoc,
  inviter: PublicUser,
  institutionName: string,
): Promise<{ invite: InviteDoc; link: string }> {
  await Invite.updateMany({ userId: user._id, status: 'pending' }, { $set: { status: 'revoked' } });
  const token = randomBytes(32).toString('base64url');
  const invite = await Invite.create({
    institutionId: user.institutionId!,
    userId: user._id,
    email: user.email,
    tokenHash: hashToken(token),
    status: 'pending',
    linkExpiresAt: new Date(Date.now() + env.INVITE_TTL_HOURS * 3_600_000),
    invitedBy: new Types.ObjectId(inviter.id),
    invitedByName: inviter.name,
  });
  const link = `${env.CONSOLE_URL}/invite/${token}`;
  const hours = Math.round(env.INVITE_TTL_HOURS);
  await sendMail({
    to: [user.email],
    subject: `${inviter.name} invited you to ${institutionName} on the EDMO Admin Console`,
    text: `${inviter.name} has invited you to help with ${institutionName}'s account on the EDMO Admin Console.\n\nSet your password here (the link works for ${hours} hours):\n${link}\n\nYou will have access to: ${user.grants.map((g) => g.permission).join(', ')}${
      user.expiresAt ? `\nYour access ends on ${user.expiresAt.toISOString().slice(0, 10)}.` : ''
    }`,
  });
  return { invite, link };
}

export async function inviteDelegate(
  institutionId: string,
  input: CreateInviteInput,
  inviter: PublicUser,
): Promise<{ delegate: Delegate; link: string }> {
  assertGrantable(inviter, institutionId, input.grants);
  const institution = await Institution.findById(institutionId);
  if (!institution) throw notFound('Institution not found');
  if (await User.exists({ email: input.email }))
    throw conflict('A user with that email already exists');
  const user = await User.create({
    email: input.email,
    name: input.name,
    passwordHash: null,
    role: 'delegate',
    status: 'active',
    institutionId: institution._id,
    grants: input.grants,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    invitedBy: new Types.ObjectId(inviter.id),
  });
  const { invite, link } = await issueInvite(user, inviter, institution.name);
  await logAudit(inviter, {
    institutionId,
    action: 'invite_create',
    target: { type: 'user', id: user._id, label: user.email },
    after: {
      name: user.name,
      grants: input.grants.map((g) => g.permission),
      expiresAt: input.expiresAt,
    },
  });
  return { delegate: toDelegate(user, invite), link };
}

/** Sends a fresh link; the previous one stops working. */
export async function resendInvite(
  institutionId: string,
  userId: string,
  inviter: PublicUser,
): Promise<{ delegate: Delegate; link: string }> {
  const user = await loadDelegate(institutionId, userId);
  if (user.passwordHash) throw conflict('This delegate has already set a password');
  if (user.status !== 'active')
    throw conflict('Reinstate the delegate before re-sending the invitation');
  const institution = await Institution.findById(institutionId);
  const { invite, link } = await issueInvite(user, inviter, institution?.name ?? 'the institution');
  await logAudit(inviter, {
    institutionId,
    action: 'invite_create',
    target: { type: 'user', id: user._id, label: user.email },
    after: { resent: true },
  });
  return { delegate: toDelegate(user, invite), link };
}

export async function loadDelegate(institutionId: string, userId: string): Promise<UserDoc> {
  const user = await User.findOne({ _id: userId, institutionId, role: 'delegate' });
  if (!user) throw notFound('Delegate not found');
  return user;
}

export async function updateDelegate(
  institutionId: string,
  userId: string,
  input: UpdateDelegateInput,
  actor: PublicUser,
): Promise<Delegate> {
  const user = await loadDelegate(institutionId, userId);
  if (input.grants) assertGrantable(actor, institutionId, input.grants);
  const before = {
    name: user.name,
    grants: user.grants.map((g) => g.permission),
    expiresAt: user.expiresAt ? user.expiresAt.toISOString() : null,
  };
  if (input.name !== undefined) user.name = input.name;
  if (input.grants !== undefined) user.grants = input.grants.map((g) => ({ ...g }));
  if (input.expiresAt !== undefined)
    user.expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  await user.save();
  const after = {
    name: user.name,
    grants: user.grants.map((g) => g.permission),
    expiresAt: user.expiresAt ? user.expiresAt.toISOString() : null,
  };
  const diff = diffFields(before, after);
  if (diff) {
    await logAudit(actor, {
      institutionId,
      action: 'user_update',
      target: { type: 'user', id: user._id, label: user.email },
      before: diff.before,
      after: diff.after,
    });
  }
  return toDelegate(user, await latestInvite(user));
}

/** Revocation: the account is disabled and the next request with its cookie gets 401. */
export async function setDelegateStatus(
  institutionId: string,
  userId: string,
  status: 'active' | 'disabled',
  actor: PublicUser,
): Promise<Delegate> {
  const user = await loadDelegate(institutionId, userId);
  if (user.status !== status) {
    const before = user.status;
    user.status = status;
    await user.save();
    if (status === 'disabled') {
      await Invite.updateMany(
        { userId: user._id, status: 'pending' },
        { $set: { status: 'revoked' } },
      );
    }
    await logAudit(actor, {
      institutionId,
      action: 'user_update',
      target: { type: 'user', id: user._id, label: user.email },
      before: { status: before },
      after: { status },
    });
  }
  return toDelegate(user, await latestInvite(user));
}

async function latestInvite(user: UserDoc): Promise<InviteDoc | null> {
  return Invite.findOne({ userId: user._id }).sort({ createdAt: -1 });
}

function inviteStatus(invite: InviteDoc): InviteDoc['status'] {
  if (invite.status === 'pending' && invite.linkExpiresAt < new Date()) return 'expired';
  return invite.status;
}

export function toDelegate(user: UserDoc, invite: InviteDoc | null): Delegate {
  return {
    ...toPublicUser(user),
    passwordPending: !user.passwordHash,
    invite: invite
      ? {
          status: inviteStatus(invite),
          linkExpiresAt: invite.status === 'pending' ? invite.linkExpiresAt.toISOString() : null,
          sentAt: invite.createdAt.toISOString(),
          invitedBy:
            invite.invitedBy && invite.invitedByName
              ? { id: invite.invitedBy.toString(), name: invite.invitedByName }
              : null,
        }
      : null,
  };
}

export async function listDelegates(institutionId: string): Promise<Delegate[]> {
  const users = await User.find({ institutionId, role: 'delegate' }).sort({ createdAt: 1 });
  const invites = await Invite.find({ userId: { $in: users.map((u) => u._id) } }).sort({
    createdAt: -1,
  });
  const latest = new Map<string, InviteDoc>();
  for (const i of invites) if (!latest.has(i.userId.toString())) latest.set(i.userId.toString(), i);
  return users.map((u) => toDelegate(u, latest.get(u._id.toString()) ?? null));
}

async function loadPendingInvite(token: string): Promise<{ invite: InviteDoc; user: UserDoc }> {
  const invite = await Invite.findOne({ tokenHash: hashToken(token) });
  if (!invite || invite.status !== 'pending')
    throw new HttpError(410, 'invite_invalid', 'This invitation link is no longer valid.');
  if (invite.linkExpiresAt < new Date()) {
    throw new HttpError(
      410,
      'invite_expired',
      'This invitation link has expired. Ask your Client Admin to send a new one.',
    );
  }
  const user = await User.findById(invite.userId);
  if (!user || user.status !== 'active')
    throw new HttpError(410, 'invite_invalid', 'This invitation was revoked.');
  if (user.expiresAt && user.expiresAt < new Date()) {
    throw new HttpError(
      410,
      'invite_expired',
      'The access this invitation grants has already ended.',
    );
  }
  return { invite, user };
}

export async function previewInvite(token: string): Promise<InvitePreview> {
  const { invite, user } = await loadPendingInvite(token);
  const institution = await Institution.findById(user.institutionId);
  return {
    institutionName: institution?.name ?? 'the institution',
    email: user.email,
    name: user.name,
    invitedBy: invite.invitedByName ?? 'Your Client Admin',
    grants: user.grants.map((g) => ({
      permission: g.permission,
      resourceType: g.resourceType,
      resourceId: g.resourceId,
    })),
    accessExpiresAt: user.expiresAt ? user.expiresAt.toISOString() : null,
    linkExpiresAt: invite.linkExpiresAt.toISOString(),
  };
}

/** Sets the password and consumes the link. Returns the user, ready to be signed in. */
export async function acceptInvite(token: string, password: string): Promise<UserDoc> {
  const { invite, user } = await loadPendingInvite(token);
  user.passwordHash = await hashPassword(password);
  user.passwordUpdatedAt = new Date();
  await user.save();
  invite.status = 'accepted';
  invite.acceptedAt = new Date();
  await invite.save();
  await logAudit(toPublicUser(user), {
    institutionId: user.institutionId,
    action: 'invite_accept',
    target: { type: 'user', id: user._id, label: user.email },
  });
  return user;
}
