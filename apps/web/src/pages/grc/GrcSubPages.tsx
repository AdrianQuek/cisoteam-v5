import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Server, Activity, Users, Sparkles, Search, ShieldAlert, Flame } from 'lucide-react';
import { apiFetch } from '../../lib/api';

type RisksTab = 'register' | 'risk-catalog' | 'threat-catalog';

const MATERIALITY_THRESHOLDS = [
  '≥ 5% Pre-Tax Income',
  '≥ 0.5% Total Assets',
  '≥ 1% Total Equity',
  '≥ 0.5% Total Revenue',
];

export const RisksPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as RisksTab) || 'register';
  const [activeTab, setActiveTab] = useState<RisksTab>(
    initialTab === 'risk-catalog' || initialTab === 'threat-catalog' ? initialTab : 'register'
  );

  const [risks, setRisks] = useState<Array<Record<string, unknown>>>([]);
  const [cellFilter, setCellFilter] = useState<{ l: number; i: number } | null>(null);

  const [riskCatalog, setRiskCatalog] = useState<Array<Record<string, unknown>>>([]);
  const [threatCatalog, setThreatCatalog] = useState<Array<Record<string, unknown>>>([]);
  const [catalogQuery, setCatalogQuery] = useState('');

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'risk-catalog' || t === 'threat-catalog' || t === 'register') {
      setActiveTab(t);
    }
  }, [searchParams]);

  useEffect(() => {
    apiFetch<{ items: Array<Record<string, unknown>> }>('/api/grc/risks')
      .then((r) => setRisks(r.items))
      .catch(console.error);
  }, []);

  useEffect(() => {
    if (activeTab === 'risk-catalog' && riskCatalog.length === 0) {
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/grc/scf/risk-catalog')
        .then((r) => setRiskCatalog(r.items || []))
        .catch(console.error);
    }
    if (activeTab === 'threat-catalog' && threatCatalog.length === 0) {
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/grc/scf/threat-catalog')
        .then((r) => setThreatCatalog(r.items || []))
        .catch(console.error);
    }
  }, [activeTab, riskCatalog.length, threatCatalog.length]);

  const switchTab = (tab: RisksTab) => {
    setActiveTab(tab);
    setCatalogQuery('');
    if (tab === 'register') {
      setSearchParams({});
    } else {
      setSearchParams({ tab });
    }
  };

  const filtered = cellFilter
    ? risks.filter((r) => Number(r.likelihood) === cellFilter.l && Number(r.impact) === cellFilter.i)
    : risks;

  const q = catalogQuery.trim().toLowerCase();
  const filteredRiskCatalog = q
    ? riskCatalog.filter((r) => JSON.stringify(r).toLowerCase().includes(q))
    : riskCatalog;
  const filteredThreatCatalog = q
    ? threatCatalog.filter((t) => JSON.stringify(t).toLowerCase().includes(q))
    : threatCatalog;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold m-0 flex items-center gap-2">
            <AlertTriangle size={20} style={{ color: 'var(--status-critical)' }} /> Enterprise Risk Register &amp; SCF 2026.3 Risk / Threat Catalogs
          </h1>
          <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
            5×5 Heatmap Risk Register · 65 Authoritative SCF Risks &amp; 45 Authoritative SCF Threats with Financial Materiality Thresholds
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => switchTab('register')}
            className={activeTab === 'register' ? 'btn-primary text-xs' : 'btn-secondary text-xs'}
          >
            Risk Register ({risks.length})
          </button>
          <button
            type="button"
            onClick={() => switchTab('risk-catalog')}
            className={activeTab === 'risk-catalog' ? 'btn-primary text-xs flex items-center gap-1' : 'btn-secondary text-xs flex items-center gap-1'}
          >
            <ShieldAlert size={13} /> SCF Risk Catalog (65)
          </button>
          <button
            type="button"
            onClick={() => switchTab('threat-catalog')}
            className={activeTab === 'threat-catalog' ? 'btn-primary text-xs flex items-center gap-1' : 'btn-secondary text-xs flex items-center gap-1'}
          >
            <Flame size={13} /> SCF Threat Catalog (45)
          </button>
        </div>
      </div>

      {/* Financial Materiality Thresholds Strip */}
      <div className="panel p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-amber-300">Financial Materiality Thresholds (SCF 2026.3):</span>
        <div className="flex flex-wrap gap-2">
          {MATERIALITY_THRESHOLDS.map((t) => (
            <span key={t} className="badge bg-amber-500/15 text-amber-200 border-amber-500/30 text-[11px]">
              {t}
            </span>
          ))}
        </div>
      </div>

      {activeTab === 'register' && (
        <>
          {cellFilter && (
            <div className="flex justify-end">
              <button type="button" onClick={() => setCellFilter(null)} className="btn-secondary text-xs">
                Clear cell filter (L={cellFilter.l}, I={cellFilter.i})
              </button>
            </div>
          )}

          {/* Clickable 5x5 Heatmap */}
          <div className="panel p-4">
            <div className="grid grid-cols-5 gap-1.5 max-w-md">
              {[5, 4, 3, 2, 1].map((l) =>
                [1, 2, 3, 4, 5].map((i) => {
                  const count = risks.filter((r) => Number(r.likelihood) === l && Number(r.impact) === i).length;
                  const score = l * i;
                  const bg =
                    score >= 16
                      ? 'rgba(239, 68, 68, 0.35)'
                      : score >= 10
                        ? 'rgba(245, 158, 11, 0.3)'
                        : score >= 5
                          ? 'rgba(37, 99, 235, 0.3)'
                          : 'rgba(34, 197, 94, 0.2)';
                  const active = cellFilter?.l === l && cellFilter?.i === i;
                  return (
                    <button
                      key={`${l}-${i}`}
                      type="button"
                      onClick={() => setCellFilter(active ? null : { l, i })}
                      className="h-12 rounded flex flex-col items-center justify-center text-xs cursor-pointer border text-white"
                      style={{
                        background: bg,
                        borderColor: active ? '#FFFFFF' : 'var(--border-subtle)',
                      }}
                    >
                      <span className="font-bold">{count}</span>
                      <span className="text-[9px] opacity-75">L{l}×I{i}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Risk Table */}
          <div className="panel overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="p-3">Code</th>
                  <th className="p-3">Risk Title</th>
                  <th className="p-3">Asset / Control</th>
                  <th className="p-3">Score</th>
                  <th className="p-3">Severity</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={String(r.id)} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="p-3 font-mono font-semibold">{String(r.code)}</td>
                    <td className="p-3 font-medium">{String(r.title)}</td>
                    <td className="p-3">{String(r.asset_name || '—')} · <span className="font-mono">{String(r.scf_control_id || '—')}</span></td>
                    <td className="p-3 font-mono">{String(r.residual_score)} (L{String(r.likelihood)}×I{String(r.impact)})</td>
                    <td className="p-3 uppercase font-semibold">{String(r.severity)}</td>
                    <td className="p-3 uppercase">{String(r.treatment_status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {activeTab === 'risk-catalog' && (
        <div className="space-y-3">
          <div className="panel p-3 flex items-center gap-2 text-xs">
            <Search size={14} style={{ color: 'var(--text-secondary)' }} />
            <input
              value={catalogQuery}
              onChange={(e) => setCatalogQuery(e.target.value)}
              placeholder="Filter 65 SCF 2026.3 Risks by ID (R-AC-1, R-AI-1...), grouping, or description..."
              className="bg-transparent border-0 text-xs text-white w-full outline-none"
            />
            <span className="text-[11px] whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
              {filteredRiskCatalog.length} / {riskCatalog.length} risks
            </span>
          </div>
          <div className="panel overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="p-3">Risk ID</th>
                  <th className="p-3">Risk Grouping</th>
                  <th className="p-3">Risk Name</th>
                  <th className="p-3">NIST CSF</th>
                  <th className="p-3">Description</th>
                </tr>
              </thead>
              <tbody>
                {filteredRiskCatalog.map((r, idx) => (
                  <tr key={String(r.risk_id || idx)} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="p-3 font-mono font-semibold text-amber-300 whitespace-nowrap">{String(r.risk_id || '—')}</td>
                    <td className="p-3 whitespace-nowrap">{String(r.risk_grouping || r.grouping || '—')}</td>
                    <td className="p-3 font-medium">{String(r.risk_name || r.name || '—')}</td>
                    <td className="p-3 font-mono text-[11px]">{String(r.nist_csf_function || '—')}</td>
                    <td className="p-3 text-[11px]" style={{ color: 'var(--text-secondary)' }}>{String(r.description || r.risk_description || '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'threat-catalog' && (
        <div className="space-y-3">
          <div className="panel p-3 flex items-center gap-2 text-xs">
            <Search size={14} style={{ color: 'var(--text-secondary)' }} />
            <input
              value={catalogQuery}
              onChange={(e) => setCatalogQuery(e.target.value)}
              placeholder="Filter 45 SCF 2026.3 Threats by ID (NT-1..14, MT-1..31), grouping, or description..."
              className="bg-transparent border-0 text-xs text-white w-full outline-none"
            />
            <span className="text-[11px] whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
              {filteredThreatCatalog.length} / {threatCatalog.length} threats
            </span>
          </div>
          <div className="panel overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="p-3">Threat ID</th>
                  <th className="p-3">Category</th>
                  <th className="p-3">Threat Name</th>
                  <th className="p-3">Materiality</th>
                  <th className="p-3">Description</th>
                </tr>
              </thead>
              <tbody>
                {filteredThreatCatalog.map((t, idx) => {
                  const tid = String(t.threat_id || '');
                  const isNatural = tid.startsWith('NT-');
                  return (
                    <tr key={tid || idx} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                      <td className="p-3 font-mono font-semibold text-red-300 whitespace-nowrap">{tid || '—'}</td>
                      <td className="p-3 whitespace-nowrap">
                        <span className={`badge text-[10px] ${isNatural ? 'bg-blue-500/20 text-blue-200' : 'bg-red-500/20 text-red-200'}`}>
                          {String(t.threat_grouping || (isNatural ? 'Natural Threat' : 'Man-Made Threat'))}
                        </span>
                      </td>
                      <td className="p-3 font-medium">{String(t.threat_name || t.name || '—')}</td>
                      <td className="p-3 font-mono text-[11px]">{String(t.materiality || t.threat_materiality || 'Material')}</td>
                      <td className="p-3 text-[11px]" style={{ color: 'var(--text-secondary)' }}>{String(t.description || t.threat_description || '—')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export const AssetsPage: React.FC = () => {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  useEffect(() => {
    apiFetch<{ items: Array<Record<string, unknown>> }>('/api/grc/assets').then((r) => setItems(r.items)).catch(console.error);
  }, []);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold m-0 flex items-center gap-2">
        <Server size={20} style={{ color: 'var(--accent-blue)' }} /> Canonical Enterprise Asset Register
      </h1>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.map((a) => (
          <div key={String(a.id)} className="panel p-4 space-y-2 text-xs">
            <div className="flex justify-between items-center">
              <span className="font-mono font-bold text-cyan-300">{String(a.code)}</span>
              <span className="badge uppercase" style={{ borderColor: a.criticality === 'critical' ? '#EF4444' : '#38BDF8' }}>
                {String(a.criticality)} · Exposure {String(a.exposure_score)}
              </span>
            </div>
            <div className="text-sm font-semibold">{String(a.name)}</div>
            <div style={{ color: 'var(--text-secondary)' }}>{String(a.description)}</div>
            <div className="pt-2 border-t flex justify-between text-[11px]" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
              <span>Owner: {String(a.owner_name)} ({String(a.business_unit)})</span>
              <span>Env: {String(a.environment)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export const IncidentsPage: React.FC = () => {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const load = () => apiFetch<{ items: Array<Record<string, unknown>> }>('/api/grc/incidents').then((r) => setItems(r.items)).catch(console.error);
  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold m-0 flex items-center gap-2">
        <Activity size={20} style={{ color: 'var(--status-warn)' }} /> Official GRC Incident Register
      </h1>
      <p className="text-xs m-0" style={{ color: 'var(--text-secondary)' }}>
        Canonical incident records promoted from SPECTRABlue alerts through formal audited workflows.
      </p>
      {items.length === 0 ? (
        <div className="panel p-6 text-xs" style={{ color: 'var(--text-secondary)' }}>
          No official incidents promoted yet. Promote a triaged alert from <Link to="/blue/alerts" className="text-cyan-400">SPECTRABlue Alerts</Link>.
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((inc) => (
            <div key={String(inc.id)} className="panel p-4 text-xs flex justify-between items-center">
              <div>
                <div className="font-semibold">{String(inc.code)} — {String(inc.title)}</div>
                <div style={{ color: 'var(--text-secondary)' }}>Assignee: {String(inc.assignee)} · Severity: {String(inc.severity)}</div>
              </div>
              <span className="badge uppercase bg-white/10">{String(inc.status)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const AgentsPage: React.FC = () => {
  const [agents, setAgents] = useState<Array<{ id: string; name: string; title: string; module: string; focus: string; suggestedPrompts: string[] }>>([]);
  useEffect(() => {
    apiFetch<{ agents: Array<{ id: string; name: string; title: string; module: string; focus: string; suggestedPrompts: string[] }> }>('/api/ai/agents')
      .then((r) => setAgents(r.agents))
      .catch(console.error);
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold m-0 flex items-center gap-2">
          <Users size={20} style={{ color: 'var(--accent-ai)' }} /> Specialist Cybersecurity Agents (3-Tier Keyless AI)
        </h1>
        <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
          All 9 specialist personas run on CISOTeam v5.0 3-Tier Keyless AI (Tier 3 Always-On SCF 2026.3 Engine, Tier 2 Chrome <code>window.LanguageModel</code>, Tier 1 Google OAuth/ADC, plus optional local loopback oMLX — zero API keys) with RBAC-filtered citations.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {agents.map((ag) => (
          <div key={ag.id} className="panel p-4 flex flex-col justify-between gap-3 text-xs">
            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="font-bold text-sm">{ag.name}</span>
                <span className="badge uppercase bg-purple-500/20 text-purple-200">{ag.module}</span>
              </div>
              <div className="text-[11px] font-medium text-cyan-300">{ag.title}</div>
              <p className="m-0" style={{ color: 'var(--text-secondary)' }}>{ag.focus}</p>
            </div>
            <Link to={`/assistant?agent=${ag.id}`} className="btn-secondary text-center no-underline flex items-center justify-center gap-1.5">
              <Sparkles size={13} /> Consult {ag.name}
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
};
