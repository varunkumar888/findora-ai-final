import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '@findora/shared';
import type { AppConfig } from '../config.js';
import { sha256Hex } from '../security/crypto.js';
import { isDemoModeratorAccount } from '../security/demoAccounts.js';
import { ApiError } from './errors.js';

export const SESSION_COOKIE_NAME = 'findora_session';
export const PREAUTH_CSRF_COOKIE = 'findora_csrf_pre';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  campusId: string;
}

export interface AuthSessionContext {
  sessionId: string;
  csrfToken: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      authSession?: AuthSessionContext;
    }
  }
}

export function signPreAuthCsrf(token: string, hmacSecret: string): string {
  const sig = crypto.createHmac('sha256', hmacSecret).update(token).digest('hex');
  return `${token}.${sig}`;
}

export function verifyPreAuthCsrf(cookieVal: string, headerVal: string, hmacSecret: string): boolean {
  const parts = cookieVal.split('.');
  if (parts.length !== 2) return false;
  const [token, sig] = parts;
  if (!token || !sig || token !== headerVal) return false;
  const expectedSig = crypto.createHmac('sha256', hmacSecret).update(token).digest('hex');
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expectedSig, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createAuthMiddleware(db: DatabaseSync, config: AppConfig) {
  const attachSession = (req: Request, _res: Response, next: NextFunction) => {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof rawToken !== 'string' || rawToken.length < 16) {
      next();
      return;
    }

    const tokenHash = sha256Hex(rawToken);
    const row = db
      .prepare(
        `SELECT s.id AS session_id, s.csrf_token, s.expires_at,
                u.id AS user_id, u.email, u.full_name, u.role, u.campus_id
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?
           AND s.revoked_at IS NULL
           AND u.deleted_at IS NULL`,
      )
      .get(tokenHash) as
      | {
          session_id: string;
          csrf_token: string;
          expires_at: string;
          user_id: string;
          email: string;
          full_name: string;
          role: UserRole;
          campus_id: string;
        }
      | undefined;

    if (!row) {
      next();
      return;
    }

    if (Date.parse(row.expires_at) <= Date.now()) {
      db.prepare("UPDATE auth_sessions SET revoked_at = datetime('now') WHERE id = ?").run(
        row.session_id,
      );
      next();
      return;
    }

    if (
      config.nodeEnv === 'production' &&
      isDemoModeratorAccount({ id: row.user_id, email: row.email })
    ) {
      db.prepare("UPDATE auth_sessions SET revoked_at = datetime('now') WHERE id = ?").run(
        row.session_id,
      );
      next();
      return;
    }

    req.authUser = {
      id: row.user_id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      campusId: row.campus_id,
    };
    req.authSession = {
      sessionId: row.session_id,
      csrfToken: row.csrf_token,
    };
    next();
  };

  const requireAuth = (req: Request, _res: Response, next: NextFunction) => {
    if (!req.authUser || !req.authSession) {
      next(new ApiError(401, 'UNAUTHORIZED', 'Authentication is required.'));
      return;
    }
    next();
  };

  const requireRole =
    (role: UserRole) => (req: Request, _res: Response, next: NextFunction) => {
      if (!req.authUser) {
        next(new ApiError(401, 'UNAUTHORIZED', 'Authentication is required.'));
        return;
      }
      if (req.authUser.role !== role) {
        next(new ApiError(403, 'FORBIDDEN', `Requires ${role} privileges.`));
        return;
      }
      next();
    };

  const requireCsrf = (req: Request, _res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }

    const origin = req.headers.origin;
    if (origin && !config.corsOrigins.includes(origin)) {
      next(new ApiError(403, 'FORBIDDEN', 'Origin not permitted.'));
      return;
    }

    const headerToken = req.get('x-csrf-token');
    if (!headerToken) {
      next(new ApiError(403, 'CSRF_INVALID', 'Missing X-CSRF-Token header.'));
      return;
    }

    if (req.authSession) {
      const a = Buffer.from(req.authSession.csrfToken, 'utf8');
      const b = Buffer.from(headerToken, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        next(new ApiError(403, 'CSRF_INVALID', 'Invalid CSRF token for active session.'));
        return;
      }
      next();
      return;
    }

    const preCookie = req.cookies?.[PREAUTH_CSRF_COOKIE];
    if (
      typeof preCookie !== 'string' ||
      !verifyPreAuthCsrf(preCookie, headerToken, config.hmacSecret)
    ) {
      next(new ApiError(403, 'CSRF_INVALID', 'Invalid or missing pre-auth CSRF token.'));
      return;
    }

    next();
  };

  return { attachSession, requireAuth, requireRole, requireCsrf };
}
