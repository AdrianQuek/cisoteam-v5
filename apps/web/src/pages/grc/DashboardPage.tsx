import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Shield, AlertTriangle, Server, Activity, Crosshair, Layers, ArrowRight,
  CheckCircle2, Info, Building2, Award, Sliders, FileBarChart2,
} from 'lucide-react';
import {
  ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
  Radar, Tooltip, Legend,
} from 'recharts';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface DashboardData {
  dataLabel: string;
  activeFramework: { release_tag: string; imported_count: number; licence_label: string } | null;
  posture: { score: number; formula: string; numerator: number; denominator: number };
  controls: { total: number; assessed: number; implemented: number; coveragePct: number };
  risks: { total: number; open: number; highOrCritical: number; topExposures: Array<Record<string, unknown>> };
  assets: { total: number; criticalCount: number };
  incidents: { total: number; open: number };
  crossModule: {
    blueActiveRules: number;
    blueDetectionMetrics: { tp: number; fn: number; fp: number; tn: number };
    redFindingsCount: number;
    evidenceRevisionsCount: number;
  };
  securityPulse: Array<Record<string, unknown>>;
  recommendedActions: Array<{ priority: string; title: string; route: string }>;
}

interface ExecutiveReportPayload {
  frameworks?: Array<{ fdi: string; name: string; readinessPct: number; satisfied: number; total: number }>;
  scrms?: { mcrCount: number; mcrComplete: number; dsrCount: number; dsrComplete: number; msrTotal: number; locked: boolean };
  domainMaturity?: Array<{ domainId: string; domainName: string; current: number; target: number }>;
  tprm?: { totalVendors: number; tier1Count: number; activeAssessments: number; avgScorePct: number; openFindings: number };
  scfCap?: { phase1Signed: boolean; phase2Status: string; certificateStatus: string; daysToAnnual1pd: number | null; remediationClockDays: number | null };
  catalogCounts?: { controls: number; domains: number; focalDocuments: number; erls: number; aos: number; risks: number; threats: number };
}

interface ScfDomainRow {
  identifier?: string;
  domain_identifier?: string;
  domain_name: string;
}

const MATERIALITY_THRESHOLDS = [
  { metric: 'Pre-Tax Income', threshold: '>= 5%', scope: 'SEC SAB 99 / SCF Quantitative Materiality', tone: '#EF4444' },
  { metric: 'Total Assets', threshold: '>= 0.5%', scope: 'Balance Sheet Exposure Threshold', tone: '#F59E0B' },
  { metric: 'Total Equity', threshold: '>= 1%', scope: 'Shareholder Equity Materiality', tone: '#38BDF8' },
  { metric: 'Total Revenue', threshold: '>= 0.5%', scope: 'Top-Line Revenue Impact Threshold', tone: '#22D3EE' },
];

export const DashboardPage: React.FC = () => {
  const { activeWorkspace } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [execReport, setExecReport] = useState<ExecutiveReportPayload | null>(null);
  const [domains, setDomains] = useState<ScfDomainRow[]>([]);
  const [riskCatalogCount, setRiskCatalogCount] = useState<number>(65);
  const [threatCatalogCount, setThreatCatalogCount] = useState<number>(45);
  const [error, setError] = useState<string | null>(null);
  const [showFormula, setShowFormula] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadAll = async () => {
      try {
        const [dashRes, execRes, domRes, rskRes, thrRes] = await Promise.all([
          apiFetch<DashboardData>('/api/grc/dashboard'),
          apiFetch<ExecutiveReportPayload>('/api/reports/executive').catch(() => null),
          apiFetch<{ items: ScfDomainRow[] }>('/api/grc/scf/domains').catch(() => ({ items: [] })),
          apiFetch<{ total: number }>('/api/grc/scf/risk-catalog').catch(() => ({ total: 65 })),
          apiFetch<{ total: number }>('/api/grc/scf/threat-catalog').catch(() => ({ total: 45 })),
        ]);
        if (cancelled) return;
        setData(dashRes);
        setExecReport(execRes);
        setDomains(
          (domRes.items || []).map((d) => ({
            ...d,
            identifier: d.identifier ?? d.domain_identifier ?? '',
          }))
        );
        setRiskCatalogCount(rskRes.total || 65);
        setThreatCatalogCount(thrRes.total || 45);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    };
    loadAll();
    const onWsChange = () => { loadAll(); };
    window.addEventListener('cisoteam:workspace-changed', onWsChange);
    return () => {
      cancelled = true;
      window.removeEventListener('cisoteam:workspace-changed', onWsChange);
    };
  }, [activeWorkspace?.id]);

  const frameworkBars = execReport?.frameworks ?? [];
  const radarData = execReport?.domainMaturity ?? [];
  const scrmsSummary = execReport?.scrms ?? null;
  const tprmSummary = execReport?.tprm ?? null;
  const scfCapSummary = execReport?.scfCap ?? null;

  if (error) {
    return <div className="panel p-6 text-red-300">Failed to load executive dashboard: {error}</div>;
  }
  if (!data) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 animate-pulse">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="panel h-32" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold m-0">Executive Multi-Framework Assurance Dashboard</h1>
          <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
            Workspace: <strong>{activeWorkspace?.name ?? 'SPECTRA Global Security (OSA)'}</strong> · SCF 2026.3 Catalog (1,591 controls / 34 domains / 270 Focal Documents)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/scrms" className="btn-secondary no-underline text-xs flex items-center gap-1">
            <Sliders size={13} /> SCRMS Scoping
          </Link>
          <Link to="/graph" className="btn-secondary no-underline text-xs">Open 1,591-Node Atlas</Link>
          <Link to="/reports" className="btn-secondary no-underline text-xs flex items-center gap-1">
            <FileBarChart2 size={13} /> Evidence Binder
          </Link>
          <Link to="/purple" className="btn-primary no-underline text-xs">Run Assurance Loop</Link>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="panel p-4 space-y-2">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
            <span className="flex items-center gap-1.5"><Shield size={14} style={{ color: 'var(--accent-grc)' }} /> Overall Posture</span>
            <button
              type="button"
              onClick={() => setShowFormula((v) => !v)}
              className="bg-transparent border-0 text-cyan-400 cursor-pointer p-0"
              title="Show posture formula"
            >
              <Info size={14} />
            </button>
          </div>
          <div className="text-3xl font-bold">{data.posture.score}%</div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {data.posture.numerator} / {data.posture.denominator} baseline controls implemented
          </div>
          {showFormula && (
            <div className="text-[10px] p-2 rounded bg-black/30 font-mono text-cyan-200">{data.posture.formula}</div>
          )}
        </div>

        <Link to="/controls" className="panel p-4 space-y-2 no-underline text-inherit hover:border-cyan-400/50 transition-colors">
          <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <CheckCircle2 size={14} style={{ color: 'var(--status-success)' }} /> MCR vs. DSR Breakdown
          </div>
          {scrmsSummary ? (
            <>
              <div className="text-2xl font-bold">
                {scrmsSummary.msrTotal} <span className="text-xs font-normal" style={{ color: 'var(--text-secondary)' }}>MSR controls</span>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                MCR: {scrmsSummary.mcrComplete}/{scrmsSummary.mcrCount} · DSR: {scrmsSummary.dsrComplete}/{scrmsSummary.dsrCount}
              </div>
            </>
          ) : (
            <>
              <div className="text-2xl font-bold">—</div>
              <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Awaiting M3 Executive Reports API
              </div>
            </>
          )}
        </Link>

        <Link to="/risks" className="panel p-4 space-y-2 no-underline text-inherit hover:border-red-400/50 transition-colors">
          <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <AlertTriangle size={14} style={{ color: 'var(--status-critical)' }} /> Open Risks & Catalog
          </div>
          <div className="text-3xl font-bold">{data.risks.open}</div>
          <div className="text-[11px]" style={{ color: 'var(--status-warn)' }}>
            {data.risks.highOrCritical} high/critical · SCF {riskCatalogCount} Risks / {threatCatalogCount} Threats
          </div>
        </Link>

        <Link to="/assets" className="panel p-4 space-y-2 no-underline text-inherit hover:border-blue-400/50 transition-colors">
          <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
            <Server size={14} style={{ color: 'var(--accent-blue)' }} /> Canonical Assets & Evidence
          </div>
          <div className="text-3xl font-bold">{data.assets.total}</div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {data.assets.criticalCount} critical · {data.crossModule.evidenceRevisionsCount} hashed evidence revisions
          </div>
        </Link>
      </div>

      {/* Multi-Framework Live Readiness + 34-Domain SCR-CMM Radar */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold m-0">Multi-Framework Live Readiness (STRM Crosswalk)</h2>
              <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Simultaneous readiness across 270 SCF 2026.3 Focal Documents via Reciprocal AO &amp; STRM inheritance
              </p>
            </div>
            <Link to="/controls" className="text-xs text-cyan-400 no-underline hover:underline">Explore 270 FDs →</Link>
          </div>
          {frameworkBars.length === 0 ? (
            <div className="panel-secondary p-4 text-xs space-y-1.5" style={{ color: 'var(--text-secondary)' }}>
              <div className="badge text-[10px] bg-white/10 inline-block">Awaiting M3 Executive Reports API</div>
              <p className="m-0">
                Multi-framework STRM readiness bars will populate automatically once <code>/api/reports/executive</code> is mounted.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {frameworkBars.map((fw) => (
                <div key={fw.fdi} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{fw.name}</span>
                    <span className="font-mono text-[11px]">
                      <strong className="text-cyan-300">{fw.readinessPct}%</strong>{' '}
                      <span style={{ color: 'var(--text-secondary)' }}>({fw.satisfied}/{fw.total})</span>
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-black/40 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, Math.max(0, fw.readinessPct))}%`,
                        background:
                          fw.readinessPct >= 80
                            ? 'linear-gradient(90deg, #14B8A6, #22C55E)'
                            : fw.readinessPct >= 65
                              ? 'linear-gradient(90deg, #2563EB, #38BDF8)'
                              : 'linear-gradient(90deg, #F59E0B, #EF4444)',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel p-4 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h2 className="text-sm font-semibold m-0">34-Domain SCR-CMM Maturity Radar (Current vs. Target)</h2>
              <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Capability Maturity Model L0–L5 across all {domains.length || 34} SCF 2026.3 domains
              </p>
            </div>
            <Link to="/assessments" className="text-xs text-cyan-400 no-underline hover:underline">Assess Maturity →</Link>
          </div>
          <div className="w-full h-72">
            {radarData.length === 0 ? (
              <div className="panel-secondary h-full p-4 flex flex-col items-center justify-center text-center text-xs space-y-2" style={{ color: 'var(--text-secondary)' }}>
                <span className="badge text-[10px] bg-white/10">Awaiting M3 Executive Reports API</span>
                <p className="m-0 max-w-sm">
                  Live SCR-CMM current vs. target maturity radar scores across all {domains.length || 34} SCF 2026.3 domains will render once <code>/api/reports/executive</code> is active.
                </p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData} outerRadius="72%">
                  <PolarGrid stroke="rgba(148,163,184,0.22)" />
                  <PolarAngleAxis dataKey="domainId" tick={{ fill: '#94A3B8', fontSize: 9 }} />
                  <PolarRadiusAxis angle={30} domain={[0, 5]} tick={{ fill: '#94A3B8', fontSize: 9 }} />
                  <Radar name="Current SCR-CMM" dataKey="current" stroke="#22D3EE" fill="#22D3EE" fillOpacity={0.32} />
                  <Radar name="Target SCR-CMM" dataKey="target" stroke="#8B5CF6" fill="#8B5CF6" fillOpacity={0.14} />
                  <Tooltip
                    contentStyle={{ background: '#081B3A', border: '1px solid rgba(56,189,248,0.4)', fontSize: '11px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </RadarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Materiality Matrix + TPRM Health + SCF-CAP 3PAO Countdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
              <AlertTriangle size={15} style={{ color: 'var(--status-warn)' }} /> Financial Materiality Exposure
            </h2>
            <Link to="/risks" className="text-[11px] text-cyan-400 no-underline hover:underline">65 Risks / 45 Threats</Link>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {MATERIALITY_THRESHOLDS.map((m) => (
              <div key={m.metric} className="panel-secondary p-2.5 text-xs" style={{ borderLeft: `3px solid ${m.tone}` }}>
                <div className="text-[10px] uppercase" style={{ color: 'var(--text-secondary)' }}>{m.metric}</div>
                <div className="text-base font-bold font-mono mt-0.5">{m.threshold}</div>
                <div className="text-[10px] mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>{m.scope}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
              <Building2 size={15} style={{ color: 'var(--accent-teal)' }} /> TPRM &amp; SCRM Vendor Health
            </h2>
            <Link to="/tprm" className="text-[11px] text-cyan-400 no-underline hover:underline">Open TPRM →</Link>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="panel-secondary p-2.5">
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>Tracked Vendors</div>
              <div className="text-xl font-bold mt-0.5">{tprmSummary ? tprmSummary.totalVendors : '—'}</div>
              <div className="text-[10px] text-teal-300">
                {tprmSummary ? `${tprmSummary.tier1Count} Tier-1 Critical` : 'Awaiting M3 Executive Reports API'}
              </div>
            </div>
            <div className="panel-secondary p-2.5">
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>Avg Vendor Score</div>
              <div className="text-xl font-bold mt-0.5">{tprmSummary ? `${tprmSummary.avgScorePct}%` : '—'}</div>
              <div className="text-[10px] text-amber-300">
                {tprmSummary ? `${tprmSummary.openFindings} open deficiencies` : 'Awaiting M3 Executive Reports API'}
              </div>
            </div>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            Active SCF CORE Fundamentals (104 authoritative controls) &amp; SCRM Tier 1–3 vendor questionnaires live in <Link to="/vendor-portal" className="text-cyan-400">/vendor-portal</Link>.
          </div>
        </div>

        <div className="panel p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
              <Award size={15} style={{ color: 'var(--accent-cyan)' }} /> 3PAO / 1PD Certification Clock
            </h2>
            <Link to="/scf-cap" className="text-[11px] text-cyan-400 no-underline hover:underline">SCF-CAP →</Link>
          </div>
          <div className="panel-secondary p-3 space-y-1.5 text-xs">
            {scfCapSummary ? (
              <>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-secondary)' }}>Phase 1 (1PD):</span>
                  <span className={scfCapSummary.phase1Signed ? 'text-green-400 font-semibold' : 'text-amber-300 font-semibold'}>
                    {scfCapSummary.phase1Signed ? 'Signed' : 'Pending Sign-Off'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-secondary)' }}>Phase 2 (3PAAC):</span>
                  <span className="font-medium">{scfCapSummary.phase2Status}</span>
                </div>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-secondary)' }}>Annual 1PD Check-In:</span>
                  <span className="font-mono text-cyan-300">
                    {scfCapSummary.daysToAnnual1pd !== null ? `${scfCapSummary.daysToAnnual1pd}d remaining` : 'N/A'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-secondary)' }}>180-Day Remediation:</span>
                  <span className="font-mono text-emerald-300">
                    {scfCapSummary.remediationClockDays !== null ? `${scfCapSummary.remediationClockDays}d left` : 'No active clock'}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-secondary)' }}>Phase 1 (1PD):</span>
                  <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>—</span>
                </div>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-secondary)' }}>Phase 2 (3PAAC):</span>
                  <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>—</span>
                </div>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-secondary)' }}>Annual 1PD Check-In:</span>
                  <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>—</span>
                </div>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-secondary)' }}>180-Day Remediation:</span>
                  <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>—</span>
                </div>
                <div className="pt-1 text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  Awaiting M3 Executive Reports API (<code>/api/reports/executive</code>)
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Navigable Architectural Loop (Preserved v4) */}
      <div className="panel p-4">
        <div className="text-xs font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--accent-cyan)' }}>
          Integrated CISOTeam Assurance Architecture (Live Navigation)
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-stretch">
          <Link to="/controls" className="panel-secondary p-4 no-underline text-inherit flex flex-col justify-between" style={{ borderLeft: '3px solid var(--accent-grc)' }}>
            <div>
              <div className="text-xs font-semibold" style={{ color: 'var(--accent-grc)' }}>CISOTeam GRC &amp; SCF Connect</div>
              <div className="text-sm font-bold mt-1">Governance, SCRMS &amp; SCF 2026.3</div>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                1,591 SCF controls · {data.risks.open} open risks · {data.incidents.open} open incidents
              </p>
            </div>
            <span className="text-xs text-cyan-400 flex items-center gap-1 mt-2">Open GRC <ArrowRight size={12} /></span>
          </Link>

          <div className="flex flex-col gap-3">
            <Link to="/blue" className="panel-secondary p-3.5 no-underline text-inherit" style={{ borderLeft: '3px solid var(--accent-blue)' }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--accent-blue)' }}>
                  <Activity size={13} /> SPECTRABlue (Defensive)
                </span>
                <span className="text-[11px]">{data.crossModule.blueActiveRules} active rules</span>
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                Evaluations: TP={data.crossModule.blueDetectionMetrics.tp} · FN={data.crossModule.blueDetectionMetrics.fn} · FP={data.crossModule.blueDetectionMetrics.fp}
              </div>
            </Link>

            <Link to="/redteam" className="panel-secondary p-3.5 no-underline text-inherit" style={{ borderLeft: '3px solid var(--accent-red)' }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--accent-red)' }}>
                  <Crosshair size={13} /> SPECTRARed (Adversarial)
                </span>
                <span className="text-[11px]">{data.crossModule.redFindingsCount} findings</span>
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                Independent default-deny policy gate → Isolated SIL / defensive fixtures
              </div>
            </Link>
          </div>

          <Link to="/purple" className="panel-secondary p-4 no-underline text-inherit flex flex-col justify-between" style={{ borderLeft: '3px solid var(--accent-purple)' }}>
            <div>
              <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--accent-purple)' }}>
                <Layers size={13} /> SPECTRAPurple
              </div>
              <div className="text-sm font-bold mt-1">Joint Red–Blue Assurance</div>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                Correlates Red simulations with Blue detections, updates SCF AOs, tracks remediations &amp; retests.
              </p>
            </div>
            <span className="text-xs text-purple-300 flex items-center gap-1 mt-2">Open Purple <ArrowRight size={12} /></span>
          </Link>
        </div>
        <div className="mt-3 p-2.5 rounded-lg text-xs flex flex-wrap items-center justify-between gap-2" style={{ background: 'rgba(20, 184, 166, 0.1)', border: '1px solid rgba(20, 184, 166, 0.3)' }}>
          <span><strong>Shared Bitemporal Evidence &amp; Knowledge Graph Layer</strong> — {data.crossModule.evidenceRevisionsCount} SHA-256 verified revisions with RBAC enforcement</span>
          <Link to="/admin/audit-log" className="text-teal-300 no-underline hover:underline">Inspect Provenance →</Link>
        </div>
      </div>

      {/* Top Exposures & Security Pulse */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4">
          <h2 className="text-sm font-semibold mt-0 mb-3">Top Exposure Areas</h2>
          <div className="space-y-2">
            {data.risks.topExposures.map((r) => (
              <div key={String(r.id)} className="panel-secondary p-3 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold">{String(r.code)} — {String(r.title)}</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    Domain: {String(r.domain)} · Owner: {String(r.owner_name)}
                  </div>
                </div>
                <span
                  className="badge uppercase"
                  style={{
                    background: r.severity === 'critical' ? 'rgba(239,68,68,0.18)' : 'rgba(245,158,11,0.18)',
                    borderColor: r.severity === 'critical' ? '#EF4444' : '#F59E0B',
                  }}
                >
                  {String(r.severity)} ({String(r.residual_score)})
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="panel p-4">
          <h2 className="text-sm font-semibold mt-0 mb-3">Security Pulse (Hash-Chained Audit)</h2>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {data.securityPulse.map((ev) => (
              <div key={String(ev.id)} className="panel-secondary p-2.5 text-xs flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium">{String(ev.action)}</div>
                  <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    {String(ev.entity_type)} · {String(ev.actor_name || 'System')}
                  </div>
                </div>
                <span className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                  {String(ev.created_at).slice(11, 19)}Z
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
