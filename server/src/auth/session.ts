import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import { SESSION_COOKIE, type Role } from '@tce/shared';
import { env, isProd } from '../config/env.js';

/** A view-as session: an EDMO Admin looking at one institution's console, read-only. */
export interface ViewAsClaims {
  institutionId: string;
  /** ISO time the session began, for the audit entry that closes it. */
  startedAt: string;
}

export interface SessionClaims {
  /** User id. */
  sub: string;
  role: Role;
  institutionId: string | null;
  viewAs?: ViewAsClaims | null;
}

const ttlSeconds = Math.round(env.SESSION_TTL_HOURS * 3600);

export function signSession(claims: SessionClaims): string {
  const payload: SessionClaims = { ...claims };
  if (!payload.viewAs) delete payload.viewAs;
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: ttlSeconds, algorithm: 'HS256' });
}

export function verifySession(token: string): SessionClaims | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload !== 'object' || payload === null || typeof payload.sub !== 'string') {
      return null;
    }
    const p = payload as jwt.JwtPayload & Partial<SessionClaims>;
    const viewAs =
      p.viewAs &&
      typeof p.viewAs.institutionId === 'string' &&
      typeof p.viewAs.startedAt === 'string'
        ? { institutionId: p.viewAs.institutionId, startedAt: p.viewAs.startedAt }
        : null;
    return {
      sub: payload.sub,
      role: p.role as Role,
      institutionId: p.institutionId ?? null,
      viewAs,
    };
  } catch {
    return null;
  }
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    path: '/',
    maxAge: ttlSeconds * 1000,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/' });
}
