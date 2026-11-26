import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { logger } from '../lib/logger.js';
import { sendMail } from './mailer.js';

export interface NotificationInput {
  institutionId: Types.ObjectId | string | null;
  kind: string;
  title: string;
  body: string;
  href?: string | null;
}

export interface NotifyOptions {
  /** Also email the people (the mail catcher in development). Off by default: most events
   * already send their own email or are only worth the bell. */
  email?: boolean;
}

/** Creates one in-app notification per user and, when asked, one email each. */
export async function notifyUsers(
  userIds: (Types.ObjectId | string)[],
  input: NotificationInput,
  options: NotifyOptions = {},
): Promise<void> {
  const unique = [...new Set(userIds.map(String))];
  if (unique.length === 0) return;
  await Notification.insertMany(
    unique.map((id) => ({
      userId: new Types.ObjectId(id),
      institutionId: input.institutionId ? new Types.ObjectId(input.institutionId) : null,
      kind: input.kind,
      title: input.title,
      body: input.body,
      href: input.href ?? null,
    })),
  );
  logger.info({ kind: input.kind, users: unique.length }, input.title);
  if (options.email) {
    const users = await User.find({ _id: { $in: unique }, status: 'active' }).select('email');
    const link = input.href ? `\n\nOpen it: ${env.CLIENT_ORIGIN}${input.href}` : '';
    await sendMail({
      to: users.map((u) => u.email),
      subject: input.title,
      text: `${input.body}${link}\n\nEDMO Admin Console`,
    });
  }
}

/** The active EDMO Admins assigned to an institution. */
export async function assignedAdminIds(
  institutionId: Types.ObjectId | string,
): Promise<Types.ObjectId[]> {
  const docs = await User.find({
    role: 'admin',
    status: 'active',
    assignedInstitutionIds: new Types.ObjectId(institutionId),
  }).select('_id');
  return docs.map((d) => d._id);
}

/** Notifies the institution's assigned EDMO Admins. */
export async function notifyAssignedAdmins(
  institutionId: Types.ObjectId | string,
  input: Omit<NotificationInput, 'institutionId'>,
  options: NotifyOptions = {},
): Promise<void> {
  await notifyUsers(await assignedAdminIds(institutionId), { ...input, institutionId }, options);
}

/** Notifies the institution's active Client Admins. */
export async function notifyClientAdmins(
  institutionId: Types.ObjectId | string,
  input: Omit<NotificationInput, 'institutionId'>,
  options: NotifyOptions = {},
): Promise<void> {
  const docs = await User.find({
    role: 'client_admin',
    status: 'active',
    institutionId: new Types.ObjectId(institutionId),
  }).select('_id');
  await notifyUsers(
    docs.map((d) => d._id),
    { ...input, institutionId },
    options,
  );
}
