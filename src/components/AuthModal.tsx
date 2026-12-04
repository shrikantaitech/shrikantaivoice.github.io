import { useState } from 'react';
import { Lock, X } from 'lucide-react';
import type { AuthUser } from '../shared/types.ts';
import { generateCodeChallenge, generateCodeVerifier, generateOAuthState } from '../utils/pkce.ts';

interface AuthModalProps {
  open: boolean;
  adminClaimed: boolean;
  clinicId: string;
  onClose: () => void;
  onAuthenticated: (token: string, refreshToken: string, expiresAt: number, user: AuthUser) => void;
}

export function AuthModal({ open, adminClaimed, clinicId, onClose, onAuthenticated }: AuthModalProps) {
  const [email, setEmail] = useState('clinic@shrikantai.in');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleClaimFirstAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/claim-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Unable to set up staff account.');
        return;
      }
      onAuthenticated(data.access_token, data.refresh_token, data.expires_at, data.user);
      onClose();
    } catch {
      setError('Connection error while creating staff account.');
    } finally {
      setBusy(false);
    }
  };

  const handleOAuthPkceSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const verifier = generateCodeVerifier();
      const challenge = await generateCodeChallenge(verifier);
      const state = generateOAuthState();
      const redirectUri = `${window.location.origin}/oauth/callback`;

      const authRes = await fetch('/api/auth/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: 'aditi-clinic-console',
          redirectUri,
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          state,
          scope: 'tickets:read tickets:decrypt analytics:read lambda:dispatch',
          password,
          clinicId,
        }),
      });
      const authData = await authRes.json();
      if (!authRes.ok) {
        setError(authData.message || 'Incorrect passcode.');
        return;
      }

      const tokenRes = await fetch('/api/auth/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          code: authData.code,
          client_id: 'aditi-clinic-console',
          redirect_uri: redirectUri,
          code_verifier: verifier,
        }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok) {
        setError(tokenData.message || 'Sign in failed.');
        return;
      }

      onAuthenticated(tokenData.access_token, tokenData.refresh_token, tokenData.expires_at, tokenData.user);
      onClose();
    } catch {
      setError('Sign in could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-[24px] bg-white border border-black/[0.08] p-6 sm:p-7 shadow-[0_24px_60px_rgba(0,0,0,0.16)]">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h2 id="auth-modal-title" className="text-lg font-semibold tracking-[-0.02em] text-[#1D1D1F]">
              {adminClaimed ? 'Clinic Staff Sign In' : 'Set Up Clinic Staff Account'}
            </h2>
            <p className="text-sm text-[#6E6E73] mt-1 leading-relaxed">
              {adminClaimed
                ? 'Sign in to view full patient mobile numbers and manage appointment requests.'
                : 'Create your clinic staff passcode to unlock patient contact details and appointment management.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-2 rounded-full text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={adminClaimed ? handleOAuthPkceSignIn : handleClaimFirstAdmin} className="space-y-4">
          {!adminClaimed && (
            <div>
              <label htmlFor="claim-email" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
                Clinic Email
              </label>
              <input
                id="claim-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-passcode" className="block text-xs font-medium text-[#6E6E73] mb-1.5">
              {adminClaimed ? 'Staff Passcode' : 'Create Passcode (min 8 characters)'}
            </label>
            <input
              id="auth-passcode"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter passcode"
              className="w-full rounded-xl bg-[#F5F5F7] border border-black/[0.06] px-3.5 py-2.5 text-sm text-[#1D1D1F] focus:outline-none focus:bg-white focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/15"
            />
          </div>

          {error && (
            <p className="text-sm text-[#FF3B30]" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 pt-2">
            <span className="flex items-center gap-1.5 text-xs text-[#6E6E73]">
              <Lock className="w-3.5 h-3.5" />
              Protected clinic session
            </span>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 rounded-full bg-[#0071E3] hover:bg-[#0077ED] text-white font-medium text-sm transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {busy ? 'Signing in…' : adminClaimed ? 'Sign In' : 'Save & Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
