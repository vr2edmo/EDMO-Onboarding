import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { Notification } from '../models/Notification.js';
import { UsageAlert } from '../models/UsageAlert.js';
import { UsageEvent } from '../models/UsageEvent.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import { startMailCatcher } from '../test/mail.js';
import { enterContract, seedProducts, TERM } from '../test/phase1.js';
import type { ProductDoc } from '../models/Product.js';

const app = createApp();
const year = new Date().getUTCFullYear();
let catcher: Awaited<ReturnType<typeof startMailCatcher>>;
let alphaId: string;
let betaId: string;
let superCookie: string;
let alphaCookie: string;
let betaCookie: string;
let products: Map<string, ProductDoc>;
let tceKey: string;
let contractId: string;

beforeAll(async () => {
  catcher = await startMailCatcher();
});
afterAll(async () => {
  await catcher.close();
});

beforeEach(async () => {
  catcher.mails.length = 0;
  const alpha = await makeInstitution('Alpha University');
  const beta = await makeInstitution('Beta College');
  alphaId = alpha._id.toString();
  betaId = beta._id.toString();
  await makeUser('super@example.com', 'super_admin');
  await makeUser('csm@example.com', 'admin', null, { assignedInstitutionIds: [alpha._id] });
  await makeUser('alpha@example.edu', 'client_admin', alpha._id);
  await makeUser('beta@example.edu', 'client_admin', beta._id);
  superCookie = await login(app, 'super@example.com');
  alphaCookie = await login(app, 'alpha@example.edu');
  betaCookie = await login(app, 'beta@example.edu');
  products = await seedProducts();
  // Alpha: 100 transcripts at $4, overage at $5. Beta: nothing.
  const contract = await enterContract(app, superCookie, alphaId, [
    {
      productId: products.get('tce')!._id.toString(),
      contractedVolume: 100,
      ratePerUnit: 4,
      overageRate: 5,
      subFeatures: [],
    },
  ]);
  contractId = contract.id;
  const key = await request(app)
    .post(`/api/products/${products.get('tce')!._id.toString()}/keys`)
    .set('Cookie', superCookie)
    .send({ name: 'test' });
  tceKey = key.body.secret;
});

function event(key: string, quantity: number, day: string, institutionId = alphaId) {
  return { idempotencyKey: key, institutionId, quantity, occurredAt: `${day}T12:00:00.000Z` };
}

const post = (events: unknown[]) =>
  request(app)
    .post('/api/v1/usage/events')
    .set('Authorization', `Bearer ${tceKey}`)
    .send({ events });

const summary = async () => {
  const res = await request(app)
    .get(`/api/institutions/${alphaId}/usage`)
    .set('Cookie', alphaCookie);
  expect(res.status).toBe(200);
  return res.body.summary.products.find(
    (p: { product: { key: string } }) => p.product.key === 'tce',
  );
};

describe('usage API', () => {
  it('counts the same event once however often it is sent', async () => {
    const batch = [event('e1', 3, `${year}-03-05`), event('e2', 4, `${year}-03-06`)];
    const first = await post(batch);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ accepted: 2, duplicates: 0, rejected: [] });
    const second = await post(batch);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ accepted: 0, duplicates: 2 });
    const third = await post([batch[0]!, event('e3', 1, `${year}-03-07`)]);
    expect(third.body).toMatchObject({ accepted: 1, duplicates: 1 });
    expect(await UsageEvent.countDocuments()).toBe(3);
    expect((await summary()).used).toBe(8);
  });

  it('daily and monthly totals match a hand count', async () => {
    await post([
      event('m1', 2, `${year}-03-05`),
      event('m2', 3, `${year}-03-05`),
      event('m3', 4, `${year}-03-05`),
      event('m4', 6, `${year}-03-28`),
      event('m5', 1, `${year}-03-28`),
      event('m6', 5, `${year}-04-02`),
    ]);
    const tce = await summary();
    // By hand: March = 2 + 3 + 4 + 6 + 1 = 16, April = 5.
    expect(tce.monthly).toEqual([
      { month: `${year}-03`, quantity: 16 },
      { month: `${year}-04`, quantity: 5 },
    ]);
    expect(tce.daily).toEqual([
      { day: `${year}-03-05`, quantity: 9 },
      { day: `${year}-03-28`, quantity: 7 },
      { day: `${year}-04-02`, quantity: 5 },
    ]);
    expect(tce.used).toBe(21);
    expect(tce.remaining).toBe(79);
    expect(tce.percent).toBe(21);
  });

  it('rejects events for institutions without the product, bad bodies and bad keys', async () => {
    const mixed = await post([
      event('r1', 1, `${year}-03-05`),
      event('r2', 1, `${year}-03-05`, betaId),
    ]);
    expect(mixed.status).toBe(200);
    expect(mixed.body.accepted).toBe(1);
    expect(mixed.body.rejected).toEqual([
      { idempotencyKey: 'r2', reason: expect.stringContaining('no subscription') },
    ]);
    const allBad = await post([event('r3', 1, `${year}-03-05`, betaId)]);
    expect(allBad.status).toBe(422);
    expect(
      (
        await post([
          { idempotencyKey: 'x', institutionId: alphaId, quantity: -1, occurredAt: 'yesterday' },
        ])
      ).status,
    ).toBe(400);
    expect((await request(app).post('/api/v1/usage/events').send({ events: [] })).status).toBe(401);
  });

  it('fires the 80% and 100% alerts once per threshold per term, in-app and by email', async () => {
    await post([event('a1', 79, `${year}-03-01`)]);
    expect(await UsageAlert.countDocuments()).toBe(0);
    expect(catcher.mails).toHaveLength(0);

    await post([event('a2', 2, `${year}-03-02`)]); // 81%
    expect(await UsageAlert.countDocuments({ threshold: 80 })).toBe(1);
    expect(catcher.mails).toHaveLength(1);
    expect(catcher.mails[0]!.to.sort()).toEqual(['alpha@example.edu', 'csm@example.com']);
    expect(catcher.mails[0]!.subject).toContain('80%');
    expect(catcher.mails[0]!.text).toContain('81 of 100 transcripts');
    const inApp = await Notification.find({ kind: 'usage_alert' });
    expect(inApp).toHaveLength(2); // the Client Admin and the assigned Admin
    expect(inApp[0]!.href).toBe(`/w/${alphaId}/usage`);

    await post([event('a3', 5, `${year}-03-03`)]); // 86%: nothing new
    expect(await UsageAlert.countDocuments()).toBe(1);
    expect(catcher.mails).toHaveLength(1);

    await post([event('a4', 20, `${year}-03-04`)]); // 106%
    expect(await UsageAlert.countDocuments({ threshold: 100 })).toBe(1);
    expect(catcher.mails).toHaveLength(2);
    expect(catcher.mails[1]!.subject).toContain('used up');
    const tce = await summary();
    expect(tce.alerts.map((a: { threshold: number }) => a.threshold)).toEqual([80, 100]);
    expect(tce).toMatchObject({
      used: 106,
      overage: 6,
      overageCost: 30,
      runOutState: 'exceeded',
      remaining: 0,
    });
    expect(tce.percent).toBe(106);

    // A new term (an amendment with a fresh line) can fire them again.
    const amended = await request(app)
      .post(`/api/institutions/${alphaId}/contracts/${contractId}/amend`)
      .set('Cookie', superCookie)
      .send({
        ...TERM,
        amendmentNote: 'Renewal',
        lines: [
          {
            productId: products.get('tce')!._id.toString(),
            contractedVolume: 100,
            ratePerUnit: 4,
            overageRate: 5,
            subFeatures: [],
          },
        ],
      });
    expect(amended.status).toBe(201);
    await post([event('a5', 1, `${year}-03-05`)]);
    expect(await UsageAlert.countDocuments()).toBe(4);
    expect(catcher.mails).toHaveLength(4);
  });

  it('estimates current-period charges as usage at the rate plus overage at the overage rate', async () => {
    await post([event('b1', 106, `${year}-03-01`)]);
    const res = await request(app)
      .get(`/api/institutions/${alphaId}/usage/estimate`)
      .set('Cookie', alphaCookie);
    expect(res.status).toBe(200);
    expect(res.body.estimate.lines[0]).toMatchObject({
      used: 106,
      contractedVolume: 100,
      overage: 6,
      amount: 430,
    });
    expect(res.body.estimate.total).toBe(430);
  });

  it('projects the run-out date from the trailing 30 days', async () => {
    const today = new Date();
    const d = (daysAgo: number) =>
      new Date(today.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    // 30 transcripts over the trailing 30 days (today included) = 1 per day; 70 remaining → about 70 days out.
    const events = Array.from({ length: 30 }, (_, i) => event(`p${i}`, 1, d(i)));
    await post(events);
    const tce = await summary();
    expect(tce.trailing30Daily).toBe(1);
    expect(tce.remaining).toBe(70);
    expect(tce.projectedRunOutDate).toBeTruthy();
    const projected = new Date(tce.projectedRunOutDate);
    const days = Math.round((projected.getTime() - today.getTime()) / 86_400_000);
    expect(days).toBeGreaterThanOrEqual(69);
    expect(days).toBeLessThanOrEqual(71);
  });

  it('is permission-checked and tenant-isolated', async () => {
    expect(
      (await request(app).get(`/api/institutions/${alphaId}/usage`).set('Cookie', betaCookie))
        .status,
    ).toBe(403);
    expect(
      (await request(app).get(`/api/institutions/${betaId}/usage`).set('Cookie', betaCookie))
        .status,
    ).toBe(200);
    const inst = await makeInstitution('Gamma');
    await makeUser('reviewer@example.edu', 'delegate', inst._id, {
      grants: [{ permission: 'catalog.verify', resourceType: null, resourceId: null }],
    });
    const delegate = await login(app, 'reviewer@example.edu');
    expect(
      (
        await request(app)
          .get(`/api/institutions/${inst._id.toString()}/usage`)
          .set('Cookie', delegate)
      ).status,
    ).toBe(403);
  });
});
