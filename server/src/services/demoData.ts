import type { Types } from 'mongoose';
import type { UsageEventInput } from '@tce/shared';
import { env } from '../config/env.js';
import { hashPassword } from '../auth/password.js';
import { AuditLog } from '../models/AuditLog.js';
import { ConnectorModel } from '../models/Connector.js';
import { ConnectorRunModel } from '../models/ConnectorRun.js';
import { Contract } from '../models/Contract.js';
import { Institution, type InstitutionDoc } from '../models/Institution.js';
import { Invoice } from '../models/Invoice.js';
import { Job } from '../models/Job.js';
import { Notification } from '../models/Notification.js';
import { Invite } from '../models/Invite.js';
import { Page } from '../models/Page.js';
import { ProductRequestModel } from '../models/ProductRequest.js';
import { ProductUserModel } from '../models/ProductUser.js';
import { RecordModel } from '../models/Record.js';
import { Source } from '../models/Source.js';
import { Subscription } from '../models/Subscription.js';
import { UsageAlert } from '../models/UsageAlert.js';
import { UsageDaily } from '../models/UsageDaily.js';
import { UsageEvent, dayOf } from '../models/UsageEvent.js';
import { User, toPublicUser, type UserDoc } from '../models/User.js';
import { WebhookDelivery } from '../models/WebhookDelivery.js';
import { logger } from '../lib/logger.js';
import { createContract } from './contracts.js';
import { createInvoice } from './invoices.js';
import { ensureDefaultProducts } from './productCatalog.js';
import { ingestUsage } from './usage.js';

/**
 * Three demo institutions of different sizes with twelve months of usage shaped around
 * application deadlines: one comfortably within its volume, one just past the 80% alert,
 * one in overage. Everything they own is tagged through `institution.demo = true` and
 * removed before the data is created again, so the generator is re-runnable and the demo
 * data never mixes with real institutions.
 */

interface DemoLine {
  volume: number;
  rate: number;
  overageRate?: number;
  /** Share of the volume used by today: 0.83 → just past the 80% alert; 1.1 → overage. */
  target: number;
  subFeatures?: string[];
}

export interface DemoInstitutionSpec {
  slug: string;
  name: string;
  state: string;
  termSystem: 'semester' | 'quarter' | 'other';
  catalogYear: string;
  lines: Record<string, DemoLine>;
  invoices: { monthsAgo: number; status: 'issued' | 'paid' | 'overdue'; amount: number }[];
}

export const DEMO_INSTITUTIONS: DemoInstitutionSpec[] = [
  {
    slug: 'riverbend',
    name: 'Demo · Riverbend Community College',
    state: 'OR',
    termSystem: 'quarter',
    catalogYear: '2026-2027',
    lines: { tce: { volume: 1200, rate: 4.5, target: 0.56 } },
    invoices: [{ monthsAgo: 6, status: 'paid', amount: 2700 }],
  },
  {
    slug: 'lakeshore',
    name: 'Demo · Lakeshore State University',
    state: 'MI',
    termSystem: 'semester',
    catalogYear: '2026-2027',
    lines: {
      tce: { volume: 8000, rate: 4, target: 0.83, subFeatures: ['program_recommendations'] },
      gpa: { volume: 8000, rate: 1.1, target: 0.61 },
    },
    invoices: [
      { monthsAgo: 9, status: 'paid', amount: 12750 },
      { monthsAgo: 3, status: 'paid', amount: 14200 },
    ],
  },
  {
    slug: 'metro',
    name: 'Demo · Metro Polytechnic',
    state: 'TX',
    termSystem: 'semester',
    catalogYear: '2026-2027',
    lines: {
      tce: {
        volume: 20000,
        rate: 3.5,
        overageRate: 4.25,
        target: 1.12,
        subFeatures: ['program_recommendations', 'articulation_sync'],
      },
      gpa: { volume: 20000, rate: 1, target: 0.91 },
      id_verification: { volume: 5000, rate: 2, target: 0.68 },
    },
    invoices: [
      { monthsAgo: 9, status: 'paid', amount: 31000 },
      { monthsAgo: 6, status: 'paid', amount: 28500 },
      { monthsAgo: 3, status: 'issued', amount: 33750 },
      { monthsAgo: 1, status: 'overdue', amount: 9800 },
    ],
  },
];

/** Relative demand per month of the year: peaks around application deadlines. */
const SEASON = [1.6, 1.2, 1.0, 0.9, 1.3, 0.7, 0.6, 1.5, 1.1, 0.9, 1.0, 1.1];

/** A small deterministic PRNG so every run produces the same shape. */
function prng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10_000) / 10_000;
  };
}

const DAY_MS = 86_400_000;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** The demo term: twelve months ending with the current month, so "today" is near its end. */
export function demoTerm(today = new Date()): { startDate: string; endDate: string } {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const start = new Date(Date.UTC(y, m - 11, 1));
  const end = new Date(Date.UTC(y, m + 1, 0));
  return { startDate: day(start), endDate: day(end) };
}

/** Daily quantities from the term start to yesterday that add up to `total`. */
export function shapeUsage(
  total: number,
  startDate: string,
  today: Date,
  seed: number,
): { day: string; quantity: number }[] {
  const rand = prng(seed);
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const last = new Date(dayOf(today).getTime() - DAY_MS);
  const weights: { day: Date; w: number }[] = [];
  for (let t = start.getTime(); t <= last.getTime(); t += DAY_MS) {
    const d = new Date(t);
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6 ? 0.25 : 1;
    weights.push({ day: d, w: SEASON[d.getUTCMonth()]! * weekend * (0.7 + rand() * 0.6) });
  }
  const sum = weights.reduce((n, x) => n + x.w, 0);
  let assigned = 0;
  const out = weights.map((x, i) => {
    const q = i === weights.length - 1 ? total - assigned : Math.round((x.w / sum) * total);
    assigned += q;
    return { day: day(x.day), quantity: Math.max(0, q) };
  });
  return out.filter((p) => p.quantity > 0);
}

export async function removeDemoData(): Promise<number> {
  const institutions = await Institution.find({ demo: true });
  return removeInstitutions(institutions.map((i) => i._id));
}

/**
 * Removes institutions and everything they own: accounts, contracts, usage, invoices,
 * requests, connectors and their runs, catalog sources and records, audit entries. Only the
 * demo scripts call this; the console itself never hard-deletes an institution.
 */
export async function removeInstitutions(ids: Types.ObjectId[]): Promise<number> {
  if (ids.length === 0) return 0;
  const byInstitution = { institutionId: { $in: ids } };
  const connectorIds = (await ConnectorModel.find(byInstitution).select('_id')).map((c) => c._id);
  await Promise.all([
    ConnectorRunModel.deleteMany({ connectorId: { $in: connectorIds } }),
    ConnectorModel.deleteMany(byInstitution),
    ProductUserModel.deleteMany(byInstitution),
    Invite.deleteMany(byInstitution),
    User.deleteMany(byInstitution),
    User.updateMany(
      { assignedInstitutionIds: { $in: ids } },
      { $pull: { assignedInstitutionIds: { $in: ids } } },
    ),
    Contract.deleteMany(byInstitution),
    Subscription.deleteMany(byInstitution),
    UsageEvent.deleteMany(byInstitution),
    UsageDaily.deleteMany(byInstitution),
    UsageAlert.deleteMany(byInstitution),
    Invoice.deleteMany(byInstitution),
    ProductRequestModel.deleteMany(byInstitution),
    Notification.deleteMany(byInstitution),
    AuditLog.deleteMany(byInstitution),
    WebhookDelivery.deleteMany(byInstitution),
    Source.deleteMany(byInstitution),
    Page.deleteMany(byInstitution),
    RecordModel.deleteMany(byInstitution),
    Job.deleteMany(byInstitution),
  ]);
  await Institution.deleteMany({ _id: { $in: ids } });
  return ids.length;
}

export interface DemoResult {
  institutions: { id: string; name: string; clientAdminEmail: string }[];
}

/**
 * Removes the previous demo data and creates it afresh. `actor` is the EDMO account the
 * contracts and invoices are entered by; `assignTo` (an EDMO Admin) gets every demo
 * institution assigned.
 */
export async function generateDemoData(options: {
  actor: UserDoc;
  assignTo?: UserDoc | null;
  clientAdminPassword: string;
  today?: Date;
  log?: (message: string) => void;
}): Promise<DemoResult> {
  const today = options.today ?? new Date();
  const log = options.log ?? (() => {});
  const removed = await removeDemoData();
  if (removed) log(`Removed ${removed} previous demo institution(s)`);
  const products = await ensureDefaultProducts();
  const productByKey = new Map(products.map((p) => [p.key, p]));
  const actor = toPublicUser(options.actor);
  const term = demoTerm(today);
  const passwordHash = await hashPassword(options.clientAdminPassword);
  const result: DemoResult = { institutions: [] };

  for (const [index, spec] of DEMO_INSTITUTIONS.entries()) {
    const institution: InstitutionDoc = await Institution.create({
      name: spec.name,
      catalogYear: spec.catalogYear,
      termSystem: spec.termSystem,
      state: spec.state,
      demo: true,
      createdBy: options.actor._id,
    });
    const email = `demo-${spec.slug}@example.edu`;
    await User.create({
      email,
      name: `${spec.name.replace('Demo · ', '')} Registrar`,
      passwordHash,
      role: 'client_admin',
      status: 'active',
      institutionId: institution._id,
    });
    if (options.assignTo) {
      await User.updateOne(
        { _id: options.assignTo._id },
        { $addToSet: { assignedInstitutionIds: institution._id } },
      );
    }

    await createContract(
      institution._id.toString(),
      {
        sowReference: `SOW-DEMO-${spec.slug.toUpperCase()}`,
        startDate: term.startDate,
        endDate: term.endDate,
        notes: 'Demo contract created by npm run seed:demo.',
        amendmentNote: null,
        lines: Object.entries(spec.lines).map(([key, l]) => {
          const product = productByKey.get(key);
          if (!product) throw new Error(`Demo data: product ${key} missing`);
          return {
            productId: product._id.toString(),
            contractedVolume: l.volume,
            ratePerUnit: l.rate,
            overageRate: l.overageRate ?? null,
            startDate: null,
            endDate: null,
            subFeatures: l.subFeatures ?? [],
            notes: null,
          };
        }),
      },
      actor,
    );

    for (const [key, l] of Object.entries(spec.lines)) {
      const product = productByKey.get(key)!;
      const total = Math.round(l.volume * l.target);
      const shape = shapeUsage(total, term.startDate, today, index * 100 + key.length * 7 + 11);
      const events: UsageEventInput[] = shape.map((p) => ({
        idempotencyKey: `demo:${spec.slug}:${key}:${p.day}`,
        institutionId: institution._id.toString(),
        quantity: p.quantity,
        occurredAt: `${p.day}T15:00:00.000Z`,
        reference: `demo-${p.day}`,
      }));
      let accepted = 0;
      for (let i = 0; i < events.length; i += 500) {
        accepted += (await ingestUsage(product, events.slice(i, i + 500))).accepted;
      }
      log(
        `${spec.name}: ${product.name} ${total.toLocaleString('en-US')} ${product.billableUnit}s over ${accepted} days`,
      );
    }

    for (const [i, inv] of spec.invoices.entries()) {
      const y = today.getUTCFullYear();
      const m = today.getUTCMonth() - inv.monthsAgo;
      const periodStart = new Date(Date.UTC(y, m - 2, 1));
      const periodEnd = new Date(Date.UTC(y, m + 1, 0));
      await createInvoice(
        institution._id.toString(),
        {
          number: `INV-${spec.slug.toUpperCase()}-${String(i + 1).padStart(3, '0')}`,
          periodStart: day(periodStart),
          periodEnd: day(periodEnd),
          amount: inv.amount,
          status: inv.status,
          notes: 'Demo invoice.',
        },
        null,
        actor,
      );
    }
    result.institutions.push({
      id: institution._id.toString(),
      name: spec.name,
      clientAdminEmail: email,
    });
  }
  logger.info({ institutions: result.institutions.length }, 'Demo data generated');
  return result;
}

export const DEMO_SEED_ENV = {
  staffEmail: env.SEED_STAFF_EMAIL,
  superAdminEmail: env.SEED_SUPER_ADMIN_EMAIL,
};
