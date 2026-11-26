import request from 'supertest';
import type { Express } from 'express';
import { SESSION_COOKIE, type Role } from '@tce/shared';
import type { Types } from 'mongoose';
import { hashPassword } from '../auth/password.js';
import { Institution, type InstitutionDoc } from '../models/Institution.js';
import { User, type UserDoc, type UserFields } from '../models/User.js';

export const PASSWORD = 'correct horse battery';

/** What tests need from an institution document. */
export type InstitutionDocLike = InstitutionDoc;

export async function makeInstitution(name: string): Promise<InstitutionDoc> {
  return Institution.create({
    name,
    catalogYear: '2026-2027',
    termSystem: 'semester',
    state: 'TX',
  });
}

/**
 * Creates a user with the test password. `institutionId` is the home institution of a
 * Client Admin or delegate; an EDMO Admin's assignments and a delegate's grants go in `extra`.
 */
export async function makeUser(
  email: string,
  role: Role,
  institutionId: Types.ObjectId | null = null,
  extra: Partial<
    Pick<UserFields, 'assignedInstitutionIds' | 'grants' | 'expiresAt' | 'status'>
  > = {},
): Promise<UserDoc> {
  return User.create({
    email,
    name: email.split('@')[0] ?? email,
    role,
    institutionId,
    passwordHash: await hashPassword(PASSWORD),
    ...extra,
  });
}

/** Logs in and returns the Cookie header value to send on later requests. */
export async function login(app: Express, email: string, password = PASSWORD): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  if (res.status !== 200) {
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const setCookie = res.headers['set-cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const session = cookies.find((c: string) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!session) throw new Error('No session cookie returned');
  return session.split(';')[0]!;
}
