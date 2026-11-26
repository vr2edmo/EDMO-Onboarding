import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import { enterContract, lineFor, seedProducts, TERM } from '../test/phase1.js';
import type { ProductDoc } from '../models/Product.js';

const app = createApp();
let instId: string;
let superCookie: string;
let clientCookie: string;
let products: Map<string, ProductDoc>;

beforeEach(async () => {
  const inst = await makeInstitution('Alpha University');
  instId = inst._id.toString();
  await makeUser('super@example.com', 'super_admin');
  await makeUser('alpha@example.edu', 'client_admin', inst._id);
  superCookie = await login(app, 'super@example.com');
  clientCookie = await login(app, 'alpha@example.edu');
  products = await seedProducts();
});

const base = () => `/api/institutions/${instId}/contracts`;

describe('contracts', () => {
  it('fills the line defaults from the product and the contract', async () => {
    const res = await request(app)
      .post(base())
      .set('Cookie', superCookie)
      .send({
        sowReference: 'SOW-2026-01',
        ...TERM,
        notes: 'Signed 2026-05-01',
        lines: [
          {
            productId: products.get('tce')!._id.toString(),
            contractedVolume: 2500,
            ratePerUnit: 3.75,
          },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.contract).toMatchObject({
      version: 1,
      status: 'current',
      sowReference: 'SOW-2026-01',
    });
    expect(res.body.contract.lines[0]).toMatchObject({
      productKey: 'tce',
      productName: 'Transfer Credit Evaluator',
      billableUnit: 'transcript',
      contractedVolume: 2500,
      ratePerUnit: 3.75,
      overageRate: 3.75,
      startDate: TERM.startDate,
      endDate: TERM.endDate,
    });
    expect(await AuditLog.countDocuments({ action: 'contract_create' })).toBe(1);
  });

  it('is entered by EDMO staff only; the client reads it', async () => {
    const denied = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ sowReference: 'X', ...TERM, lines: [] });
    expect(denied.status).toBe(403);
    await enterContract(app, superCookie, instId, [lineFor(products.get('gpa')!)]);
    const list = await request(app).get(base()).set('Cookie', clientCookie);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
  });

  it('validates dates, duplicate products, unknown sub-features and duplicate SOW references', async () => {
    const tce = products.get('tce')!;
    const badDates = await request(app)
      .post(base())
      .set('Cookie', superCookie)
      .send({ sowReference: 'A', startDate: '2026-06-01', endDate: '2026-01-01', lines: [] });
    expect(badDates.status).toBe(400);
    const dup = await request(app)
      .post(base())
      .set('Cookie', superCookie)
      .send({ sowReference: 'A', ...TERM, lines: [lineFor(tce), lineFor(tce)] });
    expect(dup.status).toBe(400);
    const feature = await request(app)
      .post(base())
      .set('Cookie', superCookie)
      .send({ sowReference: 'A', ...TERM, lines: [lineFor(tce, 10, ['no_such_feature'])] });
    expect(feature.status).toBe(400);
    await enterContract(app, superCookie, instId, [lineFor(tce)], 'A');
    const again = await request(app)
      .post(base())
      .set('Cookie', superCookie)
      .send({ sowReference: 'A', ...TERM, lines: [lineFor(tce)] });
    expect(again.status).toBe(409);
  });

  it('an amendment is a new version; only the current one can be amended', async () => {
    const v1 = await enterContract(app, superCookie, instId, [lineFor(products.get('tce')!)]);
    const v2 = await request(app)
      .post(`${base()}/${v1.id}/amend`)
      .set('Cookie', superCookie)
      .send({
        ...TERM,
        amendmentNote: 'More volume',
        lines: [lineFor(products.get('tce')!, 9000)],
      });
    expect(v2.status).toBe(201);
    expect(v2.body.contract).toMatchObject({
      version: 2,
      supersedes: v1.id,
      amendmentNote: 'More volume',
    });
    const stale = await request(app)
      .post(`${base()}/${v1.id}/amend`)
      .set('Cookie', superCookie)
      .send({ ...TERM, lines: [] });
    expect(stale.status).toBe(409);
    // Removing the only line ends the subscription.
    const v3 = await request(app)
      .post(`${base()}/${v2.body.contract.id}/amend`)
      .set('Cookie', superCookie)
      .send({ ...TERM, amendmentNote: 'Drops TCE', lines: [] });
    expect(v3.status).toBe(201);
    const subs = await request(app)
      .get(`/api/institutions/${instId}/subscriptions`)
      .set('Cookie', clientCookie);
    const tce = subs.body.items.find((s: { product: { key: string } }) => s.product.key === 'tce');
    expect(tce).toMatchObject({ status: 'ended', contracted: false });
  });

  it('stores the SOW PDF and serves it back; rejects other files', async () => {
    const v1 = await enterContract(app, superCookie, instId, [lineFor(products.get('tce')!)]);
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
    const up = await request(app)
      .post(`${base()}/${v1.id}/sow`)
      .set('Cookie', superCookie)
      .attach('file', pdf, { filename: 'SOW signed.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(200);
    expect(up.body.contract.sowFile).toMatchObject({
      filename: 'SOW signed.pdf',
      sizeBytes: pdf.length,
    });
    const down = await request(app).get(`${base()}/${v1.id}/sow`).set('Cookie', clientCookie);
    expect(down.status).toBe(200);
    expect(down.headers['content-type']).toContain('application/pdf');
    const bad = await request(app)
      .post(`${base()}/${v1.id}/sow`)
      .set('Cookie', superCookie)
      .attach('file', Buffer.from('hello'), {
        filename: 'notes.pdf',
        contentType: 'application/pdf',
      });
    expect(bad.status).toBe(415);
    expect(
      (
        await request(app)
          .post(`${base()}/${v1.id}/sow`)
          .set('Cookie', clientCookie)
          .attach('file', pdf, 'x.pdf')
      ).status,
    ).toBe(403);
  });
});
