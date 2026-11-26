import { Types } from 'mongoose';
import type { RuleConflict } from '@tce/shared';
import type { RuleSyncOptions, RuleSyncOutcome } from '../connectors/types.js';
import { definitionById } from '../connectors/index.js';
import { ConnectorModel, type ConnectorDoc } from '../models/Connector.js';
import { RecordModel, type FieldStateFields } from '../models/Record.js';
import { Source } from '../models/Source.js';
import { AuditLog } from '../models/AuditLog.js';
import { parseFieldValue, recordKeyFor } from '../schemas/fields.js';
import { valuesEqual } from '../pipeline/merge.js';
import { createRecord, type Actor } from './review.js';
import { HttpError } from '../lib/httpError.js';

/**
 * Two-way rule sync reusing the catalog's conflict model: a campus system's rule that
 * differs from EDMO's becomes a `conflicts` entry on the record's field, attributed to a
 * `connector` source named after the connector, so the Review screen's conflict UI (both
 * values, pick one or type your own) resolves it. Nothing is overwritten silently.
 */

const SYNCED_FIELDS = [
  'sendingCourseTitle',
  'sendingCredits',
  'receivingCourseCodes',
  'receivingCredits',
  'minGrade',
  'effectiveTerm',
  'endTerm',
];

/** The source document that stands for this connector in conflicts (one per connector). */
export async function connectorSource(doc: ConnectorDoc): Promise<Types.ObjectId> {
  const existing = await Source.findOne({
    institutionId: doc.institutionId,
    type: 'connector',
    storageKey: `connector:${doc._id.toString()}`,
  });
  if (existing) {
    if (existing.filename !== doc.name) {
      existing.filename = doc.name;
      await existing.save();
    }
    return existing._id;
  }
  const created = await Source.create({
    institutionId: doc.institutionId,
    type: 'connector',
    filename: doc.name,
    storageKey: `connector:${doc._id.toString()}`,
    status: 'ready',
    pageCount: 0,
  });
  return created._id;
}

function toValues(row: Record<string, string>): Record<string, unknown> {
  return {
    sendingInstitution: row.sendingInstitution || null,
    sendingCourseCode: row.sendingCourseCode || null,
    sendingCourseTitle: row.sendingCourseTitle || null,
    sendingCredits: row.sendingCredits ? Number(row.sendingCredits) : null,
    receivingCourseCodes: (row.receivingCourseCodes ?? '')
      .split(/[;|]/)
      .map((s) => s.trim())
      .filter(Boolean),
    receivingCredits: row.receivingCredits ? Number(row.receivingCredits) : null,
    minGrade: row.minGrade || null,
    effectiveTerm: row.effectiveTerm || null,
    endTerm: row.endTerm || null,
    agreementType: 'equivalency_table',
    notes: row.notes || null,
  };
}

export async function syncRules(
  connector: ConnectorDoc,
  rows: Record<string, string>[],
  options: RuleSyncOptions,
  actor: Actor,
): Promise<RuleSyncOutcome> {
  const outcome: RuleSyncOutcome = {
    imported: 0,
    unchanged: 0,
    conflicts: 0,
    pushed: 0,
    updated: 0,
    failed: 0,
    errors: [],
    records: [],
  };
  const institutionId = connector.institutionId.toString();
  const sourceId = await connectorSource(connector);

  for (const row of rows) {
    await options.onRecord?.();
    const label = `${row.sendingInstitution ?? '?'} ${row.sendingCourseCode ?? '?'}`;
    try {
      const values = toValues(row);
      if (!values.sendingInstitution || !values.sendingCourseCode)
        throw new Error('sendingInstitution and sendingCourseCode are required');
      const key = recordKeyFor('equivalency', values);
      const existing = await RecordModel.findOne({
        institutionId,
        bucket: 'equivalency',
        key,
        deleted: false,
      });

      if (!existing) {
        if (!options.dryRun)
          await createRecord(institutionId, { bucket: 'equivalency', values }, actor, 'imported');
        outcome.imported++;
        outcome.records.push({
          rule: label,
          outcome: options.dryRun ? 'would import' : 'imported',
        });
        continue;
      }

      // Compare the synced fields. A blank in EDMO is filled in (nothing is lost); a value on
      // both sides that differs is a conflict unless one side is the source of truth.
      const differing: { field: string; edmo: unknown; external: unknown }[] = [];
      const blanks: { field: string; external: unknown }[] = [];
      for (const field of SYNCED_FIELDS) {
        const f = existing.fields.get(field);
        const edmo = f?.value ?? null;
        const external = values[field] ?? null;
        if (isBlank(external)) continue;
        if (isBlank(edmo)) blanks.push({ field, external });
        else if (!valuesEqual(edmo, external)) differing.push({ field, edmo, external });
      }
      if (blanks.length && !options.dryRun) {
        for (const b of blanks) {
          const f = existing.fields.get(b.field) ?? blank();
          f.value = parseFieldValue('equivalency', b.field, b.external);
          existing.fields.set(b.field, f);
        }
        existing.markModified('fields');
        await existing.save();
      }
      if (differing.length === 0) {
        if (blanks.length) {
          outcome.updated++;
          outcome.records.push({
            rule: label,
            outcome: `${options.dryRun ? 'would fill' : 'filled'} ${blanks.map((b) => b.field).join(', ')} from ${options.systemName}`,
          });
        } else {
          outcome.unchanged++;
          outcome.records.push({ rule: label, outcome: 'unchanged' });
        }
        continue;
      }
      const desc = differing
        .map(
          (d) =>
            `${d.field}: EDMO ${JSON.stringify(d.edmo)} vs ${options.systemName} ${JSON.stringify(d.external)}`,
        )
        .join('; ');

      if (options.sourceOfTruth === 'edmo') {
        // EDMO wins: push EDMO's version to the campus system (simulated write).
        outcome.pushed++;
        outcome.records.push({
          rule: label,
          outcome: options.dryRun
            ? `would push EDMO's version to ${options.systemName}`
            : `pushed EDMO's version to ${options.systemName}`,
          differences: desc,
        });
        continue;
      }

      if (options.dryRun) {
        outcome.conflicts += options.sourceOfTruth === 'manual' ? 1 : 0;
        outcome.updated += options.sourceOfTruth === 'external' ? 1 : 0;
        outcome.records.push({
          rule: label,
          outcome:
            options.sourceOfTruth === 'manual' ? 'would queue for review' : 'would update EDMO',
          differences: desc,
        });
        continue;
      }

      let changed = false;
      let queued = false;
      for (const d of differing) {
        const f = existing.fields.get(d.field) ?? blank();
        const parsed = parseFieldValue('equivalency', d.field, d.external);
        // A verified field is a person's decision: never overwritten, even when the system wins.
        const locked = f.status === 'verified';
        if (options.sourceOfTruth === 'external' && !locked) {
          f.value = parsed;
          f.status = 'edited';
          f.conflicts = [];
          existing.fields.set(d.field, f);
          changed = true;
          continue;
        }
        // Manual review, or a field a person already decided on: queue, never overwrite.
        const already = f.conflicts.some(
          (c) => c.sourceId.equals(sourceId) && valuesEqual(c.value, parsed),
        );
        if (!already) {
          f.conflicts = [
            ...f.conflicts.filter((c) => !c.sourceId.equals(sourceId)),
            {
              sourceId,
              page: null,
              value: parsed,
              quote: `${options.systemName}: ${JSON.stringify(parsed)}`,
            },
          ];
          existing.fields.set(d.field, f);
          changed = true;
        }
        queued = true;
      }
      if (changed) {
        existing.markModified('fields');
        await existing.save();
        await AuditLog.create({
          institutionId: existing.institutionId,
          action: 'edit',
          target: { type: 'record', id: existing._id, label: existing.key },
          recordId: existing._id,
          bucket: existing.bucket,
          key: existing.key,
          field: null,
          oldValue: null,
          newValue: queued
            ? { conflictsQueued: differing.map((d) => d.field), from: options.systemName }
            : { updatedFrom: options.systemName, fields: differing.map((d) => d.field) },
          userId: new Types.ObjectId(actor.id),
          userName: actor.name,
          userEmail: actor.email,
          userRole: actor.role ?? null,
        });
      }
      if (queued) {
        outcome.conflicts++;
        outcome.records.push({ rule: label, outcome: 'queued for review', differences: desc });
      } else {
        outcome.updated++;
        outcome.records.push({
          rule: label,
          outcome: `updated from ${options.systemName}`,
          differences: desc,
        });
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) {
        outcome.unchanged++;
        continue;
      }
      if ((err as Error).name === 'ConnectorCancelled') throw err;
      outcome.failed++;
      outcome.errors.push({
        message: err instanceof Error ? err.message : String(err),
        record: label,
      });
    }
  }
  return outcome;
}

function isBlank(v: unknown): boolean {
  return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
}

function blank(): FieldStateFields {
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

/** The conflict queue: every open conflict on a rule that came from a connector source. */
export async function listRuleConflicts(institutionId: string): Promise<RuleConflict[]> {
  const sources = await Source.find({ institutionId, type: 'connector' });
  if (sources.length === 0) return [];
  const sourceIds = sources.map((s) => s._id);
  const connectors = await ConnectorModel.find({ institutionId, deleted: false });
  const byStorageKey = new Map(connectors.map((c) => [`connector:${c._id.toString()}`, c]));
  const records = await RecordModel.find({
    institutionId,
    bucket: 'equivalency',
    deleted: false,
    'rollup.hasConflict': true,
  });
  const out: RuleConflict[] = [];
  for (const record of records) {
    for (const [field, f] of record.fields) {
      for (const c of f.conflicts) {
        if (!sourceIds.some((id) => id.equals(c.sourceId))) continue;
        const source = sources.find((s) => s._id.equals(c.sourceId))!;
        const connector = byStorageKey.get(source.storageKey ?? '');
        const def = connector ? definitionById(connector.definitionId) : null;
        out.push({
          recordId: record._id.toString(),
          key: record.key,
          field,
          edmoValue: f.value ?? null,
          externalValue: c.value ?? null,
          connectorId: connector ? connector._id.toString() : '',
          connectorName: source.filename ?? 'Connector',
          simulated: def?.simulated ?? false,
          sourceId: c.sourceId.toString(),
          since: record.updatedAt.toISOString(),
        });
      }
    }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}
