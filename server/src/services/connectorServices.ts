import { createHash } from 'node:crypto';
import { createHmac } from 'node:crypto';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import type { ConnectorServices, RulesImportOutcome } from '../connectors/types.js';
import { Product } from '../models/Product.js';
import { RecordModel } from '../models/Record.js';
import { createRecord, type Actor } from './review.js';
import { syncRules } from './ruleSync.js';
import type { ConnectorDoc } from '../models/Connector.js';
import { HttpError } from '../lib/httpError.js';
import { logger } from '../lib/logger.js';

/**
 * What a connector may do to the console's data and to the product, built per run so the
 * definition code stays free of models. Rules land in the catalog as `imported` equivalency
 * records; transcript files go straight to the product's intake and are never stored here.
 */
export function connectorServicesFor(
  institutionId: string,
  actor: Actor,
  connector: ConnectorDoc,
): ConnectorServices {
  return {
    syncRules: (rows, options) => syncRules(connector, rows, options, actor),

    async importRules(rows): Promise<RulesImportOutcome> {
      const outcome: RulesImportOutcome = { created: 0, skipped: 0, failed: 0, errors: [] };
      for (const row of rows) {
        const label = `${row.sendingInstitution ?? '?'} ${row.sendingCourseCode ?? '?'}`;
        try {
          const values: Record<string, unknown> = {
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
          if (!values.sendingInstitution || !values.sendingCourseCode) {
            throw new Error('sendingInstitution and sendingCourseCode are required');
          }
          await createRecord(institutionId, { bucket: 'equivalency', values }, actor, 'imported');
          outcome.created++;
        } catch (err) {
          if (err instanceof HttpError && err.status === 409) {
            outcome.skipped++;
          } else {
            outcome.failed++;
            outcome.errors.push({
              message: err instanceof Error ? err.message : String(err),
              record: label,
            });
          }
        }
      }
      return outcome;
    },

    async exportRules() {
      const docs = await RecordModel.find({
        institutionId,
        bucket: 'equivalency',
        deleted: false,
      }).sort({ key: 1 });
      return docs.map((d) => {
        const v = (name: string) => {
          const f = d.fields.get(name);
          const value = f?.value;
          return value === null || value === undefined
            ? ''
            : Array.isArray(value)
              ? value.join(';')
              : String(value);
        };
        return {
          sendingInstitution: v('sendingInstitution'),
          sendingCourseCode: v('sendingCourseCode'),
          sendingCourseTitle: v('sendingCourseTitle'),
          sendingCredits: v('sendingCredits'),
          receivingCourseCodes: v('receivingCourseCodes'),
          receivingCredits: v('receivingCredits'),
          minGrade: v('minGrade'),
          effectiveTerm: v('effectiveTerm'),
          endTerm: v('endTerm'),
          notes: v('notes'),
        };
      });
    },

    async sendTranscript(file) {
      const product = await Product.findOne({ key: 'tce', active: true });
      if (!product?.intakeUrl)
        return { ok: false, error: 'The Transfer Credit Evaluator has no intake URL configured' };
      const sha256 = createHash('sha256').update(file.bytes).digest('hex');
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        'X-EDMO-Filename': encodeURIComponent(file.name),
        'X-EDMO-Institution': new Types.ObjectId(institutionId).toString(),
        'X-EDMO-Sha256': sha256,
      };
      if (product.webhookSecret) {
        headers['X-EDMO-Signature'] =
          `sha256=${createHmac('sha256', product.webhookSecret).update(file.bytes).digest('hex')}`;
      }
      try {
        const res = await fetch(product.intakeUrl.replace(/\/$/, '') + '/transcripts', {
          method: 'POST',
          headers,
          body: new Uint8Array(file.bytes),
          signal: AbortSignal.timeout(env.WEBHOOK_TIMEOUT_MS),
        });
        if (!res.ok) return { ok: false, error: `The product answered HTTP ${res.status}` };
        return { ok: true, error: null };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn({ file: file.name, err: message }, 'Transcript hand-off failed');
        return { ok: false, error: `Could not reach the product: ${message}` };
      }
    },
  };
}
