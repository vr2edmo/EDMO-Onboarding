import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  CONNECTOR_ENVIRONMENTS,
  CONNECTOR_RUN_KINDS,
  CONNECTOR_RUN_STATUSES,
  type ConnectorEnvironment,
  type ConnectorRun as ConnectorRunDto,
  type ConnectorRunKind,
  type ConnectorRunStatus,
  type ConnectorRunSummary,
} from '@tce/shared';

/** One test, dry run or run: counts, sample records, errors and the log, secrets redacted. */
export interface ConnectorRunFields {
  institutionId: Types.ObjectId;
  connectorId: Types.ObjectId;
  kind: ConnectorRunKind;
  environment: ConnectorEnvironment;
  status: ConnectorRunStatus;
  startedAt: Date;
  finishedAt: Date | null;
  counts: { read: number; written: number; skipped: number; failed: number };
  summary: string;
  records: Record<string, unknown>[];
  /** Named `failures` because Mongoose reserves `errors` on documents. */
  failures: { message: string; record: string | null }[];
  log: { at: Date; message: string }[];
  triggeredBy: Types.ObjectId | null;
  triggeredByName: string | null;
}

export type ConnectorRunDoc = HydratedDocument<ConnectorRunFields>;

const runSchema = new Schema<ConnectorRunFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    connectorId: { type: Schema.Types.ObjectId, ref: 'Connector', required: true },
    kind: { type: String, enum: CONNECTOR_RUN_KINDS, required: true },
    environment: { type: String, enum: CONNECTOR_ENVIRONMENTS, required: true },
    status: { type: String, enum: CONNECTOR_RUN_STATUSES, required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    counts: {
      read: { type: Number, default: 0 },
      written: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
    },
    summary: { type: String, default: '' },
    records: { type: Schema.Types.Mixed, default: [] },
    failures: {
      type: [
        new Schema({ message: String, record: { type: String, default: null } }, { _id: false }),
      ],
      default: [],
    },
    log: { type: [new Schema({ at: Date, message: String }, { _id: false })], default: [] },
    triggeredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    triggeredByName: { type: String, default: null },
  },
  { collection: 'connectorRuns', versionKey: false, minimize: false },
);

runSchema.index({ connectorId: 1, startedAt: -1 });

export const ConnectorRunModel = model<ConnectorRunFields>('ConnectorRun', runSchema);

export function toRunSummary(doc: ConnectorRunDoc): ConnectorRunSummary {
  return {
    id: doc._id.toString(),
    kind: doc.kind,
    status: doc.status,
    startedAt: doc.startedAt.toISOString(),
    finishedAt: doc.finishedAt ? doc.finishedAt.toISOString() : null,
    counts: { ...doc.counts },
    summary: doc.summary,
    errorCount: doc.failures.length,
  };
}

export function toRunDto(doc: ConnectorRunDoc): ConnectorRunDto {
  return {
    ...toRunSummary(doc),
    connectorId: doc.connectorId.toString(),
    environment: doc.environment,
    records: doc.records,
    errors: doc.failures.map((e) => ({ message: e.message, record: e.record ?? null })),
    log: doc.log.map((l) => ({ at: l.at.toISOString(), message: l.message })),
    triggeredBy:
      doc.triggeredBy && doc.triggeredByName
        ? { id: doc.triggeredBy.toString(), name: doc.triggeredByName }
        : null,
  };
}
