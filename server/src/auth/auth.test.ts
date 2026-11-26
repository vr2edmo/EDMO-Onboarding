import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { SESSION_COOKIE } from '@tce/shared';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { AuditLog } from '../models/AuditLog.js';
import { LoginAttempt } from '../models/LoginAttempt.js';
import { login, makeInstitution, makeUser, PASSWORD } from '../test/helpers.js';

const app = createApp();

describe('auth', () => {
  beforeEach(async () => {
    const inst = await makeInstitution('Alpha University');
    await makeUser('super@example.com', 'super_admin');
    await makeUser('alpha@example.edu', 'client_admin', inst._id);
  });

  it('logs in with the right password and sets an httpOnly cookie', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'Super@Example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: 'super@example.com', role: 'super_admin' });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.permissions).toContain('staff.manage');
    expect(res.body.user.lastLoginAt).toBeTruthy();
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain(`${SESSION_COOKIE}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
  });

  it('rejects a wrong password and an unknown email with the same error', async () => {
    const wrong = await request(app)
      .post('/api/auth/login')
      .send({ email: 'super@example.com', password: 'nope' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ghost@example.com', password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('validates the login body', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
    expect(res.body.error.issues.map((i: { path: string }) => i.path)).toEqual(
      expect.arrayContaining(['email', 'password']),
    );
  });

  it('returns the current user from /me and 401 without a session', async () => {
    const anon = await request(app).get('/api/auth/me');
    expect(anon.status).toBe(401);

    const cookie = await login(app, 'alpha@example.edu');
    const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('alpha@example.edu');
    expect(me.body.user.institutionId).toBeTruthy();
    expect(me.body.user.permissions).toContain('catalog.verify');
    expect(me.body.user.permissions).not.toContain('institutions.create');
  });

  it('ignores a tampered cookie', async () => {
    const res = await request(app).get('/api/auth/me').set('Cookie', `${SESSION_COOKIE}=not.a.jwt`);
    expect(res.status).toBe(401);
  });

  it('logs out by clearing the cookie', async () => {
    const cookie = await login(app, 'alpha@example.edu');
    const res = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/tce_session=;/);
  });

  it('records sign-ins, failed sign-ins and sign-outs in the audit log', async () => {
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'alpha@example.edu', password: 'wrong-password' });
    const cookie = await login(app, 'alpha@example.edu');
    await request(app).post('/api/auth/logout').set('Cookie', cookie);
    const entries = await AuditLog.find({ userEmail: 'alpha@example.edu' }).sort({ createdAt: 1 });
    expect(entries.map((e) => e.action)).toEqual(['login_failed', 'login', 'logout']);
    expect(entries[0]!.institutionId).toBeTruthy();
    expect(entries[0]!.target).toMatchObject({ type: 'session', label: 'alpha@example.edu' });
    // An unknown email leaves no entry (nothing to attribute it to).
    expect(await AuditLog.countDocuments({ userEmail: 'ghost@example.com' })).toBe(0);
  });

  it('refuses a disabled account with a clear message, even with the right password', async () => {
    const inst = await makeInstitution('Beta College');
    await makeUser('off@example.edu', 'client_admin', inst._id, { status: 'disabled' });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'off@example.edu', password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('account_disabled');
  });

  it('ends a session when the account is disabled or a delegate expires', async () => {
    const inst = await makeInstitution('Beta College');
    const user = await makeUser('temp@example.edu', 'delegate', inst._id, {
      grants: [{ permission: 'catalog.verify', resourceType: null, resourceId: null }],
      expiresAt: new Date(Date.now() + 60_000),
    });
    const cookie = await login(app, 'temp@example.edu');
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(200);
    user.expiresAt = new Date(Date.now() - 1);
    await user.save();
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
  });

  it('rate-limits failed sign-ins per email and resets on success', async () => {
    const attempt = (password: string) =>
      request(app).post('/api/auth/login').send({ email: 'alpha@example.edu', password });
    for (let i = 0; i < env.LOGIN_MAX_FAILURES; i++) {
      expect((await attempt('wrong-password')).status).toBe(401);
    }
    const blocked = await attempt(PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('too_many_attempts');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // Other accounts are unaffected (the per-address limit is higher).
    expect(
      (
        await request(app)
          .post('/api/auth/login')
          .send({ email: 'super@example.com', password: PASSWORD })
      ).status,
    ).toBe(200);
    // Once the window has passed, a correct password signs in and clears the count.
    await LoginAttempt.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1) } });
    expect((await attempt(PASSWORD)).status).toBe(200);
    expect(await LoginAttempt.countDocuments({ key: 'email:alpha@example.edu' })).toBe(0);
  });
});
