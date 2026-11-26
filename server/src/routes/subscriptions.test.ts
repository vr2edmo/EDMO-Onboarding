import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { Notification } from '../models/Notification.js';
import { WebhookDelivery } from '../models/WebhookDelivery.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import {
  enterContract,
  lineFor,
  pointWebhook,
  seedProducts,
  startWebhookReceiver,
} from '../test/phase1.js';
import type { ProductDoc } from '../models/Product.js';

const app = createApp();
let receiver: Awaited<ReturnType<typeof startWebhookReceiver>>;
let instId: string;
let otherId: string;
let superCookie: string;
let clientCookie: string;
let otherCookie: string;
let products: Map<string, ProductDoc>;

beforeAll(async () => {
  receiver = await startWebhookReceiver(() => 'test-secret');
});
afterAll(async () => {
  await receiver.close();
});

beforeEach(async () => {
  receiver.received.length = 0;
  const inst = await makeInstitution('Alpha University');
  const other = await makeInstitution('Beta College');
  instId = inst._id.toString();
  otherId = other._id.toString();
  await makeUser('super@example.com', 'super_admin');
  await makeUser('csm@example.com', 'admin', null, { assignedInstitutionIds: [inst._id] });
  await makeUser('alpha@example.edu', 'client_admin', inst._id);
  await makeUser('beta@example.edu', 'client_admin', other._id);
  superCookie = await login(app, 'super@example.com');
  clientCookie = await login(app, 'alpha@example.edu');
  otherCookie = await login(app, 'beta@example.edu');
  products = await seedProducts();
  for (const p of products.values()) await pointWebhook(p, receiver.url(p.key));
  // Alpha's contract covers TCE (with one sub-feature) and GPA; nothing else.
  await enterContract(app, superCookie, instId, [
    lineFor(products.get('tce')!, 5000, ['program_recommendations']),
    lineFor(products.get('gpa')!, 1000),
  ]);
  receiver.received.length = 0;
});

const base = () => `/api/institutions/${instId}/subscriptions`;
const tce = () => products.get('tce')!._id.toString();
const idv = () => products.get('id_verification')!._id.toString();

describe('products and subscriptions', () => {
  it('lists every product with its contract status', async () => {
    const res = await request(app).get(base()).set('Cookie', clientCookie);
    expect(res.status).toBe(200);
    const byKey = Object.fromEntries(
      res.body.items.map((s: { product: { key: string } }) => [s.product.key, s]),
    );
    expect(byKey.tce).toMatchObject({
      status: 'active',
      contracted: true,
      enabledSubFeatures: ['program_recommendations'],
    });
    expect(byKey.tce.contractLine).toMatchObject({
      contractedVolume: 5000,
      ratePerUnit: 4,
      overageRate: 4,
    });
    expect(byKey.gpa).toMatchObject({ status: 'active', contracted: true });
    expect(byKey.id_verification).toMatchObject({
      status: 'not_contracted',
      contracted: false,
      contractLine: null,
    });
    expect(Object.keys(byKey)).toHaveLength(5);
  });

  it('turning off a contracted product needs a reason, records it, and the product is told', async () => {
    const noReason = await request(app)
      .post(`${base()}/${tce()}/disable`)
      .set('Cookie', clientCookie)
      .send({});
    expect(noReason.status).toBe(400);

    const off = await request(app)
      .post(`${base()}/${tce()}/disable`)
      .set('Cookie', clientCookie)
      .send({ reason: 'Pausing for the summer term' });
    expect(off.status).toBe(200);
    expect(off.body.subscription).toMatchObject({
      status: 'paused',
      lastReason: 'Pausing for the summer term',
    });
    expect(off.body.subscription.changedBy.name).toBe('alpha');

    const audit = await AuditLog.findOne({ action: 'product_disable' });
    expect(audit?.newValue).toMatchObject({
      status: 'paused',
      reason: 'Pausing for the summer term',
    });
    expect(audit?.target).toMatchObject({
      type: 'subscription',
      label: 'Transfer Credit Evaluator',
    });

    // The assigned EDMO Admin is notified; the product receives a signed webhook and the
    // entitlements API agrees.
    const csm = await Notification.findOne({ kind: 'product_disable' });
    expect(csm?.body).toContain('Pausing for the summer term');
    expect(receiver.received).toHaveLength(1);
    expect(receiver.received[0]).toMatchObject({
      event: 'entitlement.changed',
      signatureOk: true,
      data: { productKey: 'tce', status: 'paused', active: false },
    });
    const delivery = await WebhookDelivery.findOne({ event: 'entitlement.changed' }).sort({
      attemptedAt: -1,
    });
    expect(delivery?.status).toBe('delivered');

    // Turning it back on is instant and clears the reason.
    const on = await request(app).post(`${base()}/${tce()}/enable`).set('Cookie', clientCookie);
    expect(on.status).toBe(200);
    expect(on.body.subscription).toMatchObject({ status: 'active', lastReason: null });
    expect(receiver.received[1]?.data).toMatchObject({ status: 'active', active: true });
    expect(await AuditLog.countDocuments({ action: 'product_enable' })).toBe(1);
  });

  it('a product outside the contract can never be turned on', async () => {
    const on = await request(app).post(`${base()}/${idv()}/enable`).set('Cookie', clientCookie);
    expect(on.status).toBe(409);
    expect(on.body.error.code).toBe('not_contracted');
    expect(receiver.received).toHaveLength(0);
    const list = await request(app).get(base()).set('Cookie', clientCookie);
    const idv_ = list.body.items.find(
      (s: { product: { key: string } }) => s.product.key === 'id_verification',
    );
    expect(idv_.status).toBe('not_contracted');
    // Neither can a sub-feature the contract line does not cover.
    const feature = await request(app)
      .patch(`${base()}/${tce()}`)
      .set('Cookie', clientCookie)
      .send({ enabledSubFeatures: ['program_recommendations', 'articulation_sync'] });
    expect(feature.status).toBe(409);
    expect(feature.body.error.code).toBe('not_contracted');
  });

  it('a webhook failure never blocks the toggle', async () => {
    await pointWebhook(products.get('gpa')!, 'http://127.0.0.1:1/nothing-here');
    const off = await request(app)
      .post(`${base()}/${products.get('gpa')!._id.toString()}/disable`)
      .set('Cookie', clientCookie)
      .send({ reason: 'Testing failure handling' });
    expect(off.status).toBe(200);
    const delivery = await WebhookDelivery.findOne({ productId: products.get('gpa')!._id });
    expect(delivery?.status).toBe('failed');
  });

  it('sets the deployment mode and CRM, and pushes the change', async () => {
    const res = await request(app)
      .patch(`${base()}/${tce()}`)
      .set('Cookie', clientCookie)
      .send({ deploymentMode: 'crm_embedded', crmName: 'Slate' });
    expect(res.status).toBe(200);
    expect(res.body.subscription).toMatchObject({
      deploymentMode: 'crm_embedded',
      crmName: 'Slate',
    });
    expect(receiver.received[0]?.data).toMatchObject({
      deploymentMode: 'crm_embedded',
      crmName: 'Slate',
    });
    const standalone = await request(app)
      .patch(`${base()}/${tce()}`)
      .set('Cookie', clientCookie)
      .send({ deploymentMode: 'standalone' });
    expect(standalone.body.subscription).toMatchObject({
      deploymentMode: 'standalone',
      crmName: null,
    });
  });

  it('is tenant-isolated and permission-checked', async () => {
    expect((await request(app).get(base()).set('Cookie', otherCookie)).status).toBe(403);
    expect(
      (
        await request(app)
          .post(`${base()}/${tce()}/disable`)
          .set('Cookie', otherCookie)
          .send({ reason: 'x' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/institutions/${otherId}/subscriptions`)
          .set('Cookie', otherCookie)
      ).status,
    ).toBe(200);
  });
});
