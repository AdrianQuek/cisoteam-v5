import React, { useState } from 'react';
import { Shield, Lock, KeyRound, AlertTriangle, ArrowRight } from 'lucide-react';

const GATE_SALT = 'cisoteam-v5-gate::';
const EXPECTED_SHA256 = '0a5013feb3b22b9a81b4a1dc980261d6ccfbfd8f31f2a3a1ba5de72e078ab8ec';
const STORAGE_KEY = 'cisoteam_v5_site_gate_v1';

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const SiteAccessGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const enabled = import.meta.env.VITE_STATIC_DEMO === 'true';
  const [unlocked, setUnlocked] = useState<boolean>(() => {
    if (!enabled) return true;
    try {
      return sessionStorage.getItem(STORAGE_KEY) === EXPECTED_SHA256;
    } catch {
      return false;
    }
  });
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  if (!enabled || unlocked) {
    return <>{children}</>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setChecking(true);
    try {
      const digest = await sha256Hex(`${GATE_SALT}${passphrase.trim()}`);
      if (digest === EXPECTED_SHA256) {
        try {
          sessionStorage.setItem(STORAGE_KEY, EXPECTED_SHA256);
        } catch {
          // ignore storage errors
        }
        setUnlocked(true);
      } else {
        setError('Invalid access password. Please try again.');
      }
    } catch {
      setError('Unable to verify password in this browser context.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{
        background: 'radial-gradient(circle at 20% 20%, rgba(37,99,235,0.18), transparent 45%), var(--bg-deep)',
        color: 'var(--text-primary)',
      }}
    >
      <div className="panel p-7 max-w-md w-full space-y-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-sky-500/15 border border-sky-400/35 text-sky-300">
            <Shield size={22} />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1">
              <Lock size={11} /> Restricted Preview Access
            </div>
            <h1 className="text-lg font-bold leading-tight">CISOTeam v5.0 — SCF Connect</h1>
          </div>
        </div>

        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          Enter the site access password to unlock the CISOTeam v5.0 SCF 2026.3 &amp; SPECTRA Unified Platform.
        </p>

        {error && (
          <div className="panel-secondary px-3 py-2.5 text-xs text-red-300 border-red-500/40 flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block text-xs">
            <span className="block mb-1.5 font-medium opacity-85 flex items-center gap-1.5">
              <KeyRound size={13} className="text-cyan-400" /> Access Password
            </span>
            <input
              type="password"
              autoFocus
              required
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Enter access password..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950/75 border border-slate-700 text-sm focus:border-cyan-400 outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={checking || !passphrase.trim()}
            className="btn-primary w-full py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            {checking ? 'Verifying...' : 'Unlock CISOTeam v5.0'} <ArrowRight size={14} />
          </button>
        </form>

        <div className="pt-2 border-t border-slate-800/80 text-[11px] opacity-65 text-center">
          SHA-256 Challenge Gate · Zero API Keys · SCF 2026.3
        </div>
      </div>
    </div>
  );
};
