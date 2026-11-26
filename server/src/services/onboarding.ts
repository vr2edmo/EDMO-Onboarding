import { Types } from 'mongoose';
import {
  ONBOARDING_STEPS,
  ONBOARDING_STEP_LABELS,
  REQUEST_OPEN_STATUSES,
  STUCK_AFTER_DAYS,
  canAccessInstitution,
  type AuditAction,
  type ChecklistConnector,
  type ChecklistStatus,
  type ChecklistStep,
  type GoLiveCheck,
  type OnboardingState,
  type OnboardingStepKey,
  type PortfolioRow,
  type UpdateChecklistStepInput,
} from '@tce/shared';
import { HttpError, badRequest } from '../lib/httpError.js';
import { AuditLog } from '../models/AuditLog.js';
import { ConnectorModel } from '../models/Connector.js';
import { ConnectorRunModel } from '../models/ConnectorRun.js';
import {
  Institution,
  stepFields,
  toInstitutionDto,
  type ChecklistStepFields,
  type InstitutionDoc,
} from '../models/Institution.js';
import { Job } from '../models/Job.js';
import { Product } from '../models/Product.js';
import { ProductRequestModel } from '../models/ProductRequest.js';
import { ProductUserModel } from '../models/ProductUser.js';
import { RecordModel } from '../models/Record.js';
import { Source } from '../models/Source.js';
import { Subscription } from '../models/Subscription.js';
import { User, toPublicUser } from '../models/User.js';
import { definitionById, isWriteConnector } from '../connectors/index.js';
import { logAudit, type Actor } from './audit.js';
import { isConfigured, statusFrom } from './connectors.js';
import { currentContracts } from './contracts.js';
import { progressByInstitution } from './metrics.js';
import {
  assignedAdminIds,
  notifyAssignedAdmins,
  notifyClientAdmins,
  notifyUsers,
} from './notifications.js';
import { usageSummary } from './usage.js';

const DAY_MS = 86_400_000;

const STEP_DESCRIPTIONS: Record<OnboardingStepKey, string> = {
  profile: 'Name, catalog year, term system, state and the main contacts.',
  contract: 'The products and volumes EDMO entered from the SOW, for you to check.',
  catalog: 'Extract courses, programs and transfer policies from the catalog and verify them.',
  connectors: 'The campus systems EDMO should read from or write to, each set up and tested.',
  productUsers: 'The registrar and processor accounts for products used standalone.',
  goLive: 'EDMO confirms sample transcripts process correctly, then marks the account live.',
};

const DEFAULT_OWNERS: Record<OnboardingStepKey, string> = {
  profile: 'Client Admin',
  contract: 'EDMO Admin',
  catalog: 'A delegate with catalog access',
  connectors: 'Client Admin or an IT delegate',
  productUsers: 'Client Admin',
  goLive: 'EDMO Admin',
};

const STEP_HREFS: Record<OnboardingStepKey, string | null> = {
  profile: null,
  contract: '/contract',
  catalog: '/sources',
  connectors: '/connectors',
  productUsers: '/team',
  goLive: null,
};

/** Steps a person may mark done by hand (the data cannot always tell). */
const MANUAL_STEPS: ReadonlySet<OnboardingStepKey> = new Set(['catalog', 'connectors']);

function latest(...dates: (Date | null | undefined)[]): Date | null {
  let out: Date | null = null;
  for (const d of dates) if (d && (!out || d > out)) out = d;
  return out;
}

async function latestAudit(
  institutionId: Types.ObjectId,
  actions: AuditAction[],
): Promise<Date | null> {
  const doc = await AuditLog.findOne({ institutionId, action: { $in: actions } })
    .sort({ createdAt: -1 })
    .select('createdAt');
  return doc?.createdAt ?? null;
}

interface StepComputation {
  status: ChecklistStatus;
  remaining: string[];
  lastActivityAt: Date | null;
  connectors?: ChecklistConnector[];
  productUsers?: ChecklistStep['productUsers'];
  /** False hides the step (it does not apply to this institution). */
  applies?: boolean;
}

type Computed = Partial<Record<OnboardingStepKey, StepComputation>>;

/** Everything the checklist derives from the institution's data, one query set per step. */
async function computeSteps(doc: InstitutionDoc): Promise<Computed> {
  const institutionId = doc._id;
  const out: Computed = {};

  // 1. Profile
  {
    const hasState = Boolean(doc.state);
    const hasContact = (doc.contacts ?? []).length > 0;
    const remaining: string[] = [];
    if (!hasState) remaining.push('Set the state');
    if (!hasContact) remaining.push('Add at least one main contact');
    out.profile = {
      status:
        remaining.length === 0 ? 'done' : hasState || hasContact ? 'in_progress' : 'not_started',
      remaining,
      lastActivityAt: await latestAudit(institutionId, [
        'institution_update',
        'institution_create',
      ]),
    };
  }

  // 2. Contract
  {
    const contracts = await currentContracts(institutionId);
    const lines = contracts.reduce((n, c) => n + c.lines.length, 0);
    out.contract = {
      status: lines > 0 ? 'done' : 'not_started',
      remaining: lines > 0 ? [] : ['EDMO enters the contract (SOW) and its product lines'],
      lastActivityAt: latest(...contracts.map((c) => c.updatedAt)),
    };
  }

  // 3. Catalog
  {
    const [sources, progress, runningJobs, lastRecord, lastSource, lastJob] = await Promise.all([
      Source.countDocuments({ institutionId }),
      progressByInstitution([institutionId]),
      Job.countDocuments({ institutionId, status: { $in: ['queued', 'running'] } }),
      RecordModel.findOne({ institutionId }).sort({ updatedAt: -1 }).select('updatedAt').lean(),
      Source.findOne({ institutionId }).sort({ createdAt: -1 }).select('createdAt').lean(),
      Job.findOne({ institutionId }).sort({ updatedAt: -1 }).select('updatedAt').lean(),
    ]);
    const p = progress.get(institutionId.toString()) ?? { recordCount: 0, verifiedCount: 0 };
    const remaining: string[] = [];
    let status: ChecklistStatus;
    if (sources === 0 && p.recordCount === 0) {
      status = 'not_started';
      remaining.push('Add the catalog (PDF or URL) and run extraction');
    } else if (p.recordCount === 0) {
      status = 'in_progress';
      remaining.push(runningJobs > 0 ? 'Extraction is running' : 'Run extraction on the catalog');
    } else if (p.verifiedCount < p.recordCount) {
      status = 'in_progress';
      remaining.push(
        `${(p.recordCount - p.verifiedCount).toLocaleString('en-US')} of ${p.recordCount.toLocaleString('en-US')} records still to verify`,
      );
      if (runningJobs > 0) remaining.push('Extraction is running');
    } else {
      status = 'done';
    }
    out.catalog = {
      status,
      remaining,
      lastActivityAt: latest(lastRecord?.updatedAt, lastSource?.createdAt, lastJob?.updatedAt),
    };
  }

  // 4. Connectors
  {
    const docs = await ConnectorModel.find({ institutionId, deleted: false }).sort({
      createdAt: 1,
    });
    const items: ChecklistConnector[] = [];
    let lastActivityAt: Date | null = latest(...docs.map((d) => d.updatedAt));
    const remaining: string[] = [];
    for (const c of docs) {
      const runs = await ConnectorRunModel.find({ connectorId: c._id })
        .sort({ startedAt: -1 })
        .limit(10);
      lastActivityAt = latest(lastActivityAt, ...runs.map((r) => r.startedAt));
      const def = definitionById(c.definitionId);
      const configured = isConfigured(c);
      const { status } = statusFrom(c, runs);
      const awaitingGoLive =
        configured &&
        def !== null &&
        isWriteConnector(def) &&
        c.environment === 'production' &&
        !c.goLive?.live;
      items.push({
        id: c._id.toString(),
        name: c.name,
        definitionName: def?.name ?? c.definitionId,
        simulated: def?.simulated ?? false,
        status,
        configured,
        awaitingGoLive,
      });
      if (!configured) remaining.push(`Finish setting up ${c.name}`);
      else if (awaitingGoLive) remaining.push(`${c.name} needs its dry run and approval`);
      else if (status === 'failing') remaining.push(`${c.name} is failing`);
    }
    let status: ChecklistStatus;
    if (docs.length === 0) {
      status = 'not_started';
      remaining.push(
        'Add the connectors this institution needs, or mark the step done if none are needed',
      );
    } else status = remaining.length === 0 ? 'done' : 'in_progress';
    out.connectors = { status, remaining, lastActivityAt, connectors: items };
  }

  // 5. Product users (standalone products only)
  {
    const subs = await Subscription.find({
      institutionId,
      deploymentMode: 'standalone',
      status: { $in: ['active', 'paused'] },
    });
    if (subs.length === 0) {
      out.productUsers = {
        status: 'not_started',
        remaining: [],
        lastActivityAt: null,
        applies: false,
      };
    } else {
      const products = await Product.find({ _id: { $in: subs.map((s) => s.productId) } });
      const nameById = new Map(products.map((p) => [p._id.toString(), p.name]));
      const items: NonNullable<ChecklistStep['productUsers']> = [];
      const remaining: string[] = [];
      for (const s of subs) {
        const active = await ProductUserModel.countDocuments({
          institutionId,
          productId: s.productId,
          status: 'active',
        });
        const productName = nameById.get(s.productId.toString()) ?? 'Product';
        items.push({ productId: s.productId.toString(), productName, activeUsers: active });
        if (active === 0) remaining.push(`Add at least one user for ${productName}`);
      }
      const last = await ProductUserModel.findOne({ institutionId })
        .sort({ updatedAt: -1 })
        .select('updatedAt')
        .lean();
      const any = items.some((i) => i.activeUsers > 0);
      out.productUsers = {
        status: remaining.length === 0 ? 'done' : any ? 'in_progress' : 'not_started',
        remaining,
        lastActivityAt: latest(last?.updatedAt, ...subs.map((s) => s.updatedAt)),
        productUsers: items,
      };
    }
  }

  return out;
}

function toGoLiveCheck(doc: InstitutionDoc): GoLiveCheck | null {
  const c = doc.onboarding?.goLiveCheck;
  if (!c) return null;
  return {
    at: new Date(c.at).toISOString(),
    by: { id: c.byId.toString(), name: c.byName },
    ok: c.ok,
    simulated: true,
    results: c.results.map((r) => ({ ...r })),
  };
}

/** The checklist as the home screen and the portfolio show it. */
export async function onboardingState(doc: InstitutionDoc): Promise<OnboardingState> {
  const computed = await computeSteps(doc);
  const live = doc.onboarding?.status === 'live';
  const check = toGoLiveCheck(doc);
  const steps: ChecklistStep[] = [];

  for (const key of ONBOARDING_STEPS) {
    const fields = stepFields(doc, key);
    let base: StepComputation;
    if (key === 'goLive') {
      // Computed after the others, below.
      base = {
        status: 'not_started',
        remaining: [],
        lastActivityAt: check ? new Date(check.at) : null,
      };
    } else {
      base = computed[key]!;
      if (base.applies === false) continue;
    }
    steps.push(buildStep(key, base, fields, live));
  }

  const others = steps.filter((s) => s.key !== 'goLive');
  const othersDone = others.every((s) => s.status === 'done');
  const goLive = steps.find((s) => s.key === 'goLive')!;
  if (live) {
    goLive.status = 'done';
    goLive.remaining = [];
    goLive.lastActivityAt = doc.onboarding.liveAt?.toISOString() ?? goLive.lastActivityAt;
  } else {
    const remaining: string[] = [];
    const notDone = others.filter((s) => s.status !== 'done');
    if (notDone.length) remaining.push(`Finish: ${notDone.map((s) => s.label).join(', ')}`);
    if (!check) remaining.push('Run the go-live check (EDMO)');
    else if (!check.ok) remaining.push('The last go-live check failed; fix it and run it again');
    if (remaining.length === 0) remaining.push('Mark the institution live (EDMO)');
    goLive.remaining = remaining;
    goLive.status = goLive.blockedReason ? 'blocked' : check ? 'in_progress' : 'not_started';
    goLive.stuck = false; // it waits on the others; they carry the stuck flag
  }

  const done = steps.filter((s) => s.status === 'done').length;
  return {
    institutionId: doc._id.toString(),
    status: live ? 'live' : 'onboarding',
    liveAt: doc.onboarding?.liveAt ? doc.onboarding.liveAt.toISOString() : null,
    liveBy:
      doc.onboarding?.liveBy && doc.onboarding.liveByName
        ? { id: doc.onboarding.liveBy.toString(), name: doc.onboarding.liveByName }
        : null,
    startedAt: doc.createdAt.toISOString(),
    steps,
    progress: { done, total: steps.length },
    stuck: steps.some((s) => s.stuck),
    goLiveCheck: check,
    canGoLive: !live && othersDone && check !== null && check.ok,
  };
}

function buildStep(
  key: OnboardingStepKey,
  base: StepComputation,
  fields: ChecklistStepFields,
  live: boolean,
): ChecklistStep {
  const manual = fields.completedAt !== null && MANUAL_STEPS.has(key);
  let status = base.status;
  let remaining = base.remaining;
  if (manual || live) {
    status = 'done';
    remaining = [];
  } else if (fields.blockedReason) status = 'blocked';
  const lastActivityAt = latest(base.lastActivityAt, manual ? fields.completedAt : null);
  return {
    key,
    label: ONBOARDING_STEP_LABELS[key],
    description: STEP_DESCRIPTIONS[key],
    status,
    owner:
      fields.ownerId && fields.ownerName
        ? { id: fields.ownerId.toString(), name: fields.ownerName }
        : null,
    defaultOwner: DEFAULT_OWNERS[key],
    dueDate: fields.dueDate,
    blockedReason: fields.blockedReason,
    remaining,
    href: STEP_HREFS[key],
    lastActivityAt: lastActivityAt ? lastActivityAt.toISOString() : null,
    stuck: false, // set by the caller, which knows the institution's start date
    completedManually:
      manual && fields.completedBy && fields.completedByName && fields.completedAt
        ? {
            by: { id: fields.completedBy.toString(), name: fields.completedByName },
            at: fields.completedAt.toISOString(),
          }
        : null,
    canCompleteManually: MANUAL_STEPS.has(key),
    ...(base.connectors ? { connectors: base.connectors } : {}),
    ...(base.productUsers ? { productUsers: base.productUsers } : {}),
  };
}

/** Idle days since the last activity on the step (or the institution's creation). */
export function idleDays(lastActivityAt: Date | null, startedAt: Date, now: Date): number {
  const since = lastActivityAt && lastActivityAt > startedAt ? lastActivityAt : startedAt;
  return Math.floor((now.getTime() - since.getTime()) / DAY_MS);
}

/** Marks the steps that have been idle too long. Done steps are never stuck. */
function withStuck(state: OnboardingState, startedAt: Date, now: Date): OnboardingState {
  for (const s of state.steps) {
    if (s.status === 'done' || s.key === 'goLive') continue;
    const last = s.lastActivityAt ? new Date(s.lastActivityAt) : null;
    s.stuck = idleDays(last, startedAt, now) >= STUCK_AFTER_DAYS;
  }
  state.stuck = state.steps.some((s) => s.stuck);
  return state;
}

export async function loadOnboarding(
  doc: InstitutionDoc,
  now = new Date(),
): Promise<OnboardingState> {
  return withStuck(await onboardingState(doc), doc.createdAt, now);
}

function stepOrThrow(key: string): OnboardingStepKey {
  if (!(ONBOARDING_STEPS as readonly string[]).includes(key)) {
    throw new HttpError(404, 'not_found', 'No such checklist step');
  }
  return key as OnboardingStepKey;
}

/** Someone who may own a step: a person with access to this institution. */
async function resolveOwner(
  institutionId: string,
  ownerId: string,
): Promise<{ id: Types.ObjectId; name: string }> {
  const user = await User.findById(ownerId);
  if (!user || user.status !== 'active') throw badRequest('That person is not an active user');
  if (!canAccessInstitution(toPublicUser(user), institutionId)) {
    throw badRequest('That person does not have access to this institution');
  }
  return { id: user._id, name: user.name };
}

/** Owner, due date, blocked reason or a manual completion on one step. Audited. */
export async function updateStep(
  doc: InstitutionDoc,
  rawKey: string,
  input: UpdateChecklistStepInput,
  actor: Actor,
): Promise<OnboardingState> {
  const key = stepOrThrow(rawKey);
  if (doc.onboarding.status === 'live') {
    throw new HttpError(409, 'already_live', 'The institution is live; the checklist is closed.');
  }
  const before = stepFields(doc, key);
  const next: ChecklistStepFields = { ...before };
  const changes: Record<string, unknown> = {};
  const previous: Record<string, unknown> = {};

  if (input.ownerId !== undefined) {
    if (input.ownerId === null) {
      next.ownerId = null;
      next.ownerName = null;
    } else {
      const owner = await resolveOwner(doc._id.toString(), input.ownerId);
      next.ownerId = owner.id;
      next.ownerName = owner.name;
    }
    if (String(before.ownerId ?? '') !== String(next.ownerId ?? '')) {
      previous.owner = before.ownerName;
      changes.owner = next.ownerName;
    }
  }
  if (input.dueDate !== undefined && input.dueDate !== before.dueDate) {
    next.dueDate = input.dueDate;
    previous.dueDate = before.dueDate;
    changes.dueDate = input.dueDate;
  }
  if (input.blockedReason !== undefined) {
    const reason = input.blockedReason ? input.blockedReason : null;
    if (reason !== before.blockedReason) {
      next.blockedReason = reason;
      previous.blockedReason = before.blockedReason;
      changes.blockedReason = reason;
    }
  }
  if (input.completed !== undefined) {
    if (input.completed && !MANUAL_STEPS.has(key)) {
      throw badRequest('This step is completed by doing the work, not by hand');
    }
    const wasCompleted = before.completedAt !== null;
    if (input.completed !== wasCompleted) {
      next.completedAt = input.completed ? new Date() : null;
      next.completedBy = input.completed ? new Types.ObjectId(actor.id) : null;
      next.completedByName = input.completed ? actor.name : null;
      previous.completed = wasCompleted;
      changes.completed = input.completed;
    }
  }

  if (Object.keys(changes).length > 0) {
    doc.onboarding.steps = { ...doc.onboarding.steps, [key]: next };
    doc.markModified('onboarding.steps');
    await doc.save();
    await logAudit(actor, {
      institutionId: doc._id,
      action: 'checklist_update',
      target: { type: 'institution', id: doc._id, label: ONBOARDING_STEP_LABELS[key] },
      before: previous,
      after: changes,
    });
    if (
      next.ownerId &&
      String(next.ownerId) !== String(before.ownerId ?? '') &&
      String(next.ownerId) !== actor.id
    ) {
      await notifyUsers(
        [next.ownerId],
        {
          institutionId: doc._id,
          kind: 'checklist_assigned',
          title: `You own "${ONBOARDING_STEP_LABELS[key]}" for ${doc.name}`,
          body: `${actor.name} assigned you this onboarding step${next.dueDate ? `, due ${next.dueDate}` : ''}.`,
          href: `/w/${doc._id.toString()}`,
        },
        { email: true },
      );
    }
  }
  return loadOnboarding(doc);
}

/**
 * The simulated end-to-end check: for every product that is on, "send" a few sample
 * transcripts and confirm the product would process them. Nothing leaves the console; the
 * result says so. Fails when no product is on.
 */
export async function runGoLiveCheck(doc: InstitutionDoc, actor: Actor): Promise<OnboardingState> {
  const subs = await Subscription.find({ institutionId: doc._id, status: 'active' });
  const products = await Product.find({ _id: { $in: subs.map((s) => s.productId) } });
  const results: GoLiveCheck['results'] = [];
  for (const sub of subs) {
    const product = products.find((p) => p._id.equals(sub.productId));
    if (!product) continue;
    const samples = 3;
    const mode =
      sub.deploymentMode === 'standalone'
        ? 'standalone'
        : `embedded in ${sub.crmName || 'the CRM'}`;
    results.push({
      productKey: product.key,
      productName: product.name,
      ok: true,
      samples,
      processed: samples,
      message: `${samples} of ${samples} sample ${product.billableUnit}s processed, ${mode} (simulated)`,
    });
  }
  const ok = results.length > 0 && results.every((r) => r.ok);
  if (results.length === 0) {
    results.push({
      productKey: '',
      productName: 'Products',
      ok: false,
      samples: 0,
      processed: 0,
      message: 'No product is turned on. Turn on at least one contracted product first.',
    });
  }
  doc.set('onboarding.goLiveCheck', {
    at: new Date(),
    byId: new Types.ObjectId(actor.id),
    byName: actor.name,
    ok,
    results,
  });
  doc.markModified('onboarding.goLiveCheck');
  await doc.save();
  await logAudit(actor, {
    institutionId: doc._id,
    action: 'go_live_check',
    target: { type: 'institution', id: doc._id, label: doc.name },
    after: { ok, simulated: true, results: results.map((r) => `${r.productName}: ${r.message}`) },
  });
  return loadOnboarding(doc);
}

/** Marks the institution live once every step is done and the check passed. */
export async function goLive(doc: InstitutionDoc, actor: Actor): Promise<OnboardingState> {
  const state = await loadOnboarding(doc);
  if (state.status === 'live') {
    throw new HttpError(409, 'already_live', 'The institution is already live.');
  }
  if (!state.canGoLive) {
    const open = state.steps.find((s) => s.key === 'goLive')?.remaining ?? [];
    throw new HttpError(409, 'checklist_incomplete', `Not ready to go live. ${open.join('. ')}.`);
  }
  doc.set('onboarding.status', 'live');
  doc.set('onboarding.liveAt', new Date());
  doc.set('onboarding.liveBy', new Types.ObjectId(actor.id));
  doc.set('onboarding.liveByName', actor.name);
  await doc.save();
  await logAudit(actor, {
    institutionId: doc._id,
    action: 'go_live',
    target: { type: 'institution', id: doc._id, label: doc.name },
    before: { status: 'onboarding' },
    after: { status: 'live', liveAt: doc.onboarding.liveAt },
  });
  const input = {
    kind: 'go_live',
    title: `${doc.name} is live`,
    body: `${actor.name} marked the account live. Your home screen now shows products, usage and requests.`,
    href: `/w/${doc._id.toString()}`,
  };
  await notifyClientAdmins(doc._id, input, { email: true });
  await notifyAssignedAdmins(doc._id, input);
  return loadOnboarding(doc);
}

/** Every institution the user may see, with the figures the portfolio screen shows. */
export async function portfolioRows(
  docs: InstitutionDoc[],
  now = new Date(),
): Promise<PortfolioRow[]> {
  const ids = docs.map((d) => d._id);
  const [progress, adminCounts] = await Promise.all([
    progressByInstitution(ids),
    User.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { institutionId: { $in: ids }, role: 'client_admin', status: 'active' } },
      { $group: { _id: '$institutionId', count: { $sum: 1 } } },
    ]),
  ]);
  const adminById = new Map(adminCounts.map((c) => [c._id.toString(), c.count]));
  const rows: PortfolioRow[] = [];
  for (const doc of docs) {
    const id = doc._id.toString();
    const [state, usage, openRequests] = await Promise.all([
      loadOnboarding(doc, now),
      usageSummary(id, now),
      ProductRequestModel.countDocuments({
        institutionId: doc._id,
        status: { $in: [...REQUEST_OPEN_STATUSES] },
      }),
    ]);
    const connectors = state.steps.find((s) => s.key === 'connectors')?.connectors ?? [];
    let top: PortfolioRow['usage'] = null;
    let alerts = 0;
    for (const p of usage.products) {
      alerts += p.alerts.length;
      if (p.percent !== null && (!top || p.percent > top.percent)) {
        top = { productName: p.product.name, percent: p.percent };
      }
    }
    const stuckSteps = state.steps
      .filter((s) => s.stuck)
      .map((s) => ({
        key: s.key,
        label: s.label,
        idleDays: idleDays(
          s.lastActivityAt ? new Date(s.lastActivityAt) : null,
          doc.createdAt,
          now,
        ),
      }));
    const lastActivity = latest(
      ...state.steps.map((s) => (s.lastActivityAt ? new Date(s.lastActivityAt) : null)),
    );
    rows.push({
      ...toInstitutionDto(doc),
      adminCount: adminById.get(id) ?? 0,
      recordCount: progress.get(id)?.recordCount ?? 0,
      verifiedCount: progress.get(id)?.verifiedCount ?? 0,
      progress: state.progress,
      stuckSteps,
      usage: top,
      alerts,
      openRequests,
      connectors: {
        total: connectors.length,
        healthy: connectors.filter((c) => c.status === 'healthy').length,
        failing: connectors.filter((c) => c.status === 'failing' || c.status === 'degraded').length,
        notConfigured: connectors.filter((c) => !c.configured).length,
      },
      lastActivityAt: lastActivity ? lastActivity.toISOString() : null,
    });
  }
  return rows;
}

const STUCK_REMINDER_DAYS = 7;

/**
 * The worker's daily pass: tells the assigned EDMO Admins about steps that went stuck, once,
 * and again after a week if nothing moved. Returns how many reminders went out.
 */
export async function notifyStuckSteps(now = new Date()): Promise<number> {
  const docs = await Institution.find({ 'onboarding.status': { $ne: 'live' } });
  let sent = 0;
  for (const doc of docs) {
    const state = await loadOnboarding(doc, now);
    const admins = await assignedAdminIds(doc._id);
    let changed = false;
    for (const step of state.steps) {
      if (!step.stuck) continue;
      const fields = stepFields(doc, step.key);
      if (
        fields.stuckNotifiedAt &&
        now.getTime() - fields.stuckNotifiedAt.getTime() < STUCK_REMINDER_DAYS * DAY_MS
      ) {
        continue;
      }
      const days = idleDays(
        step.lastActivityAt ? new Date(step.lastActivityAt) : null,
        doc.createdAt,
        now,
      );
      if (admins.length > 0) {
        await notifyUsers(
          admins,
          {
            institutionId: doc._id,
            kind: 'checklist_stuck',
            title: `${doc.name}: "${step.label}" has been idle for ${days} days`,
            body: step.owner
              ? `${step.owner.name} owns it. ${step.remaining.join('. ')}.`
              : `Nobody owns it yet. ${step.remaining.join('. ')}.`,
            href: `/w/${doc._id.toString()}`,
          },
          { email: true },
        );
        sent += 1;
      }
      doc.onboarding.steps = {
        ...doc.onboarding.steps,
        [step.key]: { ...fields, stuckNotifiedAt: now },
      };
      changed = true;
    }
    if (changed) {
      doc.markModified('onboarding.steps');
      await doc.save();
    }
  }
  return sent;
}
