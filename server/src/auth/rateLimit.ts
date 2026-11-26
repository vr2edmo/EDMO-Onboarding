import { env } from '../config/env.js';
import { HttpError } from '../lib/httpError.js';
import { LoginAttempt } from '../models/LoginAttempt.js';

/**
 * Login rate limiting: after `LOGIN_MAX_FAILURES` failed attempts for one email, or
 * `LOGIN_MAX_FAILURES_PER_IP` from one address, within `LOGIN_WINDOW_MINUTES`, further
 * attempts get 429 until the window ends. A successful sign-in clears the email's count.
 * Counts live in MongoDB (see LoginAttempt) so they hold across API processes.
 */

const windowMs = () => env.LOGIN_WINDOW_MINUTES * 60_000;

export function loginKeys(email: string, ip: string | undefined): { email: string; ip: string } {
  return { email: `email:${email.toLowerCase()}`, ip: `ip:${ip ?? 'unknown'}` };
}

function limitFor(key: string): number {
  return key.startsWith('ip:') ? env.LOGIN_MAX_FAILURES_PER_IP : env.LOGIN_MAX_FAILURES;
}

/** Throws 429 (with Retry-After) when any key has used up its attempts in the current window. */
export async function assertLoginAllowed(keys: string[], now = new Date()): Promise<void> {
  const docs = await LoginAttempt.find({ key: { $in: keys }, expiresAt: { $gt: now } });
  for (const doc of docs) {
    if (doc.failures >= limitFor(doc.key)) {
      const retryAfter = Math.max(1, Math.ceil((doc.expiresAt.getTime() - now.getTime()) / 1000));
      const minutes = Math.max(1, Math.ceil(retryAfter / 60));
      throw new HttpError(
        429,
        'too_many_attempts',
        `Too many sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        undefined,
        { 'Retry-After': String(retryAfter) },
      );
    }
  }
}

/** Counts one failure against every key, starting a new window where the old one has ended. */
export async function recordLoginFailure(keys: string[], now = new Date()): Promise<void> {
  const expiresAt = new Date(now.getTime() + windowMs());
  await Promise.all(
    keys.map(async (key) => {
      const bumped = await LoginAttempt.findOneAndUpdate(
        { key, expiresAt: { $gt: now } },
        { $inc: { failures: 1 } },
        { returnDocument: 'after' },
      );
      if (bumped) return;
      // No live window: start one. A race here loses at most one count, which is fine.
      await LoginAttempt.replaceOne(
        { key },
        { key, failures: 1, windowStart: now, expiresAt },
        { upsert: true },
      );
    }),
  );
}

export async function clearLoginFailures(key: string): Promise<void> {
  await LoginAttempt.deleteOne({ key });
}
