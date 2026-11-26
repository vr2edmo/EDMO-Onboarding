import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';

const app = createApp();
const STRONG = 'Str0ng-enough-pass';

let alphaId: string;
let betaId: string;
let superCookie: string;
let adminCookie: string;
let alphaCookie: string;

describe('EDMO staff management', () => {
  beforeEach(async () => {
    const alpha = await makeInstitution('Alpha University');
    const beta = await makeInstitution('Beta College');
    alphaId = alpha._id.toString();
    betaId = beta._id.toString();
    await makeUser('super@example.com', 'super_admin');
    await makeUser('csm@example.com', 'admin', null, { assignedInstitutionIds: [alpha._id] });
    await makeUser('alpha@example.edu', 'client_admin', alpha._id);
    superCookie = await login(app, 'super@example.com');
    adminCookie = await login(app, 'csm@example.com');
    alphaCookie = await login(app, 'alpha@example.edu');
  });

  it('is Super Admin only', async () => {
    for (const cookie of [adminCookie, alphaCookie]) {
      expect((await request(app).get('/api/staff').set('Cookie', cookie)).status).toBe(403);
      expect(
        (
          await request(app)
            .post('/api/staff')
            .set('Cookie', cookie)
            .send({ email: 'x@example.com', name: 'X', password: STRONG, role: 'admin' })
        ).status,
      ).toBe(403);
    }
  });

  it('lists staff with their assigned institutions by name', async () => {
    const res = await request(app).get('/api/staff').set('Cookie', superCookie);
    expect(res.status).toBe(200);
    const csm = res.body.items.find((u: { email: string }) => u.email === 'csm@example.com');
    expect(csm.assignedInstitutions).toEqual([{ id: alphaId, name: 'Alpha University' }]);
    expect(res.body.items.some((u: { email: string }) => u.email === 'alpha@example.edu')).toBe(
      false,
    );
  });

  it('creates an Admin with assignments and the assignment takes effect immediately', async () => {
    const res = await request(app)
      .post('/api/staff')
      .set('Cookie', superCookie)
      .send({
        email: 'New.CSM@example.com',
        name: 'New CSM',
        password: STRONG,
        role: 'admin',
        assignedInstitutionIds: [betaId],
      });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'new.csm@example.com', role: 'admin' });
    expect(res.body.user.assignedInstitutions).toEqual([{ id: betaId, name: 'Beta College' }]);

    const cookie = await login(app, 'new.csm@example.com', STRONG);
    const list = await request(app).get('/api/institutions').set('Cookie', cookie);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([betaId]);
    expect(
      (await request(app).get(`/api/institutions/${alphaId}`).set('Cookie', cookie)).status,
    ).toBe(403);

    const unknown = await request(app)
      .post('/api/staff')
      .set('Cookie', superCookie)
      .send({
        email: 'other@example.com',
        name: 'Other',
        password: STRONG,
        role: 'admin',
        assignedInstitutionIds: ['000000000000000000000000'],
      });
    expect(unknown.status).toBe(400);
  });

  it('updates assignments, role and status, and audits the change', async () => {
    const list = await request(app).get('/api/staff').set('Cookie', superCookie);
    const csm = list.body.items.find((u: { email: string }) => u.email === 'csm@example.com');

    const reassigned = await request(app)
      .patch(`/api/staff/${csm.id}`)
      .set('Cookie', superCookie)
      .send({ assignedInstitutionIds: [betaId] });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.user.assignedInstitutionIds).toEqual([betaId]);
    // The existing session follows the assignment on its next request.
    expect(
      (await request(app).get(`/api/institutions/${alphaId}`).set('Cookie', adminCookie)).status,
    ).toBe(403);
    expect(
      (await request(app).get(`/api/institutions/${betaId}`).set('Cookie', adminCookie)).status,
    ).toBe(200);

    const disabled = await request(app)
      .patch(`/api/staff/${csm.id}`)
      .set('Cookie', superCookie)
      .send({ status: 'disabled' });
    expect(disabled.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set('Cookie', adminCookie)).status).toBe(401);

    const entries = await AuditLog.find({ action: 'user_update', 'target.id': csm.id }).sort({
      createdAt: 1,
    });
    expect(entries).toHaveLength(2);
    expect(entries[0]!.oldValue).toEqual({ assignedInstitutionIds: [alphaId] });
    expect(entries[0]!.newValue).toEqual({ assignedInstitutionIds: [betaId] });
    expect(entries[1]!.newValue).toEqual({ status: 'disabled' });
    expect(entries[1]!.institutionId).toBeNull();
  });

  it('refuses to disable yourself or remove the last Super Admin', async () => {
    const me = await request(app).get('/api/auth/me').set('Cookie', superCookie);
    const self = await request(app)
      .patch(`/api/staff/${me.body.user.id}`)
      .set('Cookie', superCookie)
      .send({ status: 'disabled' });
    expect(self.status).toBe(400);
    const demote = await request(app)
      .patch(`/api/staff/${me.body.user.id}`)
      .set('Cookie', superCookie)
      .send({ role: 'admin' });
    expect(demote.status).toBe(400);
  });

  it('does not expose Client Admins through the staff routes', async () => {
    const list = await request(app)
      .get(`/api/institutions/${alphaId}/users`)
      .set('Cookie', superCookie);
    const alpha = list.body.items[0];
    const res = await request(app)
      .patch(`/api/staff/${alpha.id}`)
      .set('Cookie', superCookie)
      .send({ status: 'disabled' });
    expect(res.status).toBe(404);
  });
});
