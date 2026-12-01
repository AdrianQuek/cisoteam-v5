import React, { useEffect, useState, useCallback } from 'react';
import {
  CheckCircle2, Sliders, Plus, Trash2, Save, RefreshCw, AlertTriangle, Variable, BarChart3,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface MaturityItem {
  scfId: string;
  controlName: string;
  domainId: string;
  peopleLevel: number;
  processLevel: number;
  technologyLevel: number;
  overallLevel: number;
  targetLevel: number;
  gapNotes: string;
  cmmCriteria?: Record<string, string>;
}

interface MaturitySummary {
  assessedCount: number;
  avgOverall: number;
  avgPeople: number;
  avgProcess: number;
  avgTechnology: number;
  byDomain: Array<{ domainId: string; avgLevel: number; assessedCount: number }>;
}

interface SdpItem {
  id: string;
  sdpKey: string;
  scfId: string | null;
  label: string;
  value: string;
  recommendedDefault: string;
  updatedAt: string;
}

const CMM_LEVELS = [
  { v: 0, label: 'L0 · Not Performed' },
  { v: 1, label: 'L1 · Performed Informally' },
  { v: 2, label: 'L2 · Planned & Tracked' },
  { v: 3, label: 'L3 · Well Defined' },
  { v: 4, label: 'L4 · Quantitatively Controlled' },
  { v: 5, label: 'L5 · Continuously Improving' },
];

export const AssessmentsPage: React.FC = () => {
  const { activeWorkspaceId, hasPerm } = useAuth();
  const canWrite = hasPerm('scrms:write');

  const [tab, setTab] = useState<'maturity' | 'sdps'>('maturity');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Maturity state
  const [summary, setSummary] = useState<MaturitySummary | null>(null);
  const [items, setItems] = useState<MaturityItem[]>([]);
  const [domainFilter, setDomainFilter] = useState('');
  const [selected, setSelected] = useState<MaturityItem | null>(null);
  const [saving, setSaving] = useState(false);

  // SDP state
  const [sdps, setSdps] = useState<SdpItem[]>([]);
  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newValue, setNewValue] = useState('');
  const [newScfId, setNewScfId] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [sum, list, sdpRes] = await Promise.all([
        apiFetch<MaturitySummary>('/api/assessments/maturity/summary').catch(() => null),
        apiFetch<{ items?: MaturityItem[] }>(`/api/assessments/maturity?limit=120${domainFilter ? `&domainId=${encodeURIComponent(domainFilter)}` : ''}`),
        apiFetch<{ items?: SdpItem[] }>('/api/assessments/sdps'),
      ]);
      setSummary(sum);
      const rows = list.items || [];
      setItems(rows);
      if (rows.length > 0 && !selected) setSelected(rows[0]);
      setSdps(sdpRes.items || []);
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load assessments' });
    } finally {
      setLoading(false);
    }
  }, [domainFilter]);

  useEffect(() => {
    loadData();
  }, [loadData, activeWorkspaceId]);

  const saveMaturity = async () => {
    if (!selected) return;
    setSaving(true);
    setNotice(null);
    try {
      await apiFetch(`/api/assessments/maturity/${encodeURIComponent(selected.scfId)}`, {
        method: 'PUT',
        body: JSON.stringify({
          peopleLevel: selected.peopleLevel,
          processLevel: selected.processLevel,
          technologyLevel: selected.technologyLevel,
          targetLevel: selected.targetLevel,
          gapNotes: selected.gapNotes,
        }),
      });
      await loadData();
      setNotice({ tone: 'ok', text: `Saved SCR-CMM maturity assessment for ${selected.scfId}.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to save maturity' });
    } finally {
      setSaving(false);
    }
  };

  const createSdp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKey.trim() || !newValue.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/api/assessments/sdps', {
        method: 'POST',
        body: JSON.stringify({
          sdpKey: newKey.trim(),
          label: newLabel.trim() || newKey.trim(),
          value: newValue.trim(),
          scfId: newScfId.trim() || undefined,
        }),
      });
      setNewKey('');
      setNewLabel('');
      setNewValue('');
      setNewScfId('');
      await loadData();
      setNotice({ tone: 'ok', text: 'SCF Defined Parameter saved and available for Policy Studio interpolation.' });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to save SDP' });
    } finally {
      setSaving(false);
    }
  };

  const removeSdp = async (sdpKey: string) => {
    try {
      await apiFetch(`/api/assessments/sdps/${encodeURIComponent(sdpKey)}`, { method: 'DELETE' });
      await loadData();
      setNotice({ tone: 'ok', text: `Removed SDP ${sdpKey}.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
            <CheckCircle2 size={14} /> SCR-CMM L0–L5 &amp; Parameter Governance
          </div>
          <h1 className="text-2xl font-bold mt-1">Gap &amp; SCR-CMM Maturity Workbench</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Score People, Process, and Technology maturity against verbatim SCF 2026.3 AC1–AH1 criteria and govern centralized SCF Defined Parameters (SDPs).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setTab('maturity')} className={tab === 'maturity' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>
            SCR-CMM Maturity (L0–L5)
          </button>
          <button onClick={() => setTab('sdps')} className={tab === 'sdps' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>
            SCF Defined Parameters ({sdps.length})
          </button>
          <button onClick={loadData} className="btn-secondary text-xs"><RefreshCw size={14} /></button>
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

      {tab === 'maturity' && (
        <div className="space-y-5">
          {summary && (
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="panel p-4"><div className="text-[11px] opacity-75">Assessed Controls</div><div className="text-2xl font-bold text-sky-300 mt-1">{summary.assessedCount}</div></div>
              <div className="panel p-4"><div className="text-[11px] opacity-75">Overall SCR-CMM</div><div className="text-2xl font-bold text-emerald-300 mt-1">L{Number(summary.avgOverall || 0).toFixed(2)}</div></div>
              <div className="panel p-4"><div className="text-[11px] opacity-75">People Avg</div><div className="text-2xl font-bold mt-1">L{Number(summary.avgPeople || 0).toFixed(2)}</div></div>
              <div className="panel p-4"><div className="text-[11px] opacity-75">Process Avg</div><div className="text-2xl font-bold mt-1">L{Number(summary.avgProcess || 0).toFixed(2)}</div></div>
              <div className="panel p-4"><div className="text-[11px] opacity-75">Technology Avg</div><div className="text-2xl font-bold mt-1">L{Number(summary.avgTechnology || 0).toFixed(2)}</div></div>
            </div>
          )}

          {summary && summary.byDomain && summary.byDomain.length > 0 && (
            <div className="panel p-4">
              <div className="text-xs font-semibold mb-3 flex items-center gap-2"><BarChart3 size={14} className="text-cyan-400" /> Domain SCR-CMM Average Maturity</div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.byDomain.slice(0, 18)}>
                    <XAxis dataKey="domainId" stroke="#94A3B8" fontSize={11} />
                    <YAxis domain={[0, 5]} stroke="#94A3B8" fontSize={11} />
                    <Tooltip contentStyle={{ background: '#081B3A', border: '1px solid rgba(56,189,248,0.35)', fontSize: 12 }} />
                    <Bar dataKey="avgLevel" fill="#38BDF8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 panel p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Scoped Controls ({items.length})</h2>
                <input
                  value={domainFilter}
                  onChange={(e) => setDomainFilter(e.target.value.toUpperCase())}
                  placeholder="Domain (e.g. GOV)"
                  className="px-2.5 py-1 rounded text-xs bg-slate-950/70 border border-slate-700 w-32"
                />
              </div>
              <div className="max-h-[480px] overflow-y-auto divide-y divide-slate-800/80">
                {loading && <div className="p-4 text-xs opacity-70">Loading controls...</div>}
                {items.map((item) => (
                  <button
                    key={item.scfId}
                    onClick={() => setSelected(item)}
                    className="w-full text-left p-3 hover:bg-slate-800/40 flex items-center justify-between cursor-pointer"
                    style={{ background: selected?.scfId === item.scfId ? 'rgba(56,189,248,0.12)' : undefined }}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-mono text-xs font-semibold text-sky-300">{item.scfId}</div>
                      <div className="text-xs truncate opacity-90">{item.controlName}</div>
                    </div>
                    <span className="badge bg-slate-800 shrink-0">L{Number(item.overallLevel || 0).toFixed(1)} / L{item.targetLevel}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 panel p-5 space-y-4">
              {selected ? (
                <>
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-mono text-sm font-bold text-cyan-300">{selected.scfId}</span>
                      <h2 className="text-base font-semibold">{selected.controlName}</h2>
                    </div>
                    {canWrite && (
                      <button onClick={saveMaturity} disabled={saving} className="btn-primary text-xs flex items-center gap-1.5">
                        <Save size={14} /> {saving ? 'Saving...' : 'Save Assessment'}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {(
                      [
                        { k: 'peopleLevel', label: 'People Maturity' },
                        { k: 'processLevel', label: 'Process Maturity' },
                        { k: 'technologyLevel', label: 'Technology Maturity' },
                        { k: 'targetLevel', label: 'Target SCR-CMM Level' },
                      ] as const
                    ).map((f) => (
                      <label key={f.k} className="block">
                        <span className="block mb-1 opacity-80">{f.label}</span>
                        <select
                          disabled={!canWrite}
                          value={selected[f.k]}
                          onChange={(e) => setSelected({ ...selected, [f.k]: Number(e.target.value) })}
                          className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700"
                        >
                          {CMM_LEVELS.map((l) => <option key={l.v} value={l.v}>{l.label}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>

                  <label className="block text-xs">
                    <span className="block mb-1 opacity-80">Gap &amp; Remediation Notes</span>
                    <textarea
                      rows={3}
                      disabled={!canWrite}
                      value={selected.gapNotes || ''}
                      onChange={(e) => setSelected({ ...selected, gapNotes: e.target.value })}
                      className="w-full p-2.5 rounded bg-slate-950/70 border border-slate-700"
                      placeholder="Document current gap observations and target actions..."
                    />
                  </label>

                  {selected.cmmCriteria && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold flex items-center gap-1.5 text-sky-300">
                        <Sliders size={13} /> Verbatim SCF 2026.3 SCR-CMM Criteria (Cols AC–AH)
                      </div>
                      <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto">
                        {Object.entries(selected.cmmCriteria).map(([lvl, desc]) => (
                          <div key={lvl} className="panel-secondary p-2.5 text-xs">
                            <span className="font-mono font-semibold text-cyan-300 uppercase mr-2">{lvl}:</span>
                            <span className="opacity-85">{desc || '—'}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-xs opacity-70 p-6 text-center">Select a control to score People, Process, and Technology maturity.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'sdps' && (
        <div className="space-y-4">
          {canWrite && (
            <form onSubmit={createSdp} className="panel p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
              <div className="md:col-span-3">
                <label className="block mb-1 opacity-75">SDP Variable Key</label>
                <input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="password_length" className="w-full px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
              </div>
              <div className="md:col-span-3">
                <label className="block mb-1 opacity-75">Display Label</label>
                <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Minimum Password Length" className="w-full px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
              </div>
              <div className="md:col-span-3">
                <label className="block mb-1 opacity-75">Defined Value</label>
                <input value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder="16 characters" className="w-full px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
              </div>
              <div className="md:col-span-1">
                <label className="block mb-1 opacity-75">SCF #</label>
                <input value={newScfId} onChange={(e) => setNewScfId(e.target.value)} placeholder="IAC-06" className="w-full px-2 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
              </div>
              <div className="md:col-span-2">
                <button type="submit" disabled={saving} className="btn-primary w-full text-xs flex items-center justify-center gap-1">
                  <Plus size={13} /> Save SDP
                </button>
              </div>
            </form>
          )}

          <div className="panel overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-left">
                <tr>
                  <th className="p-3">Template Token</th>
                  <th className="p-3">Label</th>
                  <th className="p-3">Active Value</th>
                  <th className="p-3">SCF #</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {sdps.map((s) => (
                  <tr key={s.sdpKey} className="hover:bg-slate-800/30">
                    <td className="p-3 font-mono text-cyan-300 flex items-center gap-1.5"><Variable size={13} /> {`{{sdp.${s.sdpKey}}}`}</td>
                    <td className="p-3">{s.label}</td>
                    <td className="p-3 font-semibold text-emerald-300">{s.value}</td>
                    <td className="p-3 font-mono">{s.scfId || 'Global'}</td>
                    <td className="p-3 text-right">
                      {canWrite && (
                        <button onClick={() => removeSdp(s.sdpKey)} className="text-red-400 hover:text-red-300 cursor-pointer" title="Delete SDP">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
