import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  ROLES,
  SESSION_COOKIE,
  canAccessInstitution,
  hasPermission,
  holdsPermission,
  isActive,
  permissionsFor,
  type Permission,
  type PublicUser,
  type Role,
  type ViewAsSession,
} from '@tce/shared';
import { Types } from 'mongoose';
import { verifySession } from './session.js';
import { Institution } from '../models/Institution.js';
import { User, toPublicUser } from '../models/User.js';
import { HttpError, forbidden, notFound, unauthorized } from '../lib/httpError.js';

/**
 * Reads the session cookie and, when valid, loads the user and sets req.user.
 * Loading the user on every request means a deleted or disabled user, an expired delegate or
 * a changed role or grant takes effect on the next request, without waiting for the token
 * to expire.
 */
export const attachUser: RequestHandler = async (req, _res, next) => {
  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  const token = cookies?.[SESSION_COOKIE];
  if (!token) {
    next();
    return;
  }
  const claims = verifySession(token);
  if (!claims || !Types.ObjectId.isValid(claims.sub)) {
    next();
    return;
  }
  const user = await User.findById(claims.sub);
  if (user && ROLES.includes(user.role)) {
    const publicUser = toPublicUser(user);
    if (isActive(publicUser)) {
      req.realUser = publicUser;
      req.user = publicUser;
      if (claims.viewAs) {
        const view = await viewAsUser(publicUser, claims.viewAs.institutionId);
        if (view) {
          req.user = view.user;
          req.viewAs = { ...view.session, startedAt: claims.viewAs.startedAt };
        }
      }
    }
  }
  next();
};

/**
 * The client's view for a view-as session: the staff account recast as a Client Admin of the
 * institution, so every screen and permission check answers as it would for the client.
 * Null (the session falls back to the staff account) when the staff member may no longer
 * view that institution.
 */
async function viewAsUser(
  staff: PublicUser,
  institutionId: string,
): Promise<{ user: PublicUser; session: Omit<ViewAsSession, 'startedAt'> } | null> {
  if (!Types.ObjectId.isValid(institutionId)) return null;
  if (!hasPermission(staff, 'institution.viewAs', { institutionId })) return null;
  const institution = await Institution.findById(institutionId, { name: 1 });
  if (!institution) return null;
  const base: PublicUser = {
    ...staff,
    role: 'client_admin',
    institutionId,
    assignedInstitutionIds: [],
    grants: [],
    permissions: [],
  };
  return {
    user: { ...base, permissions: permissionsFor(base) },
    session: { institutionId, institutionName: institution.name },
  };
}

/** Paths a view-as session may still POST to: ending the session and signing out. */
const VIEW_AS_WRITABLE = new Set(['/api/auth/logout', '/api/auth/view-as/end']);

/** A view-as session is read-only: every write is refused with a clear reason. */
export const viewAsReadOnly: RequestHandler = (req, _res, next) => {
  if (!req.viewAs) {
    next();
    return;
  }
  const isRead = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  if (isRead || VIEW_AS_WRITABLE.has(req.path)) {
    next();
    return;
  }
  next(
    new HttpError(
      403,
      'view_as_read_only',
      `You are viewing as ${req.viewAs.institutionName}. Exit the view-as session to make changes.`,
    ),
  );
};

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(unauthorized());
    return;
  }
  next();
}

/** Prefer `requirePermission`; this exists for the few routes that are about the role itself. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(forbidden('Your role cannot perform this action'));
      return;
    }
    next();
  };
}

/**
 * Tenant isolation. A Super Admin may open any institution, an EDMO Admin only the ones
 * assigned to them, a Client Admin or delegate only their own. The route must have an
 * `:institutionId` parameter. Every workspace router applies this before its routes.
 */
export function requireInstitutionAccess(paramName = 'institutionId'): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    const id = req.params[paramName];
    if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) {
      next(notFound());
      return;
    }
    if (!canAccessInstitution(req.user, id)) {
      next(forbidden());
      return;
    }
    next();
  };
}

/**
 * The permission check for a route. Institution-scoped permissions read the institution from
 * the `:institutionId` parameter (so apply after `requireInstitutionAccess`); global ones
 * ignore it. A delegate's resource-scoped grant passes here and is narrowed by the route.
 */
export function requirePermission(
  permission: Permission,
  paramName = 'institutionId',
): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    const institutionId = req.params[paramName];
    const scope = { institutionId: typeof institutionId === 'string' ? institutionId : null };
    if (!hasPermission(req.user, permission, scope)) {
      next(forbidden('You do not have permission to do this'));
      return;
    }
    next();
  };
}

/**
 * For routes that span institutions (an inbox): the user must hold the permission somewhere;
 * the route then checks each item with `canAccessInstitution`.
 */
export function requirePermissionAnywhere(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    if (!holdsPermission(req.user, permission)) {
      next(forbidden('You do not have permission to do this'));
      return;
    }
    next();
  };
}

/** GET and HEAD need the read permission; every other method the write permission. */
export function requireReadWrite(
  permissions: { read: Permission; write: Permission },
  paramName = 'institutionId',
): RequestHandler {
  const read = requirePermission(permissions.read, paramName);
  const write = requirePermission(permissions.write, paramName);
  return (req, res, next) => {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    (isRead ? read : write)(req, res, next);
  };
}
