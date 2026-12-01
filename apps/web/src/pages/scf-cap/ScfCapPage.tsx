import React, { useEffect, useState, useCallback } from 'react';
import {
  Award, ShieldCheck, CheckCircle2, AlertTriangle, Clock, FileSignature,
  RefreshCw, HelpCircle, Send, Play,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface ReadinessSummary {
  readinessPercent: number;
  aoTotal: number;
  aoMet: number;
  erlTotal: number;
  erlComplete: number;
  openDeficiencies: number;
  msrControlCount: number;
  readyFor1pd: boolean;
}

interface Attestation1pd {
  id: string;
  track: string;
  attestorName: string;
  statement: string;
  snapshotHash: string;
  signedAt: string;
}

interface CapAssessment {
  id: string;
  title: string;
  track: string;
  phase: string;
  status: string;
  qcStatus: string;
  createdAt: string;
}

interface SurveillanceState {
  certificates: Array<{
    id: string;
    certificateNumber: string;
    track: string;
    status: string;
    issuedAt: string;
    expiresAt: string;
  }>;
  schedule: Array<{
    id: string;
    yearNumber: number;
    dueDate: string;
    status: string;
    remediationDeadline: string | null;
    deficiencyScfId: string | null;
    deficiencyDescription: string | null;
  }>;
}

export const ScfCapPage: React.FC = () => {
  const { activeWorkspaceId, hasPerm } = useAuth();
  const can1pd = hasPerm('scf_cap:1pd');

  const [readiness, setReadiness] = useState<ReadinessSummary | null>(null);
  const [attestations, setAttestations] = useState<Attestation1pd[]>([]);
  const [assessments, setAssessments] = useState<CapAssessment[]>([]);
  const [surveillance, setSurveillance] = useState<SurveillanceState>({ certificates: [], schedule: [] });

  const [track, setTrack] = useState('SCF CORE Fundamentals');
  const [statement, setStatement] = useState('');
  const [defScf, setDefScf] = useState('IAC-01');
  const [defDesc, setDefDesc] = useState('');

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [r, att, ass, surv] = await Promise.all([
        apiFetch<ReadinessSummary>('/api/scf-cap/1pd/readiness'),
        apiFetch<{ items?: Attestation1pd[] }>('/api/scf-cap/1pd/attestations').catch(() => ({ items: [] })),
        apiFetch<{ items?: CapAssessment[] }>('/api/scf-cap/assessments').catch(() => ({ items: [] })),
        apiFetch<SurveillanceState>('/api/scf-cap/surveillance').catch(() => ({ certificates: [], schedule: [] })),
      ]);
      setReadiness(r);
      setAttestations(att.items || []);
      setAssessments(ass.items || []);
      setSurveillance({
        certificates: surv.certificates || [],
        schedule: surv.schedule || [],
      });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load SCF-CAP state' });
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeWorkspaceId]);

  const sign1pd = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('1pd');
    setNotice(null);
    try {
      const res = await apiFetch<{ snapshotHash?: string }>('/api/scf-cap/1pd/attest', {
        method: 'POST',
        body: JSON.stringify({
          track,
          statement: statement.trim() || undefined,
        }),
      });
      setStatement('');
      await loadAll();
      setNotice({ tone: 'ok', text: `Phase 1 First Party Declaration (1PD) cryptographically signed (SHA-256 ${String(res.snapshotHash || '').slice(0, 14)}...).` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : '1PD signing failed' });
    } finally {
      setBusy(null);
    }
  };

  const initiate3pao = async () => {
    setBusy('init_3pao');
    try {
      await apiFetch('/api/scf-cap/assessments', {
        method: 'POST',
        body: JSON.stringify({
          track,
          title: `3PAO Conformity Assessment — ${track}`,
        }),
      });
      await loadAll();
      setNotice({ tone: 'ok', text: 'Phase 2 3PAO Assessment initiated and linked to accredited 3PAO Assessor Portal.' });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to start 3PAO assessment' });
    } finally {
      setBusy(null);
    }
  };

  const logDeficiency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defScf.trim() || !defDesc.trim()) return;
    setBusy('def');
    try {
      await apiFetch('/api/scf-cap/surveillance/deficiencies', {
        method: 'POST',
        body: JSON.stringify({ scfId: defScf.trim().toUpperCase(), description: defDesc.trim() }),
      });
      setDefDesc('');
      await loadAll();
      setNotice({ tone: 'ok', text: `Annual 1PD deficiency logged — 180-day remediation countdown started.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to log deficiency' });
    } finally {
      setBusy(null);
    }
  };

  const evalClock = async () => {
    setBusy('clock');
    try {
      const res = await apiFetch<{ suspendedCount?: number; activeDeficiencies?: number }>('/api/scf-cap/surveillance/evaluate-clock', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await loadAll();
      setNotice({ tone: 'ok', text: `180-day surveillance clock evaluated (${res.activeDeficiencies ?? 0} active deficiencies, ${res.suspendedCount ?? 0} suspended).` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Clock evaluation failed' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">
            <Award size={14} /> Cyber AB / SCF Conformity Assessment Program
          </div>
          <h1 className="text-2xl font-bold mt-1">SCF-CAP &amp; 3PAO Certification Lifecycle</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Phase 1 First Party Declaration (1PD), Phase 2 accredited 3PAO assessment with Separation-of-Duties QC Gate, 3-Year SCF Certified™ credentials, and 180-day surveillance remediation clocks.
          </p>
        </div>
        <button onClick={loadAll} className="btn-secondary text-xs flex items-center gap-1.5"><RefreshCw size={14} /> Refresh</button>
      </div>

      {notice && (
        <div className="panel-secondary px-4 py-2.5 text-xs flex items-center justify-between">
          <span className="flex items-center gap-2">
            {notice.tone === 'ok' ? <CheckCircle2 size={14} className="text-emerald-400" /> : <AlertTriangle size={14} className="text-red-400" />}
            {notice.text}
          </span>
          <button onClick={() => setNotice(null)} className="underline opacity-75">Dismiss</button>
        </div>
      )}

      {/* Readiness KPI Row */}
      {readiness && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="panel p-4"><div className="text-[11px] opacity-75">1PD Readiness</div><div className="text-2xl font-bold text-cyan-300 mt-1">{readiness.readinessPercent}%</div></div>
          <div className="panel p-4"><div className="text-[11px] opacity-75">AO Coverage</div><div className="text-2xl font-bold mt-1">{readiness.aoMet} / {readiness.aoTotal}</div></div>
          <div className="panel p-4"><div className="text-[11px] opacity-75">ERL Completeness</div><div className="text-2xl font-bold mt-1">{readiness.erlComplete} / {readiness.erlTotal}</div></div>
          <div className="panel p-4"><div className="text-[11px] opacity-75">Open Deficiencies</div><div className="text-2xl font-bold text-amber-300 mt-1">{readiness.openDeficiencies}</div></div>
          <div className="panel p-4">
            <div className="text-[11px] opacity-75">Gate Status</div>
            <div className={`text-sm font-bold mt-2 ${readiness.readyFor1pd ? 'text-emerald-300' : 'text-amber-300'}`}>
              {readiness.readyFor1pd ? 'READY FOR 1PD' : 'DEFICIENCIES OPEN'}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Phase 1 — 1PD Signing */}
        <div className="lg:col-span-6 panel p-5 space-y-4">
          <h2 className="text-sm font-semibold flex items-center gap-2"><FileSignature size={16} className="text-sky-400" /> Phase 1 · First Party Declaration (1PD)</h2>
          <form onSubmit={sign1pd} className="space-y-3 text-xs">
            <label className="block">
              <span className="block mb-1 opacity-80">Certification Track</span>
              <select value={track} onChange={(e) => setTrack(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700">
                <option value="SCF CORE Fundamentals">SCF CORE Fundamentals</option>
                <option value="NIST CSF 2.0">NIST CSF 2.0 Conformity Track</option>
                <option value="HIPAA Security Rule">HIPAA Security Rule Track</option>
                <option value="ISO 27001 + ISO 42001 Multi-Certification">ISO 27001 + ISO 42001 Multi-Certification</option>
              </select>
            </label>
            <textarea
              rows={2}
              value={statement}
              onChange={(e) => setStatement(e.target.value)}
              placeholder="Optional executive attestation statement..."
              className="w-full p-2.5 rounded bg-slate-950/70 border border-slate-700"
            />
            <div className="flex flex-wrap gap-2">
              {can1pd && (
                <>
                  <button type="submit" disabled={busy !== null} className="btn-primary text-xs flex items-center gap-1.5">
                    <ShieldCheck size={14} /> Sign 1PD Snapshot
                  </button>
                  <button type="button" onClick={initiate3pao} disabled={busy !== null} className="btn-secondary text-xs flex items-center gap-1.5">
                    <Send size={13} /> Invite 3PAO (Phase 2)
                  </button>
                </>
              )}
            </div>
          </form>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <div className="text-xs font-semibold opacity-80">Signed 1PD Attestations ({attestations.length})</div>
            {attestations.map((a) => (
              <div key={a.id} className="panel-secondary p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="font-semibold text-cyan-300">{a.track}</span>
                  <span className="opacity-65">{new Date(a.signedAt).toLocaleDateString()}</span>
                </div>
                <div className="opacity-80">Attestor: {a.attestorName}</div>
                <div className="font-mono text-[10px] opacity-70 truncate">SHA-256: {a.snapshotHash}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Phase 2 — 3PAO Assessments & Certificates */}
        <div className="lg:col-span-6 space-y-5">
          <div className="panel p-5 space-y-3">
            <h2 className="text-sm font-semibold flex items-center gap-2"><HelpCircle size={16} className="text-teal-400" /> Phase 2 · 3PAO Assessments (3PAAC)</h2>
            <div className="space-y-2">
              {assessments.map((a) => (
                <div key={a.id} className="panel-secondary p-3 text-xs flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">{a.title}</div>
                    <div className="text-[11px] opacity-70">Track: {a.track} · Phase: {a.phase}</div>
                  </div>
                  <div className="flex gap-1.5">
                    <span className="badge bg-sky-500/20 text-sky-200">{a.status}</span>
                    <span className={`badge ${a.qcStatus === 'approved' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800'}`}>QC: {a.qcStatus}</span>
                  </div>
                </div>
              ))}
              {assessments.length === 0 && <p className="text-xs opacity-65">No Phase 2 3PAO assessments active yet.</p>}
            </div>
          </div>

          <div className="panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-2"><Clock size={16} className="text-amber-400" /> 3-Year Certificates &amp; 180-Day Surveillance Clock</h2>
              {can1pd && (
                <button onClick={evalClock} disabled={busy !== null} className="btn-secondary text-[11px] py-1 px-2.5 flex items-center gap-1">
                  <Play size={11} /> Evaluate 180-Day Clock
                </button>
              )}
            </div>

            {surveillance.certificates.map((c) => (
              <div key={c.id} className="panel-secondary p-3.5 text-xs border-emerald-500/40 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-300 flex items-center gap-1.5"><Award size={14} /> SCF Certified™ — {c.certificateNumber}</span>
                  <span className={`badge ${c.status === 'active' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-200'}`}>{c.status}</span>
                </div>
                <div className="opacity-80">Track: {c.track}</div>
                <div className="text-[11px] opacity-70">Valid: {new Date(c.issuedAt).toLocaleDateString()} → {new Date(c.expiresAt).toLocaleDateString()} (3 Years)</div>
              </div>
            ))}

            {surveillance.schedule.length > 0 && (
              <div className="space-y-1.5">
                {surveillance.schedule.map((s) => (
                  <div key={s.id} className="panel-secondary p-2.5 text-xs flex items-center justify-between">
                    <div>
                      <span className="font-semibold">Annual 1PD Year {s.yearNumber}</span>
                      <span className="ml-2 opacity-70">Due {new Date(s.dueDate).toLocaleDateString()}</span>
                      {s.deficiencyScfId && <div className="text-amber-300 text-[11px]">Deficiency {s.deficiencyScfId}: {s.deficiencyDescription}</div>}
                    </div>
                    <span className="badge bg-slate-800">{s.status}</span>
                  </div>
                ))}
              </div>
            )}

            {can1pd && surveillance.certificates.length > 0 && (
              <form onSubmit={logDeficiency} className="pt-2 border-t border-slate-800 flex flex-wrap gap-2 text-xs">
                <input value={defScf} onChange={(e) => setDefScf(e.target.value)} placeholder="SCF #" className="w-24 px-2 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
                <input value={defDesc} onChange={(e) => setDefDesc(e.target.value)} placeholder="Log annual 1PD surveillance deficiency..." className="flex-1 px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
                <button type="submit" disabled={busy !== null} className="btn-secondary text-xs">Log Deficiency</button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
