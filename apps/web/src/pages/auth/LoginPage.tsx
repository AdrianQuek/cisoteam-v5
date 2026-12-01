import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, Lock, Cpu, Globe } from 'lucide-react';
import { useAuth, getDefaultRouteForRole } from '../../lib/auth';
import { startGoogleAuth } from '../../lib/ai-client';

const DEMO_ACCOUNTS = [
  { label: 'CISO / Admin (OSA)', email: 'ciso@spectra.local', portal: 'OSA' },
  { label: 'vCISO Practitioner', email: 'practitioner@spectra.local', portal: 'Practitioner' },
  { label: 'Acme Cloud Vendor', email: 'vendor@acme-cloud.local', portal: 'Vendor' },
  { label: 'Cyber3PAO Assessor', email: 'assessor@cyber3pao.local', portal: '3PAO' },
  { label: 'Cyber3PAO QC Reviewer', email: 'qc@cyber3pao.local', portal: '3PAO QC' },
  { label: 'SPECTRABlue Analyst', email: 'blue@spectra.local', portal: 'Blue' },
  { label: 'SPECTRARed Operator', email: 'red@spectra.local', portal: 'Red' },
  { label: 'SPECTRAPurple Lead', email: 'purple@spectra.local', portal: 'Purple' },
  { label: 'External Auditor', email: 'auditor@spectra.local', portal: 'Auditor' },
  { label: 'Restricted Viewer', email: 'restricted@spectra.local', portal: 'Viewer' },
];

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('ciso@spectra.local');
  const [password, setPassword] = useState('CISOTeam2026!');
  const [error, setError] = useState<string | null>(null);
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await login(email, password);
      if (res.requiresMfa) {
        navigate('/2fa');
      } else {
        navigate(getDefaultRouteForRole(res.user.role));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const onGoogleOAuth = async () => {
    setGoogleNotice(null);
    const res = await startGoogleAuth();
    if (res.authUrl) {
      window.location.href = res.authUrl;
    } else {
      setGoogleNotice(res.message);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{
        background: 'radial-gradient(circle at top right, #0B2452 0%, #061329 60%)',
      }}
    >
      <div className="panel w-full max-w-lg p-7 space-y-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center"
            style={{ background: 'linear-gradient(135deg, #2563EB, #14B8A6)' }}
          >
            <Shield size={24} color="#fff" />
          </div>
          <div>
            <h1 className="text-xl font-bold m-0">CISOTeam v5.0</h1>
            <p className="text-xs m-0" style={{ color: 'var(--text-secondary)' }}>
              SCF 2026.3 Connect · SCF Labs · SPECTRA Assurance · Zero-Key AI
            </p>
          </div>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-lg text-xs border" style={{ background: 'rgba(239,68,68,0.12)', borderColor: '#EF4444', color: '#FCA5A5' }}>
            {error}
          </div>
        )}

        {googleNotice && (
          <div role="status" className="p-3 rounded-lg text-xs border" style={{ background: 'rgba(56,189,248,0.12)', borderColor: '#38BDF8', color: '#BAE6FD' }}>
            {googleNotice}
          </div>
        )}

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1" htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm bg-black/30 border text-white"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1" htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm bg-black/30 border text-white"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <button type="submit" disabled={busy} className="btn-primary w-full py-2.5 flex items-center justify-center gap-2">
              <Lock size={15} /> {busy ? 'Authenticating...' : 'Sign In'}
            </button>
            <button
              type="button"
              onClick={onGoogleOAuth}
              className="btn-secondary w-full py-2 flex items-center justify-center gap-2 text-xs"
            >
              <Globe size={14} style={{ color: 'var(--accent-cyan)' }} /> Sign in with Google (Keyless OAuth 2.0 PKCE)
            </button>
          </div>
        </form>

        <div className="pt-4 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--accent-cyan)' }}>
            <Cpu size={13} /> Seeded Gate J Demo Accounts (Password: CISOTeam2026!)
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => {
                  setEmail(acc.email);
                  setPassword('CISOTeam2026!');
                }}
                className="btn-secondary text-[11px] py-1.5 px-2 text-left flex items-center justify-between gap-1"
              >
                <span className="truncate">{acc.label}</span>
                <span className="text-[9px] opacity-70 uppercase shrink-0">{acc.portal}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
