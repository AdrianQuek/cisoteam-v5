import React, { useEffect, useState, useCallback } from 'react';
import {
  FileBarChart2, Download, RefreshCw, CheckCircle2, AlertTriangle,
  ShieldCheck, Layers, Filter,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { apiFetch, apiDownloadBlob } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface ExecutiveReport {
  workspaceName: string;
  industry: string;
  overallReadinessPct: number;
  msrCount: number;
  targetMaturity: string;
  openRisks: number;
  satisfiedAos: number;
  totalAosEvaluated: number;
  frameworks: Array<{ fdi: string; name: string; readinessPct: number; satisfied: number; total: number }>;
  scrms: { mcrCount: number; mcrComplete: number; dsrCount: number; dsrComplete: number; msrTotal: number; locked: boolean };
  domainMaturity: Array<{ domainId: string; domainName: string; current: number; target: number }>;
  materiality: {
    thresholds: { pretaxIncome5Pct: number; totalAssets05Pct: number; totalEquity1Pct: number; totalRevenue05Pct: number };
    riskCatalogCount: number;
    threatCatalogCount: number;
  };
  tprm: { totalVendors: number; tier1Count: number; activeAssessments: number; avgScorePct: number; openFindings: number };
  scfCap: { phase1Signed: boolean; phase2Status: string; certificateStatus: string; daysToAnnual1pd: number | null; remediationClockDays: number | null };
  catalogCounts: { controls: number; domains: number; focalDocuments: number; erls: number; aos: number; risks: number; threats: number };
}

interface StatisticalReport {
  summary?: { totalRows?: number; avgMaturity?: number };
  domains?: Array<{ domainId: string; domainName: string; controlCount: number; avgMaturity: number }>;
  frameworks?: Array<{ fdi: string; name: string; readinessPct: number }>;
}

const BINDER_FORMATS = [
  { id: 'zip', label: 'Auditor ZIP Pack' },
  { id: 'xlsx', label: 'Excel (.xlsx)' },
  { id: 'csv', label: 'CSV' },
  { id: 'json', label: 'JSON' },
  { id: 'md', label: 'Markdown' },
  { id: 'html', label: 'HTML / PDF Print' },
] as const;

const fmtUsd = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

export const ReportsPage: React.FC = () => {
  const { activeWorkspaceId } = useAuth();
  const [exec, setExec] = useState<ExecutiveReport | null>(null);
  const [stat, setStat] = useState<StatisticalReport | null>(null);
  const [domainFilter, setDomainFilter] = useState('');
  const [downloading, setDownloading] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [e, s] = await Promise.all([
        apiFetch<ExecutiveReport>('/api/reports/executive'),
        apiFetch<StatisticalReport>(`/api/reports/statistical${domainFilter ? `?domainId=${encodeURIComponent(domainFilter)}` : ''}`),
      ]);
      setExec(e);
      setStat(s);
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load executive reports' });
    }
  }, [domainFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeWorkspaceId]);

  const downloadBinder = async (fmt: (typeof BINDER_FORMATS)[number]['id']) => {
    setDownloading(fmt);
    setNotice(null);
    try {
      await apiDownloadBlob(`/api/reports/evidence-binder?format=${fmt}`, `cisoteam-auditor-binder.${fmt}`);
      setNotice({ tone: 'ok', text: `Downloaded Auditor Evidence Binder (${fmt.toUpperCase()}).` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Binder download failed' });
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">
            <FileBarChart2 size={14} /> Executive Analytics &amp; Auditor Evidence Binder
          </div>
          <h1 className="text-2xl font-bold mt-1">Statistical Reports &amp; Multi-Framework Posture</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Simultaneous readiness across scoped SCF 2026.3 frameworks, 34-domain SCR-CMM progression, financial materiality thresholds, and one-click multi-format Auditor Evidence Binders.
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

      {/* One-Click Auditor Evidence Binder Bar */}
      <div className="panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold flex items-center gap-2"><ShieldCheck size={16} className="text-emerald-400" /> One-Click Auditor Evidence Binder</div>
          <div className="text-xs opacity-75">Includes MSR controls, AO EIT determinations, SHA-256 evidence register, TPRM summary, and 1PD/3PAO status.</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {BINDER_FORMATS.map((f) => (
            <button
              key={f.id}
              onClick={() => downloadBinder(f.id)}
              disabled={downloading !== null}
              className={f.id === 'zip' ? 'btn-primary text-xs flex items-center gap-1' : 'btn-secondary text-xs flex items-center gap-1'}
            >
              <Download size={12} /> {downloading === f.id ? 'Building...' : f.label}
            </button>
          ))}
        </div>
      </div>

      {exec && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="panel p-4"><div className="text-[11px] opacity-75">Overall Readiness</div><div className="text-2xl font-bold text-cyan-300 mt-1">{exec.overallReadinessPct}%</div></div>
            <div className="panel p-4"><div className="text-[11px] opacity-75">Living MSR</div><div className="text-2xl font-bold mt-1">{exec.msrCount}</div><div className="text-[10px] opacity-70">MCR {exec.scrms.mcrCount} + DSR {exec.scrms.dsrCount}</div></div>
            <div className="panel p-4"><div className="text-[11px] opacity-75">AOs Satisfied</div><div className="text-2xl font-bold text-emerald-300 mt-1">{exec.satisfiedAos}/{exec.totalAosEvaluated}</div></div>
            <div className="panel p-4"><div className="text-[11px] opacity-75">Target Maturity</div><div className="text-2xl font-bold mt-1">{exec.targetMaturity}</div></div>
            <div className="panel p-4"><div className="text-[11px] opacity-75">TPRM Vendors</div><div className="text-2xl font-bold text-teal-300 mt-1">{exec.tprm.totalVendors}</div><div className="text-[10px] opacity-70">{exec.tprm.tier1Count} Tier-1</div></div>
            <div className="panel p-4"><div className="text-[11px] opacity-75">SCF-CAP Status</div><div className="text-sm font-bold text-sky-300 mt-2 uppercase">{exec.scfCap.certificateStatus !== 'none' ? exec.scfCap.certificateStatus : exec.scfCap.phase2Status}</div></div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 panel p-5 space-y-3">
              <h2 className="text-sm font-semibold">34-Domain SCR-CMM Current vs. Target Maturity</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={exec.domainMaturity.slice(0, 20)}>
                    <XAxis dataKey="domainId" stroke="#94A3B8" fontSize={10} />
                    <YAxis domain={[0, 5]} stroke="#94A3B8" fontSize={10} />
                    <Tooltip contentStyle={{ background: '#081B3A', border: '1px solid rgba(56,189,248,0.35)', fontSize: 12 }} />
                    <Bar dataKey="current" name="Current" fill="#22D3EE" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="target" name="Target" fill="rgba(148,163,184,0.28)" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-4">
              <div className="panel p-5 space-y-3">
                <h2 className="text-sm font-semibold">Multi-Framework Readiness</h2>
                <div className="space-y-2.5">
                  {exec.frameworks.map((f) => (
                    <div key={f.fdi} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="truncate pr-2">{f.name}</span>
                        <span className="font-mono text-cyan-300 shrink-0">{f.readinessPct}% ({f.satisfied}/{f.total})</span>
                      </div>
                      <div className="h-1.5 rounded bg-slate-800 overflow-hidden">
                        <div className="h-full bg-sky-400" style={{ width: `${Math.min(100, f.readinessPct)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="panel p-5 space-y-2 text-xs">
                <h2 className="text-sm font-semibold flex items-center gap-2"><Layers size={14} className="text-amber-400" /> Financial Materiality Thresholds</h2>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="panel-secondary p-2.5"><div className="opacity-70">≥5% Pre-Tax Income</div><div className="font-bold text-amber-300">{fmtUsd(exec.materiality.thresholds.pretaxIncome5Pct)}</div></div>
                  <div className="panel-secondary p-2.5"><div className="opacity-70">≥0.5% Total Assets</div><div className="font-bold text-amber-300">{fmtUsd(exec.materiality.thresholds.totalAssets05Pct)}</div></div>
                  <div className="panel-secondary p-2.5"><div className="opacity-70">≥1% Total Equity</div><div className="font-bold text-amber-300">{fmtUsd(exec.materiality.thresholds.totalEquity1Pct)}</div></div>
                  <div className="panel-secondary p-2.5"><div className="opacity-70">≥0.5% Revenue</div><div className="font-bold text-amber-300">{fmtUsd(exec.materiality.thresholds.totalRevenue05Pct)}</div></div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Statistical Report Builder */}
      <div className="panel p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold flex items-center gap-2"><Filter size={14} className="text-sky-400" /> Configurable Statistical Report Builder</h2>
          <input
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value.toUpperCase())}
            placeholder="Filter Domain (e.g. IAC, GOV, CRY)..."
            className="px-3 py-1.5 rounded text-xs bg-slate-950/70 border border-slate-700 w-56"
          />
        </div>
        {stat?.domains && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-left">
                <tr>
                  <th className="p-2.5">Domain</th>
                  <th className="p-2.5">SCF Domain Name</th>
                  <th className="p-2.5">Controls</th>
                  <th className="p-2.5">Avg SCR-CMM</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {stat.domains.slice(0, 34).map((d) => (
                  <tr key={d.domainId}>
                    <td className="p-2.5 font-mono text-sky-300">{d.domainId}</td>
                    <td className="p-2.5">{d.domainName}</td>
                    <td className="p-2.5">{d.controlCount}</td>
                    <td className="p-2.5 font-mono">L{Number(d.avgMaturity || 0).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
