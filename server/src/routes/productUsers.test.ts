import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { Product, type ProductDoc } from '../models/Product.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import { enterContract, lineFor, seedProducts } from '../test/phase1.js';
import { verifyWebhookSignature } from '../services/webhooks.js';

const app = createApp();
let alphaId: string;
let superCookie: string;
let clientCookie: string;
let betaCookie: string;
let products: Map<string, ProductDoc>;

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown>;
  signatureOk: boolean;
}
const calls: Call[] = [];
let failNext = false;
let server: http.Server;
let provisioningUrl: string;

beforeAll(async () => {
  let n = 0;
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
    req.on('end', () => {
      calls.push({
        method: req.method ?? '',
        path: req.url ?? '',
        body: JSON.parse(raw) as Record<string, unknown>,
        signatureOk: verifyWebhookSignature(
          'prov-secret',
          raw,
          req.headers['x-edmo-signature'] as string,
        ),
      });
      if (failNext) {
        failNext = false;
        res.writeHead(503).end('{"error":"down"}');
        return;
      }
      res.writeHead(req.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({ id: req.method === 'POST' ? `ext-${++n}` : req.url!.split('/').pop() }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  provisioningUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/provisioning/tce`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(async () => {
  calls.length = 0;
  const alpha = await makeInstitution('Alpha University');
  const beta = await makeInstitution('Beta College');
  alphaId = alpha._id.toString();
  await makeUser('super@example.com', 'super_admin');
  await makeUser('alpha@example.edu', 'client_admin', alpha._id);
  await makeUser('beta@example.edu', 'client_admin', beta._id);
  superCookie = await login(app, 'super@example.com');
  clientCookie = await login(app, 'alpha@example.edu');
  betaCookie = await login(app, 'beta@example.edu');
  products = await seedProducts();
  await Product.updateOne(
    { _id: products.get('tce')!._id },
    { $set: { provisioningUrl, webhookSecret: 'prov-secret', webhookUrl: null } },
  );
  await Product.updateOne({ _id: products.get('gpa')!._id }, { $set: { webhookUrl: null } });
  await enterContract(app, superCookie, alphaId, [
    lineFor(products.get('tce')!),
    lineFor(products.get('gpa')!),
  ]);
  // TCE is standalone here; GPA runs inside Slate.
  await request(app)
    .patch(`/api/institutions/${alphaId}/subscriptions/${tce()}`)
    .set('Cookie', clientCookie)
    .send({ deploymentMode: 'standalone' });
  await request(app)
    .patch(`/api/institutions/${alphaId}/subscriptions/${gpa()}`)
    .set('Cookie', clientCookie)
    .send({ deploymentMode: 'crm_embedded', crmName: 'Slate' });
  calls.length = 0;
});

const tce = () => products.get('tce')!._id.toString();
const gpa = () => products.get('gpa')!._id.toString();
const base = (productId = tce()) => `/api/institutions/${alphaId}/products/${productId}/users`;

describe('standalone product users', () => {
  it('exist only for standalone products', async () => {
    const crm = await request(app)
      .post(base(gpa()))
      .set('Cookie', clientCookie)
      .send({ email: 'r@example.edu', name: 'R', roles: ['registrar'] });
    expect(crm.status).toBe(409);
    expect(crm.body.error.code).toBe('not_standalone');
    const notContracted = await request(app)
      .post(base(products.get('id_verification')!._id.toString()))
      .set('Cookie', clientCookie)
      .send({ email: 'r@example.edu', name: 'R', roles: ['registrar'] });
    expect(notContracted.status).toBe(409);
    expect(notContracted.body.error.code).toBe('not_contracted');
    expect(calls).toHaveLength(0);
  });

  it('creates, updates and deactivates a user, and every change reaches the product', async () => {
    const created = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ email: 'Reg@Example.edu', name: 'Rae Registrar', roles: ['registrar', 'processor'] });
    expect(created.status).toBe(201);
    expect(created.body.user).toMatchObject({
      email: 'reg@example.edu',
      roles: ['registrar', 'processor'],
      status: 'active',
      externalId: 'ext-1',
      sync: { status: 'synced', error: null },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/provisioning/tce/users',
      signatureOk: true,
    });
    expect(calls[0]!.body).toMatchObject({
      institutionId: alphaId,
      email: 'reg@example.edu',
      roles: ['registrar', 'processor'],
      status: 'active',
    });

    const id = created.body.user.id;
    const edited = await request(app)
      .patch(`${base()}/${id}`)
      .set('Cookie', clientCookie)
      .send({ roles: ['processor'] });
    expect(edited.status).toBe(200);
    expect(calls[1]).toMatchObject({
      method: 'PATCH',
      path: '/provisioning/tce/users/ext-1',
      signatureOk: true,
    });
    expect(calls[1]!.body).toMatchObject({ roles: ['processor'] });

    const off = await request(app).post(`${base()}/${id}/deactivate`).set('Cookie', clientCookie);
    expect(off.body.user.status).toBe('deactivated');
    expect(calls[2]!.body).toMatchObject({ status: 'deactivated' });
    expect(
      await AuditLog.countDocuments({
        action: { $in: ['product_user_create', 'product_user_update'] },
      }),
    ).toBe(3);

    const dup = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ email: 'reg@example.edu', name: 'Again', roles: ['registrar'] });
    expect(dup.status).toBe(409);
  });

  it('keeps a failed push visible and retries it', async () => {
    failNext = true;
    const created = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ email: 'p@example.edu', name: 'P', roles: ['processor'] });
    expect(created.status).toBe(201);
    expect(created.body.user.sync).toMatchObject({ status: 'failed', error: 'HTTP 503' });
    expect(created.body.user.externalId).toBeNull();
    const retry = await request(app)
      .post(`${base()}/${created.body.user.id}/sync`)
      .set('Cookie', clientCookie);
    expect(retry.body.user.sync.status).toBe('synced');
    expect(retry.body.user.externalId).toMatch(/^ext-\d+$/);
    expect(calls.map((c) => c.method)).toEqual(['POST', 'POST']);
  });

  it('is permission-checked and tenant-isolated', async () => {
    expect((await request(app).get(base()).set('Cookie', betaCookie)).status).toBe(403);
    const inst = await makeInstitution('Gamma');
    await makeUser('viewer@example.edu', 'delegate', inst._id, {
      grants: [{ permission: 'catalog.verify', resourceType: null, resourceId: null }],
    });
    const viewer = await login(app, 'viewer@example.edu');
    expect(
      (
        await request(app)
          .get(`/api/institutions/${inst._id.toString()}/products/${tce()}/users`)
          .set('Cookie', viewer)
      ).status,
    ).toBe(403);
    expect((await request(app).get(base()).set('Cookie', superCookie)).status).toBe(200);
  });
});
