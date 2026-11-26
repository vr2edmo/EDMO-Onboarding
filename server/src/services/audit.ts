import { Types } from 'mongoose';
import type { AuditAction, AuditTargetType, PublicUser } from '@tce/shared';
import { AuditLog } from '../models/AuditLog.js';

/** Who did it. `PublicUser` satisfies it; the role is optional for older callers. */
export type Actor = Pick<PublicUser, 'id' | 'name' | 'email'> & Partial<Pick<PublicUser, 'role'>>;

/** The actor for entries the console writes on its own (usage alerts). */
export const SYSTEM_ACTOR: Actor = {
  id: '000000000000000000000000',
  name: 'EDMO Admin Console',
  email: 'system@console',
};

export interface AuditInput {
  institutionId: Types.ObjectId | string | null;
  action: AuditAction;
  target: { type: AuditTargetType; id?: Types.ObjectId | string | null; label: string };
  before?: unknown;
  after?: unknown;
}

/**
 * Writes one console audit entry. Record review actions go through `services/review.ts`,
 * which writes its own entries with the record fields filled in; everything else (sessions,
 * users, institutions, and later products, requests, contracts and connectors) uses this.
 */
export async function logAudit(actor: Actor, input: AuditInput): Promise<void> {
  await AuditLog.create({
    institutionId: input.institutionId ? new Types.ObjectId(input.institutionId) : null,
    action: input.action,
    target: {
      type: input.target.type,
      id: input.target.id ? new Types.ObjectId(input.target.id) : null,
      label: input.target.label,
    },
    recordId: null,
    bucket: null,
    key: null,
    field: null,
    oldValue: input.before ?? null,
    newValue: input.after ?? null,
    userId: new Types.ObjectId(actor.id),
    userName: actor.name,
    userEmail: actor.email,
    userRole: actor.role ?? null,
  });
}

/**
 * The fields of `after` whose values differ from `before`, as two objects, for an update
 * entry. Returns null when nothing changed.
 */
export function diffFields<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): { before: Partial<T>; after: Partial<T> } | null {
  const b: Partial<T> = {};
  const a: Partial<T> = {};
  let changed = false;
  for (const key of Object.keys(after) as (keyof T)[]) {
    const next = after[key];
    if (next === undefined) continue;
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(next ?? null)) continue;
    b[key] = before[key];
    a[key] = next;
    changed = true;
  }
  return changed ? { before: b, after: a } : null;
}
