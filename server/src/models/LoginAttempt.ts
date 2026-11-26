import { Schema, model, type HydratedDocument } from 'mongoose';

/**
 * Failed sign-in attempts per key (`email:<address>` or `ip:<address>`), for rate limiting.
 * Kept in MongoDB rather than memory so every API process shares the count, and expired by
 * a TTL index so the collection stays small.
 */
export interface LoginAttemptFields {
  key: string;
  failures: number;
  windowStart: Date;
  expiresAt: Date;
}

export type LoginAttemptDoc = HydratedDocument<LoginAttemptFields>;

const loginAttemptSchema = new Schema<LoginAttemptFields>(
  {
    key: { type: String, required: true, unique: true },
    failures: { type: Number, required: true, default: 0 },
    windowStart: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'loginAttempts', versionKey: false },
);

loginAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const LoginAttempt = model<LoginAttemptFields>('LoginAttempt', loginAttemptSchema);
