import React, { useEffect, useState, useCallback } from 'react';
import {
  BookOpen, CheckCircle2, AlertTriangle, Download, Upload, Layers,
  Edit3, Check, GitCompare, RefreshCw, Sparkles,
} from 'lucide-react';
import { apiFetch, apiDownloadBlob } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface PolicyBundle {
  id: string;
  code: string;
  name: string;
  description: string;
  version: string;
  licenseNotice: string;
  templateCount: number;
}

interface WorkspacePolicy {
  id: string;
  policyCode: string;
  bundleCode: string;
  title: string;
  docType: string;
  mode: string;
  mappedScfIds: string[];
  contentMarkdown: string;
  renderedMarkdown: string;
  status: string;
  version: number;
  approvedBy?: string | null;
  updatedAt: string;
}

interface PolicyDiff {
  hasUpstreamDiff?: boolean;
  upstreamVersion?: number;
  currentVersion?: number;
  summary?: string;
  diffLines?: string[];
}

export const PoliciesPage: React.FC = () => {
  const { activeWorkspaceId, hasPerm } = useAuth();
  const canWrite = hasPerm('policies:write');
  const canApprove = hasPerm('policies:approve');

  const [bundles, setBundles] = useState<PolicyBundle[]>([]);
  const [policies, setPolicies] = useState<WorkspacePolicy[]>([]);
  const [selected, setSelected] = useState<WorkspacePolicy | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editMd, setEditMd] = useState('');
  const [viewMode, setViewMode] = useState<'rendered' | 'edit'>('rendered');
  const [diffInfo, setDiffInfo] = useState<PolicyDiff | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [impTitle, setImpTitle] = useState('');
  const [impContent, setImpContent] = useState('');
  const [impScfIds, setImpScfIds] = useState('GOV-01, IAC-01');

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [bRes, pRes] = await Promise.all([
        apiFetch<{ items: PolicyBundle[] }>('/api/policies/bundles'),
        apiFetch<{ items: WorkspacePolicy[] }>('/api/policies'),
      ]);
      setBundles(bRes.items || []);
      const pItems = pRes.items || [];
      setPolicies(pItems);
      if (pItems.length > 0) {
        setSelected((prev) => {
          const updated = prev ? pItems.find((p) => p.id === prev.id) : pItems[0];
          const target = updated || pItems[0];
          setEditTitle(target.title);
          setEditMd(target.contentMarkdown);
          return target;
        });
      }
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load Policy Studio' });
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeWorkspaceId]);

  const selectPolicy = (p: WorkspacePolicy) => {
    setSelected(p);
    setEditTitle(p.title);
    setEditMd(p.contentMarkdown);
    setDiffInfo(null);
  };

  const bulkAdopt = async (bundleCode: string) => {
    setBusy(`adopt_${bundleCode}`);
    setNotice(null);
    try {
      const res = await apiFetch<{ adoptedCount?: number; skippedExisting?: number }>('/api/policies/bulk-adopt', {
        method: 'POST',
        body: JSON.stringify({ bundleCode }),
      });
      await loadAll();
      setNotice({ tone: 'ok', text: `Bulk adopted ${bundleCode}: ${res.adoptedCount ?? 0} policies added (${res.skippedExisting ?? 0} already present).` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Bulk adopt failed' });
    } finally {
      setBusy(null);
    }
  };

  const saveOverride = async () => {
    if (!selected) return;
    setBusy('override');
    try {
      const updated = await apiFetch<WorkspacePolicy>(`/api/policies/${encodeURIComponent(selected.id)}/override`, {
        method: 'PUT',
        body: JSON.stringify({ title: editTitle, contentMarkdown: editMd }),
      });
      await loadAll();
      selectPolicy(updated);
      setViewMode('rendered');
      setNotice({ tone: 'ok', text: `Policy ${updated.policyCode} overridden (v${updated.version}) with live SDP variable interpolation.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Override failed' });
    } finally {
      setBusy(null);
    }
  };

  const adoptUpstream = async () => {
    if (!selected) return;
    setBusy('adopt_one');
    try {
      const updated = await apiFetch<WorkspacePolicy>(`/api/policies/${encodeURIComponent(selected.id)}/adopt`, { method: 'POST' });
      await loadAll();
      selectPolicy(updated);
      setNotice({ tone: 'ok', text: `Policy ${updated.policyCode} synced to upstream clean-room template.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Adopt failed' });
    } finally {
      setBusy(null);
    }
  };

  const checkDiff = async () => {
    if (!selected) return;
    try {
      const d = await apiFetch<PolicyDiff>(`/api/policies/${encodeURIComponent(selected.id)}/diff`);
      setDiffInfo(d);
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Diff check failed' });
    }
  };

  const approvePolicy = async () => {
    if (!selected) return;
    setBusy('approve');
    try {
      const updated = await apiFetch<WorkspacePolicy>(`/api/policies/${encodeURIComponent(selected.id)}/approve`, { method: 'POST' });
      await loadAll();
      selectPolicy(updated);
      setNotice({ tone: 'ok', text: `Policy ${updated.policyCode} approved and published.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Approval failed' });
    } finally {
      setBusy(null);
    }
  };

  const exportDoc = async (format: 'docx' | 'md' | 'html') => {
    if (!selected) return;
    try {
      await apiDownloadBlob(`/api/policies/${encodeURIComponent(selected.id)}/export?format=${format}`, `${selected.policyCode}.${format}`);
      setNotice({ tone: 'ok', text: `Exported ${selected.policyCode}.${format}` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Export failed' });
    }
  };

  const submitImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!impTitle.trim() || !impContent.trim()) return;
    setBusy('import');
    try {
      const created = await apiFetch<WorkspacePolicy>('/api/policies/import', {
        method: 'POST',
        body: JSON.stringify({
          title: impTitle.trim(),
          format: 'md',
          contentText: impContent,
          mappedScfIds: impScfIds.split(',').map((s) => s.trim()).filter(Boolean),
        }),
      });
      setShowImport(false);
      setImpTitle('');
      setImpContent('');
      await loadAll();
      selectPolicy(created);
      setNotice({ tone: 'ok', text: `Imported custom policy "${created.title}".` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Import failed' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
            <BookOpen size={14} /> Adopt or Override Documentation Engine
          </div>
          <h1 className="text-2xl font-bold mt-1">Policy, Standard &amp; Procedure Studio</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            One-click bulk adopt clean-room SCF-mapped bundles (DSP, CSOP, NIST 800-171/CMMC, NIST CSF 2.0, Dual ISO 27001/42001), interpolate SDPs, and export valid .docx / .md / .html packs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canWrite && (
            <button onClick={() => setShowImport(true)} className="btn-secondary text-xs flex items-center gap-1.5">
              <Upload size={14} /> Import Custom Policy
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

      {/* 5 Modular Clean-Room Bundles */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
        {bundles.map((b) => (
          <div key={b.code} className="panel p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="badge bg-sky-500/20 text-sky-200">{b.code}</span>
                <span className="text-[11px] opacity-70">{b.templateCount} docs</span>
              </div>
              <h2 className="text-xs font-semibold mt-2">{b.name}</h2>
              <p className="text-[11px] opacity-75 mt-1 line-clamp-3">{b.description}</p>
            </div>
            {canWrite && (
              <button
                onClick={() => bulkAdopt(b.code)}
                disabled={busy !== null}
                className="btn-primary text-xs w-full flex items-center justify-center gap-1"
              >
                <Sparkles size={12} /> {busy === `adopt_${b.code}` ? 'Adopting...' : 'Bulk Adopt'}
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Workspace Policies Split View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 panel p-4 space-y-2">
          <div className="text-xs font-semibold flex items-center justify-between">
            <span>Workspace Policies ({policies.length})</span>
            <Layers size={14} className="opacity-60" />
          </div>
          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-800/80">
            {policies.map((p) => (
              <button
                key={p.id}
                onClick={() => selectPolicy(p)}
                className="w-full text-left p-3 hover:bg-slate-800/40 cursor-pointer space-y-1"
                style={{ background: selected?.id === p.id ? 'rgba(56,189,248,0.12)' : undefined }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-cyan-300">{p.policyCode}</span>
                  <div className="flex gap-1">
                    <span className="badge bg-slate-800">{p.mode}</span>
                    <span className={`badge ${p.status === 'approved' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-200'}`}>{p.status}</span>
                  </div>
                </div>
                <div className="text-xs font-medium">{p.title}</div>
                <div className="text-[10px] opacity-65">v{p.version} · {p.mappedScfIds.length} SCF controls</div>
              </button>
            ))}
            {policies.length === 0 && (
              <div className="p-6 text-center text-xs opacity-70">No workspace policies yet. Click "Bulk Adopt" on any bundle above.</div>
            )}
          </div>
        </div>

        <div className="lg:col-span-8 panel p-5 space-y-4">
          {selected ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono text-cyan-300">{selected.policyCode}</span>
                    <span className="badge bg-slate-800">{selected.bundleCode}</span>
                    <span className="badge bg-indigo-500/20 text-indigo-200">v{selected.version}</span>
                  </div>
                  <h2 className="text-lg font-bold mt-1">{selected.title}</h2>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button onClick={() => setViewMode(viewMode === 'rendered' ? 'edit' : 'rendered')} className="btn-secondary text-xs flex items-center gap-1">
                    <Edit3 size={13} /> {viewMode === 'rendered' ? 'Override Editor' : 'SDP Preview'}
                  </button>
                  {canWrite && (
                    <button onClick={adoptUpstream} disabled={busy !== null} className="btn-secondary text-xs">Adopt Upstream</button>
                  )}
                  <button onClick={checkDiff} className="btn-secondary text-xs flex items-center gap-1"><GitCompare size={13} /> Diff</button>
                  {canApprove && selected.status !== 'approved' && (
                    <button onClick={approvePolicy} disabled={busy !== null} className="btn-primary text-xs flex items-center gap-1">
                      <Check size={13} /> Approve
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div className="flex flex-wrap gap-1">
                  {selected.mappedScfIds.map((scf) => (
                    <span key={scf} className="badge bg-blue-500/15 text-blue-200">{scf}</span>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => exportDoc('docx')} className="btn-secondary text-[11px] py-1 px-2.5 flex items-center gap-1"><Download size={12} /> .docx</button>
                  <button onClick={() => exportDoc('md')} className="btn-secondary text-[11px] py-1 px-2.5 flex items-center gap-1"><Download size={12} /> .md</button>
                  <button onClick={() => exportDoc('html')} className="btn-secondary text-[11px] py-1 px-2.5 flex items-center gap-1"><Download size={12} /> .html</button>
                </div>
              </div>

              {diffInfo && (
                <div className="panel-secondary p-3 text-xs space-y-1">
                  <div className="font-semibold text-cyan-300">Upstream Template Diff Status</div>
                  <p className="opacity-85">{diffInfo.summary || (diffInfo.hasUpstreamDiff ? 'Upstream differences detected.' : 'Aligned with upstream clean-room template.')}</p>
                </div>
              )}

              {viewMode === 'rendered' ? (
                <pre className="panel-secondary p-4 text-xs whitespace-pre-wrap font-sans leading-relaxed max-h-[420px] overflow-y-auto">
                  {selected.renderedMarkdown}
                </pre>
              ) : (
                <div className="space-y-3 text-xs">
                  <input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700 font-semibold"
                  />
                  <textarea
                    rows={14}
                    value={editMd}
                    onChange={(e) => setEditMd(e.target.value)}
                    className="w-full p-3 rounded bg-slate-950/70 border border-slate-700 font-mono text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setViewMode('rendered')} className="btn-secondary text-xs">Cancel</button>
                    <button onClick={saveOverride} disabled={!canWrite || busy !== null} className="btn-primary text-xs">
                      Save Policy Override
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="p-8 text-center text-xs opacity-70">Select a policy to preview SDP-interpolated text, override, approve, or export.</div>
          )}
        </div>
      </div>

      {showImport && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form onSubmit={submitImport} className="panel p-5 max-w-lg w-full space-y-3 text-xs">
            <h3 className="text-sm font-semibold">Import Licensed / Custom Policy (.md)</h3>
            <input value={impTitle} onChange={(e) => setImpTitle(e.target.value)} placeholder="Policy Title" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" required />
            <input value={impScfIds} onChange={(e) => setImpScfIds(e.target.value)} placeholder="Mapped SCF IDs (comma-separated, e.g. GOV-01, IAC-01)" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" />
            <textarea rows={8} value={impContent} onChange={(e) => setImpContent(e.target.value)} placeholder="Paste Markdown policy content (supports {{org_name}} and {{sdp.*}} variables)..." className="w-full p-3 rounded bg-slate-950/70 border border-slate-700 font-mono" required />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowImport(false)} className="btn-secondary text-xs">Cancel</button>
              <button type="submit" disabled={busy !== null} className="btn-primary text-xs">Import Policy</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
