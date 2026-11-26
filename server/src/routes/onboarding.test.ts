import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { Institution } from '../models/Institution.js';
import { Notification } from '../models/Notification.js';
import { ProductUserModel } from '../models/ProductUser.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import { startMailCatcher } from '../test/mail.js';
import { enterContract, seedProducts } from '../test/phase1.js';
import { notifyStuckSteps } from '../services/onboarding.js';
import type { ProductDoc } from '../models/Product.js';

/**
 * Phase 6: the onboarding checklist (computed steps, owners, due dates, blocked, manual
 * completion), the go-live check and go-live, the portfolio with its stuck flags, and
 * view-as sessions that are read-only and audited.
 */

const app = createApp();
const DAY_MS = 86_400_000;
let catcher: Awaited<ReturnType<typeof startMailCatcher>>;
let alphaId: string;
let betaId: string;
let superCookie: string;
let adminCookie: string; // EDMO Admin assigned to Alpha
let alphaCookie: string; // Alpha's Client Admin
let products: Map<string, ProductDoc>;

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
  await Institution.updateOne({ _id: alpha._id }, { $set: { state: null } });
  await makeUser('super@example.com', 'super_admin');
  await makeUser('csm@example.com', 'admin', null, { assignedInstitutionIds: [alpha._id] });
  await makeUser('alpha@example.edu', 'client_admin', alpha._id);
  await makeUser('beta@example.edu', 'client_admin', beta._id);
  superCookie = await login(app, 'super@example.com');
  adminCookie = await login(app, 'csm@example.com');
  alphaCookie = await login(app, 'alpha@example.edu');
  products = await seedProducts();
});

const base = () => `/api/institutions/${alphaId}/onboarding`;

async function checklist(cookie = alphaCookie) {
  const res = await request(app).get(base()).set('Cookie', cookie);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.onboarding as {
    status: string;
    steps: {
      key: string;
      status: string;
      owner: { id: string; name: string } | null;
      dueDate: string | null;
      blockedReason: string | null;
      remaining: string[];
      stuck: boolean;
      canCompleteManually: boolean;
    }[];
    progress: { done: number; total: number };
    stuck: boolean;
    canGoLive: boolean;
    goLiveCheck: { ok: boolean; simulated: boolean; results: { message: string }[] } | null;
  };
}

const step = (state: Awaited<ReturnType<typeof checklist>>, key: string) =>
  state.steps.find((s) => s.key === key)!;

async function patchStep(key: string, body: Record<string, unknown>, cookie = alphaCookie) {
  return request(app).patch(`${base()}/steps/${key}`).set('Cookie', cookie).send(body);
}

async function completeProfile() {
  const res = await request(app)
    .patch(`/api/institutions/${alphaId}`)
    .set('Cookie', alphaCookie)
    .send({
      state: 'tx',
      contacts: [{ name: 'Dana Registrar', email: 'Dana@Alpha.edu', title: 'Registrar' }],
    });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.institution;
}

/** Two verified records, so the catalog step counts as done. */
async function verifyCatalog() {
  for (const values of [
    { courseCode: 'MATH 2413', title: 'Calculus I', creditsMin: 4 },
    { courseCode: 'ENGL 1301', title: 'Composition I', creditsMin: 3 },
  ]) {
    const created = await request(app)
      .post(`/api/institutions/${alphaId}/records`)
      .set('Cookie', alphaCookie)
      .send({ bucket: 'course', values });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const verified = await request(app)
      .post(`/api/institutions/${alphaId}/records/${created.body.record.id}/verify`)
      .set('Cookie', alphaCookie);
    expect(verified.status).toBe(200);
  }
}

describe('onboarding checklist', () => {
  it('computes every step from the data and hides the ones that do not apply', async () => {
    const state = await checklist();
    expect(state.status).toBe('onboarding');
    expect(state.steps.map((s) => s.key)).toEqual([
      'profile',
      'contract',
      'catalog',
      'connectors',
      'goLive',
    ]);
    expect(state.progress).toEqual({ done: 0, total: 5 });
    expect(step(state, 'profile').remaining).toEqual([
      'Set the state',
      'Add at least one main contact',
    ]);
    expect(step(state, 'contract').status).toBe('not_started');
    expect(step(state, 'goLive').remaining[0]).toMatch(
      /^Finish: Institution profile, Contract review/,
    );
    expect(state.canGoLive).toBe(false);
    expect(state.stuck).toBe(false);

    // The profile step: state and a contact, entered on the profile card.
    const institution = await completeProfile();
    expect(institution.contacts).toEqual([
      { name: 'Dana Registrar', email: 'dana@alpha.edu', title: 'Registrar' },
    ]);
    expect(step(await checklist(), 'profile').status).toBe('done');
    const audit = await AuditLog.findOne({ institutionId: alphaId, action: 'institution_update' });
    expect(audit?.newValue).toMatchObject({ state: 'TX' });

    // The contract step follows EDMO entering the contract.
    await enterContract(app, adminCookie, alphaId, [
      {
        productId: products.get('tce')!._id.toString(),
        contractedVolume: 500,
        ratePerUnit: 4,
        subFeatures: [],
      },
    ]);
    expect(step(await checklist(), 'contract').status).toBe('done');

    // The catalog step follows the records.
    await verifyCatalog();
    const after = await checklist();
    expect(step(after, 'catalog').status).toBe('done');
    expect(after.progress).toEqual({ done: 3, total: 5 });

    // Product users appears only once a product is standalone, and is done once it has a user.
    const tce = products.get('tce')!._id.toString();
    const mode = await request(app)
      .patch(`/api/institutions/${alphaId}/subscriptions/${tce}`)
      .set('Cookie', alphaCookie)
      .send({ deploymentMode: 'standalone' });
    expect(mode.status, JSON.stringify(mode.body)).toBe(200);
    let withUsers = await checklist();
    expect(step(withUsers, 'productUsers')).toMatchObject({
      status: 'not_started',
      remaining: ['Add at least one user for Transfer Credit Evaluator'],
    });
    await ProductUserModel.create({
      institutionId: alphaId,
      productId: tce,
      email: 'rae@alpha.edu',
      name: 'Rae',
      roles: ['registrar'],
      status: 'active',
    });
    withUsers = await checklist();
    expect(step(withUsers, 'productUsers').status).toBe('done');
  });

  it('lets a Client Admin assign owners and due dates, block a step, and mark connectors done by hand', async () => {
    const csm = (
      await request(app).get(`/api/institutions/${alphaId}/staff`).set('Cookie', alphaCookie)
    ).body.items[0] as { id: string; name: string };

    const assigned = await patchStep('contract', { ownerId: csm.id, dueDate: '2026-12-31' });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(step(assigned.body.onboarding, 'contract')).toMatchObject({
      owner: { id: csm.id, name: 'csm' },
      dueDate: '2026-12-31',
    });
    // The new owner hears about it, in the bell and by email.
    const note = await Notification.findOne({ kind: 'checklist_assigned' });
    expect(note?.title).toBe('You own "Contract review" for Alpha University');
    expect(catcher.mails).toHaveLength(1);
    expect(catcher.mails[0]!.to).toEqual(['csm@example.com']);

    // Only people with access to the institution can own a step.
    const stranger = await patchStep('contract', {
      ownerId: (
        await request(app).get(`/api/institutions/${betaId}/users`).set('Cookie', superCookie)
      ).body.items[0].id,
    });
    expect(stranger.status).toBe(400);

    const blocked = await patchStep('catalog', { blockedReason: 'Waiting for the 2027 catalog' });
    expect(step(blocked.body.onboarding, 'catalog')).toMatchObject({
      status: 'blocked',
      blockedReason: 'Waiting for the 2027 catalog',
    });
    const unblocked = await patchStep('catalog', { blockedReason: null });
    expect(step(unblocked.body.onboarding, 'catalog').status).toBe('not_started');

    // Steps the data decides cannot be ticked by hand; connectors can ("none needed").
    const refused = await patchStep('profile', { completed: true });
    expect(refused.status).toBe(400);
    const done = await patchStep('connectors', { completed: true });
    expect(step(done.body.onboarding, 'connectors')).toMatchObject({
      status: 'done',
      completedManually: { by: { name: 'alpha' } },
    });

    const audits = await AuditLog.find({ institutionId: alphaId, action: 'checklist_update' }).sort(
      {
        createdAt: 1,
      },
    );
    expect(audits.map((a) => a.target.label)).toEqual([
      'Contract review',
      'Catalog and policies',
      'Catalog and policies',
      'Connectors',
    ]);
    expect(audits[0]!.newValue).toMatchObject({ owner: 'csm', dueDate: '2026-12-31' });

    // A delegate without institution.manage cannot touch the checklist; EDMO can.
    await makeUser('reviewer@example.edu', 'delegate', alphaId as never, {
      grants: [{ permission: 'catalog.verify', resourceType: null, resourceId: null }],
    });
    const reviewer = await login(app, 'reviewer@example.edu');
    expect((await patchStep('contract', { dueDate: null }, reviewer)).status).toBe(403);
    expect((await patchStep('contract', { dueDate: null }, adminCookie)).status).toBe(200);
  });

  it('goes live only after every step is done and the simulated check passed, EDMO only', async () => {
    // Nothing is on: the check fails and says why.
    const failed = await request(app).post(`${base()}/check`).set('Cookie', adminCookie);
    expect(failed.status).toBe(200);
    expect(failed.body.onboarding.goLiveCheck).toMatchObject({
      ok: false,
      simulated: true,
      results: [{ ok: false, message: expect.stringContaining('No product is turned on') }],
    });

    const early = await request(app).post(`${base()}/go-live`).set('Cookie', adminCookie);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('checklist_incomplete');
    expect(early.body.error.message).toContain('Institution profile');

    // Finish every step.
    await completeProfile();
    await enterContract(app, adminCookie, alphaId, [
      {
        productId: products.get('tce')!._id.toString(),
        contractedVolume: 500,
        ratePerUnit: 4,
        subFeatures: [],
      },
    ]);
    await verifyCatalog();
    await patchStep('connectors', { completed: true });
    const state = await checklist();
    expect(state.steps.filter((s) => s.key !== 'goLive').every((s) => s.status === 'done')).toBe(
      true,
    );
    expect(state.canGoLive).toBe(false);
    expect(step(state, 'goLive').remaining).toEqual([
      'The last go-live check failed; fix it and run it again',
    ]);

    // Client Admins cannot run the check or mark go-live: that is EDMO's confirmation.
    expect((await request(app).post(`${base()}/check`).set('Cookie', alphaCookie)).status).toBe(
      403,
    );
    expect((await request(app).post(`${base()}/go-live`).set('Cookie', alphaCookie)).status).toBe(
      403,
    );

    const check = await request(app).post(`${base()}/check`).set('Cookie', adminCookie);
    expect(check.body.onboarding.goLiveCheck).toMatchObject({
      ok: true,
      simulated: true,
      results: [
        {
          productName: 'Transfer Credit Evaluator',
          ok: true,
          processed: 3,
          message: expect.stringContaining('(simulated)'),
        },
      ],
    });
    expect(check.body.onboarding.canGoLive).toBe(true);

    const live = await request(app).post(`${base()}/go-live`).set('Cookie', adminCookie);
    expect(live.status, JSON.stringify(live.body)).toBe(200);
    expect(live.body.onboarding).toMatchObject({
      status: 'live',
      liveBy: { name: 'csm' },
      progress: { done: 5, total: 5 },
    });
    const institution = await request(app)
      .get(`/api/institutions/${alphaId}`)
      .set('Cookie', alphaCookie);
    expect(institution.body.institution.onboarding.status).toBe('live');
    expect(institution.body.institution.onboarding.liveAt).toBeTruthy();

    const audits = await AuditLog.find({
      institutionId: alphaId,
      action: { $in: ['go_live_check', 'go_live'] },
    });
    expect(audits.map((a) => a.action).sort()).toEqual([
      'go_live',
      'go_live_check',
      'go_live_check',
    ]);
    const note = await Notification.findOne({ kind: 'go_live' });
    expect(note?.title).toBe('Alpha University is live');
    expect(catcher.mails.map((m) => m.subject)).toContain('Alpha University is live');

    // The checklist is closed once live.
    expect((await request(app).post(`${base()}/go-live`).set('Cookie', adminCookie)).status).toBe(
      409,
    );
    expect((await patchStep('contract', { dueDate: '2027-01-01' })).status).toBe(409);
  });
});

describe('portfolio', () => {
  it('shows every visible institution with progress, usage, requests and stuck flags', async () => {
    // Alpha has been sitting for 20 days with nothing done; Beta is fresh.
    // createdAt is immutable through Mongoose, so the driver backdates it.
    await Institution.collection.updateOne(
      { _id: new Types.ObjectId(alphaId) },
      { $set: { createdAt: new Date(Date.now() - 20 * DAY_MS) } },
    );
    await enterContract(app, adminCookie, alphaId, [
      {
        productId: products.get('tce')!._id.toString(),
        contractedVolume: 100,
        ratePerUnit: 4,
        subFeatures: [],
      },
    ]);
    await request(app)
      .post(`/api/institutions/${alphaId}/requests`)
      .set('Cookie', alphaCookie)
      .send({ type: 'other', notes: 'Can we add GPA?' });

    const asAdmin = await request(app)
      .get('/api/institutions/portfolio')
      .set('Cookie', adminCookie);
    expect(asAdmin.status).toBe(200);
    expect(asAdmin.body.items.map((r: { name: string }) => r.name)).toEqual(['Alpha University']);
    const alpha = asAdmin.body.items[0];
    expect(alpha).toMatchObject({
      progress: { done: 1, total: 5 },
      openRequests: 1,
      alerts: 0,
      usage: { productName: 'Transfer Credit Evaluator', percent: 0 },
      connectors: { total: 0 },
    });
    // The contract was just entered, so that step is done; the untouched ones are stuck.
    expect(
      alpha.stuckSteps.map((s: { key: string; idleDays: number }) => [s.key, s.idleDays]),
    ).toEqual([
      ['profile', 20],
      ['catalog', 20],
      ['connectors', 20],
    ]);

    const asSuper = await request(app)
      .get('/api/institutions/portfolio')
      .set('Cookie', superCookie);
    // Newest first, so the backdated Alpha comes last.
    expect(
      asSuper.body.items.map((r: { name: string; stuckSteps: unknown[] }) => [
        r.name,
        r.stuckSteps.length,
      ]),
    ).toEqual([
      ['Beta College', 0],
      ['Alpha University', 3],
    ]);

    // Clients do not have a portfolio.
    expect(
      (await request(app).get('/api/institutions/portfolio').set('Cookie', alphaCookie)).status,
    ).toBe(403);

    // The daily pass tells the assigned EDMO Admin once per stuck step, not every day.
    expect(await notifyStuckSteps()).toBe(3);
    const notes = await Notification.find({ kind: 'checklist_stuck' });
    expect(notes).toHaveLength(3);
    expect(notes.map((n) => n.title)).toContain(
      'Alpha University: "Institution profile" has been idle for 20 days',
    );
    expect(await notifyStuckSteps()).toBe(0);
  });
});

describe('view as', () => {
  const me = (cookie: string) => request(app).get('/api/auth/me').set('Cookie', cookie);

  it('shows an EDMO Admin the client view, read-only, and records both ends in the audit log', async () => {
    const start = await request(app)
      .post(`/api/institutions/${alphaId}/view-as`)
      .set('Cookie', adminCookie);
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(start.body.viewAs).toMatchObject({
      institutionId: alphaId,
      institutionName: 'Alpha University',
    });
    const cookie = String(start.headers['set-cookie']).split(';')[0]!;

    const session = await me(cookie);
    expect(session.body.viewAs.institutionName).toBe('Alpha University');
    expect(session.body.user).toMatchObject({
      role: 'client_admin',
      institutionId: alphaId,
      email: 'csm@example.com',
    });
    expect(session.body.user.permissions).not.toContain('institution.viewAs');
    expect(session.body.user.permissions).toContain('products.manage');

    // Reads work as the client; every write is refused with a clear reason.
    expect(
      (await request(app).get(`/api/institutions/${alphaId}/subscriptions`).set('Cookie', cookie))
        .status,
    ).toBe(200);
    expect(
      (await request(app).get(`/api/institutions/${betaId}`).set('Cookie', cookie)).status,
    ).toBe(403);
    expect(
      (await request(app).get('/api/institutions/portfolio').set('Cookie', cookie)).status,
    ).toBe(403);
    const write = await request(app)
      .patch(`/api/institutions/${alphaId}`)
      .set('Cookie', cookie)
      .send({ name: 'Renamed by mistake' });
    expect(write.status).toBe(403);
    expect(write.body.error.code).toBe('view_as_read_only');
    const nested = await request(app)
      .post(`/api/institutions/${alphaId}/view-as`)
      .set('Cookie', cookie);
    expect(nested.status).toBe(403);

    const end = await request(app).post('/api/auth/view-as/end').set('Cookie', cookie);
    expect(end.status).toBe(200);
    expect(end.body.user.role).toBe('admin');
    expect(end.body.viewAs).toBeNull();
    const back = String(end.headers['set-cookie']).split(';')[0]!;
    expect((await me(back)).body.viewAs).toBeNull();

    // The client sees both ends in their own audit log.
    const log = await request(app)
      .get(`/api/institutions/${alphaId}/audit`)
      .set('Cookie', alphaCookie);
    const viewAs = log.body.entries.filter((e: { action: string }) =>
      e.action.startsWith('view_as'),
    );
    expect(viewAs.map((e: { action: string }) => e.action)).toEqual([
      'view_as_end',
      'view_as_start',
    ]);
    expect(viewAs[1]).toMatchObject({
      user: { email: 'csm@example.com', role: 'admin' },
      target: { type: 'session', label: 'csm viewing as Client Admin' },
      newValue: { institution: 'Alpha University', readOnly: true },
    });
    expect(viewAs[0].newValue.minutes).toBe(0);
  });

  it('is only for EDMO staff assigned to the institution, and logging out closes it', async () => {
    expect(
      (await request(app).post(`/api/institutions/${betaId}/view-as`).set('Cookie', adminCookie))
        .status,
    ).toBe(403);
    expect(
      (await request(app).post(`/api/institutions/${alphaId}/view-as`).set('Cookie', alphaCookie))
        .status,
    ).toBe(403);
    const start = await request(app)
      .post(`/api/institutions/${betaId}/view-as`)
      .set('Cookie', superCookie);
    expect(start.status).toBe(200);
    const cookie = String(start.headers['set-cookie']).split(';')[0]!;
    expect((await request(app).post('/api/auth/logout').set('Cookie', cookie)).status).toBe(204);
    const actions = (await AuditLog.find({ institutionId: betaId }).sort({ createdAt: 1 })).map(
      (a) => a.action,
    );
    expect(actions).toEqual(['view_as_start', 'view_as_end']);
  });
});
