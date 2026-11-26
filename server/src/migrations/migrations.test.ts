import { describe, expect, it } from 'vitest';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { createApp } from '../app.js';
import { hashPassword } from '../auth/password.js';
import { runMigrations } from './index.js';
import { AuditLog } from '../models/AuditLog.js';
import { User } from '../models/User.js';
import { makeInstitution, PASSWORD } from '../test/helpers.js';

const app = createApp();

/** Inserts users and an audit entry exactly as the catalog tool wrote them. */
async function seedLegacy() {
  const inst = await makeInstitution('Legacy University');
  const db = mongoose.connection.db!;
  const now = new Date();
  const passwordHash = await hashPassword(PASSWORD);
  await db.collection('users').insertMany([
    {
      email: 'root@example.com',
      name: 'Root',
      passwordHash,
      role: 'super_admin',
      institutionId: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      email: 'registrar@example.edu',
      name: 'Registrar',
      passwordHash,
      role: 'institution_admin',
      institutionId: inst._id,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  const registrar = await db.collection('users').findOne({ email: 'registrar@example.edu' });
  await db.collection('auditLog').insertOne({
    institutionId: inst._id,
    recordId: new Types.ObjectId(),
    bucket: 'course',
    key: 'ENGL 1301',
    field: 'creditsMin',
    action: 'edit',
    oldValue: 3,
    newValue: 4,
    userId: registrar!._id,
    userName: 'Registrar',
    userEmail: 'registrar@example.edu',
    createdAt: now,
  });
  return inst;
}

describe('0001_console_roles', () => {
  it('a dry run reports the changes and changes nothing', async () => {
    await seedLegacy();
    const lines: string[] = [];
    const result = await runMigrations({ dryRun: true, log: (m) => lines.push(m) });
    expect(result.applied).toEqual(['0001_console_roles']);
    expect(lines.join('\n')).toContain('1 user(s) with role institution_admin → client_admin');
    expect(await User.collection.countDocuments({ role: 'institution_admin' })).toBe(1);
    expect(await mongoose.connection.db!.collection('migrations').countDocuments()).toBe(0);
  });

  it('converts the roles, fills the new fields, keeps the catalog module working, and is idempotent', async () => {
    const inst = await seedLegacy();
    // Before the migration the account cannot sign in: its role is unknown to this build.
    const before = await request(app)
      .post('/api/auth/login')
      .send({ email: 'registrar@example.edu', password: PASSWORD });
    expect(before.status).toBe(503);
    expect(before.body.error.code).toBe('migration_required');

    const result = await runMigrations({});
    expect(result.applied).toEqual(['0001_console_roles']);

    const registrar = await User.findOne({ email: 'registrar@example.edu' });
    expect(registrar).toMatchObject({
      role: 'client_admin',
      status: 'active',
      assignedInstitutionIds: [],
      grants: [],
      expiresAt: null,
    });
    const root = await User.findOne({ email: 'root@example.com' });
    expect(root).toMatchObject({ role: 'super_admin', status: 'active' });

    // The converted Client Admin signs in and reaches the catalog module in their institution.
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'registrar@example.edu', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('client_admin');
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    const base = `/api/institutions/${inst._id.toString()}`;
    for (const path of ['', '/sources', '/records/counts', '/jobs', '/audit', '/users']) {
      const res = await request(app).get(`${base}${path}`).set('Cookie', cookie);
      expect(res.status, path).toBe(200);
    }

    // The old audit entry gained a target and still lists for the record.
    const entry = await AuditLog.findOne({ action: 'edit' });
    expect(entry?.target).toMatchObject({ type: 'record', label: 'ENGL 1301' });
    expect(entry?.target.id?.toString()).toBe(entry?.recordId?.toString());

    // A second run finds nothing to do.
    const again = await runMigrations({});
    expect(again.applied).toEqual([]);
    expect(again.skipped).toEqual(['0001_console_roles']);
  });
});
