import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { Notification } from '../models/Notification.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';

const app = createApp();
let alphaId: string;
let csmCookie: string;
let alphaCookie: string;
let betaCookie: string;
const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

beforeEach(async () => {
  const alpha = await makeInstitution('Alpha University');
  const beta = await makeInstitution('Beta College');
  alphaId = alpha._id.toString();
  await makeUser('csm@example.com', 'admin', null, { assignedInstitutionIds: [alpha._id] });
  await makeUser('alpha@example.edu', 'client_admin', alpha._id);
  await makeUser('beta@example.edu', 'client_admin', beta._id);
  csmCookie = await login(app, 'csm@example.com');
  alphaCookie = await login(app, 'alpha@example.edu');
  betaCookie = await login(app, 'beta@example.edu');
});

const base = () => `/api/institutions/${alphaId}/invoices`;

describe('invoices', () => {
  it('EDMO uploads an invoice PDF; the client lists it, downloads it and is notified', async () => {
    const up = await request(app)
      .post(base())
      .set('Cookie', csmCookie)
      .field('number', 'INV-2026-001')
      .field('periodStart', '2026-07-01')
      .field('periodEnd', '2026-09-30')
      .field('amount', '12750.5')
      .field('status', 'issued')
      .attach('file', pdf, { filename: 'INV-2026-001.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    expect(up.body.invoice).toMatchObject({
      number: 'INV-2026-001',
      amount: 12750.5,
      status: 'issued',
    });
    expect(up.body.invoice.file.filename).toBe('INV-2026-001.pdf');

    const list = await request(app).get(base()).set('Cookie', alphaCookie);
    expect(list.body.items).toHaveLength(1);
    const file = await request(app)
      .get(`${base()}/${up.body.invoice.id}/file`)
      .set('Cookie', alphaCookie);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(await Notification.countDocuments({ kind: 'invoice_create' })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'invoice_create' })).toBe(1);

    const dup = await request(app)
      .post(base())
      .set('Cookie', csmCookie)
      .field('number', 'INV-2026-001')
      .field('periodStart', '2026-10-01')
      .field('periodEnd', '2026-12-31')
      .field('amount', '1');
    expect(dup.status).toBe(409);
  });

  it('is staff-only to write and tenant-isolated to read', async () => {
    const denied = await request(app)
      .post(base())
      .set('Cookie', alphaCookie)
      .field('number', 'X')
      .field('periodStart', '2026-07-01')
      .field('periodEnd', '2026-07-31')
      .field('amount', '1');
    expect(denied.status).toBe(403);
    expect((await request(app).get(base()).set('Cookie', betaCookie)).status).toBe(403);
    const bad = await request(app)
      .post(base())
      .set('Cookie', csmCookie)
      .field('number', 'INV-X')
      .field('periodStart', '2026-07-01')
      .field('periodEnd', '2026-06-01')
      .field('amount', '1');
    expect(bad.status).toBe(400);
  });

  it('updates the status with an audit entry', async () => {
    const up = await request(app)
      .post(base())
      .set('Cookie', csmCookie)
      .field('number', 'INV-2')
      .field('periodStart', '2026-07-01')
      .field('periodEnd', '2026-07-31')
      .field('amount', '100');
    const paid = await request(app)
      .patch(`${base()}/${up.body.invoice.id}`)
      .set('Cookie', csmCookie)
      .send({ status: 'paid' });
    expect(paid.status).toBe(200);
    expect(paid.body.invoice.status).toBe('paid');
    const audit = await AuditLog.findOne({ action: 'invoice_update' });
    expect(audit?.oldValue).toEqual({ status: 'issued' });
    expect(audit?.newValue).toEqual({ status: 'paid' });
    expect(
      (
        await request(app)
          .patch(`${base()}/${up.body.invoice.id}`)
          .set('Cookie', alphaCookie)
          .send({ status: 'paid' })
      ).status,
    ).toBe(403);
  });
});
