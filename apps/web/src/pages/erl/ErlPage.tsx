import React, { useEffect, useState, useCallback } from 'react';
import {
  FileCheck2, Sparkles, Search, ShieldCheck, Link2, RefreshCw, CheckCircle2, AlertTriangle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface ErlItem {
  id: string;
  erlId: string;
  seqNum: number;
  areaOfFocus: string;
  artifactName: string;
  artifactDescription: string;
  scfControlMappings: string[];
  cmmcL2Control: string;
  status: string;
  ownerName: string | null;
  evidenceVersionId: string | null;
  evidenceSha256: string | null;
  evidenceTitle: string | null;
  notes: string | null;
}

const ERL_STATUSES = ['requested', 'in_progress', 'provided', 'verified', 'not_applicable'] as const;

export const ErlPage: React.FC = () => {
  const { activeWorkspaceId, hasPerm } = useAuth();
  const canWrite = hasPerm('erl_ao:write');

  const [items, setItems] = useState<ErlItem[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const [evidenceModal, setEvidenceModal] = useState<ErlItem | null>(null);
  const [evTitle, setEvTitle] = useState('');
  const [evSummary, setEvSummary] = useState('');
  const [evSource, setEvSource] = useState('');

  const loadErls = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '150' });
      if (q.trim()) params.set('q', q.trim());
      if (statusFilter) params.set('status', statusFilter);
      const res = await apiFetch<{ total: number; items: ErlItem[] }>(`/api/erl?${params.toString()}`);
      setItems(res.items || []);
      setTotal(res.total ?? (res.items?.length || 0));
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load ERLs' });
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter]);

  useEffect(() => {
    loadErls();
  }, [loadErls, activeWorkspaceId]);

  const generateErls = async () => {
    setBusy('generate');
    setNotice(null);
    try {
      const res = await apiFetch<{ totalScopedErls?: number }>('/api/erl/generate', { method: 'POST' });
      await loadErls();
      setNotice({ tone: 'ok', text: `Auto-generated scoped Evidence Request List from active MSR (${res.totalScopedErls ?? 0} ERL items).` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'ERL generation failed' });
    } finally {
      setBusy(null);
    }
  };

  const updateStatus = async (erlId: string, status: string) => {
    try {
      await apiFetch(`/api/erl/${encodeURIComponent(erlId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setItems((prev) => prev.map((i) => (i.erlId === erlId ? { ...i, status } : i)));
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Update failed' });
    }
  };

  const submitEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evidenceModal || !evTitle.trim()) return;
    setBusy('link_ev');
    try {
      await apiFetch(`/api/erl/${encodeURIComponent(evidenceModal.erlId)}/evidence`, {
        method: 'POST',
        body: JSON.stringify({
          title: evTitle.trim(),
          summary: evSummary.trim() || `Bitemporal evidence for ${evidenceModal.erlId}`,
          sourceLocator: evSource.trim() || `erl://${evidenceModal.erlId}`,
          content: {
            erlId: evidenceModal.erlId,
            artifactName: evidenceModal.artifactName,
            summary: evSummary.trim(),
            capturedAt: new Date().toISOString(),
          },
        }),
      });
      setEvidenceModal(null);
      setEvTitle('');
      setEvSummary('');
      setEvSource('');
      await loadErls();
      setNotice({ tone: 'ok', text: `Bitemporal SHA-256 evidence revision linked to ${evidenceModal.erlId}.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Evidence link failed' });
    } finally {
      setBusy(null);
    }
  };

  const verifiedCount = items.filter((i) => i.status === 'verified' || i.status === 'provided').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-teal-400">
            <FileCheck2 size={14} /> Evidence Request List 2026.3 (422 Catalog Artifacts)
          </div>
          <h1 className="text-2xl font-bold mt-1">ERL Workbench &amp; Bitemporal Provenance</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Auto-scope ERL artifacts from your Living MSR, track collection progress, and attach SHA-256 tamper-verified bitemporal evidence revisions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canWrite && (
            <button onClick={generateErls} disabled={busy !== null} className="btn-primary text-xs flex items-center gap-1.5">
              <Sparkles size={14} /> {busy === 'generate' ? 'Generating...' : 'Auto-Generate from MSR'}
            </button>
          )}
          <button onClick={loadErls} className="btn-secondary text-xs"><RefreshCw size={14} /></button>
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

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="panel p-4"><div className="text-[11px] opacity-75">Scoped ERL Items</div><div className="text-2xl font-bold text-sky-300 mt-1">{total}</div></div>
        <div className="panel p-4"><div className="text-[11px] opacity-75">Provided / Verified</div><div className="text-2xl font-bold text-emerald-300 mt-1">{verifiedCount}</div></div>
        <div className="panel p-4"><div className="text-[11px] opacity-75">SHA-256 Linked Evidence</div><div className="text-2xl font-bold text-cyan-300 mt-1">{items.filter((i) => i.evidenceSha256).length}</div></div>
      </div>

      <div className="panel p-4 flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={14} className="absolute left-2.5 top-2.5 opacity-60" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search ERL #, artifact name, description..."
            className="w-full pl-8 pr-3 py-1.5 rounded bg-slate-950/70 border border-slate-700"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 rounded bg-slate-950/70 border border-slate-700"
        >
          <option value="">All Statuses</option>
          {ERL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      <div className="panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-950/60 text-left">
              <tr>
                <th className="p-3">ERL #</th>
                <th className="p-3">Artifact &amp; Area of Focus</th>
                <th className="p-3">SCF Controls</th>
                <th className="p-3">Status</th>
                <th className="p-3">SHA-256 Evidence</th>
                <th className="p-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {loading && <tr><td colSpan={6} className="p-6 text-center opacity-70">Loading scoped ERLs...</td></tr>}
              {!loading && items.map((item) => (
                <tr key={item.erlId} className="hover:bg-slate-800/30">
                  <td className="p-3 font-mono font-semibold text-teal-300">{item.erlId}</td>
                  <td className="p-3 max-w-md">
                    <div className="font-semibold">{item.artifactName}</div>
                    <div className="text-[11px] opacity-70">{item.areaOfFocus}{item.cmmcL2Control ? ` · CMMC ${item.cmmcL2Control}` : ''}</div>
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1">
                      {item.scfControlMappings.slice(0, 4).map((s) => (
                        <span key={s} className="badge bg-slate-800">{s}</span>
                      ))}
                    </div>
                  </td>
                  <td className="p-3">
                    <select
                      disabled={!canWrite}
                      value={item.status}
                      onChange={(e) => updateStatus(item.erlId, e.target.value)}
                      className="px-2 py-1 rounded bg-slate-950/70 border border-slate-700 text-xs"
                    >
                      {ERL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </td>
                  <td className="p-3">
                    {item.evidenceSha256 ? (
                      <div className="text-[11px]">
                        <div className="text-emerald-300 flex items-center gap-1"><ShieldCheck size={12} /> {item.evidenceTitle || 'Verified'}</div>
                        <div className="font-mono text-[10px] opacity-65">{item.evidenceSha256.slice(0, 16)}...</div>
                      </div>
                    ) : (
                      <span className="opacity-50">Not linked</span>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    {canWrite && (
                      <button
                        onClick={() => {
                          setEvidenceModal(item);
                          setEvTitle(`${item.erlId} — ${item.artifactName}`);
                          setEvSummary('');
                          setEvSource('');
                        }}
                        className="btn-secondary text-[11px] py-1 px-2.5 inline-flex items-center gap-1"
                      >
                        <Link2 size={12} /> Link Evidence
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && items.length === 0 && (
                <tr><td colSpan={6} className="p-8 text-center opacity-70">No scoped ERLs yet. Click "Auto-Generate from MSR" above.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {evidenceModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form onSubmit={submitEvidence} className="panel p-5 max-w-md w-full space-y-3 text-xs">
            <h3 className="text-sm font-semibold">Link Bitemporal SHA-256 Evidence — {evidenceModal.erlId}</h3>
            <input value={evTitle} onChange={(e) => setEvTitle(e.target.value)} placeholder="Evidence Artifact Title" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" required />
            <input value={evSource} onChange={(e) => setEvSource(e.target.value)} placeholder="Source Locator (e.g. s3://bucket/artifact.pdf)" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" />
            <textarea rows={3} value={evSummary} onChange={(e) => setEvSummary(e.target.value)} placeholder="Evidence observation summary..." className="w-full p-2.5 rounded bg-slate-950/70 border border-slate-700" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEvidenceModal(null)} className="btn-secondary text-xs">Cancel</button>
              <button type="submit" disabled={busy !== null} className="btn-primary text-xs">Store &amp; Hash Evidence</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
