import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { ApiKey } from '../models/ApiKey.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import { enterContract, lineFor, seedProducts } from '../test/phase1.js';
import type { ProductDoc } from '../models/Product.js';

const app = createApp();
let instId: string;
let betaId: string;
let superCookie: string;
let products: Map<string, ProductDoc>;

beforeEach(async () => {
  const inst = await makeInstitution('Alpha University');
  const beta = await makeInstitution('Beta College');
  instId = inst._id.toString();
  betaId = beta._id.toString();
  await makeUser('super@example.com', 'super_admin');
  await makeUser('csm@example.com', 'admin', null, { assignedInstitutionIds: [inst._id] });
  await makeUser('alpha@example.edu', 'client_admin', inst._id);
  superCookie = await login(app, 'super@example.com');
  products = await seedProducts();
  await enterContract(app, superCookie, instId, [
    lineFor(products.get('tce')!),
    lineFor(products.get('gpa')!),
  ]);
  await enterContract(app, superCookie, betaId, [lineFor(products.get('tce')!, 300)], 'SOW-B');
});

async function keyFor(productKey: string): Promise<string> {
  const product = products.get(productKey)!;
  const res = await request(app)
    .post(`/api/products/${product._id.toString()}/keys`)
    .set('Cookie', superCookie)
    .send({ name: 'Production' });
  expect(res.status).toBe(201);
  return res.body.secret as string;
}

describe('entitlements API and product API keys', () => {
  it('a product reads only its own entitlements, with a valid key', async () => {
    const tceKey = await keyFor('tce');
    const res = await request(app)
      .get('/api/v1/entitlements')
      .set('Authorization', `Bearer ${tceKey}`);
    expect(res.status).toBe(200);
    expect(res.body.product).toBe('tce');
    expect(
      res.body.items.map((i: { institutionName: string }) => i.institutionName).sort(),
    ).toEqual(['Alpha University', 'Beta College']);
    expect(res.body.items[0]).toMatchObject({ productKey: 'tce', status: 'active', active: true });
    expect(res.body.items[0].contractLine).toMatchObject({ billableUnit: 'transcript' });
    expect(res.body.items[0].contractLine.ratePerUnit).toBeUndefined(); // no prices leave the console

    const gpaKey = await keyFor('gpa');
    const gpa = await request(app)
      .get('/api/v1/entitlements')
      .set('Authorization', `Bearer ${gpaKey}`);
    expect(gpa.body.items).toHaveLength(1);
    const one = await request(app)
      .get(`/api/v1/entitlements/${instId}`)
      .set('Authorization', `Bearer ${gpaKey}`);
    expect(one.body.item.institutionId).toBe(instId);
    const none = await request(app)
      .get(`/api/v1/entitlements/${betaId}`)
      .set('Authorization', `Bearer ${gpaKey}`);
    expect(none.status).toBe(404);
  });

  it('rejects missing, wrong and revoked keys; keys are hashed at rest and shown once', async () => {
    expect((await request(app).get('/api/v1/entitlements')).status).toBe(401);
    expect(
      (await request(app).get('/api/v1/entitlements').set('Authorization', 'Bearer edmo_tce_nope'))
        .status,
    ).toBe(401);
    expect((await request(app).get('/api/v1/entitlements').set('Cookie', superCookie)).status).toBe(
      401,
    );

    const secret = await keyFor('tce');
    expect(secret.startsWith('edmo_tce_')).toBe(true);
    const stored = await ApiKey.findOne({ name: 'Production' });
    expect(stored?.hash).not.toContain(secret);
    expect(JSON.stringify(stored?.toObject())).not.toContain(secret);
    const list = await request(app)
      .get(`/api/products/${products.get('tce')!._id.toString()}/keys`)
      .set('Cookie', superCookie);
    expect(JSON.stringify(list.body)).not.toContain(secret);
    expect(list.body.items[0].prefix).toBe(secret.slice(0, list.body.items[0].prefix.length));

    const revoke = await request(app)
      .delete(`/api/products/${products.get('tce')!._id.toString()}/keys/${stored!._id.toString()}`)
      .set('Cookie', superCookie);
    expect(revoke.status).toBe(200);
    expect(revoke.body.key.revokedAt).toBeTruthy();
    expect(
      (await request(app).get('/api/v1/entitlements').set('Authorization', `Bearer ${secret}`))
        .status,
    ).toBe(401);
  });

  it('the catalog is Super Admin territory; everyone signed in reads the active list', async () => {
    const csm = await login(app, 'csm@example.com');
    const client = await login(app, 'alpha@example.edu');
    expect((await request(app).get('/api/products').set('Cookie', client)).body.items).toHaveLength(
      5,
    );
    expect((await request(app).post('/api/products').set('Cookie', csm).send({})).status).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/products/${products.get('tce')!._id.toString()}/keys`)
          .set('Cookie', csm)
      ).status,
    ).toBe(403);

    const sixth = await request(app)
      .post('/api/products')
      .set('Cookie', superCookie)
      .send({
        key: 'essay_scorer',
        name: 'Essay Scorer',
        deploymentModes: ['standalone'],
        billableUnit: 'essay',
      });
    expect(sixth.status).toBe(201);
    const list = await request(app).get('/api/products').set('Cookie', client);
    expect(list.body.items.map((p: { key: string }) => p.key)).toContain('essay_scorer');
    const edit = await request(app)
      .patch(`/api/products/${sixth.body.product.id}`)
      .set('Cookie', superCookie)
      .send({ active: false, subFeatures: [{ key: 'rubric_import', name: 'Rubric import' }] });
    expect(edit.status).toBe(200);
    expect(edit.body.product.active).toBe(false);
    const hidden = await request(app).get('/api/products').set('Cookie', client);
    expect(hidden.body.items.map((p: { key: string }) => p.key)).not.toContain('essay_scorer');
    const subs = await request(app)
      .get(`/api/institutions/${instId}/subscriptions`)
      .set('Cookie', client);
    expect(subs.body.items.map((s: { product: { key: string } }) => s.product.key)).not.toContain(
      'essay_scorer',
    );
  });
});
