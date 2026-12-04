import { describe, expect, it } from 'vitest';
import {
  computeS256Challenge,
  consumeAuthorizationCode,
  consumeRefreshToken,
  hashPasswordScrypt,
  issueAuthorizationCode,
  issueRefreshToken,
  signAccessJwt,
  verifyAccessJwt,
  verifyPasswordScrypt,
} from '../server/auth.ts';
import type { AuthUser } from '../src/shared/types.ts';

describe('OAuth 2.0 PKCE S256 & JWT Authentication', () => {
  const sampleUser: AuthUser = {
    sub: 'oauth:doctor@clinic.in',
    email: 'doctor@clinic.in',
    name: 'Dr. Kulkarni',
    role: 'clinic_admin',
    clinicId: 'smile-dental-pune',
    scopes: ['tickets:read', 'tickets:decrypt', 'lambda:dispatch'],
    authMethod: 'oauth2_pkce',
  };

  it('exchanges PKCE authorization code when verifier matches S256 challenge', () => {
    const verifier = 'random-pkce-verifier-string-with-high-entropy-1234567890';
    const challenge = computeS256Challenge(verifier);
    const code = issueAuthorizationCode({
      clientId: 'aditi-clinic-console',
      redirectUri: 'https://clinic.example.com/oauth/callback',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'tickets:read tickets:decrypt',
      user: sampleUser,
    });

    const resolved = consumeAuthorizationCode({
      code,
      clientId: 'aditi-clinic-console',
      redirectUri: 'https://clinic.example.com/oauth/callback',
      codeVerifier: verifier,
    });
    expect(resolved?.email).toBe('doctor@clinic.in');

    // Authorization code must be single-use
    const replay = consumeAuthorizationCode({
      code,
      clientId: 'aditi-clinic-console',
      redirectUri: 'https://clinic.example.com/oauth/callback',
      codeVerifier: verifier,
    });
    expect(replay).toBeNull();
  });

  it('rejects PKCE exchange when code_verifier does not match', () => {
    const challenge = computeS256Challenge('correct-verifier-value-xyz');
    const code = issueAuthorizationCode({
      clientId: 'aditi-clinic-console',
      redirectUri: 'https://clinic.example.com/oauth/callback',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'tickets:read',
      user: sampleUser,
    });

    const res = consumeAuthorizationCode({
      code,
      clientId: 'aditi-clinic-console',
      redirectUri: 'https://clinic.example.com/oauth/callback',
      codeVerifier: 'attacker-wrong-verifier',
    });
    expect(res).toBeNull();
  });

  it('signs and verifies HS256 JWT tokens and rotates refresh tokens', async () => {
    const { token } = await signAccessJwt(sampleUser, 600);
    const verified = await verifyAccessJwt(token);
    expect(verified?.email).toBe('doctor@clinic.in');
    expect(verified?.scopes).toContain('tickets:decrypt');

    const rt = issueRefreshToken(sampleUser);
    const refreshedUser = consumeRefreshToken(rt);
    expect(refreshedUser?.sub).toBe(sampleUser.sub);
    expect(consumeRefreshToken(rt)).toBeNull();
  });

  it('hashes and verifies admin credentials using salted scrypt', () => {
    const { salt, hash } = hashPasswordScrypt('ClinicSecurePass!99');
    expect(verifyPasswordScrypt('ClinicSecurePass!99', salt, hash)).toBe(true);
    expect(verifyPasswordScrypt('WrongPass', salt, hash)).toBe(false);
  });
});
