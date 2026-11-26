import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { Notification } from '../models/Notification.js';
import { login, makeUser } from '../test/helpers.js';
import { seedProducts } from '../test/phase1.js';
import type { ProductDoc } from '../models/Product.js';

/**
 * The scripted demo from docs/DEMO_RUNBOOK.md, end to end through the API: EDMO creates an
 * institution and its contract → the Client Admin signs in, delegates catalog review and
 * Banner setup → turns a product off and requests another → sees usage near its limit →
 * EDMO runs the go-live check, marks the institution live and views the console as the
 * client. A brand-new institution goes from creation to go-live using only the console.
 */

const app = createApp();
const year = new Date().getUTCFullYear();
const PASSWORD = 'Northgate-2026!';
let superCookie: string;
let csmCookie: string;
let products: Map<string, ProductDoc>;

beforeEach(async () => {
  await makeUser('super@example.com', 'super_admin');
  await makeUser('csm@example.com', 'admin');
  superCookie = await login(app, 'super@example.com');
  csmCookie = await login(app, 'csm@example.com');
  products = await seedProducts();
});

const pid = (key: string) => products.get(key)!._id.toString();
const sessionCookie = (res: request.Response) => String(res.headers['set-cookie']).split(';')[0]!;
const inviteToken = (link: string) => /\/invite\/([A-Za-z0-9_-]+)/.exec(link)![1]!;

async function acceptInvite(link: string): Promise<string> {
  const res = await request(app)
    .post('/api/invites/accept')
    .send({ token: inviteToken(link), password: PASSWORD });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return sessionCookie(res);
}

describe('the scripted demo', () => {
  it('takes a brand-new institution from creation to go-live using only the console', async () => {
    // ── 1. EDMO creates the institution, its contract and its Client Admin ──────────────
    const created = await request(app)
      .post('/api/institutions')
      .set('Cookie', csmCookie)
      .send({ name: 'Northgate University', catalogYear: '2026-2027', termSystem: 'semester' });
    expect(created.status).toBe(201);
    const id = created.body.institution.id as string;
    expect(created.body.institution.onboarding.status).toBe('onboarding');
    const w = `/api/institutions/${id}`;

    const contract = await request(app)
      .post(`${w}/contracts`)
      .set('Cookie', csmCookie)
      .send({
        sowReference: 'SOW-NORTHGATE-001',
        startDate: `${year}-01-01`,
        endDate: `${year}-12-31`,
        lines: [
          {
            productId: pid('tce'),
            contractedVolume: 1000,
            ratePerUnit: 4,
            overageRate: 5,
            subFeatures: [],
          },
          { productId: pid('gpa'), contractedVolume: 1000, ratePerUnit: 1, subFeatures: [] },
        ],
      });
    expect(contract.status, JSON.stringify(contract.body)).toBe(201);

    const admin = await request(app)
      .post(`${w}/users`)
      .set('Cookie', csmCookie)
      .send({ email: 'dana@northgate.edu', name: 'Dana Whitfield', password: PASSWORD });
    expect(admin.status).toBe(201);

    // The portfolio shows the new institution at the start of its checklist.
    const portfolio = await request(app)
      .get('/api/institutions/portfolio')
      .set('Cookie', csmCookie);
    expect(portfolio.body.items).toHaveLength(1);
    expect(portfolio.body.items[0]).toMatchObject({
      name: 'Northgate University',
      progress: { done: 1, total: 5 },
      stuckSteps: [],
      adminCount: 1,
    });

    // ── 2. The Client Admin signs in and lands on the checklist ─────────────────────────
    const dana = await login(app, 'dana@northgate.edu', PASSWORD);
    let checklist = (await request(app).get(`${w}/onboarding`).set('Cookie', dana)).body.onboarding;
    expect(checklist.status).toBe('onboarding');
    expect(checklist.steps.find((s: { key: string }) => s.key === 'contract').status).toBe('done');
    expect(checklist.steps.find((s: { key: string }) => s.key === 'profile').status).toBe(
      'not_started',
    );

    // The profile step: state and the main contact.
    const profile = await request(app)
      .patch(w)
      .set('Cookie', dana)
      .send({
        state: 'WA',
        contacts: [{ name: 'Dana Whitfield', email: 'dana@northgate.edu', title: 'Registrar' }],
      });
    expect(profile.status).toBe(200);

    // ── 3. Delegates catalog review to the registrar's office ───────────────────────────
    const reviewerInvite = await request(app)
      .post(`${w}/team/delegates`)
      .set('Cookie', dana)
      .send({
        email: 'pat@northgate.edu',
        name: 'Pat Okafor',
        grants: [
          { permission: 'catalog.verify', resourceType: null, resourceId: null },
          { permission: 'catalog.manage', resourceType: null, resourceId: null },
        ],
      });
    expect(reviewerInvite.status, JSON.stringify(reviewerInvite.body)).toBe(201);
    const assign = await request(app)
      .patch(`${w}/onboarding/steps/catalog`)
      .set('Cookie', dana)
      .send({ ownerId: reviewerInvite.body.delegate.id, dueDate: `${year}-12-15` });
    expect(assign.status, JSON.stringify(assign.body)).toBe(200);

    const pat = await acceptInvite(reviewerInvite.body.link);
    const patMe = (await request(app).get('/api/auth/me').set('Cookie', pat)).body.user;
    expect(patMe.permissions.sort()).toEqual(['catalog.manage', 'catalog.verify', 'catalog.view']);
    // Pat sees only the catalog: products and the checklist edits are off limits.
    expect((await request(app).get(`${w}/subscriptions`).set('Cookie', pat)).status).toBe(403);
    expect(
      (
        await request(app)
          .patch(`${w}/onboarding/steps/catalog`)
          .set('Cookie', pat)
          .send({ dueDate: null })
      ).status,
    ).toBe(403);

    for (const values of [
      { courseCode: 'MATH 151', title: 'Calculus I', creditsMin: 4 },
      { courseCode: 'ENGL 101', title: 'College Composition', creditsMin: 3 },
      { courseCode: 'HIST 110', title: 'US History to 1877', creditsMin: 3 },
    ]) {
      const rec = await request(app)
        .post(`${w}/records`)
        .set('Cookie', pat)
        .send({ bucket: 'course', values });
      expect(rec.status, JSON.stringify(rec.body)).toBe(201);
      expect(
        (await request(app).post(`${w}/records/${rec.body.record.id}/verify`).set('Cookie', pat))
          .status,
      ).toBe(200);
    }
    checklist = (await request(app).get(`${w}/onboarding`).set('Cookie', dana)).body.onboarding;
    expect(checklist.steps.find((s: { key: string }) => s.key === 'catalog')).toMatchObject({
      status: 'done',
      owner: { name: 'Pat Okafor' },
      dueDate: `${year}-12-15`,
    });

    // ── 4. Delegates the Banner setup to IT ─────────────────────────────────────────────
    const banner = await request(app)
      .post(`${w}/connectors`)
      .set('Cookie', dana)
      .send({ definitionId: 'banner', name: 'Banner rules' });
    expect(banner.status).toBe(201);
    expect(banner.body.connector.definition.simulated).toBe(true);
    const bannerId = banner.body.connector.id as string;
    const itInvite = await request(app)
      .post(`${w}/connectors/${bannerId}/invite`)
      .set('Cookie', dana)
      .send({ email: 'sam@northgate.edu', name: 'Sam Reyes' });
    expect(itInvite.status, JSON.stringify(itInvite.body)).toBe(201);
    const sam = await acceptInvite(itInvite.body.link);
    const samMe = (await request(app).get('/api/auth/me').set('Cookie', sam)).body.user;
    expect(samMe.grants).toEqual([
      { permission: 'connectors.manage', resourceType: 'connector', resourceId: bannerId },
    ]);
    // Sam can set up this connector and nothing else.
    expect((await request(app).get(`${w}/records/counts`).set('Cookie', sam)).status).toBe(403);
    const setup = await request(app)
      .patch(`${w}/connectors/${bannerId}`)
      .set('Cookie', sam)
      .send({
        environment: 'sandbox',
        pattern: 'api',
        settings: {
          ethosBaseUrl: 'https://integrate.elluciancloud.com',
          apiKey: 'ethos-key-northgate',
          institutionCode: '003771',
          sourceOfTruth: 'manual',
        },
      });
    expect(setup.status, JSON.stringify(setup.body)).toBe(200);
    const tested = await request(app).post(`${w}/connectors/${bannerId}/test`).set('Cookie', sam);
    expect(tested.body.run.status).toBe('succeeded');
    expect(
      (await request(app).post(`${w}/connectors/${bannerId}/complete`).set('Cookie', sam)).status,
    ).toBe(200);
    checklist = (await request(app).get(`${w}/onboarding`).set('Cookie', dana)).body.onboarding;
    expect(checklist.steps.find((s: { key: string }) => s.key === 'connectors')).toMatchObject({
      status: 'done',
      connectors: [{ name: 'Banner rules', simulated: true, configured: true, status: 'healthy' }],
    });

    // ── 5. Turns a product off and requests another ─────────────────────────────────────
    const off = await request(app)
      .post(`${w}/subscriptions/${pid('gpa')}/disable`)
      .set('Cookie', dana)
      .send({ reason: 'Not using GPA until the spring term' });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.subscription.status).toBe('paused');
    const entitlements = (await request(app).get(`${w}/subscriptions`).set('Cookie', dana)).body
      .items;
    expect(
      entitlements.find((s: { product: { key: string } }) => s.product.key === 'tce').status,
    ).toBe('active');

    const ask = await request(app)
      .post(`${w}/requests`)
      .set('Cookie', dana)
      .send({
        type: 'new_product',
        productId: pid('id_verification'),
        notes: 'We would like ID Verification for admissions.',
      });
    expect(ask.status, JSON.stringify(ask.body)).toBe(201);
    const inbox = await request(app).get('/api/requests?open=1').set('Cookie', csmCookie);
    expect(inbox.body.items.map((r: { productName: string }) => r.productName)).toEqual([
      'ID Verification',
    ]);
    // Turning a product off is in the audit log and reached the assigned EDMO Admin.
    expect(await AuditLog.countDocuments({ institutionId: id, action: 'product_disable' })).toBe(1);
    expect(await Notification.countDocuments({ kind: 'product_disable' })).toBeGreaterThan(0);

    // ── 6. Sees usage near its limit ────────────────────────────────────────────────────
    const key = await request(app)
      .post(`/api/products/${pid('tce')}/keys`)
      .set('Cookie', superCookie)
      .send({ name: 'tce' });
    const events = Array.from({ length: 17 }, (_, i) => ({
      idempotencyKey: `northgate:tce:${i}`,
      institutionId: id,
      quantity: 50,
      occurredAt: `${year}-0${(i % 9) + 1}-1${i % 9}T12:00:00.000Z`,
    }));
    const ingested = await request(app)
      .post('/api/v1/usage/events')
      .set('Authorization', `Bearer ${key.body.secret}`)
      .send({ events });
    expect(ingested.status, JSON.stringify(ingested.body)).toBe(200);
    expect(ingested.body.accepted).toBe(17);
    const usage = (await request(app).get(`${w}/usage`).set('Cookie', dana)).body.summary;
    const tceUsage = (
      usage.products as {
        product: { key: string };
        used: number;
        percent: number;
        alerts: { threshold: number }[];
      }[]
    ).find((p) => p.product.key === 'tce')!;
    expect(tceUsage.used).toBe(850);
    expect(tceUsage.percent).toBe(85);
    expect(tceUsage.alerts.map((a) => a.threshold)).toEqual([80]);

    // ── 7. EDMO confirms the simulated check and marks the institution live ─────────────
    const check = await request(app).post(`${w}/onboarding/check`).set('Cookie', csmCookie);
    expect(check.body.onboarding.goLiveCheck).toMatchObject({ ok: true, simulated: true });
    expect(
      check.body.onboarding.goLiveCheck.results.map((r: { productName: string }) => r.productName),
    ).toEqual(['Transfer Credit Evaluator']);
    const live = await request(app).post(`${w}/onboarding/go-live`).set('Cookie', csmCookie);
    expect(live.status, JSON.stringify(live.body)).toBe(200);
    expect(live.body.onboarding).toMatchObject({ status: 'live', progress: { done: 5, total: 5 } });

    // Dana's home is now the account overview: the institution says it is live.
    const home = (await request(app).get(w).set('Cookie', dana)).body.institution;
    expect(home.onboarding).toMatchObject({ status: 'live', liveBy: { name: 'csm' } });
    expect(await Notification.countDocuments({ kind: 'go_live' })).toBeGreaterThan(0);
    const after = await request(app).get('/api/institutions/portfolio').set('Cookie', csmCookie);
    expect(after.body.items[0]).toMatchObject({
      onboarding: { status: 'live' },
      usage: { productName: 'Transfer Credit Evaluator', percent: 85 },
      alerts: 1,
      openRequests: 1,
      connectors: { total: 1, healthy: 1 },
    });

    // ── 8. EDMO views the console as the client; the client's audit log shows it ────────
    const viewAs = await request(app).post(`${w}/view-as`).set('Cookie', csmCookie);
    expect(viewAs.status).toBe(200);
    const viewing = sessionCookie(viewAs);
    expect((await request(app).get(`${w}/usage`).set('Cookie', viewing)).status).toBe(200);
    expect(
      (
        await request(app)
          .post(`${w}/subscriptions/${pid('gpa')}/enable`)
          .set('Cookie', viewing)
      ).status,
    ).toBe(403);
    expect((await request(app).post('/api/auth/view-as/end').set('Cookie', viewing)).status).toBe(
      200,
    );
    const log = (await request(app).get(`${w}/audit`).set('Cookie', dana)).body.entries as {
      action: string;
    }[];
    expect(log.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'view_as_start',
        'view_as_end',
        'go_live',
        'product_disable',
        'request_create',
      ]),
    );
  });
});
