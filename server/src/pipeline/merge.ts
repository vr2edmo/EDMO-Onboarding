import { Types } from 'mongoose';
import type { Bucket, Confidence, FieldFlag, TextBox } from '@tce/shared';
import { RecordModel, type FieldStateFields, type ProvenanceFields } from '../models/Record.js';

export interface IncomingField {
  value: unknown;
  confidence: Confidence;
  flags: FieldFlag[];
  quote: string;
  page: number | null;
  url?: string | null;
  found: boolean;
  boxes: TextBox[] | null;
}

export interface IncomingRecord {
  institutionId: Types.ObjectId;
  bucket: Bucket;
  key: string;
  sourceId: Types.ObjectId;
  jobId: Types.ObjectId;
  fields: Record<string, IncomingField>;
}

export type MergeOutcome = 'created' | 'updated' | 'unchanged';

/**
 * Upserts one extracted record by its dedupe key. On an existing record: new provenance is
 * added; a field the admin edited or verified is never changed; a null fills in; the same
 * source re-extracting a differing value keeps the existing one (a longer text that extends
 * the existing one replaces it, which is what a chunk overlap produces); a different source
 * with a differing value records a conflict for the admin to resolve.
 */
export async function mergeRecord(rec: IncomingRecord): Promise<MergeOutcome> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await RecordModel.findOne({
      institutionId: rec.institutionId,
      bucket: rec.bucket,
      key: rec.key,
    });
    if (!existing) {
      try {
        await RecordModel.create({
          institutionId: rec.institutionId,
          bucket: rec.bucket,
          key: rec.key,
          fields: new Map(
            Object.entries(rec.fields).map(([n, f]) => [n, newField(f, rec.sourceId)]),
          ),
          reviewStatus: 'unreviewed',
          origin: 'extracted',
          sourceIds: [rec.sourceId],
          jobIds: [rec.jobId],
        });
        return 'created';
      } catch (err) {
        // Two chunks produced the same key at once; the second merges into the first.
        if ((err as { code?: number }).code === 11000) continue;
        throw err;
      }
    }

    let changed = false;
    for (const [name, incoming] of Object.entries(rec.fields)) {
      const current = existing.fields.get(name);
      if (!current) {
        existing.fields.set(name, newField(incoming, rec.sourceId));
        changed = true;
        continue;
      }
      // Decide "same source" before this call's provenance is added.
      const sameSource = current.provenance.some((p) => p.sourceId.equals(rec.sourceId));
      const prov = provenanceFor(incoming, rec.sourceId);
      if (!hasProvenance(current, prov)) {
        current.provenance.push(prov);
        changed = true;
      }
      if (current.status !== 'extracted') continue; // the admin's value wins, always
      if (incoming.value === null || incoming.value === undefined) continue;
      if (current.value === null || current.value === undefined) {
        current.value = incoming.value;
        if (current.extractedValue === null || current.extractedValue === undefined) {
          current.extractedValue = incoming.value;
        }
        current.confidence = incoming.confidence;
        current.flags = incoming.flags;
        changed = true;
        continue;
      }
      if (valuesEqual(current.value, incoming.value)) {
        if (betterConfidence(incoming.confidence, current.confidence)) {
          current.confidence = incoming.confidence;
          current.flags = incoming.flags;
          changed = true;
        }
        continue;
      }
      if (sameSource) {
        if (extendsText(current.value, incoming.value)) {
          current.value = incoming.value;
          current.extractedValue = incoming.value;
          changed = true;
        }
        continue;
      }
      const conflict = {
        sourceId: rec.sourceId,
        page: incoming.page,
        value: incoming.value,
        quote: incoming.quote,
      };
      if (
        !current.conflicts.some(
          (c) => c.sourceId.equals(rec.sourceId) && valuesEqual(c.value, incoming.value),
        )
      ) {
        current.conflicts.push(conflict);
        changed = true;
      }
    }
    if (!existing.sourceIds.some((s) => s.equals(rec.sourceId))) {
      existing.sourceIds.push(rec.sourceId);
      changed = true;
    }
    if (!existing.jobIds.some((j) => j.equals(rec.jobId))) {
      existing.jobIds.push(rec.jobId);
      changed = true;
    }
    if (!changed) return 'unchanged';
    existing.markModified('fields');
    await existing.save();
    return 'updated';
  }
  throw new Error(`Could not merge record ${rec.bucket}/${rec.key}`);
}

function newField(f: IncomingField, sourceId: Types.ObjectId): FieldStateFields {
  return {
    value: f.value ?? null,
    extractedValue: f.value ?? null,
    confidence: f.confidence,
    status: 'extracted',
    provenance: [provenanceFor(f, sourceId)],
    conflicts: [],
    flags: f.flags,
  };
}

function provenanceFor(f: IncomingField, sourceId: Types.ObjectId): ProvenanceFields {
  return {
    sourceId,
    page: f.page ?? null,
    url: f.url ?? null,
    quote: f.quote,
    boxes: f.boxes,
    found: f.found,
  };
}

function hasProvenance(field: FieldStateFields, p: ProvenanceFields): boolean {
  return field.provenance.some(
    (q) => q.sourceId.equals(p.sourceId) && q.page === p.page && q.quote === p.quote,
  );
}

const CONF_RANK = { low: 0, medium: 1, high: 2 } as const;
function betterConfidence(a: Confidence, b: Confidence): boolean {
  return CONF_RANK[a] > CONF_RANK[b];
}

function normText(v: unknown): string {
  return String(v).replace(/\s+/g, ' ').trim();
}

/** Canonical form for comparison: trimmed text, arrays element-wise, objects with sorted keys. */
function canon(v: unknown): unknown {
  if (typeof v === 'string') return normText(v);
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return normText(a) === normText(b);
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a === 'object') return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
  return false;
}

/** True when `next` is the same text as `current` plus more (a description cut at a page end). */
export function extendsText(current: unknown, next: unknown): boolean {
  if (typeof current !== 'string' || typeof next !== 'string') return false;
  const a = normText(current);
  const b = normText(next);
  if (a.length < 20) return false; // too short to tell an extension from a different text
  return b.length > a.length && b.startsWith(a.slice(0, Math.max(20, Math.floor(a.length * 0.8))));
}

export const asObjectId = (id: string | Types.ObjectId): Types.ObjectId =>
  typeof id === 'string' ? new Types.ObjectId(id) : id;
