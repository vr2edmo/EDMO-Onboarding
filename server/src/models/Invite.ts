import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { INVITE_STATUSES, type InviteStatus } from '@tce/shared';

/**
 * A delegate's invitation: the set-password link. Only the token's hash is stored; the link
 * expires after INVITE_TTL_HOURS and can be re-sent (a new token, the old one revoked).
 */
export interface InviteFields {
  institutionId: Types.ObjectId;
  userId: Types.ObjectId;
  email: string;
  tokenHash: string;
  status: InviteStatus;
  linkExpiresAt: Date;
  invitedBy: Types.ObjectId | null;
  invitedByName: string | null;
  acceptedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type InviteDoc = HydratedDocument<InviteFields>;

const inviteSchema = new Schema<InviteFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    email: { type: String, required: true, lowercase: true },
    tokenHash: { type: String, required: true, unique: true },
    status: { type: String, enum: INVITE_STATUSES, required: true, default: 'pending' },
    linkExpiresAt: { type: Date, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    invitedByName: { type: String, default: null },
    acceptedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'invites' },
);

inviteSchema.index({ userId: 1, createdAt: -1 });

export const Invite = model<InviteFields>('Invite', inviteSchema);
