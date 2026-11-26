import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import type { Notification as NotificationDto } from '@tce/shared';

/** An in-app notification for one user. Email delivery is added with the mail catcher. */
export interface NotificationFields {
  userId: Types.ObjectId;
  institutionId: Types.ObjectId | null;
  kind: string;
  title: string;
  body: string;
  href: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export type NotificationDoc = HydratedDocument<NotificationFields>;

const notificationSchema = new Schema<NotificationFields>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', default: null },
    kind: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    href: { type: String, default: null },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'notifications' },
);

notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });

export const Notification = model<NotificationFields>('Notification', notificationSchema);

export function toNotificationDto(doc: NotificationDoc): NotificationDto {
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId ? doc.institutionId.toString() : null,
    kind: doc.kind,
    title: doc.title,
    body: doc.body,
    href: doc.href ?? null,
    readAt: doc.readAt ? doc.readAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
  };
}
