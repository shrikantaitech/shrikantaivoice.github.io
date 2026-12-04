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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#101C2E] border border-white/10 p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 id="auth-modal-title" className="text-lg font-semibold text-white">
              {adminClaimed ? 'Clinic Staff Sign In' : 'Set Up Clinic Staff Account'}
            </h2>
            <p className="text-sm text-[#9FB1C4] mt-1">
              {adminClaimed
                ? 'Sign in to view full patient mobile numbers and manage appointment requests.'
                : 'Create your clinic staff passcode to unlock patient contact details and appointment management.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-2 rounded-lg text-[#9FB1C4] hover:text-white hover:bg-white/5 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={adminClaimed ? handleOAuthPkceSignIn : handleClaimFirstAdmin} className="space-y-4">
          {!adminClaimed && (
            <div>
              <label htmlFor="claim-email" className="block text-sm text-[#9FB1C4] mb-1.5">
                Clinic Email
              </label>
              <input
                id="claim-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#22A699]"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-passcode" className="block text-sm text-[#9FB1C4] mb-1.5">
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
              className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#22A699]"
            />
          </div>

          {error && (
            <p className="text-sm text-rose-400" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 pt-2">
            <span className="flex items-center gap-1.5 text-xs text-[#9FB1C4]">
              <Lock className="w-3.5 h-3.5" />
              Protected clinic session
            </span>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 rounded-xl bg-[#22A699] hover:bg-[#3CC9B8] text-[#04201D] font-semibold text-sm transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {busy ? 'Signing in…' : adminClaimed ? 'Sign In' : 'Save & Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
