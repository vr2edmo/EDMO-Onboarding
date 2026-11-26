import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  CONNECTOR_ENVIRONMENTS,
  CONNECTOR_SCHEDULES,
  CONNECTOR_SETUP_STEPS,
  INTEGRATION_PATTERNS,
  type ConnectorEnvironment,
  type ConnectorSchedule,
  type ConnectorSetupStep,
  type IntegrationPattern,
} from '@tce/shared';

/**
 * A configured connector. Secret settings are not here: they live in the SecretStore and
 * only `secretsSet` (which keys, when) is kept. `state` is the definition's own memory
 * between runs (e.g. which files it already fetched).
 */
export interface ConnectorFields {
  institutionId: Types.ObjectId;
  definitionId: string;
  name: string;
  environment: ConnectorEnvironment;
  pattern: IntegrationPattern | null;
  settings: Record<string, string | number | boolean | null>;
  secretsSet: Record<string, Date>;
  mapping: Record<string, string>;
  schedule: ConnectorSchedule;
  setupStep: ConnectorSetupStep;
  enabled: boolean;
  deleted: boolean;
  scenario: string | null;
  lastTest: { at: Date; ok: boolean; summary: string } | null;
  lastRunId: Types.ObjectId | null;
  nextRunAt: Date | null;
  agent: { status: 'not_installed' | 'connected' | 'offline'; lastSeenAt: Date | null } | null;
  /** Write guardrails: production dry run, approval, live. Reset by any settings or mapping change. */
  goLive: {
    dryRunId: Types.ObjectId | null;
    dryRunAt: Date | null;
    approvedBy: Types.ObjectId | null;
    approvedByName: string | null;
    approvedAt: Date | null;
    live: boolean;
  };
  /** Who last changed settings or mapping (the four-eyes rule). */
  configuredBy: Types.ObjectId | null;
  configuredByName: string | null;
  /** The kill switch was pulled while a run was in progress. */
  cancelRequested: boolean;
  /** First successful test or run in the sandbox (the go-live checklist's first item). */
  sandboxTestedAt: Date | null;
  state: Record<string, unknown>;
  assignedTo: Types.ObjectId | null;
  createdBy: Types.ObjectId | null;
  createdByName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ConnectorDoc = HydratedDocument<ConnectorFields>;

const connectorSchema = new Schema<ConnectorFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    definitionId: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    environment: { type: String, enum: CONNECTOR_ENVIRONMENTS, required: true, default: 'sandbox' },
    pattern: { type: String, enum: [...INTEGRATION_PATTERNS, null], default: null },
    settings: { type: Schema.Types.Mixed, default: {} },
    secretsSet: { type: Schema.Types.Mixed, default: {} },
    mapping: { type: Schema.Types.Mixed, default: {} },
    schedule: { type: String, enum: CONNECTOR_SCHEDULES, required: true, default: 'manual' },
    setupStep: {
      type: String,
      enum: CONNECTOR_SETUP_STEPS,
      required: true,
      default: 'environment',
    },
    enabled: { type: Boolean, default: true },
    deleted: { type: Boolean, default: false },
    scenario: { type: String, default: null },
    lastTest: {
      type: new Schema({ at: Date, ok: Boolean, summary: String }, { _id: false }),
      default: null,
    },
    lastRunId: { type: Schema.Types.ObjectId, ref: 'ConnectorRun', default: null },
    nextRunAt: { type: Date, default: null },
    agent: {
      type: new Schema(
        { status: String, lastSeenAt: { type: Date, default: null } },
        { _id: false },
      ),
      default: null,
    },
    goLive: {
      dryRunId: { type: Schema.Types.ObjectId, default: null },
      dryRunAt: { type: Date, default: null },
      approvedBy: { type: Schema.Types.ObjectId, default: null },
      approvedByName: { type: String, default: null },
      approvedAt: { type: Date, default: null },
      live: { type: Boolean, default: false },
    },
    configuredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    configuredByName: { type: String, default: null },
    cancelRequested: { type: Boolean, default: false },
    sandboxTestedAt: { type: Date, default: null },
    state: { type: Schema.Types.Mixed, default: {} },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdByName: { type: String, default: null },
  },
  { timestamps: true, collection: 'connectors', minimize: false },
);

connectorSchema.index({ institutionId: 1, deleted: 1, createdAt: 1 });
connectorSchema.index({ enabled: 1, nextRunAt: 1 });

export const ConnectorModel = model<ConnectorFields>('Connector', connectorSchema);
