import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser } from '../src/shared/types.ts';

let ephemeralJwtSecret: Uint8Array | null = null;

function getJwtSecret(): Uint8Array {
  if (process.env.JWT_SIGNING_SECRET?.trim()) {
    return new TextEncoder().encode(process.env.JWT_SIGNING_SECRET.trim());
  }
  if (!ephemeralJwtSecret) {
    ephemeralJwtSecret = crypto.randomBytes(32);
  }
  return ephemeralJwtSecret;
}

export interface PkceAuthCodeRecord {
  code: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
  user: AuthUser;
  expiresAt: number;
}

const authCodes = new Map<string, PkceAuthCodeRecord>();
const refreshTokens = new Map<string, { user: AuthUser; expiresAt: number }>();

// First-run admin password claim store (in-memory scrypt hash when env passcode is unset)
let claimedAdminHash: { salt: string; hash: string; email: string } | null = null;

export function isEnvPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE?.trim());
}

export function isAdminClaimed(): boolean {
  return isEnvPasscodeConfigured() || claimedAdminHash !== null;
}

export function hashPasswordScrypt(password: string, existingSalt?: string): { salt: string; hash: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

export function verifyPasswordScrypt(password: string, salt: string, expectedHash: string): boolean {
  const { hash } = hashPasswordScrypt(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function claimFirstAdmin(email: string, password: string): boolean {
  if (isAdminClaimed()) return false;
  const { salt, hash } = hashPasswordScrypt(password);
  claimedAdminHash = { salt, hash, email };
  return true;
}

export function verifyAdminCredentials(password: string): { valid: boolean; email: string } {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(password, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    const valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    return { valid, email: 'admin@shrikantai.in' };
  }
  if (!claimedAdminHash) return { valid: false, email: '' };
  return {
    valid: verifyPasswordScrypt(password, claimedAdminHash.salt, claimedAdminHash.hash),
    email: claimedAdminHash.email,
  };
}

export function computeS256Challenge(codeVerifier: string): string {
  return crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
}

export function issueAuthorizationCode(params: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
  user: AuthUser;
}): string {
  const code = crypto.randomBytes(24).toString('base64url');
  authCodes.set(code, {
    ...params,
    code,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return code;
}

export function consumeAuthorizationCode(params: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): AuthUser | null {
  const record = authCodes.get(params.code);
  if (!record) return null;
  authCodes.delete(params.code);

  if (Date.now() > record.expiresAt) return null;
  if (record.clientId !== params.clientId || record.redirectUri !== params.redirectUri) return null;

  const computed = computeS256Challenge(params.codeVerifier);
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(record.codeChallenge, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  return record.user;
}

export async function signAccessJwt(user: AuthUser, ttlSeconds = 900): Promise<{ token: string; expiresAt: number }> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = (now + ttlSeconds) * 1000;
  const token = await new SignJWT({
    email: user.email,
    name: user.name,
    role: user.role,
    clinicId: user.clinicId,
    scopes: user.scopes,
    authMethod: user.authMethod,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(process.env.OAUTH_ISSUER_URL?.trim() || 'https://auth.shrikantai.in')
    .setAudience('aditi-voice-platform')
    .setSubject(user.sub)
    .setIssuedAt(now)
    .setExpirationTime(now + ttlSeconds)
    .sign(getJwtSecret());

  return { token, expiresAt };
}

export function issueRefreshToken(user: AuthUser): string {
  const token = crypto.randomBytes(32).toString('base64url');
  refreshTokens.set(token, { user, expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 });
  return token;
}

export function consumeRefreshToken(token: string): AuthUser | null {
  const rec = refreshTokens.get(token);
  if (!rec) return null;
  refreshTokens.delete(token);
  if (Date.now() > rec.expiresAt) return null;
  return rec.user;
}

export async function verifyAccessJwt(token: string): Promise<AuthUser | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      audience: 'aditi-voice-platform',
    });
    return {
      sub: String(payload.sub ?? ''),
      email: String(payload.email ?? ''),
      name: String(payload.name ?? ''),
      role: (payload.role as AuthUser['role']) ?? 'operator',
      clinicId: String(payload.clinicId ?? 'smile-dental-pune'),
      scopes: Array.isArray(payload.scopes) ? payload.scopes.map(String) : [],
      authMethod: (payload.authMethod as AuthUser['authMethod']) ?? 'oauth2_pkce',
    };
  } catch {
    return null;
  }
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

export function requireAuth(requiredScope?: string) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'unauthorized', message: 'Missing Bearer JWT token.' });
      return;
    }
    const token = header.slice(7).trim();
    const user = await verifyAccessJwt(token);
    if (!user) {
      res.status(401).json({ error: 'invalid_token', message: 'JWT signature invalid or expired.' });
      return;
    }
    if (requiredScope && !user.scopes.includes(requiredScope) && user.role !== 'clinic_admin') {
      res.status(403).json({ error: 'insufficient_scope', message: `Requires scope: ${requiredScope}` });
      return;
    }
    req.authUser = user;
    next();
  };
}
