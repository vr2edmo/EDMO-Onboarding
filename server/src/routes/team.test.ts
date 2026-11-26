import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import { login, makeInstitution, makeUser } from '../test/helpers.js';
import { startMailCatcher } from '../test/mail.js';
import { assertGrantable } from '../services/team.js';
import { toPublicUser } from '../models/User.js';

const app = createApp();
const PASSWORD = 'Delegate-pass-2026';
let catcher: Awaited<ReturnType<typeof startMailCatcher>>;
let alphaId: string;
let betaId: string;
let clientCookie: string;
let betaCookie: string;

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
  await makeUser('alpha@example.edu', 'client_admin', alpha._id);
  await makeUser('beta@example.edu', 'client_admin', beta._id);
  clientCookie = await login(app, 'alpha@example.edu');
  betaCookie = await login(app, 'beta@example.edu');
});

const base = () => `/api/institutions/${alphaId}/team/delegates`;
const grant = (permission: string) => ({ permission, resourceType: null, resourceId: null });

function linkToken(text: string): string {
  const m = /\/invite\/([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error(`No invite link in:\n${text}`);
  return m[1]!;
}

describe('delegates', () => {
  it('invites a delegate by email; the link sets a password and signs them in with only their grants', async () => {
    const res = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({
        email: 'Reviewer@Example.edu',
        name: 'Pat Reviewer',
        grants: [grant('catalog.verify')],
      });
    expect(res.status).toBe(201);
    expect(res.body.delegate).toMatchObject({
      email: 'reviewer@example.edu',
      role: 'delegate',
      passwordPending: true,
      invite: { status: 'pending' },
    });
    expect(catcher.mails).toHaveLength(1);
    expect(catcher.mails[0]!.to).toEqual(['reviewer@example.edu']);
    const token = linkToken(catcher.mails[0]!.text);

    // Signing in before setting a password is refused with a clear reason.
    const early = await request(app)
      .post('/api/auth/login')
      .send({ email: 'reviewer@example.edu', password: PASSWORD });
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('password_not_set');

    const preview = await request(app).get(`/api/invites/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.invite).toMatchObject({
      institutionName: 'Alpha University',
      invitedBy: 'alpha',
      email: 'reviewer@example.edu',
    });

    const weak = await request(app).post('/api/invites/accept').send({ token, password: 'short' });
    expect(weak.status).toBe(400);
    const accept = await request(app)
      .post('/api/invites/accept')
      .send({ token, password: PASSWORD });
    expect(accept.status).toBe(200);
    expect(accept.body.user.permissions).toEqual(['catalog.view', 'catalog.verify']);
    expect(String(accept.headers['set-cookie'])).toContain('tce_session=');
    // The link is consumed.
    expect((await request(app).get(`/api/invites/${token}`)).status).toBe(410);

    const cookie = await login(app, 'reviewer@example.edu', PASSWORD);
    expect(
      (await request(app).get(`/api/institutions/${alphaId}/records/counts`).set('Cookie', cookie))
        .status,
    ).toBe(200);
    expect(
      (await request(app).get(`/api/institutions/${alphaId}/team/delegates`).set('Cookie', cookie))
        .status,
    ).toBe(403);
    expect(
      (await request(app).get(`/api/institutions/${alphaId}/usage`).set('Cookie', cookie)).status,
    ).toBe(403);
    const list = await request(app).get(base()).set('Cookie', clientCookie);
    expect(list.body.items[0]).toMatchObject({
      passwordPending: false,
      invite: { status: 'accepted' },
    });
    expect(
      await AuditLog.countDocuments({ action: { $in: ['invite_create', 'invite_accept'] } }),
    ).toBe(2);
  });

  it('never grants team.manage, a permission outside the grantable list, or one the inviter lacks', async () => {
    const team = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({
        email: 'x@example.edu',
        name: 'X',
        grants: [grant('catalog.verify'), grant('team.manage')],
      });
    expect(team.status).toBe(400);
    expect(team.body.error.message).toContain('team management');
    const staffOnly = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ email: 'x@example.edu', name: 'X', grants: [grant('contracts.manage')] });
    expect(staffOnly.status).toBe(400);
    expect(staffOnly.body.error.message).toContain('contracts.manage');
    expect(await User.countDocuments({ role: 'delegate' })).toBe(0);

    // The rule itself, with an inviter who holds less than a Client Admin does.
    const inst = await makeInstitution('Gamma');
    const limited = await makeUser('limited@example.edu', 'delegate', inst._id, {
      grants: [{ permission: 'catalog.verify', resourceType: null, resourceId: null }],
    });
    const inviter = toPublicUser(limited);
    expect(() =>
      assertGrantable(inviter, inst._id.toString(), [grant('catalog.verify')] as never),
    ).not.toThrow();
    expect(() =>
      assertGrantable(inviter, inst._id.toString(), [grant('products.manage')] as never),
    ).toThrow(/products\.manage/);
    expect(() =>
      assertGrantable(inviter, inst._id.toString(), [grant('catalog.verify')] as never),
    ).not.toThrow();
    expect(() => assertGrantable(inviter, betaId, [grant('catalog.verify')] as never)).toThrow(
      /catalog\.verify/,
    );
  });

  it('revoking ends access on the next request; reinstating restores it; edits apply at once', async () => {
    const created = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ email: 'd@example.edu', name: 'D', grants: [grant('catalog.verify')] });
    const id = created.body.delegate.id;
    const token = linkToken(catcher.mails[0]!.text);
    await request(app).post('/api/invites/accept').send({ token, password: PASSWORD });
    const cookie = await login(app, 'd@example.edu', PASSWORD);
    const counts = () =>
      request(app).get(`/api/institutions/${alphaId}/records/counts`).set('Cookie', cookie);
    expect((await counts()).status).toBe(200);

    // Editing grants takes effect on the delegate's next request, without a new sign-in.
    const edit = await request(app)
      .patch(`${base()}/${id}`)
      .set('Cookie', clientCookie)
      .send({ grants: [grant('usage.view')] });
    expect(edit.status).toBe(200);
    expect((await counts()).status).toBe(403);
    expect(
      (await request(app).get(`/api/institutions/${alphaId}/usage`).set('Cookie', cookie)).status,
    ).toBe(200);

    const revoke = await request(app).post(`${base()}/${id}/revoke`).set('Cookie', clientCookie);
    expect(revoke.status).toBe(200);
    expect(revoke.body.delegate.status).toBe('disabled');
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/auth/login')
          .send({ email: 'd@example.edu', password: PASSWORD })
      ).status,
    ).toBe(403);

    const reinstate = await request(app)
      .post(`${base()}/${id}/reinstate`)
      .set('Cookie', clientCookie);
    expect(reinstate.body.delegate.status).toBe('active');
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(200);

    // An expiry in the past ends access too.
    await request(app)
      .patch(`${base()}/${id}`)
      .set('Cookie', clientCookie)
      .send({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
  });

  it('re-sends a fresh link and expires old ones; other institutions cannot touch the delegate', async () => {
    const created = await request(app)
      .post(base())
      .set('Cookie', clientCookie)
      .send({ email: 'e@example.edu', name: 'E', grants: [grant('catalog.verify')] });
    const id = created.body.delegate.id;
    const first = linkToken(catcher.mails[0]!.text);
    const resend = await request(app).post(`${base()}/${id}/resend`).set('Cookie', clientCookie);
    expect(resend.status).toBe(200);
    const second = linkToken(catcher.mails[1]!.text);
    expect((await request(app).get(`/api/invites/${first}`)).status).toBe(410);
    expect((await request(app).get(`/api/invites/${second}`)).status).toBe(200);

    expect((await request(app).get(base()).set('Cookie', betaCookie)).status).toBe(403);
    expect(
      (await request(app).post(`${base()}/${id}/revoke`).set('Cookie', betaCookie)).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/institutions/${betaId}/team/delegates`)
          .set('Cookie', betaCookie)
      ).body.items,
    ).toEqual([]);
    expect((await request(app).get('/api/invites/not-a-real-token-at-all-really')).status).toBe(
      410,
    );
  });
});
