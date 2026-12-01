import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2, Plus, ShieldCheck, AlertTriangle, CheckCircle2,
  Send, Layers, RefreshCw, Network,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface VendorItem {
  id: string;
  name: string;
  contactEmail: string;
  criticalityTier: string;
  isCommonControlProvider: boolean;
  dataClassification: string;
  scrmTier: string;
  inherentRiskScore: number;
  residualRiskScore: number | null;
  status: string;
  dependencyCount?: number;
}

interface AssessmentItem {
  id: string;
  vendorId: string;
  vendorName?: string;
  title: string;
  templateCode: string;
  status: string;
  totalItems: number;
  answeredItems: number;
  scorePercent: number;
  attestedAt?: string | null;
}

interface RollupItem {
  framework: string;
  citation: string;
  readinessPercent: number;
  status: string;
}

interface ScrmControlItem {
  scfId: string;
  controlName: string;
  domainId: string;
  scrmTier1: boolean;
  scrmTier2: boolean;
  scrmTier3: boolean;
}

export const TprmPage: React.FC = () => {
  const { activeWorkspaceId, hasPerm } = useAuth();
  const canWrite = hasPerm('tprm:write');

  const [tab, setTab] = useState<'vendors' | 'assessments' | 'scrm'>('vendors');
  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [rollup, setRollup] = useState<RollupItem[]>([]);
  const [scrmControls, setScrmControls] = useState<ScrmControlItem[]>([]);
  const [scrmTier, setScrmTier] = useState<'all' | '1' | '2' | '3'>('all');

  // Create Vendor form
  const [showAddVendor, setShowAddVendor] = useState(false);
  const [vName, setVName] = useState('');
  const [vEmail, setVEmail] = useState('');
  const [vTier, setVTier] = useState<'tier_1_critical' | 'tier_2_important' | 'tier_3_low'>('tier_1_critical');
  const [vCcp, setVCcp] = useState(false);
  const [vData, setVData] = useState('Confidential / PII');

  // Launch Assessment form
  const [launchVendorId, setLaunchVendorId] = useState('');
  const [launchTemplate, setLaunchTemplate] = useState('core_fundamentals');

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [vRes, aRes, rRes, sRes] = await Promise.all([
        apiFetch<{ items?: VendorItem[] }>('/api/tprm/vendors'),
        apiFetch<{ items?: AssessmentItem[] }>('/api/tprm/assessments'),
        apiFetch<{ frameworks?: RollupItem[]; rollup?: RollupItem[] }>('/api/tprm/rollup').catch(() => ({ frameworks: [] as RollupItem[], rollup: [] as RollupItem[] })),
        apiFetch<{ items?: ScrmControlItem[] }>(`/api/tprm/scrm-controls?tier=${scrmTier}&limit=80`).catch(() => ({ items: [] })),
      ]);
      const vList = vRes.items || [];
      setVendors(vList);
      if (vList.length > 0 && !launchVendorId) setLaunchVendorId(vList[0].id);
      setAssessments(aRes.items || []);
      setRollup(rRes.frameworks || rRes.rollup || []);
      setScrmControls(sRes.items || []);
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load TPRM data' });
    }
  }, [scrmTier]);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeWorkspaceId]);

  const createVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vName.trim() || !vEmail.trim()) return;
    setBusy('add_vendor');
    try {
      await apiFetch('/api/tprm/vendors', {
        method: 'POST',
        body: JSON.stringify({
          name: vName.trim(),
          contactEmail: vEmail.trim(),
          criticalityTier: vTier,
          isCommonControlProvider: vCcp,
          dataClassification: vData,
          scrmTier: vTier === 'tier_1_critical' ? 'tier_1_strategic' : 'tier_2_operational',
        }),
      });
      setShowAddVendor(false);
      setVName('');
      setVEmail('');
      await loadAll();
      setNotice({ tone: 'ok', text: `Registered vendor "${vName.trim()}" in TPRM registry.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to add vendor' });
    } finally {
      setBusy(null);
    }
  };

  const launchAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!launchVendorId) return;
    setBusy('launch_assess');
    try {
      const res = await apiFetch<{ totalItems?: number; id?: string }>('/api/tprm/assessments', {
        method: 'POST',
        body: JSON.stringify({
          vendorId: launchVendorId,
          templateCode: launchTemplate,
        }),
      });
      await loadAll();
      setNotice({ tone: 'ok', text: `Dispatched vendor assessment (${res.totalItems ?? 104} SCF controls) to Vendor Portal.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to launch assessment' });
    } finally {
      setBusy(null);
    }
  };

  const generateFindings = async (assessmentId: string) => {
    setBusy(`find_${assessmentId}`);
    try {
      const res = await apiFetch<{ createdCount?: number }>(`/api/tprm/assessments/${encodeURIComponent(assessmentId)}/generate-findings`, { method: 'POST' });
      await loadAll();
      setNotice({ tone: 'ok', text: `Generated ${res.createdCount ?? 0} TPRM deficiency findings.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to generate findings' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-teal-400">
            <Building2 size={14} /> Third-Party &amp; Supply Chain Risk Management
          </div>
          <h1 className="text-2xl font-bold mt-1">TPRM &amp; SCRM Workbench</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Manage Tier 1–3 vendors, Common Control Providers (CCP), 4th-party dependencies, SCF CORE Fundamentals questionnaires (104 authoritative controls), and cross-framework TPRM compliance rollups.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setTab('vendors')} className={tab === 'vendors' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>Vendors ({vendors.length})</button>
          <button onClick={() => setTab('assessments')} className={tab === 'assessments' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>Assessments ({assessments.length})</button>
          <button onClick={() => setTab('scrm')} className={tab === 'scrm' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>SCRM Tiers &amp; Rollup</button>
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

      {/* Rollup strip */}
      {rollup.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {rollup.map((r) => (
            <div key={`${r.framework}-${r.citation}`} className="panel p-3 text-xs">
              <div className="font-semibold truncate">{r.framework}</div>
              <div className="text-[10px] opacity-65">{r.citation}</div>
              <div className="text-lg font-bold text-teal-300 mt-1">{r.readinessPercent}%</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'vendors' && (
        <div className="space-y-4">
          {canWrite && (
            <div className="flex justify-end">
              <button onClick={() => setShowAddVendor(true)} className="btn-primary text-xs flex items-center gap-1.5">
                <Plus size={14} /> Register Vendor / CCP
              </button>
            </div>
          )}
          <div className="panel overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-left">
                <tr>
                  <th className="p-3">Vendor Organization</th>
                  <th className="p-3">Criticality</th>
                  <th className="p-3">SCRM Focus</th>
                  <th className="p-3">Data Exposure</th>
                  <th className="p-3">CCP Inheritance</th>
                  <th className="p-3">Risk Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {vendors.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-800/30">
                    <td className="p-3">
                      <div className="font-semibold">{v.name}</div>
                      <div className="text-[11px] opacity-70">{v.contactEmail}</div>
                    </td>
                    <td className="p-3"><span className={`badge ${v.criticalityTier === 'tier_1_critical' ? 'bg-red-500/20 text-red-200' : 'bg-amber-500/20 text-amber-200'}`}>{v.criticalityTier}</span></td>
                    <td className="p-3">{v.scrmTier}</td>
                    <td className="p-3">{v.dataClassification}</td>
                    <td className="p-3">{v.isCommonControlProvider ? <span className="badge bg-teal-500/20 text-teal-200"><ShieldCheck size={11} /> CCP</span> : '—'}</td>
                    <td className="p-3 font-mono">{v.residualRiskScore ?? v.inherentRiskScore}</td>
                  </tr>
                ))}
                {vendors.length === 0 && <tr><td colSpan={6} className="p-8 text-center opacity-70">No vendors registered yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'assessments' && (
        <div className="space-y-4">
          {canWrite && (
            <form onSubmit={launchAssessment} className="panel p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
              <div className="md:col-span-4">
                <label className="block mb-1 opacity-75">Target Vendor</label>
                <select value={launchVendorId} onChange={(e) => setLaunchVendorId(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700">
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.criticalityTier})</option>)}
                </select>
              </div>
              <div className="md:col-span-5">
                <label className="block mb-1 opacity-75">SCF CORE Assessment Scope Template</label>
                <select value={launchTemplate} onChange={(e) => setLaunchTemplate(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700">
                  <option value="core_fundamentals">SCF CORE Fundamentals (104 controls — authoritative 2026.3)</option>
                  <option value="core_ai_enabled_ops">SCF CORE AI-Enabled Operations</option>
                  <option value="core_esp_l1">SCF CORE ESP Level 1 Foundational</option>
                  <option value="core_esp_l2">SCF CORE ESP Level 2 Critical Infrastructure</option>
                  <option value="core_mso_l1">SCF CORE MSO Level 1</option>
                </select>
              </div>
              <div className="md:col-span-3">
                <button type="submit" disabled={busy !== null || !launchVendorId} className="btn-primary w-full text-xs flex items-center justify-center gap-1.5">
                  <Send size={13} /> Dispatch to Vendor Portal
                </button>
              </div>
            </form>
          )}

          <div className="panel overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-left">
                <tr>
                  <th className="p-3">Assessment</th>
                  <th className="p-3">Template</th>
                  <th className="p-3">Progress</th>
                  <th className="p-3">Score</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {assessments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-800/30">
                    <td className="p-3 font-semibold">{a.title}</td>
                    <td className="p-3 font-mono text-cyan-300">{a.templateCode}</td>
                    <td className="p-3">{a.answeredItems} / {a.totalItems}</td>
                    <td className="p-3 font-bold text-emerald-300">{a.scorePercent}%</td>
                    <td className="p-3"><span className="badge bg-slate-800">{a.status}</span></td>
                    <td className="p-3 text-right">
                      {canWrite && (
                        <button onClick={() => generateFindings(a.id)} disabled={busy !== null} className="btn-secondary text-[11px] py-1 px-2.5">
                          Generate Findings
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {assessments.length === 0 && <tr><td colSpan={6} className="p-8 text-center opacity-70">No vendor assessments launched yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'scrm' && (
        <div className="space-y-4">
          <div className="panel p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="font-semibold flex items-center gap-2"><Network size={15} className="text-teal-400" /> SCF 2026.3 SCRM Focus Controls (Cols Q–S)</div>
            <div className="flex gap-1.5">
              {(['all', '1', '2', '3'] as const).map((t) => (
                <button key={t} onClick={() => setScrmTier(t)} className={scrmTier === t ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>
                  {t === 'all' ? 'All Tiers' : t === '1' ? 'Tier 1 Strategic' : t === '2' ? 'Tier 2 Operational' : 'Tier 3 Tactical'}
                </button>
              ))}
            </div>
          </div>
          <div className="panel overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-left">
                <tr>
                  <th className="p-3">SCF #</th>
                  <th className="p-3">Control</th>
                  <th className="p-3">Domain</th>
                  <th className="p-3">SCRM Tiers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {scrmControls.map((c) => (
                  <tr key={c.scfId}>
                    <td className="p-3 font-mono text-sky-300">{c.scfId}</td>
                    <td className="p-3">{c.controlName}</td>
                    <td className="p-3"><span className="badge bg-slate-800">{c.domainId}</span></td>
                    <td className="p-3 flex gap-1">
                      {c.scrmTier1 && <span className="badge bg-purple-500/20 text-purple-200">T1 Strategic</span>}
                      {c.scrmTier2 && <span className="badge bg-sky-500/20 text-sky-200">T2 Operational</span>}
                      {c.scrmTier3 && <span className="badge bg-teal-500/20 text-teal-200">T3 Tactical</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showAddVendor && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form onSubmit={createVendor} className="panel p-5 max-w-md w-full space-y-3 text-xs">
            <h3 className="text-sm font-semibold flex items-center gap-2"><Layers size={14} /> Register Third-Party Vendor</h3>
            <input value={vName} onChange={(e) => setVName(e.target.value)} placeholder="Vendor Name (e.g. Acme Cloud Corp)" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" required />
            <input type="email" value={vEmail} onChange={(e) => setVEmail(e.target.value)} placeholder="Security Contact Email" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" required />
            <select value={vTier} onChange={(e) => setVTier(e.target.value as typeof vTier)} className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700">
              <option value="tier_1_critical">Tier 1 — Critical</option>
              <option value="tier_2_important">Tier 2 — Important</option>
              <option value="tier_3_low">Tier 3 — Low</option>
            </select>
            <input value={vData} onChange={(e) => setVData(e.target.value)} placeholder="Data Classification Exposure" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={vCcp} onChange={(e) => setVCcp(e.target.checked)} />
              Common Control Provider (enables AO control inheritance)
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddVendor(false)} className="btn-secondary text-xs">Cancel</button>
              <button type="submit" disabled={busy !== null} className="btn-primary text-xs">Register Vendor</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
