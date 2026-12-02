import React, { useEffect, useState, useCallback } from 'react';
import {
  ClipboardCheck, Sparkles, Search, AlertTriangle, CheckCircle2,
  Link2, RefreshCw, ShieldAlert, Activity, Layers,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface AoItem {
  id: string;
  aoId: string;
  scfId: string;
  controlName: string;
  aoStatement: string;
  scrCapAr: string;
  assetType: string;
  status: string;
  operationalFlag: string | null;
  methodExamine: boolean;
  methodInterview: boolean;
  methodTest: boolean;
  inherited: boolean;
  reciprocalAos: string[] | string;
  evidenceCount?: number;
  findingsNotes?: string | null;
}

interface FrameworkReadiness {
  fdi: string;
  fdn: string;
  totalControls: number;
  satisfiedControls: number;
  readinessPercent: number;
}

interface AtRiskAo {
  aoId: string;
  scfId: string;
  operationalFlag: string;
  status: string;
  operationalNotes?: string;
}

const AO_STATUSES = ['not_tested', 'in_progress', 'met', 'not_met', 'not_applicable'] as const;

export const AuditsPage: React.FC = () => {
  const { activeWorkspaceId, hasPerm } = useAuth();
  const canWrite = hasPerm('erl_ao:write');

  const [aos, setAos] = useState<AoItem[]>([]);
  const [total, setTotal] = useState(0);
  const [readiness, setReadiness] = useState<FrameworkReadiness[]>([]);
  const [atRisk, setAtRisk] = useState<AtRiskAo[]>([]);

  // Filters
  const [q, setQ] = useState('');
  const [rigor, setRigor] = useState('');
  const [method, setMethod] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [flagFilter, setFlagFilter] = useState('');

  // Evidence linking modal
  const [evAo, setEvAo] = useState<AoItem | null>(null);
  const [evTitle, setEvTitle] = useState('');
  const [evSummary, setEvSummary] = useState('');

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (q.trim()) params.set('q', q.trim());
      if (rigor) params.set('scrCapAr', rigor);
      if (method) params.set('method', method);
      if (statusFilter) params.set('status', statusFilter);
      if (flagFilter) params.set('operationalFlag', flagFilter);

      const [aoRes, readyRes, riskRes] = await Promise.all([
        apiFetch<{ total: number; items: AoItem[] }>(`/api/audits/aos?${params.toString()}`),
        apiFetch<{ frameworks?: FrameworkReadiness[] }>('/api/audits/aos/readiness').catch(() => ({ frameworks: [] })),
        apiFetch<{ items?: AtRiskAo[] }>('/api/spectra/bindings/at-risk').catch(() => ({ items: [] })),
      ]);
      setAos(aoRes.items || []);
      setTotal(aoRes.total ?? (aoRes.items?.length || 0));
      setReadiness(readyRes.frameworks || []);
      setAtRisk(riskRes.items || []);
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load EIT workbench' });
    }
  }, [q, rigor, method, statusFilter, flagFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeWorkspaceId]);

  const generateAos = async () => {
    setBusy('generate');
    setNotice(null);
    try {
      const res = await apiFetch<{ totalScopedAos?: number }>('/api/audits/aos/generate', { method: 'POST' });
      await loadAll();
      setNotice({ tone: 'ok', text: `Generated scoped Assessment Objectives from MSR (${res.totalScopedAos ?? 0} AOs).` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'AO generation failed' });
    } finally {
      setBusy(null);
    }
  };

  const patchAo = async (aoId: string, body: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/audits/aos/${encodeURIComponent(aoId)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      await loadAll();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to update AO' });
    }
  };

  const linkAoEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evAo || !evTitle.trim()) return;
    setBusy('link_ev');
    try {
      await apiFetch(`/api/audits/aos/${encodeURIComponent(evAo.aoId)}/evidence`, {
        method: 'POST',
        body: JSON.stringify({
          title: evTitle.trim(),
          summary: evSummary.trim() || `EIT evidence for ${evAo.aoId}`,
          content: { aoId: evAo.aoId, scfId: evAo.scfId, summary: evSummary.trim() },
        }),
      });
      setEvAo(null);
      setEvTitle('');
      setEvSummary('');
      await loadAll();
      setNotice({ tone: 'ok', text: `Bitemporal SHA-256 evidence linked to ${evAo.aoId}.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Evidence link failed' });
    } finally {
      setBusy(null);
    }
  };

  const triggerSpectraDrill = async (ao: AoItem) => {
    setBusy(`drill_${ao.aoId}`);
    try {
      await apiFetch('/api/spectra/bindings/trigger-event', {
        method: 'POST',
        body: JSON.stringify({
          spectraModule: 'red',
          spectraEntityType: 'scenario',
          spectraEntityId: `drill_${ao.scfId}`,
          eventKind: 'gap',
          severity: 'high',
          scfId: ao.scfId,
          aoId: ao.aoId,
          summary: `SPECTRARed closed-loop validation gap detected on ${ao.aoId}`,
        }),
      });
      await loadAll();
      setNotice({ tone: 'ok', text: `SPECTRARed gap signal raised — ${ao.aoId} flagged at_risk while preserving human attestation.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'SPECTRA trigger failed' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
            <ClipboardCheck size={14} /> Assessment Objectives 2026.3 (6,446 AOs) &amp; SPECTRA Closed-Loop
          </div>
          <h1 className="text-2xl font-bold mt-1">EIT Audit Workbench (Examine · Interview · Test)</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Execute SCR-CAP Rigor L1–L3 evaluations, link bitemporal SHA-256 evidence, roll up Reciprocal AOs across 270 frameworks, and monitor SPECTRABlue/Red/Purple live drift signals.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canWrite && (
            <button onClick={generateAos} disabled={busy !== null} className="btn-primary text-xs flex items-center gap-1.5">
              <Sparkles size={14} /> {busy === 'generate' ? 'Generating...' : 'Auto-Generate Scoped AOs'}
            </button>
          )}
          <button onClick={loadAll} className="btn-secondary text-xs"><RefreshCw size={14} /></button>
        </div>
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

      {/* Multi-Framework Readiness Rollup */}
      {readiness.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {readiness.slice(0, 5).map((fw) => (
            <div key={fw.fdi} className="panel p-3.5 space-y-1.5">
              <div className="text-[11px] font-semibold truncate" title={fw.fdn}>{fw.fdn}</div>
              <div className="flex items-baseline justify-between">
                <span className="text-xl font-bold text-cyan-300">{fw.readinessPercent}%</span>
                <span className="text-[11px] opacity-70">{fw.satisfiedControls}/{fw.totalControls}</span>
              </div>
              <div className="h-1.5 rounded bg-slate-800 overflow-hidden">
                <div className="h-full bg-cyan-400" style={{ width: `${Math.min(100, fw.readinessPercent)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* SPECTRA At-Risk Banner */}
      {atRisk.length > 0 && (
        <div className="panel p-4 border-amber-500/40 bg-amber-950/20 space-y-2">
          <div className="text-xs font-semibold text-amber-300 flex items-center gap-2">
            <ShieldAlert size={15} /> SPECTRA Operational Drift Signals ({atRisk.length} AOs Flagged At-Risk / Degraded — Human Attestations Preserved)
          </div>
          <div className="flex flex-wrap gap-2">
            {atRisk.slice(0, 8).map((a) => (
              <span key={a.aoId} className="badge bg-amber-500/20 text-amber-200 border-amber-400/40">
                {a.aoId} ({a.operationalFlag}) · Human: {a.status}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="panel p-4 flex flex-wrap items-center gap-2.5 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-2.5 top-2.5 opacity-60" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search AO #, SCF #, statement..." className="w-full pl-8 pr-3 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
        </div>
        <select value={rigor} onChange={(e) => setRigor(e.target.value)} className="px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700">
          <option value="">All SCR-CAP Rigor</option>
          <option value="1">Rigor L1</option>
          <option value="2">Rigor L2</option>
          <option value="3">Rigor L3</option>
        </select>
        <select value={method} onChange={(e) => setMethod(e.target.value)} className="px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700">
          <option value="">All EIT Methods</option>
          <option value="examine">Examine</option>
          <option value="interview">Interview</option>
          <option value="test">Test</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700">
          <option value="">All Statuses</option>
          {AO_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={flagFilter} onChange={(e) => setFlagFilter(e.target.value)} className="px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700">
          <option value="">All SPECTRA Flags</option>
          <option value="at_risk">At Risk</option>
          <option value="degraded">Degraded</option>
        </select>
        <span className="opacity-70 ml-auto">Showing {aos.length} / {total} AOs</span>
      </div>

      {/* AO Table */}
      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-950/60 text-left">
              <tr>
                <th className="p-3">SCF AO #</th>
                <th className="p-3">Assessment Objective Statement</th>
                <th className="p-3">Rigor / EIT</th>
                <th className="p-3">Status &amp; SPECTRA</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {aos.map((ao) => (
                <tr key={ao.aoId} className="hover:bg-slate-800/30 align-top">
                  <td className="p-3 whitespace-nowrap">
                    <div className="font-mono font-bold text-sky-300">{ao.aoId}</div>
                    <div className="text-[10px] opacity-70">{ao.scfId}</div>
                    {ao.inherited && <span className="badge bg-teal-500/20 text-teal-200 mt-1">Inherited CCP</span>}
                  </td>
                  <td className="p-3 max-w-md">
                    <div>{ao.aoStatement}</div>
                    {(() => {
                      const rec = Array.isArray(ao.reciprocalAos)
                        ? ao.reciprocalAos
                        : typeof ao.reciprocalAos === 'string'
                          ? ao.reciprocalAos.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean)
                          : [];
                      return rec.length > 0 ? (
                        <div className="text-[10px] text-cyan-300 mt-1 flex items-center gap-1">
                          <Layers size={11} /> Reciprocal AOs: {rec.slice(0, 4).join(', ')}
                        </div>
                      ) : null;
                    })()}
                  </td>
                  <td className="p-3 whitespace-nowrap space-y-1">
                    <div className="badge bg-slate-800">AR {ao.scrCapAr || '—'}</div>
                    <div className="flex items-center gap-2 text-[11px] pt-1">
                      <label className="flex items-center gap-1"><input type="checkbox" checked={ao.methodExamine} disabled={!canWrite} onChange={() => patchAo(ao.aoId, { methodExamine: !ao.methodExamine })} /> E</label>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={ao.methodInterview} disabled={!canWrite} onChange={() => patchAo(ao.aoId, { methodInterview: !ao.methodInterview })} /> I</label>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={ao.methodTest} disabled={!canWrite} onChange={() => patchAo(ao.aoId, { methodTest: !ao.methodTest })} /> T</label>
                    </div>
                  </td>
                  <td className="p-3 whitespace-nowrap space-y-1">
                    <select
                      disabled={!canWrite}
                      value={ao.status}
                      onChange={(e) => patchAo(ao.aoId, { status: e.target.value })}
                      className="px-2 py-1 rounded bg-slate-950/70 border border-slate-700 text-xs"
                    >
                      {AO_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {ao.operationalFlag && (
                      <div>
                        <span className="badge bg-amber-500/25 text-amber-200 border-amber-400/40">
                          SPECTRA: {ao.operationalFlag}
                        </span>
                      </div>
                    )}
                  </td>
                  <td className="p-3 text-right whitespace-nowrap space-x-1.5">
                    {canWrite && (
                      <>
                        <button
                          onClick={() => { setEvAo(ao); setEvTitle(`Evidence for ${ao.aoId}`); setEvSummary(''); }}
                          className="btn-secondary text-[11px] py-1 px-2 inline-flex items-center gap-1"
                        >
                          <Link2 size={11} /> Evidence
                        </button>
                        <button
                          onClick={() => triggerSpectraDrill(ao)}
                          disabled={busy !== null}
                          className="btn-secondary text-[11px] py-1 px-2 inline-flex items-center gap-1 text-amber-300"
                          title="Simulate SPECTRARed validation gap on this AO"
                        >
                          <Activity size={11} /> Red Gap
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {aos.length === 0 && (
                <tr><td colSpan={5} className="p-8 text-center opacity-70">No scoped AOs yet. Click "Auto-Generate Scoped AOs" above.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {evAo && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form onSubmit={linkAoEvidence} className="panel p-5 max-w-md w-full space-y-3 text-xs">
            <h3 className="text-sm font-semibold">Link Bitemporal Evidence — {evAo.aoId}</h3>
            <input value={evTitle} onChange={(e) => setEvTitle(e.target.value)} placeholder="Artifact Title" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" required />
            <textarea rows={3} value={evSummary} onChange={(e) => setEvSummary(e.target.value)} placeholder="EIT Examination / Test findings..." className="w-full p-2.5 rounded bg-slate-950/70 border border-slate-700" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEvAo(null)} className="btn-secondary text-xs">Cancel</button>
              <button type="submit" disabled={busy !== null} className="btn-primary text-xs">Store SHA-256 Evidence</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
