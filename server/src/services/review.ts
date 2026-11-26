import { Types } from 'mongoose';
import {
  BUCKET_FIELDS,
  BULK_VERIFY_MAX,
  IDENTITY_FIELDS,
  type AuditAction,
  type AuditEntry,
  type Bucket,
  type BulkVerifyInput,
  type CreateRecordInput,
  type ResolveConflictInput,
} from '@tce/shared';
import { AuditLog, toAuditEntry, type AuditLogFields } from '../models/AuditLog.js';
import { RecordModel, type FieldStateFields, type RecordDoc } from '../models/Record.js';
import { badRequest, conflict as conflictError, notFound } from '../lib/httpError.js';
import { parseFieldValue, recordKeyFor } from '../schemas/fields.js';
import { valuesEqual } from '../pipeline/merge.js';
import type { Actor } from './audit.js';

/**
 * The review workflow: edits, verification, conflict resolution, manual records and soft
 * deletes. Every change that goes through here lands in the audit log with the user and time.
 * Extraction never touches a field once its status is not `extracted` (see merge.ts), so an
 * admin's decision holds across later runs.
 */

export type { Actor };

interface Change {
  field: string | null;
  action: AuditAction;
  oldValue: unknown;
  newValue: unknown;
}

type AuditInsert = Omit<AuditLogFields, 'createdAt'>;

function auditFor(doc: RecordDoc, user: Actor, c: Change): AuditInsert {
  return {
    institutionId: doc.institutionId,
    action: c.action,
    target: { type: 'record', id: doc._id, label: doc.key },
    recordId: doc._id,
    bucket: doc.bucket,
    key: doc.key,
    field: c.field,
    oldValue: c.oldValue ?? null,
    newValue: c.newValue ?? null,
    userId: new Types.ObjectId(user.id),
    userName: user.name,
    userEmail: user.email,
    userRole: user.role ?? null,
  };
}

async function commit(doc: RecordDoc, user: Actor, changes: Change[]): Promise<RecordDoc> {
  if (changes.length === 0) return doc;
  doc.markModified('fields');
  await doc.save();
  await AuditLog.insertMany(changes.map((c) => auditFor(doc, user, c)));
  return doc;
}

export async function loadRecord(institutionId: string, recordId: string): Promise<RecordDoc> {
  const doc = await RecordModel.findOne({ _id: recordId, institutionId });
  if (!doc) throw notFound('Record not found');
  return doc;
}

function blankField(): FieldStateFields {
  return {
    value: null,
    extractedValue: null,
    confidence: 'high',
    status: 'edited',
    provenance: [],
    conflicts: [],
    flags: [],
  };
}

function currentValues(doc: RecordDoc): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, f] of doc.fields) out[name] = f.value ?? null;
  return out;
}

/** Re-derives the dedupe key after an identity field changed; refuses a key another record has. */
async function rekey(doc: RecordDoc, field: string): Promise<void> {
  if (!IDENTITY_FIELDS[doc.bucket].includes(field)) return;
  const key = recordKeyFor(doc.bucket, currentValues(doc));
  if (key === doc.key) return;
  const taken = await RecordModel.exists({
    institutionId: doc.institutionId,
    bucket: doc.bucket,
    key,
    _id: { $ne: doc._id },
  });
  if (taken) throw conflictError(`Another ${doc.bucket} record already has the key "${key}"`);
  doc.key = key;
}

/** Clears a field's conflicts in favour of its current value, returning the audit change. */
function keepCurrent(field: string, f: FieldStateFields): Change | null {
  if (f.conflicts.length === 0) return null;
  const candidates = f.conflicts.map((c) => ({ sourceId: c.sourceId.toString(), value: c.value }));
  f.conflicts = [];
  return {
    field,
    action: 'resolve_conflict',
    oldValue: { value: f.value ?? null, candidates },
    newValue: f.value ?? null,
  };
}

/** Sets a field's value. Resolves an open conflict when there is one. */
export async function editField(
  doc: RecordDoc,
  field: string,
  raw: unknown,
  user: Actor,
): Promise<RecordDoc> {
  const value = parseFieldValue(doc.bucket, field, raw);
  const f = doc.fields.get(field) ?? blankField();
  const old = f.value ?? null;
  const hadConflicts = f.conflicts.length > 0;
  if (valuesEqual(old, value) && !hadConflicts) return doc;
  f.value = value;
  f.status = 'edited';
  f.conflicts = [];
  f.flags = []; // the checks described the model's value, which is gone
  doc.fields.set(field, f);
  await rekey(doc, field);
  return commit(doc, user, [
    { field, action: hadConflicts ? 'resolve_conflict' : 'edit', oldValue: old, newValue: value },
  ]);
}

/** Marks one field verified; an open conflict is resolved in favour of the current value. */
export async function verifyField(doc: RecordDoc, field: string, user: Actor): Promise<RecordDoc> {
  const f = doc.fields.get(field);
  if (!f) throw notFound(`This record has no field "${field}"`);
  if (f.status === 'verified') return doc;
  const changes: Change[] = [];
  const kept = keepCurrent(field, f);
  if (kept) changes.push(kept);
  f.status = 'verified';
  f.flags = [];
  changes.push({ field, action: 'verify', oldValue: f.value ?? null, newValue: f.value ?? null });
  return commit(doc, user, changes);
}

/** Picks one source's value for a conflicted field, or the admin's own, and verifies it. */
export async function resolveConflict(
  doc: RecordDoc,
  field: string,
  input: ResolveConflictInput,
  user: Actor,
): Promise<RecordDoc> {
  const f = doc.fields.get(field);
  if (!f) throw notFound(`This record has no field "${field}"`);
  if (f.conflicts.length === 0) throw badRequest('This field has no open conflict');
  const old = f.value ?? null;
  const candidates = f.conflicts.map((c) => ({ sourceId: c.sourceId.toString(), value: c.value }));
  let value: unknown;
  if (input.sourceId !== undefined) {
    const picked = f.conflicts.find((c) => c.sourceId.toString() === input.sourceId);
    if (picked) value = picked.value ?? null;
    else if (f.provenance.some((p) => p.sourceId.toString() === input.sourceId)) value = old;
    else throw badRequest('That source has no value for this field');
  } else {
    value = parseFieldValue(doc.bucket, field, input.value);
  }
  f.value = value;
  f.conflicts = [];
  f.status = 'verified';
  f.flags = [];
  await rekey(doc, field);
  return commit(doc, user, [
    {
      field,
      action: 'resolve_conflict',
      oldValue: { value: old, candidates },
      newValue: value,
    },
  ]);
}

/** Verifies every field. Returns the changes to log; the caller saves and logs them. */
function verifyAll(doc: RecordDoc): Change[] {
  if (doc.reviewStatus === 'verified') return [];
  const changes: Change[] = [];
  for (const [name, f] of doc.fields) {
    const kept = keepCurrent(name, f);
    if (kept) changes.push(kept);
    f.status = 'verified';
    f.flags = [];
  }
  changes.push({
    field: null,
    action: 'verify',
    oldValue: doc.reviewStatus,
    newValue: 'verified',
  });
  return changes;
}

export async function verifyRecord(doc: RecordDoc, user: Actor): Promise<RecordDoc> {
  return commit(doc, user, verifyAll(doc));
}

/**
 * Verifies the given records, or every high-confidence record of a bucket that is not yet
 * verified. Deleted records are skipped. Returns how many records changed.
 */
export async function bulkVerify(
  institutionId: string,
  input: BulkVerifyInput,
  user: Actor,
): Promise<number> {
  const filter: Record<string, unknown> =
    'ids' in input
      ? {
          institutionId,
          deleted: false,
          _id: { $in: input.ids.map((id) => new Types.ObjectId(id)) },
        }
      : {
          institutionId,
          deleted: false,
          bucket: input.bucket,
          'rollup.confidence': input.confidence,
          reviewStatus: { $ne: 'verified' },
        };
  let verified = 0;
  let pending: AuditInsert[] = [];
  const flush = async () => {
    if (pending.length === 0) return;
    await AuditLog.insertMany(pending);
    pending = [];
  };
  for await (const doc of RecordModel.find(filter).limit(BULK_VERIFY_MAX).cursor()) {
    const changes = verifyAll(doc);
    if (changes.length === 0) continue;
    doc.markModified('fields');
    await doc.save();
    pending.push(...changes.map((c) => auditFor(doc, user, c)));
    verified++;
    if (pending.length >= 500) await flush();
  }
  await flush();
  return verified;
}

/** A record the extraction missed. Every given value is validated; the rest are null. */
export async function createRecord(
  institutionId: string,
  input: CreateRecordInput,
  user: Actor,
  origin: 'manual' | 'imported' = 'manual',
): Promise<RecordDoc> {
  const bucket: Bucket = input.bucket;
  const values: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(input.values)) {
    values[name] = parseFieldValue(bucket, name, raw);
  }
  const key = recordKeyFor(bucket, values);
  const existing = await RecordModel.findOne(
    { institutionId, bucket, key },
    { _id: 1, deleted: 1 },
  );
  if (existing) {
    throw conflictError(
      existing.deleted
        ? `A deleted ${bucket} record already has the key "${key}"; restore it instead`
        : `A ${bucket} record with the key "${key}" already exists`,
    );
  }
  const fields = new Map<string, FieldStateFields>();
  for (const name of BUCKET_FIELDS[bucket]) {
    fields.set(name, { ...blankField(), value: values[name] ?? null });
  }
  const doc = await RecordModel.create({
    institutionId: new Types.ObjectId(institutionId),
    bucket,
    key,
    fields,
    origin,
    sourceIds: [],
    jobIds: [],
  });
  await AuditLog.create(
    auditFor(doc, user, { field: null, action: 'add', oldValue: null, newValue: values }),
  );
  return doc;
}

export async function deleteRecord(doc: RecordDoc, user: Actor): Promise<RecordDoc> {
  if (doc.deleted) return doc;
  doc.deleted = true;
  return commit(doc, user, [{ field: null, action: 'delete', oldValue: false, newValue: true }]);
}

export async function restoreRecord(doc: RecordDoc, user: Actor): Promise<RecordDoc> {
  if (!doc.deleted) return doc;
  doc.deleted = false;
  return commit(doc, user, [{ field: null, action: 'restore', oldValue: true, newValue: false }]);
}

export async function recordHistory(doc: RecordDoc): Promise<AuditEntry[]> {
  const entries = await AuditLog.find({ recordId: doc._id })
    .sort({ createdAt: -1, _id: -1 })
    .limit(500);
  return entries.map(toAuditEntry);
}
