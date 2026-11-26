import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { Institution } from '../models/Institution.js';
import { UsageAlert } from '../models/UsageAlert.js';
import { UsageEvent } from '../models/UsageEvent.js';
import { User } from '../models/User.js';
import { login, makeUser } from '../test/helpers.js';
import { DEMO_INSTITUTIONS, generateDemoData } from './demoData.js';

const app = createApp();
const PASSWORD = 'Demo-pass-2026';

beforeEach(async () => {
  await makeUser('super@example.com', 'super_admin');
  await makeUser('csm@example.com', 'admin');
});

async function run() {
  const superAdmin = (await User.findOne({ email: 'super@example.com' }))!;
  const csm = (await User.findOne({ email: 'csm@example.com' }))!;
  return generateDemoData({ actor: superAdmin, assignTo: csm, clientAdminPassword: PASSWORD });
}

describe('demo data generator', () => {
  it('creates three institutions: one within volume, one past 80%, one in overage with the right cost', async () => {
    const result = await run();
    expect(result.institutions).toHaveLength(3);
    const byName = Object.fromEntries(result.institutions.map((i) => [i.name, i]));

    const usageFor = async (name: string) => {
      const inst = byName[name]!;
      const cookie = await login(app, inst.clientAdminEmail, PASSWORD);
      const res = await request(app)
        .get(`/api/institutions/${inst.id}/usage`)
        .set('Cookie', cookie);
      expect(res.status).toBe(200);
      return res.body.summary.products as {
        product: { key: string };
        percent: number;
        used: number;
        overage: number;
        overageCost: number;
        monthly: { quantity: number }[];
        alerts: { threshold: number }[];
        contractLine: { contractedVolume: number; overageRate: number };
      }[];
    };

    const riverbend = (await usageFor(DEMO_INSTITUTIONS[0]!.name)).find(
      (p) => p.product.key === 'tce',
    )!;
    expect(riverbend.percent).toBeGreaterThan(40);
    expect(riverbend.percent).toBeLessThan(80);
    expect(riverbend.alerts).toEqual([]);

    const lakeshore = (await usageFor(DEMO_INSTITUTIONS[1]!.name)).find(
      (p) => p.product.key === 'tce',
    )!;
    expect(lakeshore.percent).toBeGreaterThanOrEqual(80);
    expect(lakeshore.percent).toBeLessThan(100);
    expect(lakeshore.overage).toBe(0);
    expect(lakeshore.alerts.map((a) => a.threshold)).toEqual([80]);

    const metro = (await usageFor(DEMO_INSTITUTIONS[2]!.name)).find(
      (p) => p.product.key === 'tce',
    )!;
    expect(metro.percent).toBeGreaterThan(100);
    expect(metro.overage).toBe(metro.used - metro.contractLine.contractedVolume);
    expect(metro.overageCost).toBe(Math.round(metro.overage * 4.25 * 100) / 100);
    expect(metro.alerts.map((a) => a.threshold)).toEqual([80, 100]);
    // The monthly series adds up to the total, and shows a seasonal shape (not flat).
    const monthlySum = metro.monthly.reduce((n, m) => n + m.quantity, 0);
    expect(monthlySum).toBe(metro.used);
    const quantities = metro.monthly.map((m) => m.quantity);
    expect(Math.max(...quantities) / Math.min(...quantities)).toBeGreaterThan(1.5);

    // The EDMO Admin was assigned all three.
    const csm = await User.findOne({ email: 'csm@example.com' });
    expect(csm?.assignedInstitutionIds).toHaveLength(3);
  });

  it('is re-runnable and keeps demo data apart from real institutions', async () => {
    await Institution.create({
      name: 'Real University',
      catalogYear: '2026-2027',
      termSystem: 'semester',
      state: 'TX',
    });
    await run();
    const eventsAfterFirst = await UsageEvent.countDocuments();
    const alertsAfterFirst = await UsageAlert.countDocuments();
    await run();
    expect(await Institution.countDocuments({ demo: true })).toBe(3);
    expect(await Institution.countDocuments({ demo: false })).toBe(1);
    expect(await UsageEvent.countDocuments()).toBe(eventsAfterFirst);
    expect(await UsageAlert.countDocuments()).toBe(alertsAfterFirst);
    expect(await User.countDocuments({ role: 'client_admin' })).toBe(3);
  });
});
