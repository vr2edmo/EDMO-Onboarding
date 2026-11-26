import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { Notification } from '../models/Notification.js';
import { Settings } from '../models/Settings.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import {
  enterContract,
  lineFor,
  pointWebhook,
  seedProducts,
  startWebhookReceiver,
  TERM,
} from '../test/phase1.js';
import type { ProductDoc } from '../models/Product.js';

const app = createApp();
let receiver: Awaited<ReturnType<typeof startWebhookReceiver>>;
let instId: string;
let betaId: string;
let superCookie: string;
let csmCookie: string;
let clientCookie: string;
let betaCookie: string;
let products: Map<string, ProductDoc>;
let contractId: string;

beforeAll(async () => {
  receiver = await startWebhookReceiver(() => 'test-secret');
});
afterAll(async () => {
  await receiver.close();
});

beforeEach(async () => {
  receiver.received.length = 0;
  const inst = await makeInstitution('Alpha University');
  const beta = await makeInstitution('Beta College');
  instId = inst._id.toString();
  betaId = beta._id.toString();
  await makeUser('super@example.com', 'super_admin');
  await makeUser('csm@example.com', 'admin', null, { assignedInstitutionIds: [inst._id] });
  await makeUser('alpha@example.edu', 'client_admin', inst._id);
  await makeUser('beta@example.edu', 'client_admin', beta._id);
  superCookie = await login(app, 'super@example.com');
  csmCookie = await login(app, 'csm@example.com');
  clientCookie = await login(app, 'alpha@example.edu');
  betaCookie = await login(app, 'beta@example.edu');
  products = await seedProducts();
  for (const p of products.values()) await pointWebhook(p, receiver.url(p.key));
  contractId = (await enterContract(app, superCookie, instId, [lineFor(products.get('tce')!)])).id;
  receiver.received.length = 0;
});

const base = () => `/api/institutions/${instId}/requests`;
const idv = () => products.get('id_verification')!;

describe('requests', () => {
  it('a Client Admin requests a product outside the contract; the assigned Admin is told', async () => {
    const res = await request(app).post(base()).set('Cookie', clientCookie).send({
      type: 'new_product',
      productId: idv()._id.toString(),
      notes: 'We start ID checks in the fall.',
    });
    expect(res.status).toBe(201);
    expect(res.body.request).toMatchObject({
      type: 'new_product',
      productName: 'ID Verification',
      status: 'submitted',
      institutionName: 'Alpha University',
    });
    expect(res.body.request.history).toHaveLength(1);
    expect(res.body.request.history[0]).toMatchObject({
      status: 'submitted',
      by: { name: 'alpha' },
    });
    const note = await Notification.findOne({ kind: 'request_create' });
    expect(note?.title).toContain('Alpha University');

    const invalid = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ type: 'new_product' });
    expect(invalid.status).toBe(400);
    const other = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ type: 'other', notes: '' });
    expect(other.status).toBe(400);
  });

  it('the inbox shows an Admin only their institutions, and status changes build the history', async () => {
    await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({
        type: 'more_volume',
        productId: products.get('tce')!._id.toString(),
        quantity: 2000,
      });
    await request(app)
      .post(`/api/institutions/${betaId}/requests`)
      .set('Cookie', betaCookie)
      .send({ type: 'other', notes: 'Something from Beta' });

    const csmInbox = await request(app).get('/api/requests?open=1').set('Cookie', csmCookie);
    expect(csmInbox.status).toBe(200);
    expect(csmInbox.body.items.map((r: { institutionName: string }) => r.institutionName)).toEqual([
      'Alpha University',
    ]);
    const superInbox = await request(app).get('/api/requests').set('Cookie', superCookie);
    expect(superInbox.body.items).toHaveLength(2);
    expect((await request(app).get('/api/requests').set('Cookie', clientCookie)).status).toBe(403);

    const id = csmInbox.body.items[0].id;
    const betaRequestId = superInbox.body.items.find(
      (r: { institutionName: string }) => r.institutionName === 'Beta College',
    ).id;
    expect(
      (
        await request(app)
          .patch(`/api/requests/${betaRequestId}`)
          .set('Cookie', csmCookie)
          .send({ status: 'declined' })
      ).status,
    ).toBe(403);

    const discuss = await request(app)
      .patch(`/api/requests/${id}`)
      .set('Cookie', csmCookie)
      .send({ status: 'in_discussion', comment: 'Let us talk next week.' });
    expect(discuss.status).toBe(200);
    const quote = await request(app)
      .patch(`/api/requests/${id}`)
      .set('Cookie', csmCookie)
      .send({ status: 'quoted', comment: '2,000 more transcripts at the contract rate.' });
    expect(quote.status).toBe(200);
    const approve = await request(app)
      .patch(`/api/requests/${id}`)
      .set('Cookie', csmCookie)
      .send({ status: 'approved', comment: 'Approved; SOW amendment to follow.' });
    expect(approve.status).toBe(200);
    expect(approve.body.request.history.map((h: { status: string }) => h.status)).toEqual([
      'submitted',
      'in_discussion',
      'quoted',
      'approved',
    ]);
    expect(approve.body.request.history[3]).toMatchObject({
      comment: 'Approved; SOW amendment to follow.',
      by: { role: 'admin' },
    });

    // The client sees the same history and got a notification per change.
    const mine = await request(app).get(`${base()}/${id}`).set('Cookie', clientCookie);
    expect(mine.body.request.history).toHaveLength(4);
    expect(await Notification.countDocuments({ kind: 'request_update' })).toBe(3);
    const noop = await request(app)
      .patch(`/api/requests/${id}`)
      .set('Cookie', csmCookie)
      .send({ status: 'approved' });
    expect(noop.status).toBe(400);
  });

  it('approving does not enable the product; amending the contract does', async () => {
    const created = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ type: 'new_product', productId: idv()._id.toString() });
    await request(app)
      .patch(`/api/requests/${created.body.request.id}`)
      .set('Cookie', csmCookie)
      .send({ status: 'approved', comment: 'Yes' });

    const subs = () =>
      request(app).get(`/api/institutions/${instId}/subscriptions`).set('Cookie', clientCookie);
    const find = (res: request.Response) =>
      res.body.items.find((s: { product: { key: string } }) => s.product.key === 'id_verification');
    expect(find(await subs())).toMatchObject({ status: 'not_contracted', contracted: false });
    expect(
      (
        await request(app)
          .post(`/api/institutions/${instId}/subscriptions/${idv()._id.toString()}/enable`)
          .set('Cookie', clientCookie)
      ).status,
    ).toBe(409);

    const amended = await request(app)
      .post(`/api/institutions/${instId}/contracts/${contractId}/amend`)
      .set('Cookie', csmCookie)
      .send({
        ...TERM,
        amendmentNote: 'Adds ID Verification per request',
        lines: [lineFor(products.get('tce')!), lineFor(idv(), 500)],
      });
    expect(amended.status).toBe(201);
    expect(amended.body.contract).toMatchObject({ version: 2, status: 'current' });

    expect(find(await subs())).toMatchObject({ status: 'active', contracted: true });
    expect(find(await subs()).contractLine.contractedVolume).toBe(500);
    expect(
      receiver.received.some(
        (w) => w.data.productKey === 'id_verification' && w.data.status === 'active',
      ),
    ).toBe(true);
    // The superseded version is kept.
    const versions = await request(app)
      .get(`/api/institutions/${instId}/contracts`)
      .set('Cookie', clientCookie);
    expect(
      versions.body.items.map((c: { version: number; status: string }) => [c.version, c.status]),
    ).toEqual([
      [2, 'current'],
      [1, 'superseded'],
    ]);
  });

  it('forwards new requests to the CRM only when the setting is on', async () => {
    const crm = await startWebhookReceiver(() => null);
    try {
      await request(app)
        .post(base())
        .set('Cookie', clientCookie)
        .send({ type: 'other', notes: 'Before enabling' });
      expect(crm.received).toHaveLength(0);
      const settings = await request(app).get('/api/settings').set('Cookie', superCookie);
      expect(settings.body.settings.requestsCrmWebhook.enabled).toBe(false);
      expect((await request(app).get('/api/settings').set('Cookie', csmCookie)).status).toBe(403);
      const on = await request(app)
        .put('/api/settings')
        .set('Cookie', superCookie)
        .send({ requestsCrmWebhook: { enabled: true, url: crm.url('crm') } });
      expect(on.status).toBe(200);
      await request(app)
        .post(base())
        .set('Cookie', clientCookie)
        .send({ type: 'other', notes: 'After enabling' });
      expect(crm.received).toHaveLength(1);
      expect(crm.received[0]).toMatchObject({
        event: 'request.created',
        data: { notes: 'After enabling' },
      });
      expect((await Settings.findById('global'))?.requestsCrmWebhook.secret).toBeTruthy();
    } finally {
      await crm.close();
    }
  });
});
