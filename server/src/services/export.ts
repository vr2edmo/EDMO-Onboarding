import type { Writable } from 'node:stream';
import {
  BUCKETS,
  EXPORT_BUCKET_KEYS,
  EXPORT_SCHEMA_VERSION,
  type Bucket,
  type ExportRecord,
} from '@tce/shared';
import type { InstitutionDoc } from '../models/Institution.js';
import { RecordModel, computeRollup, type RecordDoc } from '../models/Record.js';
import { Source } from '../models/Source.js';
import { valuesEqual } from '../pipeline/merge.js';

export interface ExportOptions {
  verifiedOnly: boolean;
  buckets: Bucket[];
}

function toExportRecord(doc: RecordDoc): ExportRecord {
  const values: Record<string, unknown> = {};
  const fields: ExportRecord['fields'] = {};
  for (const [name, f] of doc.fields) {
    values[name] = f.value ?? null;
    const changed =
      f.status !== 'extracted' &&
      f.extractedValue !== null &&
      f.extractedValue !== undefined &&
      !valuesEqual(f.value ?? null, f.extractedValue);
    fields[name] = {
      confidence: f.confidence,
      status: f.status,
      ...(changed ? { extractedValue: f.extractedValue } : {}),
      provenance: f.provenance.map((p) => ({
        sourceId: p.sourceId.toString(),
        page: p.page ?? null,
        url: p.url ?? null,
        quote: p.quote,
      })),
      conflicts: f.conflicts.map((c) => ({
        sourceId: c.sourceId.toString(),
        page: c.page ?? null,
        value: c.value ?? null,
        quote: c.quote,
      })),
    };
  }
  const rollup = doc.rollup ?? computeRollup(doc.fields);
  return {
    id: doc._id.toString(),
    key: doc.key,
    bucket: doc.bucket,
    reviewStatus: doc.reviewStatus,
    origin: doc.origin,
    confidence: rollup.confidence,
    values,
    fields,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/**
 * Writes the export document to a stream, one record at a time, so a workspace of many
 * thousand records never has to fit in memory as one string. The shape is documented in
 * docs/SCHEMA.md and enforced by `exportDocumentSchema` in the shared package.
 */
export async function writeExport(
  institution: InstitutionDoc,
  options: ExportOptions,
  out: Writable,
): Promise<void> {
  const institutionId = institution._id;
  const sources = await Source.find({ institutionId }).sort({ createdAt: 1 }).lean();
  const countRows = await RecordModel.aggregate<{ _id: Bucket; n: number }>([
    {
      $match: {
        institutionId,
        deleted: false,
        bucket: { $in: options.buckets },
        ...(options.verifiedOnly ? { reviewStatus: 'verified' } : {}),
      },
    },
    { $group: { _id: '$bucket', n: { $sum: 1 } } },
  ]);
  const counts = Object.fromEntries(
    BUCKETS.map((b) => [
      b,
      options.buckets.includes(b) ? (countRows.find((r) => r._id === b)?.n ?? 0) : 0,
    ]),
  );

  const write = (s: string) =>
    new Promise<void>((resolve, reject) => {
      out.write(s, (err) => (err ? reject(err) : resolve()));
    });

  const head = {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    institution: {
      id: institutionId.toString(),
      name: institution.name,
      catalogYear: institution.catalogYear,
      termSystem: institution.termSystem,
      state: institution.state ?? null,
    },
    options: { verifiedOnly: options.verifiedOnly, buckets: options.buckets },
    sources: sources.map((s) => ({
      id: s._id.toString(),
      type: s.type,
      filename: s.filename ?? null,
      seedUrl: s.seedUrl ?? null,
      pageCount: s.pageCount ?? 0,
    })),
    counts,
  };
  // The header, then each bucket array streamed in.
  const headJson = JSON.stringify(head, null, 2);
  await write(headJson.slice(0, -2)); // drop the closing "\n}"
  for (const bucket of BUCKETS) {
    await write(`,\n  "${EXPORT_BUCKET_KEYS[bucket]}": [`);
    if (options.buckets.includes(bucket)) {
      const cursor = RecordModel.find({
        institutionId,
        bucket,
        deleted: false,
        ...(options.verifiedOnly ? { reviewStatus: 'verified' } : {}),
      })
        .sort({ key: 1 })
        .cursor();
      let first = true;
      for await (const doc of cursor) {
        const json = JSON.stringify(toExportRecord(doc), null, 2).replace(/\n/g, '\n    ');
        await write(`${first ? '' : ','}\n    ${json}`);
        first = false;
      }
      if (!first) await write('\n  ');
    }
    await write(']');
  }
  await write('\n}\n');
}

/** A safe download name: "demo-state-university-2026-2027-verified.json". */
export function exportFilename(institution: InstitutionDoc, options: ExportOptions): string {
  const slug = `${institution.name} ${institution.catalogYear}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'export'}${options.verifiedOnly ? '-verified' : ''}.json`;
}
