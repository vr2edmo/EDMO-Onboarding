import { Types } from 'mongoose';
import {
  SECRET_ROTATION_DAYS,
  hasPermission,
  type Connector as ConnectorDto,
  type ConnectorRunKind,
  type ConnectorSetupStep,
  type ConnectorStatus,
  type CreateConnectorInput,
  type PublicUser,
  type SecretState,
  type UpdateConnectorInput,
} from '@tce/shared';
import { definitionById, isWriteConnector, CONNECTOR_DEFINITIONS } from '../connectors/index.js';
import { ConnectorCancelled } from '../connectors/simulated/common.js';
import { missingSecrets, settingsSchemaFor } from '../connectors/settings.js';
import {
  toDefinitionDto,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorResult,
} from '../connectors/types.js';
import { ConnectorModel, type ConnectorDoc } from '../models/Connector.js';
import { ConnectorRunModel, toRunSummary, type ConnectorRunDoc } from '../models/ConnectorRun.js';
import { User, toPublicUser } from '../models/User.js';
import { HttpError, badRequest, conflict, notFound } from '../lib/httpError.js';
import { redactDeep, redactSecrets } from '../lib/redact.js';
import { parse } from '../lib/validate.js';
import { connectorSecretKey, secretStore } from '../secrets/SecretStore.js';
import { diffFields, logAudit, SYSTEM_ACTOR, type Actor } from './audit.js';
import { connectorServicesFor } from './connectorServices.js';
import { notifyAssignedAdmins, notifyClientAdmins } from './notifications.js';
import { inviteDelegate } from './team.js';

export { CONNECTOR_DEFINITIONS, toDefinitionDto };

const DAY_MS = 86_400_000;

function definitionOf(doc: ConnectorDoc): ConnectorDefinition {
  const def = definitionById(doc.definitionId);
  if (!def)
    throw new HttpError(
      500,
      'definition_missing',
      `Connector definition "${doc.definitionId}" is not installed`,
    );
  return def;
}

/** Whether every setup step up to and including the schedule is done. */
export function isConfigured(doc: ConnectorDoc): boolean {
  return doc.setupStep === 'done';
}

async function recentRuns(doc: ConnectorDoc, limit = 10): Promise<ConnectorRunDoc[]> {
  return ConnectorRunModel.find({ connectorId: doc._id, kind: 'run' })
    .sort({ startedAt: -1 })
    .limit(limit);
}

/** Health from the setup state, the kill switch and the last runs. */
export function statusFrom(
  doc: ConnectorDoc,
  runs: ConnectorRunDoc[],
): { status: ConnectorStatus; errorRate: number } {
  const errorRate = runs.length
    ? runs.filter((r) => r.status !== 'succeeded').length / runs.length
    : 0;
  if (!isConfigured(doc)) return { status: 'not_configured', errorRate };
  if (!doc.enabled) return { status: 'paused', errorRate };
  const [last, previous] = runs;
  if (last?.status === 'failed' && (previous?.status === 'failed' || !previous))
    return { status: 'failing', errorRate };
  if (last && last.status !== 'succeeded') return { status: 'degraded', errorRate };
  if (errorRate > 0.3) return { status: 'degraded', errorRate };
  return { status: 'healthy', errorRate };
}

/** How many active people may approve this institution's connectors (the four-eyes rule needs two). */
export async function countEligibleApprovers(institutionId: string): Promise<number> {
  const users = await User.find({ status: 'active' });
  return users.filter((u) =>
    hasPermission(toPublicUser(u), 'connectors.approve', { institutionId }),
  ).length;
}

/** Any change to how a write connector talks to the campus system sends it back to the dry run. */
function resetGoLive(doc: ConnectorDoc, actor: Actor): void {
  doc.goLive = {
    dryRunId: null,
    dryRunAt: null,
    approvedBy: null,
    approvedByName: null,
    approvedAt: null,
    live: false,
  };
  doc.markModified('goLive');
  doc.configuredBy = new Types.ObjectId(actor.id);
  doc.configuredByName = actor.name;
}

function secretStates(
  doc: ConnectorDoc,
  def: ConnectorDefinition,
  now = new Date(),
): Record<string, SecretState> {
  const out: Record<string, SecretState> = {};
  for (const f of def.settingsFields) {
    if (f.type !== 'secret') continue;
    const setAt = doc.secretsSet[f.key] ? new Date(doc.secretsSet[f.key]!) : null;
    const rotateDueAt = setAt ? new Date(setAt.getTime() + SECRET_ROTATION_DAYS * DAY_MS) : null;
    out[f.key] = {
      set: setAt !== null,
      setAt: setAt ? setAt.toISOString() : null,
      rotateDueAt: rotateDueAt ? rotateDueAt.toISOString() : null,
      rotationDue: rotateDueAt !== null && rotateDueAt <= now,
    };
  }
  return out;
}

export async function toConnectorDto(doc: ConnectorDoc): Promise<ConnectorDto> {
  const def = definitionOf(doc);
  const runs = await recentRuns(doc);
  const { status, errorRate } = statusFrom(doc, runs);
  const lastRun = doc.lastRunId ? await ConnectorRunModel.findById(doc.lastRunId) : null;
  const assigned = doc.assignedTo ? await User.findById(doc.assignedTo) : null;
  // Non-secret settings only; a secret value is never in `settings` (see updateConnector).
  const settings: ConnectorDto['settings'] = {};
  for (const f of def.settingsFields) {
    if (f.type === 'secret') continue;
    settings[f.key] = (doc.settings[f.key] ?? f.defaultValue) as ConnectorDto['settings'][string];
  }
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    definitionId: doc.definitionId,
    definition: {
      id: def.id,
      name: def.name,
      vendor: def.vendor,
      simulated: def.simulated,
      capabilities: [...def.capabilities],
    },
    name: doc.name,
    environment: doc.environment,
    pattern: doc.pattern ?? null,
    settings,
    secrets: secretStates(doc, def),
    mapping: { ...doc.mapping },
    schedule: doc.schedule,
    setupStep: doc.setupStep,
    configured: isConfigured(doc),
    enabled: doc.enabled,
    status,
    lastTest: doc.lastTest
      ? { at: doc.lastTest.at.toISOString(), ok: doc.lastTest.ok, summary: doc.lastTest.summary }
      : null,
    lastRun: lastRun ? toRunSummary(lastRun) : null,
    nextRunAt: doc.nextRunAt ? doc.nextRunAt.toISOString() : null,
    recentErrorRate: Math.round(errorRate * 100) / 100,
    agent: doc.agent
      ? {
          status: doc.agent.status,
          lastSeenAt: doc.agent.lastSeenAt ? doc.agent.lastSeenAt.toISOString() : null,
        }
      : null,
    scenario: doc.scenario ?? null,
    goLive: isWriteConnector(def)
      ? {
          sandboxTested: doc.sandboxTestedAt !== null,
          dryRun:
            doc.goLive.dryRunId && doc.goLive.dryRunAt
              ? { runId: doc.goLive.dryRunId.toString(), at: doc.goLive.dryRunAt.toISOString() }
              : null,
          approvedBy:
            doc.goLive.approvedBy && doc.goLive.approvedByName
              ? { id: doc.goLive.approvedBy.toString(), name: doc.goLive.approvedByName }
              : null,
          approvedAt: doc.goLive.approvedAt ? doc.goLive.approvedAt.toISOString() : null,
          live: doc.goLive.live,
          configuredBy:
            doc.configuredBy && doc.configuredByName
              ? { id: doc.configuredBy.toString(), name: doc.configuredByName }
              : null,
          eligibleApprovers: await countEligibleApprovers(doc.institutionId.toString()),
        }
      : null,
    assignedTo: assigned
      ? { id: assigned._id.toString(), name: assigned.name, email: assigned.email }
      : null,
    createdBy:
      doc.createdBy && doc.createdByName
        ? { id: doc.createdBy.toString(), name: doc.createdByName }
        : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** The connectors a user may see: all in the institution, or only the ones their grants name. */
export async function listConnectors(
  institutionId: string,
  user: PublicUser,
): Promise<ConnectorDto[]> {
  const docs = await ConnectorModel.find({ institutionId, deleted: false }).sort({ createdAt: 1 });
  const visible = docs.filter((d) =>
    hasPermission(user, 'connectors.view', {
      institutionId,
      resourceType: 'connector',
      resourceId: d._id.toString(),
    }),
  );
  return Promise.all(visible.map(toConnectorDto));
}

export async function loadConnector(
  institutionId: string,
  connectorId: string,
): Promise<ConnectorDoc> {
  const doc = await ConnectorModel.findOne({ _id: connectorId, institutionId, deleted: false });
  if (!doc) throw notFound('Connector not found');
  return doc;
}

export async function createConnector(
  institutionId: string,
  input: CreateConnectorInput,
  actor: Actor,
): Promise<ConnectorDoc> {
  const def = definitionById(input.definitionId);
  if (!def) throw badRequest('Unknown connector');
  const doc = await ConnectorModel.create({
    institutionId: new Types.ObjectId(institutionId),
    definitionId: def.id,
    name: input.name ?? def.name,
    environment: 'sandbox',
    pattern: def.patterns.length === 1 ? def.patterns[0] : null,
    settings: Object.fromEntries(
      def.settingsFields
        .filter((f) => f.type !== 'secret' && f.defaultValue !== null)
        .map((f) => [f.key, f.defaultValue]),
    ),
    mapping: { ...def.mapping.defaults },
    setupStep: 'environment',
    agent: def.patterns.includes('onprem_agent')
      ? { status: 'not_installed', lastSeenAt: null }
      : null,
    createdBy: new Types.ObjectId(actor.id),
    createdByName: actor.name,
  });
  await logAudit(actor, {
    institutionId,
    action: 'connector_create',
    target: { type: 'connector', id: doc._id, label: doc.name },
    after: { definition: def.id, simulated: def.simulated },
  });
  return doc;
}

const STEP_ORDER: ConnectorSetupStep[] = [
  'connector',
  'environment',
  'pattern',
  'settings',
  'test',
  'mapping',
  'schedule',
  'review',
  'done',
];

function stepIndex(step: ConnectorSetupStep): number {
  return STEP_ORDER.indexOf(step);
}

/**
 * Saves one or more wizard steps. Settings are validated against the definition; secret
 * values go to the SecretStore and only "set at" is kept; an empty secret leaves the stored
 * one alone. Changing settings or the mapping sends the setup back to the test step (and,
 * from Phase 5, a write connector back to its dry run).
 */
export async function updateConnector(
  doc: ConnectorDoc,
  input: UpdateConnectorInput,
  actor: Actor,
): Promise<ConnectorDoc> {
  const def = definitionOf(doc);
  const before = {
    name: doc.name,
    environment: doc.environment,
    pattern: doc.pattern,
    settings: { ...doc.settings },
    mapping: { ...doc.mapping },
    schedule: doc.schedule,
    scenario: doc.scenario,
    enabled: doc.enabled,
    live: doc.goLive.live,
  };
  const secretsSetNow: string[] = [];
  let backToTest = false;
  let configChanged = false;

  if (input.name !== undefined) doc.name = input.name;
  if (input.environment !== undefined && input.environment !== doc.environment) {
    doc.environment = input.environment;
    backToTest = true;
    configChanged = true;
    if (stepIndex(doc.setupStep) < stepIndex('pattern')) doc.setupStep = 'pattern';
  }
  if (input.pattern !== undefined) {
    if (!def.patterns.includes(input.pattern))
      throw badRequest(`${def.name} does not support that integration pattern`);
    if (input.pattern !== doc.pattern) backToTest = configChanged = true;
    doc.pattern = input.pattern;
    if (stepIndex(doc.setupStep) < stepIndex('settings')) doc.setupStep = 'settings';
  }
  if (input.settings !== undefined) {
    if (!doc.pattern) throw badRequest('Choose the integration pattern first');
    const plain: Record<string, unknown> = {};
    for (const f of def.settingsFields) {
      const value = input.settings[f.key];
      if (f.type === 'secret') {
        if (typeof value === 'string' && value.length > 0) {
          await secretStore.put(connectorSecretKey(doc._id.toString(), f.key), value);
          doc.secretsSet = { ...doc.secretsSet, [f.key]: new Date() };
          secretsSetNow.push(f.key);
        }
      } else if (value !== undefined) plain[f.key] = value;
    }
    const parsed = parse(settingsSchemaFor(def.settingsFields, doc.pattern), {
      ...doc.settings,
      ...plain,
    });
    const missing = missingSecrets(
      def.settingsFields,
      doc.pattern,
      new Set(Object.keys(doc.secretsSet)),
    );
    if (missing.length) throw badRequest(`Enter ${missing.map((f) => f.label).join(', ')}`);
    doc.settings = parsed as ConnectorDoc['settings'];
    doc.markModified('settings');
    doc.markModified('secretsSet');
    backToTest = true;
    configChanged = true;
    if (stepIndex(doc.setupStep) < stepIndex('test')) doc.setupStep = 'test';
  }
  if (input.mapping !== undefined) {
    const external = new Set(def.mapping.external.map((f) => f.key));
    const unmapped = def.mapping.edmo.filter((f) => f.required && !input.mapping![f.key]);
    if (unmapped.length)
      throw badRequest(`Map ${unmapped.map((f) => f.label).join(', ')} before saving`);
    for (const [edmo, ext] of Object.entries(input.mapping)) {
      if (!def.mapping.edmo.some((f) => f.key === edmo))
        throw badRequest(`Unknown EDMO field "${edmo}"`);
      if (ext && !external.has(ext) && !/^[\w .-]{1,120}$/.test(ext))
        throw badRequest(`Unusual external field name "${ext}"`);
    }
    if (JSON.stringify(input.mapping) !== JSON.stringify(doc.mapping)) {
      backToTest = backToTest || isConfigured(doc);
      configChanged = true;
    }
    doc.mapping = { ...input.mapping };
    doc.markModified('mapping');
    if (stepIndex(doc.setupStep) < stepIndex('schedule')) doc.setupStep = 'schedule';
  }
  if (input.schedule !== undefined) {
    doc.schedule = input.schedule;
    if (stepIndex(doc.setupStep) < stepIndex('review')) doc.setupStep = 'review';
  }
  if (input.scenario !== undefined) {
    if (input.scenario && !def.scenarios?.some((s) => s.value === input.scenario))
      throw badRequest('Unknown simulation scenario');
    doc.scenario = input.scenario;
  }
  if (input.enabled !== undefined && input.enabled !== doc.enabled) {
    doc.enabled = input.enabled;
    // The kill switch: a run in progress sees the flag at its next record and stops.
    doc.cancelRequested = !input.enabled
      ? (await ConnectorRunModel.exists({ connectorId: doc._id, status: 'running' })) !== null
      : false;
  }
  if (configChanged) resetGoLive(doc, actor);
  if (backToTest && stepIndex(doc.setupStep) > stepIndex('test')) {
    // Settings or the connection changed: prove the connection again before running.
    doc.setupStep = 'test';
    doc.lastTest = null;
  }
  doc.nextRunAt = computeNextRun(doc);
  await doc.save();

  const after = {
    name: doc.name,
    environment: doc.environment,
    pattern: doc.pattern,
    settings: { ...doc.settings },
    mapping: { ...doc.mapping },
    schedule: doc.schedule,
    scenario: doc.scenario,
    enabled: doc.enabled,
    live: doc.goLive.live,
  };
  const diff = diffFields(before, after);
  if (diff || secretsSetNow.length) {
    await logAudit(actor, {
      institutionId: doc.institutionId,
      action: secretsSetNow.length && !diff ? 'secret_set' : 'connector_update',
      target: { type: 'connector', id: doc._id, label: doc.name },
      before: diff?.before,
      after: {
        ...(diff?.after ?? {}),
        ...(secretsSetNow.length ? { secretsSet: secretsSetNow } : {}),
      },
    });
  }
  return doc;
}

/** Confirms the review step: the connector is set up and may run on its schedule. */
export async function completeSetup(doc: ConnectorDoc, actor: Actor): Promise<ConnectorDoc> {
  if (!doc.pattern) throw badRequest('Choose the integration pattern');
  if (!doc.lastTest?.ok) throw badRequest('Test the connection successfully before finishing');
  const def = definitionOf(doc);
  const unmapped = def.mapping.edmo.filter((f) => f.required && !doc.mapping[f.key]);
  if (unmapped.length) throw badRequest(`Map ${unmapped.map((f) => f.label).join(', ')}`);
  doc.setupStep = 'done';
  doc.nextRunAt = computeNextRun(doc);
  await doc.save();
  await logAudit(actor, {
    institutionId: doc.institutionId,
    action: 'connector_update',
    target: { type: 'connector', id: doc._id, label: doc.name },
    after: { setup: 'complete', schedule: doc.schedule, environment: doc.environment },
  });
  return doc;
}

export async function clearSecret(
  doc: ConnectorDoc,
  key: string,
  actor: Actor,
): Promise<ConnectorDoc> {
  const def = definitionOf(doc);
  if (!def.settingsFields.some((f) => f.key === key && f.type === 'secret'))
    throw notFound('No such credential');
  await secretStore.delete(connectorSecretKey(doc._id.toString(), key));
  const next = { ...doc.secretsSet };
  delete next[key];
  doc.secretsSet = next;
  doc.markModified('secretsSet');
  if (stepIndex(doc.setupStep) > stepIndex('settings')) doc.setupStep = 'settings';
  doc.lastTest = null;
  await doc.save();
  await logAudit(actor, {
    institutionId: doc.institutionId,
    action: 'secret_set',
    target: { type: 'connector', id: doc._id, label: doc.name },
    after: { cleared: key },
  });
  return doc;
}

export async function deleteConnector(doc: ConnectorDoc, actor: Actor): Promise<void> {
  doc.deleted = true;
  doc.enabled = false;
  await doc.save();
  const def = definitionOf(doc);
  for (const f of def.settingsFields) {
    if (f.type === 'secret')
      await secretStore.delete(connectorSecretKey(doc._id.toString(), f.key));
  }
  await logAudit(actor, {
    institutionId: doc.institutionId,
    action: 'connector_delete',
    target: { type: 'connector', id: doc._id, label: doc.name },
  });
}

export function computeNextRun(doc: ConnectorDoc, from = new Date()): Date | null {
  if (!isConfigured(doc) || !doc.enabled) return null;
  switch (doc.schedule) {
    case 'hourly':
      return new Date(from.getTime() + 3_600_000);
    case 'daily':
      return new Date(from.getTime() + DAY_MS);
    default:
      return null;
  }
}

/** Decrypted settings for a run: the plain ones plus every stored secret. Never logged. */
async function fullSettings(
  doc: ConnectorDoc,
  def: ConnectorDefinition,
): Promise<{ settings: Record<string, string | number | boolean | null>; secretValues: string[] }> {
  const settings: Record<string, string | number | boolean | null> = {};
  for (const f of def.settingsFields) {
    if (f.type === 'secret') continue;
    settings[f.key] = (doc.settings[f.key] ?? f.defaultValue) as string | number | boolean | null;
  }
  const secretValues: string[] = [];
  for (const key of Object.keys(doc.secretsSet)) {
    const value = await secretStore.get(connectorSecretKey(doc._id.toString(), key));
    if (value) {
      settings[key] = value;
      secretValues.push(value);
    }
  }
  return { settings, secretValues };
}

/**
 * Runs the connector's test, dry run or run, records a ConnectorRun with secrets redacted
 * from the log, errors and sample records, and updates the connector's health.
 */
export async function runConnector(
  doc: ConnectorDoc,
  kind: ConnectorRunKind,
  actor: Actor | null,
): Promise<ConnectorRunDoc> {
  const def = definitionOf(doc);
  if (!doc.pattern) throw badRequest('Choose the integration pattern first');
  if (kind !== 'test' && !doc.lastTest?.ok) throw badRequest('Test the connection first');
  if (kind === 'run' && !isConfigured(doc)) throw badRequest('Finish the setup before running');
  if (kind === 'run' && !doc.enabled)
    throw new HttpError(409, 'connector_paused', 'The connector is paused');
  if (
    kind === 'run' &&
    doc.environment === 'production' &&
    isWriteConnector(def) &&
    !doc.goLive.live
  )
    throw new HttpError(
      409,
      'go_live_required',
      'A write connector needs a successful dry run and an approval before it runs in production',
    );
  const { settings, secretValues } = await fullSettings(doc, def);
  const missing = missingSecrets(
    def.settingsFields,
    doc.pattern,
    new Set(Object.keys(doc.secretsSet)),
  );
  if (missing.length) throw badRequest(`Enter ${missing.map((f) => f.label).join(', ')} first`);

  const run = await ConnectorRunModel.create({
    institutionId: doc.institutionId,
    connectorId: doc._id,
    kind,
    environment: doc.environment,
    status: 'running',
    startedAt: new Date(),
    triggeredBy: actor ? new Types.ObjectId(actor.id) : null,
    triggeredByName: actor?.name ?? null,
  });
  if (doc.cancelRequested) {
    doc.cancelRequested = false;
    await doc.save();
  }
  const log: { at: Date; message: string }[] = [];
  const state = { ...(doc.state ?? {}) };
  let cancelled = false;
  const ctx: ConnectorContext = {
    institutionId: doc.institutionId.toString(),
    connectorId: doc._id.toString(),
    environment: doc.environment,
    pattern: doc.pattern,
    settings,
    mapping: { ...doc.mapping },
    scenario: doc.scenario ?? null,
    dryRun: kind === 'dry_run',
    state,
    log: (message) => log.push({ at: new Date(), message: redactSecrets(message, secretValues) }),
    checkCancelled: async () => {
      const fresh = await ConnectorModel.findById(doc._id).select('cancelRequested').lean();
      if (fresh?.cancelRequested) throw new ConnectorCancelled();
    },
    services: connectorServicesFor(doc.institutionId.toString(), actor ?? SYSTEM_ACTOR, doc),
  };

  let result: ConnectorResult;
  try {
    result =
      kind === 'test'
        ? await def.testConnection(ctx)
        : kind === 'dry_run'
          ? await def.dryRun(ctx)
          : await def.run(ctx);
  } catch (err) {
    cancelled = err instanceof ConnectorCancelled;
    const message = err instanceof Error ? err.message : String(err);
    const partial = err instanceof ConnectorCancelled ? err.partial : null;
    result = {
      ok: false,
      summary: message,
      counts: partial?.counts ?? { read: 0, written: 0, skipped: 0, failed: 0 },
      records: partial?.records ?? [],
      errors: [...(partial?.errors ?? []), { message }],
    };
  }
  result = redactDeep(result, secretValues);

  run.status = result.ok
    ? 'succeeded'
    : result.counts.written > 0 || result.counts.read > result.counts.failed
      ? 'partial'
      : 'failed';
  if (kind === 'test') run.status = result.ok ? 'succeeded' : 'failed';
  if (cancelled) run.status = 'cancelled';
  run.finishedAt = new Date();
  run.counts = result.counts;
  run.summary = result.summary;
  run.records = result.records.slice(0, 50);
  run.failures = result.errors.map((e) => ({ message: e.message, record: e.record ?? null }));
  run.log = log;
  await run.save();

  if (kind === 'test') {
    doc.lastTest = { at: run.finishedAt, ok: result.ok, summary: result.summary };
    if (result.ok && stepIndex(doc.setupStep) <= stepIndex('test')) doc.setupStep = 'mapping';
  } else {
    doc.state = state;
    doc.markModified('state');
    if (kind === 'run') {
      doc.lastRunId = run._id;
      doc.nextRunAt = computeNextRun(doc);
    }
    if (kind === 'dry_run' && result.ok && isWriteConnector(def)) {
      // The dry run that go-live rests on; approval is only valid for this configuration.
      doc.goLive = { ...doc.goLive, dryRunId: run._id, dryRunAt: run.finishedAt };
      doc.markModified('goLive');
    }
  }
  if (result.ok && doc.environment === 'sandbox' && !doc.sandboxTestedAt)
    doc.sandboxTestedAt = run.finishedAt;
  if (cancelled) doc.cancelRequested = false;
  await doc.save();

  await logAudit(actor ?? SYSTEM_ACTOR, {
    institutionId: doc.institutionId,
    action: cancelled ? 'connector_cancel' : 'connector_run',
    target: { type: 'connector', id: doc._id, label: doc.name },
    after: { kind, status: run.status, summary: run.summary, counts: run.counts },
  });
  if (kind === 'run') await alertIfFailing(doc);
  return run;
}

/**
 * Go-live approval for a write connector: needs a successful dry run of the current
 * configuration and, where the institution has more than one eligible approver, someone
 * other than the person who configured it (the four-eyes rule).
 */
export async function approveConnector(doc: ConnectorDoc, approver: Actor): Promise<ConnectorDoc> {
  const def = definitionOf(doc);
  if (!isWriteConnector(def)) throw badRequest('Only connectors that write need an approval');
  if (!isConfigured(doc)) throw badRequest('Finish the setup first');
  const dryRunId = doc.goLive.dryRunId;
  if (!dryRunId) throw new HttpError(409, 'dry_run_required', 'Run a successful dry run first');
  if (doc.goLive.live) return doc;
  const eligible = await countEligibleApprovers(doc.institutionId.toString());
  if (doc.configuredBy && doc.configuredBy.toString() === approver.id && eligible > 1)
    throw new HttpError(
      409,
      'four_eyes',
      'The person who configured a connector cannot approve it; ask another approver',
    );
  doc.goLive = {
    ...doc.goLive,
    approvedBy: new Types.ObjectId(approver.id),
    approvedByName: approver.name,
    approvedAt: new Date(),
    live: true,
  };
  doc.markModified('goLive');
  await doc.save();
  await logAudit(approver, {
    institutionId: doc.institutionId,
    action: 'connector_approve',
    target: { type: 'connector', id: doc._id, label: doc.name },
    after: {
      dryRunId: dryRunId.toString(),
      configuredBy: doc.configuredByName,
      soleApprover: eligible <= 1,
    },
  });
  return doc;
}

/** A connector that turned failing alerts the Client Admins and the assigned EDMO Admins once. */
async function alertIfFailing(doc: ConnectorDoc): Promise<void> {
  const runs = await recentRuns(doc, 3);
  const { status } = statusFrom(doc, runs);
  const wasFailing = doc.state.__alertedFailing === true;
  if (status === 'failing' && !wasFailing) {
    doc.state = { ...doc.state, __alertedFailing: true };
    doc.markModified('state');
    await doc.save();
    const input = {
      kind: 'connector_failing',
      title: `${doc.name} is failing`,
      body: runs[0]?.summary ?? 'The last runs failed.',
      href: `/w/${doc.institutionId.toString()}/connectors/${doc._id.toString()}`,
    };
    await notifyClientAdmins(doc.institutionId, input);
    await notifyAssignedAdmins(doc.institutionId, input);
  } else if (status !== 'failing' && wasFailing) {
    doc.state = { ...doc.state, __alertedFailing: false };
    doc.markModified('state');
    await doc.save();
  }
}

/** Runs every enabled, configured connector whose scheduled time has come. Called by the worker. */
export async function runDueConnectors(now = new Date()): Promise<number> {
  const due = await ConnectorModel.find({
    deleted: false,
    enabled: true,
    setupStep: 'done',
    nextRunAt: { $lte: now },
  });
  let count = 0;
  for (const doc of due) {
    try {
      await runConnector(doc, 'run', null);
      count++;
    } catch {
      doc.nextRunAt = computeNextRun(doc, now);
      await doc.save();
    }
  }
  return count;
}

export async function listRuns(doc: ConnectorDoc, limit = 50): Promise<ConnectorRunDoc[]> {
  return ConnectorRunModel.find({ connectorId: doc._id }).sort({ startedAt: -1 }).limit(limit);
}

export async function loadRun(doc: ConnectorDoc, runId: string): Promise<ConnectorRunDoc> {
  const run = await ConnectorRunModel.findOne({ _id: runId, connectorId: doc._id });
  if (!run) throw notFound('Run not found');
  return run;
}

/** "Invite someone to set this up": a delegate who may manage this connector and nothing else. */
export async function inviteConnectorDelegate(
  doc: ConnectorDoc,
  input: { email: string; name: string },
  inviter: PublicUser,
): Promise<{ delegateId: string; link: string }> {
  if (doc.assignedTo) throw conflict('Someone is already assigned to set this connector up');
  const { delegate, link } = await inviteDelegate(
    doc.institutionId.toString(),
    {
      email: input.email,
      name: input.name,
      grants: [
        {
          permission: 'connectors.manage',
          resourceType: 'connector',
          resourceId: doc._id.toString(),
        },
      ],
      expiresAt: null,
    },
    inviter,
  );
  doc.assignedTo = new Types.ObjectId(delegate.id);
  await doc.save();
  return { delegateId: delegate.id, link };
}
