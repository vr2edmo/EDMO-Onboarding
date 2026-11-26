import type {
  ConnectorCapability,
  ConnectorEnvironment,
  ConnectorRunKind,
  ConnectorRunStatus,
  ConnectorSchedule,
  ConnectorSetupStep,
  ConnectorStatus,
  IntegrationPattern,
} from '../constants.js';

/** One input on a connector's generated settings form. */
export interface SettingsField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'secret' | 'select' | 'boolean';
  required: boolean;
  help: string | null;
  placeholder: string | null;
  options: { value: string; label: string }[] | null;
  /** Shown only for these patterns; null for every pattern. */
  patterns: IntegrationPattern[] | null;
  defaultValue: string | number | boolean | null;
}

/** A field of the external system or of EDMO, for the mapping step. */
export interface MappingField {
  key: string;
  label: string;
  required: boolean;
  help: string | null;
}

/** A connector definition as the client sees it (the code in server/src/connectors/<id>). */
export interface ConnectorDefinition {
  id: string;
  name: string;
  vendor: string;
  description: string;
  logo: string | null;
  simulated: boolean;
  capabilities: ConnectorCapability[];
  patterns: IntegrationPattern[];
  settingsFields: SettingsField[];
  mapping: {
    /** What the external system provides. */
    external: MappingField[];
    /** What EDMO needs, with the default external field for each. */
    edmo: MappingField[];
    defaults: Record<string, string>;
  };
  /** Simulated connectors only: the outcomes a run can be made to produce. */
  scenarios: { value: string; label: string }[] | null;
}

export interface SecretState {
  set: boolean;
  setAt: string | null;
  /** When the rotation reminder shows. */
  rotateDueAt: string | null;
  /** True once the reminder is due. */
  rotationDue: boolean;
}

export interface ConnectorRunSummary {
  id: string;
  kind: ConnectorRunKind;
  status: ConnectorRunStatus;
  startedAt: string;
  finishedAt: string | null;
  counts: { read: number; written: number; skipped: number; failed: number };
  summary: string;
  errorCount: number;
}

/** A configured connector in one institution. Secret values never appear here. */
export interface Connector {
  id: string;
  institutionId: string;
  definitionId: string;
  definition: Pick<ConnectorDefinition, 'id' | 'name' | 'vendor' | 'simulated' | 'capabilities'>;
  name: string;
  environment: ConnectorEnvironment;
  pattern: IntegrationPattern | null;
  /** Non-secret settings as entered. */
  settings: Record<string, string | number | boolean | null>;
  secrets: Record<string, SecretState>;
  mapping: Record<string, string>;
  schedule: ConnectorSchedule;
  setupStep: ConnectorSetupStep;
  /** The setup is complete and the connector may run. */
  configured: boolean;
  enabled: boolean;
  status: ConnectorStatus;
  lastTest: { at: string; ok: boolean; summary: string } | null;
  lastRun: ConnectorRunSummary | null;
  nextRunAt: string | null;
  /** Share of the last ten runs that failed or were partial, 0–1. */
  recentErrorRate: number;
  /** Simulated agent state for the on-campus pattern. */
  agent: { status: 'not_installed' | 'connected' | 'offline'; lastSeenAt: string | null } | null;
  scenario: string | null;
  /**
   * Write guardrails (connectors with `write_results` or `sync_rules`): sandbox test, a dry
   * run in production, an approval by someone other than the person who configured it, then
   * live. Any settings or mapping change goes back to the dry run. Null for read-only connectors.
   */
  goLive: {
    sandboxTested: boolean;
    dryRun: { runId: string; at: string } | null;
    approvedBy: { id: string; name: string } | null;
    approvedAt: string | null;
    live: boolean;
    /** Who last changed settings or mapping; they may not approve when others can. */
    configuredBy: { id: string; name: string } | null;
    /** Active users in the institution who hold connectors.approve. */
    eligibleApprovers: number;
  } | null;
  assignedTo: { id: string; name: string; email: string } | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorRunError {
  message: string;
  record: string | null;
}

/** One run, with what it read, wrote, skipped and failed, and its log. */
export interface ConnectorRun extends ConnectorRunSummary {
  connectorId: string;
  environment: ConnectorEnvironment;
  /** Sample records (at most 50), with secret values redacted. */
  records: Record<string, unknown>[];
  errors: ConnectorRunError[];
  log: { at: string; message: string }[];
  triggeredBy: { id: string; name: string } | null;
}

/** A rule that differs between EDMO and a campus system, waiting for a decision. */
export interface RuleConflict {
  recordId: string;
  key: string;
  field: string;
  edmoValue: unknown;
  externalValue: unknown;
  connectorId: string;
  connectorName: string;
  simulated: boolean;
  sourceId: string;
  since: string;
}
