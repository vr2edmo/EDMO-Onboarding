import type { AuditAction, AuditTargetType, Bucket, Role } from '../constants.js';

export interface AuditUser {
  id: string;
  name: string;
  email: string;
  role: Role | null;
}

/** What an entry is about: a record, a user, an institution or a session. */
export interface AuditTarget {
  type: AuditTargetType;
  id: string | null;
  /** A human label: the record key, the user's email, the institution's name. */
  label: string;
}

/**
 * One audited action. Record actions carry `recordId`, `bucket`, `key` and `field`; console
 * actions leave them null and describe what happened through `target` and the values.
 */
export interface AuditEntry {
  id: string;
  /** Null for actions outside any institution (EDMO staff management). */
  institutionId: string | null;
  action: AuditAction;
  target: AuditTarget;
  recordId: string | null;
  bucket: Bucket | null;
  key: string | null;
  field: string | null;
  oldValue: unknown;
  newValue: unknown;
  user: AuditUser;
  createdAt: string;
}

export interface AuditListResponse {
  entries: AuditEntry[];
  /** Pass as `before` to fetch the next, older page; null when there is none. */
  nextBefore: string | null;
}
