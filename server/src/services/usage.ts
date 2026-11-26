import { Types } from 'mongoose';
import type {
  BillingEstimate,
  ProductUsage,
  UsageEventInput,
  UsageIngestResult,
  UsageMonth,
  UsagePoint,
  UsageSummary,
} from '@tce/shared';
import type { ContractLineFields } from '../models/Contract.js';
import type { ProductDoc } from '../models/Product.js';
import { Subscription } from '../models/Subscription.js';
import { UsageAlert } from '../models/UsageAlert.js';
import { UsageDaily } from '../models/UsageDaily.js';
import { UsageEvent, dayOf } from '../models/UsageEvent.js';
import { coveringLine, currentContracts } from './contracts.js';
import { listProducts } from './productCatalog.js';
import { checkUsageAlerts } from './usageAlerts.js';

const DAY_MS = 86_400_000;
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Records a product's usage events. Each event is inserted once (the unique index on the
 * idempotency key rejects a retry, which is counted as a duplicate, not an error), daily
 * totals are incremented for the events that were new, and the alert thresholds are checked
 * for every institution touched.
 */
export async function ingestUsage(
  product: ProductDoc,
  events: UsageEventInput[],
): Promise<UsageIngestResult> {
  const result: UsageIngestResult = { accepted: 0, duplicates: 0, rejected: [] };
  const institutionIds = [...new Set(events.map((e) => e.institutionId))];
  const subs = await Subscription.find({
    productId: product._id,
    institutionId: { $in: institutionIds.map((id) => new Types.ObjectId(id)) },
  });
  const subscribed = new Set(
    subs.filter((s) => s.status !== 'not_contracted').map((s) => s.institutionId.toString()),
  );

  const increments = new Map<
    string,
    { institutionId: string; day: Date; unit: string; quantity: number; events: number }
  >();
  const now = new Date();
  for (const e of events) {
    if (!subscribed.has(e.institutionId)) {
      result.rejected.push({
        idempotencyKey: e.idempotencyKey,
        reason: 'The institution has no subscription to this product',
      });
      continue;
    }
    const occurredAt = new Date(e.occurredAt);
    const day = dayOf(occurredAt);
    const unit = e.unit ?? product.billableUnit;
    try {
      await UsageEvent.create({
        productId: product._id,
        institutionId: new Types.ObjectId(e.institutionId),
        idempotencyKey: e.idempotencyKey,
        unit,
        quantity: e.quantity,
        occurredAt,
        day,
        reference: e.reference ?? null,
        receivedAt: now,
      });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        result.duplicates++;
        continue;
      }
      throw err;
    }
    result.accepted++;
    const key = `${e.institutionId}:${day.toISOString()}`;
    const inc = increments.get(key) ?? {
      institutionId: e.institutionId,
      day,
      unit,
      quantity: 0,
      events: 0,
    };
    inc.quantity += e.quantity;
    inc.events += 1;
    increments.set(key, inc);
  }

  if (increments.size > 0) {
    await UsageDaily.bulkWrite(
      [...increments.values()].map((inc) => ({
        updateOne: {
          filter: {
            institutionId: new Types.ObjectId(inc.institutionId),
            productId: product._id,
            day: inc.day,
          },
          update: {
            $inc: { quantity: inc.quantity, events: inc.events },
            $setOnInsert: { unit: inc.unit },
          },
          upsert: true,
        },
      })),
    );
    const touched = new Set([...increments.values()].map((i) => i.institutionId));
    for (const institutionId of touched) await checkUsageAlerts(institutionId, product);
  }
  return result;
}

/** Daily totals for one product in a window, oldest first. */
export async function dailyUsage(
  institutionId: Types.ObjectId | string,
  productId: Types.ObjectId,
  from: Date,
  to: Date,
): Promise<UsagePoint[]> {
  const docs = await UsageDaily.find({
    institutionId: new Types.ObjectId(institutionId),
    productId,
    day: { $gte: from, $lte: to },
  }).sort({ day: 1 });
  return docs.map((d) => ({ day: dayKey(d.day), quantity: d.quantity }));
}

export function sumUsage(points: UsagePoint[]): number {
  return points.reduce((n, p) => n + p.quantity, 0);
}

function monthly(points: UsagePoint[]): UsageMonth[] {
  const byMonth = new Map<string, number>();
  for (const p of points) {
    const m = p.day.slice(0, 7);
    byMonth.set(m, (byMonth.get(m) ?? 0) + p.quantity);
  }
  return [...byMonth.entries()].map(([month, quantity]) => ({ month, quantity }));
}

/** The term a line covers, clipped to today for the "used so far" window. */
export function lineWindow(line: ContractLineFields, today = new Date()): { from: Date; to: Date } {
  return { from: line.startDate, to: today < line.endDate ? dayOf(today) : line.endDate };
}

export interface LineUsage {
  used: number;
  remaining: number;
  percent: number;
  overage: number;
  overageCost: number;
}

export function usageAgainstLine(used: number, line: ContractLineFields): LineUsage {
  const overage = Math.max(0, used - line.contractedVolume);
  return {
    used,
    remaining: Math.max(0, line.contractedVolume - used),
    percent:
      line.contractedVolume > 0 ? (used / line.contractedVolume) * 100 : used > 0 ? Infinity : 0,
    overage,
    overageCost: Math.round(overage * line.overageRate * 100) / 100,
  };
}

/** The Usage screen: every product the institution has, against its contract line. */
export async function usageSummary(
  institutionId: string,
  today = new Date(),
): Promise<UsageSummary> {
  const [products, subs, contracts] = await Promise.all([
    listProducts({ activeOnly: false }),
    Subscription.find({ institutionId }),
    currentContracts(institutionId),
  ]);
  const subByProduct = new Map(subs.map((s) => [s.productId.toString(), s]));
  const alerts = await UsageAlert.find({ institutionId: new Types.ObjectId(institutionId) });
  const out: ProductUsage[] = [];
  const todayDay = dayOf(today);

  for (const product of products) {
    const sub = subByProduct.get(product._id.toString());
    const covering = coveringLine(contracts, product._id, today);
    if (!sub && !covering) continue;
    const line = covering?.line ?? null;
    const window = line
      ? lineWindow(line, today)
      : { from: new Date(todayDay.getTime() - 365 * DAY_MS), to: todayDay };
    const daily = await dailyUsage(institutionId, product._id, window.from, window.to);
    const used = sumUsage(daily);
    const trailingFrom = new Date(todayDay.getTime() - 29 * DAY_MS);
    const trailing30 = sumUsage(daily.filter((p) => p.day >= dayKey(trailingFrom)));
    const trailing30Daily = trailing30 / 30;

    let against: LineUsage | null = null;
    let projectedRunOutDate: string | null = null;
    let runOutState: ProductUsage['runOutState'] = 'none';
    if (line) {
      against = usageAgainstLine(used, line);
      if (against.remaining === 0) runOutState = 'exceeded';
      else if (trailing30Daily > 0) {
        const days = against.remaining / trailing30Daily;
        const date = new Date(todayDay.getTime() + Math.ceil(days) * DAY_MS);
        projectedRunOutDate = dayKey(date);
        runOutState = date <= line.endDate ? 'projected' : 'ok';
      } else runOutState = 'ok';
    }

    out.push({
      product: {
        id: product._id.toString(),
        key: product.key,
        name: product.name,
        billableUnit: product.billableUnit,
      },
      subscriptionStatus: sub?.status ?? 'not_contracted',
      contractLine: line
        ? {
            id: line._id.toString(),
            contractedVolume: line.contractedVolume,
            ratePerUnit: line.ratePerUnit,
            overageRate: line.overageRate,
            startDate: dayKey(line.startDate),
            endDate: dayKey(line.endDate),
          }
        : null,
      used,
      remaining: against?.remaining ?? 0,
      percent: against
        ? Number.isFinite(against.percent)
          ? Math.round(against.percent * 10) / 10
          : null
        : null,
      overage: against?.overage ?? 0,
      overageCost: against?.overageCost ?? 0,
      trailing30Daily: Math.round(trailing30Daily * 100) / 100,
      projectedRunOutDate,
      runOutState,
      daily,
      monthly: monthly(daily),
      alerts: alerts
        .filter(
          (a) => a.productId.equals(product._id) && (!line || a.contractLineId.equals(line._id)),
        )
        .map((a) => ({ threshold: a.threshold, firedAt: a.firedAt.toISOString() })),
    });
  }
  return { institutionId, products: out, asOf: today.toISOString() };
}

/** Current-period charges: used units at the rate, plus overage at the overage rate. */
export async function billingEstimate(
  institutionId: string,
  today = new Date(),
): Promise<BillingEstimate> {
  const contracts = await currentContracts(institutionId);
  const products = await listProducts({ activeOnly: false });
  const lines: BillingEstimate['lines'] = [];
  for (const product of products) {
    const covering = coveringLine(contracts, product._id, today);
    if (!covering) continue;
    const { line } = covering;
    const window = lineWindow(line, today);
    const used = sumUsage(await dailyUsage(institutionId, product._id, window.from, window.to));
    const against = usageAgainstLine(used, line);
    const amount =
      Math.round(
        (Math.min(used, line.contractedVolume) * line.ratePerUnit +
          against.overage * line.overageRate) *
          100,
      ) / 100;
    lines.push({
      product: {
        id: product._id.toString(),
        key: product.key,
        name: product.name,
        billableUnit: product.billableUnit,
      },
      periodStart: dayKey(line.startDate),
      periodEnd: dayKey(line.endDate),
      used,
      contractedVolume: line.contractedVolume,
      ratePerUnit: line.ratePerUnit,
      overage: against.overage,
      overageRate: line.overageRate,
      amount,
    });
  }
  return {
    lines,
    total: Math.round(lines.reduce((n, l) => n + l.amount, 0) * 100) / 100,
    asOf: today.toISOString(),
  };
}
