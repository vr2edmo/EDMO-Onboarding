import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import { login, makeInstitution, makeUser, PASSWORD } from '../test/helpers.js';

const app = createApp();

let alphaId: string;
let betaId: string;
let superCookie: string;
let adminCookie: string;
let alphaCookie: string;
let delegateCookie: string;

const STRONG = 'Str0ng-enough-pass';

describe('tenant isolation and permissions', () => {
  beforeEach(async () => {
    const alpha = await makeInstitution('Alpha University');
    const beta = await makeInstitution('Beta College');
    alphaId = alpha._id.toString();
    betaId = beta._id.toString();
    await makeUser('super@example.com', 'super_admin');
    // The EDMO Admin is assigned to Alpha only.
    await makeUser('csm@example.com', 'admin', null, { assignedInstitutionIds: [alpha._id] });
    await makeUser('alpha@example.edu', 'client_admin', alpha._id);
    await makeUser('beta@example.edu', 'client_admin', beta._id);
    // A delegate at Alpha who may only verify catalog data.
    await makeUser('reviewer@example.edu', 'delegate', alpha._id, {
      grants: [{ permission: 'catalog.verify', resourceType: null, resourceId: null }],
    });
    superCookie = await login(app, 'super@example.com');
    adminCookie = await login(app, 'csm@example.com');
    alphaCookie = await login(app, 'alpha@example.edu');
    delegateCookie = await login(app, 'reviewer@example.edu');
  });

  it('requires a session on every institution route', async () => {
    const routes = [
      request(app).get('/api/institutions'),
      request(app).post('/api/institutions').send({}),
      request(app).get(`/api/institutions/${alphaId}`),
      request(app).patch(`/api/institutions/${alphaId}`).send({}),
      request(app).get(`/api/institutions/${alphaId}/users`),
      request(app).post(`/api/institutions/${alphaId}/users`).send({}),
      request(app).get(`/api/institutions/${alphaId}/audit`),
      request(app).get('/api/staff'),
    ];
    for (const r of await Promise.all(routes)) {
      expect(r.status).toBe(401);
    }
  });

  it('lets a Client Admin read and edit only their own institution', async () => {
    const own = await request(app).get(`/api/institutions/${alphaId}`).set('Cookie', alphaCookie);
    expect(own.status).toBe(200);
    expect(own.body.institution.name).toBe('Alpha University');

    const other = await request(app).get(`/api/institutions/${betaId}`).set('Cookie', alphaCookie);
    expect(other.status).toBe(403);

    const otherUsers = await request(app)
      .get(`/api/institutions/${betaId}/users`)
      .set('Cookie', alphaCookie);
    expect(otherUsers.status).toBe(403);

    const otherEdit = await request(app)
      .patch(`/api/institutions/${betaId}`)
      .set('Cookie', alphaCookie)
      .send({ name: 'Hijacked' });
    expect(otherEdit.status).toBe(403);
    const betaAfter = await request(app)
      .get(`/api/institutions/${betaId}`)
      .set('Cookie', superCookie);
    expect(betaAfter.body.institution.name).toBe('Beta College');

    const ownEdit = await request(app)
      .patch(`/api/institutions/${alphaId}`)
      .set('Cookie', alphaCookie)
      .send({ catalogYear: '2027-2028', state: 'ca' });
    expect(ownEdit.status).toBe(200);
    expect(ownEdit.body.institution).toMatchObject({ catalogYear: '2027-2028', state: 'CA' });
    const audit = await AuditLog.findOne({ action: 'institution_update' });
    expect(audit?.oldValue).toMatchObject({ catalogYear: '2026-2027', state: 'TX' });
    expect(audit?.newValue).toMatchObject({ catalogYear: '2027-2028', state: 'CA' });
  });

  it('lets an EDMO Admin reach only assigned institutions, on every workspace route', async () => {
    const list = await request(app).get('/api/institutions').set('Cookie', adminCookie);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([alphaId]);

    const assigned = await request(app)
      .get(`/api/institutions/${alphaId}`)
      .set('Cookie', adminCookie);
    expect(assigned.status).toBe(200);
    const edit = await request(app)
      .patch(`/api/institutions/${alphaId}`)
      .set('Cookie', adminCookie)
      .send({ state: 'ny' });
    expect(edit.status).toBe(200);

    const unassigned = [
      request(app).get(`/api/institutions/${betaId}`),
      request(app).patch(`/api/institutions/${betaId}`).send({ state: 'ny' }),
      request(app).get(`/api/institutions/${betaId}/users`),
      request(app).get(`/api/institutions/${betaId}/metrics`),
      request(app).get(`/api/institutions/${betaId}/sources`),
      request(app).get(`/api/institutions/${betaId}/records/counts`),
      request(app).get(`/api/institutions/${betaId}/jobs`),
      request(app).get(`/api/institutions/${betaId}/audit`),
      request(app).get(`/api/institutions/${betaId}/export?buckets=course`),
    ];
    for (const r of await Promise.all(unassigned.map((q) => q.set('Cookie', adminCookie)))) {
      expect(r.status).toBe(403);
    }

    // Assigning Beta opens it on the next request; no new sign-in needed.
    await User.updateOne(
      { email: 'csm@example.com' },
      { $addToSet: { assignedInstitutionIds: betaId } },
    );
    const now = await request(app).get(`/api/institutions/${betaId}`).set('Cookie', adminCookie);
    expect(now.status).toBe(200);
  });

  it("lists only the Client Admin's own institution, and all for a Super Admin", async () => {
    const mine = await request(app).get('/api/institutions').set('Cookie', alphaCookie);
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((i: { name: string }) => i.name)).toEqual(['Alpha University']);

    const all = await request(app).get('/api/institutions').set('Cookie', superCookie);
    expect(all.body.items).toHaveLength(2);
    const alphaRow = all.body.items.find((i: { id: string }) => i.id === alphaId);
    expect(alphaRow.adminCount).toBe(1); // the delegate is not a Client Admin
  });

  it('limits a delegate to their grants: catalog review yes, everything else no', async () => {
    const counts = await request(app)
      .get(`/api/institutions/${alphaId}/records/counts`)
      .set('Cookie', delegateCookie);
    expect(counts.status).toBe(200);
    const sources = await request(app)
      .get(`/api/institutions/${alphaId}/sources`)
      .set('Cookie', delegateCookie);
    expect(sources.status).toBe(200); // viewing sources is implied by verifying

    const denied = [
      request(app).patch(`/api/institutions/${alphaId}`).send({ state: 'ny' }), // institution.manage
      request(app).get(`/api/institutions/${alphaId}/users`), // team.view
      request(app).get(`/api/institutions/${alphaId}/audit`), // audit.view
      request(app).get(`/api/institutions/${alphaId}/export?buckets=course`), // catalog.manage
      request(app).post(`/api/institutions/${alphaId}/sources/url`).send({}), // catalog.manage
      request(app).get(`/api/institutions/${betaId}/records/counts`), // another institution
    ];
    for (const r of await Promise.all(denied.map((q) => q.set('Cookie', delegateCookie)))) {
      expect(r.status).toBe(403);
    }
    // The institution's name and profile basics are visible to anyone with tenant access:
    // every screen's shell shows them.
    const list = await request(app).get('/api/institutions').set('Cookie', delegateCookie);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([alphaId]);
    const own = await request(app)
      .get(`/api/institutions/${alphaId}`)
      .set('Cookie', delegateCookie);
    expect(own.status).toBe(200);
  });

  it('blocks a Client Admin from creating institutions or Client Admins', async () => {
    const create = await request(app)
      .post('/api/institutions')
      .set('Cookie', alphaCookie)
      .send({ name: 'Gamma Tech', catalogYear: '2026-2027', termSystem: 'quarter' });
    expect(create.status).toBe(403);

    const addUser = await request(app)
      .post(`/api/institutions/${alphaId}/users`)
      .set('Cookie', alphaCookie)
      .send({ email: 'new@example.edu', name: 'New', password: STRONG });
    expect(addUser.status).toBe(403);
  });

  it('lets an EDMO Admin create an institution (auto-assigned) and provision its Client Admin', async () => {
    const create = await request(app)
      .post('/api/institutions')
      .set('Cookie', adminCookie)
      .send({ name: 'Gamma Tech', catalogYear: '2026', termSystem: 'quarter', state: 'wa' });
    expect(create.status).toBe(201);
    expect(create.body.institution).toMatchObject({ name: 'Gamma Tech', state: 'WA' });
    const gammaId = create.body.institution.id;

    const me = await request(app).get('/api/auth/me').set('Cookie', adminCookie);
    expect(me.body.user.assignedInstitutionIds).toContain(gammaId);

    const addUser = await request(app)
      .post(`/api/institutions/${gammaId}/users`)
      .set('Cookie', adminCookie)
      .send({ email: 'Gamma@Example.edu', name: 'Gamma Registrar', password: STRONG });
    expect(addUser.status).toBe(201);
    expect(addUser.body.user).toMatchObject({
      email: 'gamma@example.edu',
      role: 'client_admin',
      institutionId: gammaId,
      status: 'active',
    });

    const dup = await request(app)
      .post(`/api/institutions/${gammaId}/users`)
      .set('Cookie', superCookie)
      .send({ email: 'gamma@example.edu', name: 'Again', password: STRONG });
    expect(dup.status).toBe(409);

    // The new Client Admin can sign in and sees only Gamma Tech.
    const gammaCookie = await login(app, 'gamma@example.edu', STRONG);
    const list = await request(app).get('/api/institutions').set('Cookie', gammaCookie);
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([gammaId]);
    const alpha = await request(app).get(`/api/institutions/${alphaId}`).set('Cookie', gammaCookie);
    expect(alpha.status).toBe(403);

    const actions = (await AuditLog.find({ userEmail: 'csm@example.com' })).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['institution_create', 'user_create']));
  });

  it('enforces the password rules when provisioning', async () => {
    for (const password of ['short1', 'nodigitsatall', 'password123']) {
      const res = await request(app)
        .post(`/api/institutions/${alphaId}/users`)
        .set('Cookie', superCookie)
        .send({ email: 'weak@example.edu', name: 'Weak', password });
      expect(res.status).toBe(400);
      expect(res.body.error.issues[0].path).toBe('password');
    }
  });

  it('validates create payloads', async () => {
    const res = await request(app)
      .post('/api/institutions')
      .set('Cookie', superCookie)
      .send({ name: 'X', catalogYear: 'next year', termSystem: 'trimester' });
    expect(res.status).toBe(400);
    const paths = res.body.error.issues.map((i: { path: string }) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['name', 'catalogYear', 'termSystem']));
  });

  it('returns 404 for a malformed or unknown institution id', async () => {
    const bad = await request(app).get('/api/institutions/not-an-id').set('Cookie', superCookie);
    expect(bad.status).toBe(404);
    const missing = await request(app)
      .get('/api/institutions/000000000000000000000000')
      .set('Cookie', superCookie);
    expect(missing.status).toBe(404);
  });

  it('shows the Client Admin which EDMO Admins are assigned', async () => {
    const res = await request(app)
      .get(`/api/institutions/${alphaId}/staff`)
      .set('Cookie', alphaCookie);
    expect(res.status).toBe(200);
    expect(res.body.items.map((u: { email: string }) => u.email)).toEqual(['csm@example.com']);
    const beta = await request(app)
      .get(`/api/institutions/${betaId}/staff`)
      .set('Cookie', superCookie);
    expect(beta.body.items).toEqual([]);
  });

  it('keeps the test password usable for the seeded accounts', () => {
    expect(PASSWORD.length).toBeGreaterThan(0);
  });
});
