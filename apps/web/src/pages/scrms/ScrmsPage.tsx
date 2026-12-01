import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Sliders, CheckCircle2, AlertTriangle, ShieldCheck, Lock, RefreshCw,
  Search, ChevronRight, ArrowRight, Plus, Minus, Scale, History, Layers,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface ScrmsProfile {
  workspaceId: string;
  industry: string;
  geographies: string[];
  blsSizeTier: 'micro_small' | 'small' | 'medium' | 'large' | 'enterprise';
  blsTierLabel: string;
  pretaxIncome: number;
  totalAssets: number;
  totalEquity: number;
  totalRevenue: number;
  materialityThresholds: {
    pretaxIncome5Pct: number;
    totalAssets05Pct: number;
    totalEquity1Pct: number;
    totalRevenue05Pct: number;
  };
  riskAppetite: 'conservative' | 'moderate' | 'aggressive';
  targetMaturity: number;
  selectedFdis: string[];
  selectedCoreBundles: string[];
}

interface FocalDocItem {
  fdi: string;
  fdn: string;
  geography: string;
  source: string;
  scf_column_header?: string;
}

interface McrControlItem {
  scfId: string;
  controlName: string;
  domainId: string;
  domainName?: string;
  weight?: number;
  sourceType: string;
  status: string;
  provenance?: Array<{ fdi: string; fdn?: string; citations?: string[] }>;
  blsGuidance?: string;
}

interface DsrItem {
  scfId: string;
  controlName: string;
  domainId: string;
  domainName?: string;
  totalScore: number;
  decision: string;
  rationale?: string;
  factors?: {
    domainGapScore: number;
    industryBlsScore: number;
    riskMaterialityScore: number;
    weightScore: number;
    maturityScore: number;
  };
  compensating1Id?: string;
  compensating1Name?: string;
  compensating2Id?: string;
  compensating2Name?: string;
  weight?: number;
}

interface MsrControlItem {
  scfId: string;
  controlName?: string;
  domainId?: string;
  sourceType: string;
  status: string;
  pptdfPeople: boolean;
  pptdfProcess: boolean;
  pptdfTechnology: boolean;
  pptdfData: boolean;
  pptdfFacility: boolean;
  ownerName?: string;
  compensatingControlId?: string | null;
}

interface RiskAcceptanceItem {
  id: string;
  scfId: string;
  controlName?: string;
  justification: string;
  linkedRiskIds: string[];
  status: string;
  approvedBy?: string | null;
  createdAt: string;
}

interface MsrSnapshotItem {
  id: string;
  versionNumber: number;
  mcrCount: number;
  dsrCount: number;
  totalControls: number;
  snapshotHash: string;
  lockedBy: string;
  lockedAt: string;
}

const CORE_BUNDLES = [
  { code: 'core_fundamentals', label: 'SCF CORE Fundamentals (104 authoritative controls)' },
  { code: 'core_scrms', label: 'SCF SCRMS Baseline' },
  { code: 'core_ai_enabled_ops', label: 'SCF CORE AI-Enabled Operations' },
  { code: 'core_ai_model_deploy', label: 'SCF CORE AI Model Deployment' },
  { code: 'core_esp_l1', label: 'SCF CORE ESP Level 1 Foundational' },
  { code: 'core_esp_l2', label: 'SCF CORE ESP Level 2 Critical Infrastructure' },
  { code: 'core_esp_l3', label: 'SCF CORE ESP Level 3 Advanced Threats' },
  { code: 'core_mad', label: 'SCF CORE Mergers, Acquisitions & Divestitures (MA&D)' },
  { code: 'core_mso_l1', label: 'SCF CORE MSO Level 1' },
  { code: 'core_mso_l2', label: 'SCF CORE MSO Level 2' },
  { code: 'core_mso_l3', label: 'SCF CORE MSO Level 3' },
];

const BLS_TIERS = [
  { value: 'micro_small', label: 'Micro-Small (<10 staff)' },
  { value: 'small', label: 'Small (10–49 staff)' },
  { value: 'medium', label: 'Medium (50–249 staff)' },
  { value: 'large', label: 'Large (250–999 staff)' },
  { value: 'enterprise', label: 'Enterprise (>1,000 staff)' },
] as const;

const fmtUsd = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

export const ScrmsPage: React.FC = () => {
  const { activeWorkspaceId, hasPerm } = useAuth();
  const canWrite = hasPerm('scrms:write');
  const canLock = hasPerm('scrms:lock');

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Step 1 Profile & Focal Docs
  const [profile, setProfile] = useState<ScrmsProfile | null>(null);
  const [focalDocs, setFocalDocs] = useState<FocalDocItem[]>([]);
  const [fdSearch, setFdSearch] = useState('');
  const [geoInput, setGeoInput] = useState('');

  // Step 2 MCR
  const [mcrItems, setMcrItems] = useState<McrControlItem[]>([]);
  const [mcrTotal, setMcrTotal] = useState(0);
  const [mcrSearch, setMcrSearch] = useState('');
  const [overrideScfId, setOverrideScfId] = useState('');
  const [overrideAction, setOverrideAction] = useState<'add' | 'exclude'>('exclude');
  const [overrideJust, setOverrideJust] = useState('');

  // Step 3 DSR
  const [dsrItems, setDsrItems] = useState<DsrItem[]>([]);
  const [dsrTotal, setDsrTotal] = useState(0);
  const [dsrDecisionFilter, setDsrDecisionFilter] = useState('');
  const [rejectModalScf, setRejectModalScf] = useState<DsrItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [compModalScf, setCompModalScf] = useState<DsrItem | null>(null);
  const [compSlot, setCompSlot] = useState<1 | 2 | 0>(1);
  const [compCustomId, setCompCustomId] = useState('');
  const [compReason, setCompReason] = useState('');

  // Step 4 MSR + Risk Acceptances + Snapshots
  const [msrItems, setMsrItems] = useState<MsrControlItem[]>([]);
  const [msrCounts, setMsrCounts] = useState({ total: 0, mcr: 0, dsr: 0 });
  const [msrSearch, setMsrSearch] = useState('');
  const [riskAcceptances, setRiskAcceptances] = useState<RiskAcceptanceItem[]>([]);
  const [snapshots, setSnapshots] = useState<MsrSnapshotItem[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [prof, fds, mcr, dsr, msr, ras, snaps] = await Promise.all([
        apiFetch<ScrmsProfile>('/api/scrms/profile'),
        apiFetch<{ items: FocalDocItem[] }>('/api/grc/scf/focal-documents?limit=300').catch(() => ({ items: [] })),
        apiFetch<{ total?: number; items?: McrControlItem[] }>('/api/scrms/mcr').catch(() => ({ total: 0, items: [] })),
        apiFetch<{ total?: number; items?: DsrItem[] }>('/api/scrms/dsr?limit=80').catch(() => ({ total: 0, items: [] })),
        apiFetch<{ total?: number; mcrCount?: number; dsrCount?: number; items?: MsrControlItem[] }>('/api/scrms/msr').catch(() => ({ total: 0, mcrCount: undefined, dsrCount: undefined, items: [] as MsrControlItem[] })),
        apiFetch<{ items?: RiskAcceptanceItem[] }>('/api/scrms/risk-acceptances').catch(() => ({ items: [] })),
        apiFetch<{ items?: MsrSnapshotItem[] }>('/api/scrms/msr/snapshots').catch(() => ({ items: [] })),
      ]);
      setProfile(prof);
      setGeoInput((prof.geographies || []).join(', '));
      setFocalDocs(fds.items || []);
      setMcrItems(mcr.items || []);
      setMcrTotal(mcr.total ?? (mcr.items?.length || 0));
      setDsrItems(dsr.items || []);
      setDsrTotal(dsr.total ?? (dsr.items?.length || 0));
      setMsrItems(msr.items || []);
      setMsrCounts({
        total: msr.total ?? (msr.items?.length || 0),
        mcr: msr.mcrCount ?? (msr.items?.filter((x) => x.sourceType === 'mcr').length || 0),
        dsr: msr.dsrCount ?? (msr.items?.filter((x) => x.sourceType === 'dsr').length || 0),
      });
      setRiskAcceptances(ras.items || []);
      setSnapshots(snaps.items || []);
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load SCRMS state' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeWorkspaceId]);

  const filteredFds = useMemo(() => {
    const q = fdSearch.trim().toLowerCase();
    if (!q) return focalDocs.slice(0, 60);
    return focalDocs
      .filter((f) => `${f.fdi} ${f.fdn} ${f.geography} ${f.source}`.toLowerCase().includes(q))
      .slice(0, 80);
  }, [focalDocs, fdSearch]);

  const filteredMcr = useMemo(() => {
    const q = mcrSearch.trim().toLowerCase();
    if (!q) return mcrItems.slice(0, 120);
    return mcrItems
      .filter((c) => `${c.scfId} ${c.controlName} ${c.domainId}`.toLowerCase().includes(q))
      .slice(0, 120);
  }, [mcrItems, mcrSearch]);

  const filteredDsr = useMemo(() => {
    if (!dsrDecisionFilter) return dsrItems;
    return dsrItems.filter((d) => d.decision === dsrDecisionFilter);
  }, [dsrItems, dsrDecisionFilter]);

  const filteredMsr = useMemo(() => {
    const q = msrSearch.trim().toLowerCase();
    if (!q) return msrItems.slice(0, 100);
    return msrItems
      .filter((c) => `${c.scfId} ${c.controlName || ''} ${c.domainId || ''}`.toLowerCase().includes(q))
      .slice(0, 100);
  }, [msrItems, msrSearch]);

  const toggleFdi = (fdi: string) => {
    if (!profile) return;
    const exists = profile.selectedFdis.includes(fdi);
    setProfile({
      ...profile,
      selectedFdis: exists ? profile.selectedFdis.filter((x) => x !== fdi) : [...profile.selectedFdis, fdi],
    });
  };

  const toggleBundle = (code: string) => {
    if (!profile) return;
    const exists = profile.selectedCoreBundles.includes(code);
    setProfile({
      ...profile,
      selectedCoreBundles: exists
        ? profile.selectedCoreBundles.filter((x) => x !== code)
        : [...profile.selectedCoreBundles, code],
    });
  };

  const saveProfile = async (advance = false) => {
    if (!profile) return;
    setBusy('save_profile');
    setNotice(null);
    try {
      const geographies = geoInput.split(',').map((s) => s.trim()).filter(Boolean);
      const updated = await apiFetch<ScrmsProfile>('/api/scrms/profile', {
        method: 'PUT',
        body: JSON.stringify({
          industry: profile.industry,
          geographies,
          blsSizeTier: profile.blsSizeTier,
          pretaxIncome: Number(profile.pretaxIncome),
          totalAssets: Number(profile.totalAssets),
          totalEquity: Number(profile.totalEquity),
          totalRevenue: Number(profile.totalRevenue),
          riskAppetite: profile.riskAppetite,
          targetMaturity: Number(profile.targetMaturity),
          selectedFdis: profile.selectedFdis,
          selectedCoreBundles: profile.selectedCoreBundles,
        }),
      });
      setProfile(updated);
      setNotice({ tone: 'ok', text: `SCRMS profile saved (${updated.selectedFdis.length} Focal Documents, ${updated.selectedCoreBundles.length} CORE bundles).` });
      if (advance) {
        await runMcrCalc();
        setStep(2);
      }
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to save profile' });
    } finally {
      setBusy(null);
    }
  };

  const runMcrCalc = async () => {
    setBusy('calc_mcr');
    setNotice(null);
    try {
      const res = await apiFetch<{ totalMcrControls?: number; total?: number }>('/api/scrms/mcr/calculate', {
        method: 'POST',
        body: JSON.stringify({
          selectedFdis: profile?.selectedFdis,
          selectedCoreBundles: profile?.selectedCoreBundles,
        }),
      });
      await loadAll();
      setNotice({ tone: 'ok', text: `MCR computed via STRM crosswalks: ${res.totalMcrControls ?? res.total ?? 0} deduplicated SCF 2026.3 controls.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'MCR calculation failed' });
    } finally {
      setBusy(null);
    }
  };

  const submitMcrOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideScfId.trim() || overrideJust.trim().length < 3) return;
    setBusy('override_mcr');
    try {
      await apiFetch('/api/scrms/mcr/override', {
        method: 'POST',
        body: JSON.stringify({
          scfId: overrideScfId.trim().toUpperCase(),
          action: overrideAction,
          justification: overrideJust.trim(),
        }),
      });
      setOverrideScfId('');
      setOverrideJust('');
      await loadAll();
      setNotice({ tone: 'ok', text: `Governed MCR ${overrideAction} override applied and audit-logged.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Override failed' });
    } finally {
      setBusy(null);
    }
  };

  const runDsrCalc = async () => {
    setBusy('calc_dsr');
    setNotice(null);
    try {
      const res = await apiFetch<{ scoredCount?: number; unscopedCount?: number }>('/api/scrms/dsr/calculate', {
        method: 'POST',
      });
      await loadAll();
      setNotice({ tone: 'ok', text: `5-Factor DSR engine scored ${res.scoredCount ?? res.unscopedCount ?? 0} unscoped SCF 2026.3 controls.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'DSR calculation failed' });
    } finally {
      setBusy(null);
    }
  };

  const acceptDsr = async (scfId: string) => {
    setBusy(`dsr_${scfId}`);
    try {
      await apiFetch(`/api/scrms/dsr/${encodeURIComponent(scfId)}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'accept', justification: 'Accepted into Living MSR from 5-factor DSR ranking.' }),
      });
      await loadAll();
      setNotice({ tone: 'ok', text: `${scfId} accepted and added to Living MSR.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to accept DSR' });
    } finally {
      setBusy(null);
    }
  };

  const confirmRejectDsr = async () => {
    if (!rejectModalScf || rejectReason.trim().length < 3) return;
    setBusy(`dsr_${rejectModalScf.scfId}`);
    try {
      await apiFetch(`/api/scrms/dsr/${encodeURIComponent(rejectModalScf.scfId)}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'reject', justification: rejectReason.trim() }),
      });
      setRejectModalScf(null);
      setRejectReason('');
      await loadAll();
      setNotice({ tone: 'ok', text: `${rejectModalScf.scfId} rejected — governed Risk Acceptance record created for CISO sign-off.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to reject DSR' });
    } finally {
      setBusy(null);
    }
  };

  const confirmCompensating = async () => {
    if (!compModalScf) return;
    setBusy(`comp_${compModalScf.scfId}`);
    try {
      const payload: Record<string, unknown> = {
        decision: 'compensating',
        justification: compReason.trim() || 'Compensating control applied per SCRMS Step 4.',
      };
      if (compSlot === 1 || compSlot === 2) payload.preMappedSlot = compSlot;
      else if (compCustomId.trim()) payload.compensatingControlId = compCustomId.trim();

      await apiFetch(`/api/scrms/dsr/${encodeURIComponent(compModalScf.scfId)}/decide`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setCompModalScf(null);
      setCompReason('');
      setCompCustomId('');
      await loadAll();
      setNotice({ tone: 'ok', text: `Compensating control recorded for ${compModalScf.scfId}.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to apply compensating control' });
    } finally {
      setBusy(null);
    }
  };

  const togglePptdf = async (ctrl: MsrControlItem, field: 'people' | 'process' | 'technology' | 'data' | 'facility') => {
    if (!canWrite) return;
    const keyMap = {
      people: 'pptdfPeople',
      process: 'pptdfProcess',
      technology: 'pptdfTechnology',
      data: 'pptdfData',
      facility: 'pptdfFacility',
    } as const;
    const nextVal = !ctrl[keyMap[field]];
    try {
      await apiFetch(`/api/scrms/msr/${encodeURIComponent(ctrl.scfId)}/pptdf`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: nextVal }),
      });
      setMsrItems((prev) =>
        prev.map((item) => (item.scfId === ctrl.scfId ? { ...item, [keyMap[field]]: nextVal } : item)),
      );
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'PPTDF update failed' });
    }
  };

  const approveRiskAcceptance = async (id: string) => {
    setBusy(`ra_${id}`);
    try {
      await apiFetch(`/api/scrms/risk-acceptances/${encodeURIComponent(id)}/approve`, { method: 'POST' });
      await loadAll();
      setNotice({ tone: 'ok', text: 'Risk Acceptance signed off by CISO.' });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Approval failed' });
    } finally {
      setBusy(null);
    }
  };

  const lockMsrSnapshot = async () => {
    setBusy('lock_msr');
    try {
      const snap = await apiFetch<MsrSnapshotItem>('/api/scrms/msr/lock', { method: 'POST' });
      await loadAll();
      setNotice({ tone: 'ok', text: `Living Control Set (MSR) locked as Snapshot v${snap.versionNumber} (${snap.totalControls} controls, SHA-256 ${snap.snapshotHash.slice(0, 12)}...).` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to lock MSR snapshot' });
    } finally {
      setBusy(null);
    }
  };

  if (loading && !profile) {
    return <div className="panel p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>Loading SCRMS Scoping Engine...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-cyan)' }}>
            <Sliders size={14} /> Security, Compliance &amp; Resilience Management System
          </div>
          <h1 className="text-2xl font-bold mt-1">SCRMS Scoping Engine (MCR + DSR = MSR)</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Compute Minimum Compliance Requirements from 270 Focal Documents &amp; 10 SCF CORE Bundles, score unscoped controls via the 5-factor DSR engine, and lock your PPTDF-tailored Living MSR.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="panel-secondary px-3 py-2 text-xs flex items-center gap-3">
            <span>MCR: <strong className="text-sky-400">{msrCounts.mcr}</strong></span>
            <span>DSR: <strong className="text-teal-400">{msrCounts.dsr}</strong></span>
            <span>Living MSR: <strong className="text-emerald-400">{msrCounts.total}</strong></span>
          </div>
          <button onClick={loadAll} className="btn-secondary flex items-center gap-1.5 text-xs">
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {notice && (
        <div
          className="panel-secondary px-4 py-3 text-xs flex items-center justify-between"
          style={{ borderColor: notice.tone === 'ok' ? 'rgba(34,197,94,0.45)' : 'rgba(239,68,68,0.5)' }}
        >
          <span className="flex items-center gap-2">
            {notice.tone === 'ok' ? <CheckCircle2 size={15} className="text-emerald-400" /> : <AlertTriangle size={15} className="text-red-400" />}
            {notice.text}
          </span>
          <button onClick={() => setNotice(null)} className="text-xs underline opacity-75">Dismiss</button>
        </div>
      )}

      {/* 4-Step Stepper */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        {[
          { num: 1 as const, title: 'Step 1 · Org & Obligations', sub: `${profile?.selectedFdis.length ?? 0} FDs · ${profile?.selectedCoreBundles.length ?? 0} CORE` },
          { num: 2 as const, title: 'Step 2 · MCR Calculation', sub: `${mcrTotal} STRM-mandated controls` },
          { num: 3 as const, title: 'Step 3 · 5-Factor DSR', sub: `${dsrTotal} ranked unscoped controls` },
          { num: 4 as const, title: 'Step 4 · PPTDF & MSR Lock', sub: `${snapshots.length} locked snapshot(s)` },
        ].map((s) => (
          <button
            key={s.num}
            onClick={() => setStep(s.num)}
            className="panel p-3.5 text-left transition-all cursor-pointer"
            style={{
              borderColor: step === s.num ? 'var(--accent-cyan)' : 'var(--border-subtle)',
              background: step === s.num ? 'rgba(34,211,238,0.12)' : 'var(--bg-surface)',
            }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: step === s.num ? 'var(--accent-cyan)' : 'var(--text-primary)' }}>{s.title}</span>
              <ChevronRight size={14} style={{ color: 'var(--text-secondary)' }} />
            </div>
            <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>{s.sub}</div>
          </button>
        ))}
      </div>

      {/* STEP 1: Organization & Obligation Profile */}
      {step === 1 && profile && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-4">
            <div className="panel p-5 space-y-4">
              <h2 className="text-sm font-semibold flex items-center gap-2"><Scale size={15} className="text-sky-400" /> Organization, BLS Size &amp; Risk Profile</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="col-span-2 block">
                  <span className="block mb-1 opacity-80">Industry / Sector</span>
                  <input
                    className="w-full rounded-md px-3 py-2 bg-slate-950/60 border border-slate-700"
                    value={profile.industry}
                    onChange={(e) => setProfile({ ...profile, industry: e.target.value })}
                  />
                </label>
                <label className="col-span-2 block">
                  <span className="block mb-1 opacity-80">Geographies (comma-separated)</span>
                  <input
                    className="w-full rounded-md px-3 py-2 bg-slate-950/60 border border-slate-700"
                    value={geoInput}
                    onChange={(e) => setGeoInput(e.target.value)}
                    placeholder="USA, EU, Singapore"
                  />
                </label>
                <label className="block">
                  <span className="block mb-1 opacity-80">BLS Firm Size Tier (Cols H–L)</span>
                  <select
                    className="w-full rounded-md px-3 py-2 bg-slate-950/60 border border-slate-700"
                    value={profile.blsSizeTier}
                    onChange={(e) => setProfile({ ...profile, blsSizeTier: e.target.value as ScrmsProfile['blsSizeTier'] })}
                  >
                    {BLS_TIERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="block mb-1 opacity-80">Risk Appetite</span>
                  <select
                    className="w-full rounded-md px-3 py-2 bg-slate-950/60 border border-slate-700"
                    value={profile.riskAppetite}
                    onChange={(e) => setProfile({ ...profile, riskAppetite: e.target.value as ScrmsProfile['riskAppetite'] })}
                  >
                    <option value="conservative">Conservative</option>
                    <option value="moderate">Moderate</option>
                    <option value="aggressive">Aggressive</option>
                  </select>
                </label>
                <label className="col-span-2 block">
                  <span className="block mb-1 opacity-80">Target SCR-CMM Maturity: L{profile.targetMaturity}</span>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    value={profile.targetMaturity}
                    onChange={(e) => setProfile({ ...profile, targetMaturity: Number(e.target.value) })}
                    className="w-full"
                  />
                </label>
              </div>
            </div>

            <div className="panel p-5 space-y-3">
              <h2 className="text-sm font-semibold">Financial Materiality Thresholds (SCF Risk &amp; Threat Catalog)</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                {[
                  { k: 'pretaxIncome' as const, label: 'Pre-Tax Income ($)', thresh: `5% = ${fmtUsd(profile.pretaxIncome * 0.05)}` },
                  { k: 'totalAssets' as const, label: 'Total Assets ($)', thresh: `0.5% = ${fmtUsd(profile.totalAssets * 0.005)}` },
                  { k: 'totalEquity' as const, label: 'Total Equity ($)', thresh: `1% = ${fmtUsd(profile.totalEquity * 0.01)}` },
                  { k: 'totalRevenue' as const, label: 'Total Revenue ($)', thresh: `0.5% = ${fmtUsd(profile.totalRevenue * 0.005)}` },
                ].map((f) => (
                  <label key={f.k} className="block">
                    <span className="block mb-1 opacity-80">{f.label}</span>
                    <input
                      type="number"
                      className="w-full rounded-md px-3 py-1.5 bg-slate-950/60 border border-slate-700"
                      value={profile[f.k]}
                      onChange={(e) => setProfile({ ...profile, [f.k]: Number(e.target.value) })}
                    />
                    <span className="text-[10px] text-amber-300 mt-0.5 block">Material: {f.thresh}</span>
                  </label>
                ))}
              </div>
              <div className="pt-2 flex flex-wrap gap-2">
                <button disabled={!canWrite || busy !== null} onClick={() => saveProfile(false)} className="btn-secondary text-xs">
                  Save Profile
                </button>
                <button disabled={!canWrite || busy !== null} onClick={() => saveProfile(true)} className="btn-primary text-xs flex items-center gap-1.5">
                  Save &amp; Calculate MCR <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <div className="panel p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">10 SCF CORE Bundles ({profile.selectedCoreBundles.length} selected)</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {CORE_BUNDLES.map((b) => {
                  const active = profile.selectedCoreBundles.includes(b.code);
                  return (
                    <button
                      key={b.code}
                      type="button"
                      onClick={() => toggleBundle(b.code)}
                      className="text-left px-3 py-2 rounded-md border text-xs transition-colors cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--accent-teal)' : 'var(--border-subtle)',
                        background: active ? 'rgba(20,184,166,0.16)' : 'rgba(2,6,23,0.45)',
                      }}
                    >
                      <div className="font-medium">{b.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="panel p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">270 SCF 2026.3 Focal Documents ({profile.selectedFdis.length} selected)</h2>
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-2.5 opacity-60" />
                  <input
                    value={fdSearch}
                    onChange={(e) => setFdSearch(e.target.value)}
                    placeholder="Filter SOC 2, ISO 27001, HIPAA, CMMC, EU AI..."
                    className="pl-8 pr-3 py-1.5 rounded-md text-xs bg-slate-950/70 border border-slate-700 w-72"
                  />
                </div>
              </div>
              {profile.selectedFdis.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {profile.selectedFdis.map((fdi) => (
                    <span key={fdi} className="badge bg-sky-500/20 text-sky-200 border-sky-400/40">
                      {fdi}
                      <button onClick={() => toggleFdi(fdi)} className="ml-1 hover:text-white cursor-pointer">×</button>
                    </span>
                  ))}
                </div>
              )}
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80 border border-slate-800 rounded-md">
                {filteredFds.map((fd) => {
                  const selected = profile.selectedFdis.includes(fd.fdi);
                  return (
                    <label
                      key={fd.fdi}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-800/40 cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input type="checkbox" checked={selected} onChange={() => toggleFdi(fd.fdi)} />
                        <span className="font-medium truncate">{fd.fdn}</span>
                      </span>
                      <span className="text-[11px] opacity-65 shrink-0 ml-2">{fd.geography} · {fd.fdi}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: MCR Calculation & Governed Overrides */}
      {step === 2 && (
        <div className="space-y-4">
          <div className="panel p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button disabled={!canWrite || busy !== null} onClick={runMcrCalc} className="btn-primary text-xs">
                {busy === 'calc_mcr' ? 'Computing STRM Union...' : 'Recalculate MCR from Selected Obligations'}
              </button>
              <button onClick={() => { runDsrCalc(); setStep(3); }} disabled={!canWrite || busy !== null} className="btn-secondary text-xs flex items-center gap-1">
                Proceed to 5-Factor DSR <ArrowRight size={13} />
              </button>
            </div>
            <input
              value={mcrSearch}
              onChange={(e) => setMcrSearch(e.target.value)}
              placeholder="Search MCR controls (e.g. IAC-01)..."
              className="px-3 py-1.5 rounded-md text-xs bg-slate-950/70 border border-slate-700 w-64"
            />
          </div>

          {canWrite && (
            <form onSubmit={submitMcrOverride} className="panel-secondary p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
              <div className="md:col-span-2">
                <label className="block mb-1 opacity-75">SCF Control #</label>
                <input
                  value={overrideScfId}
                  onChange={(e) => setOverrideScfId(e.target.value)}
                  placeholder="GOV-01"
                  className="w-full px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block mb-1 opacity-75">Override Action</label>
                <select
                  value={overrideAction}
                  onChange={(e) => setOverrideAction(e.target.value as 'add' | 'exclude')}
                  className="w-full px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700"
                >
                  <option value="exclude">Exclude (Tailor Out)</option>
                  <option value="add">Add to MCR</option>
                </select>
              </div>
              <div className="md:col-span-6">
                <label className="block mb-1 opacity-75">Mandatory Tailoring Justification (Audit Logged)</label>
                <input
                  value={overrideJust}
                  onChange={(e) => setOverrideJust(e.target.value)}
                  placeholder="Explain business/architectural rationale (min 3 chars)..."
                  className="w-full px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700"
                />
              </div>
              <div className="md:col-span-2">
                <button type="submit" disabled={busy !== null} className="btn-secondary w-full text-xs">Apply Override</button>
              </div>
            </form>
          )}

          <div className="panel overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-950/60 text-left">
                  <tr>
                    <th className="p-3">SCF #</th>
                    <th className="p-3">Control</th>
                    <th className="p-3">Domain</th>
                    <th className="p-3">Weight</th>
                    <th className="p-3">Framework Provenance (STRM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredMcr.map((c) => (
                    <tr key={c.scfId} className="hover:bg-slate-800/30">
                      <td className="p-3 font-mono font-semibold text-sky-300">{c.scfId}</td>
                      <td className="p-3">{c.controlName}</td>
                      <td className="p-3"><span className="badge bg-slate-800 text-slate-200">{c.domainId}</span></td>
                      <td className="p-3 font-mono">{c.weight ?? '—'}</td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1">
                          {(c.provenance || []).slice(0, 5).map((p, idx) => (
                            <span key={`${p.fdi}-${idx}`} className="badge bg-blue-500/15 text-blue-200 border-blue-400/30">
                              {p.fdi}{p.citations?.length ? ` (${p.citations[0]})` : ''}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredMcr.length === 0 && (
                    <tr><td colSpan={5} className="p-6 text-center opacity-70">No MCR controls calculated yet. Select Focal Documents in Step 1 and click Calculate MCR.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: 5-Factor DSR Engine */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="panel p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button disabled={!canWrite || busy !== null} onClick={runDsrCalc} className="btn-primary text-xs">
                {busy === 'calc_dsr' ? 'Scoring Unscoped Controls...' : 'Run 5-Factor Algorithmic DSR Scoring'}
              </button>
              <select
                value={dsrDecisionFilter}
                onChange={(e) => setDsrDecisionFilter(e.target.value)}
                className="px-3 py-1.5 rounded-md text-xs bg-slate-950/70 border border-slate-700"
              >
                <option value="">All Decisions</option>
                <option value="pending">Pending Review</option>
                <option value="accepted">Accepted (In MSR)</option>
                <option value="rejected">Rejected (Risk Accepted)</option>
                <option value="compensating">Compensating Applied</option>
              </select>
            </div>
            <div className="text-[11px] opacity-75">
              Weights: Domain Gap 25% · Industry/BLS 20% · Risk/Materiality 25% · Weighting 15% · Maturity 15%
            </div>
          </div>

          <div className="space-y-2.5">
            {filteredDsr.map((d) => (
              <div key={d.scfId} className="panel p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-sm text-cyan-300">{d.scfId}</span>
                    <span className="font-semibold text-sm">{d.controlName}</span>
                    <span className="badge bg-slate-800 text-slate-200">{d.domainId}</span>
                    <span className="badge bg-indigo-500/20 text-indigo-200 border-indigo-400/40">
                      DSR Score: {Number(d.totalScore).toFixed(1)} / 100
                    </span>
                    <span className={`badge ${d.decision === 'accepted' ? 'bg-emerald-500/20 text-emerald-300' : d.decision === 'rejected' ? 'bg-amber-500/20 text-amber-300' : d.decision === 'compensating' ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-700 text-slate-300'}`}>
                      {d.decision}
                    </span>
                  </div>
                  {d.rationale && <p className="text-xs opacity-80">{d.rationale}</p>}
                  {d.factors && (
                    <div className="flex flex-wrap gap-3 text-[11px] opacity-75 font-mono">
                      <span>Gap: {d.factors.domainGapScore}</span>
                      <span>Ind/BLS: {d.factors.industryBlsScore}</span>
                      <span>Risk/Mat: {d.factors.riskMaterialityScore}</span>
                      <span>Weight: {d.factors.weightScore}</span>
                      <span>Maturity: {d.factors.maturityScore}</span>
                    </div>
                  )}
                </div>
                {canWrite && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={() => acceptDsr(d.scfId)}
                      disabled={busy !== null}
                      className="btn-primary text-xs flex items-center gap-1"
                    >
                      <Plus size={13} /> Accept → MSR
                    </button>
                    <button
                      onClick={() => { setCompModalScf(d); setCompSlot(d.compensating1Id ? 1 : 0); }}
                      disabled={busy !== null}
                      className="btn-secondary text-xs flex items-center gap-1"
                    >
                      <Layers size={13} /> Compensating
                    </button>
                    <button
                      onClick={() => { setRejectModalScf(d); setRejectReason(''); }}
                      disabled={busy !== null}
                      className="btn-secondary text-xs flex items-center gap-1 text-amber-300"
                    >
                      <Minus size={13} /> Reject (Risk Accept)
                    </button>
                  </div>
                )}
              </div>
            ))}
            {filteredDsr.length === 0 && (
              <div className="panel p-8 text-center text-xs opacity-70">No DSR recommendations yet. Click "Run 5-Factor Algorithmic DSR Scoring" above.</div>
            )}
          </div>
        </div>
      )}

      {/* STEP 4: PPTDF, Risk Acceptances & MSR Lock */}
      {step === 4 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 space-y-4">
            <div className="panel p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">Living Control Set (MSR) &amp; PPTDF Tailoring</h2>
                <p className="text-xs opacity-75">Toggle People, Process, Technology, Data, and Facility applicability per in-scope control.</p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={msrSearch}
                  onChange={(e) => setMsrSearch(e.target.value)}
                  placeholder="Filter MSR..."
                  className="px-2.5 py-1.5 rounded text-xs bg-slate-950/70 border border-slate-700 w-44"
                />
                {canLock && (
                  <button disabled={busy !== null} onClick={lockMsrSnapshot} className="btn-primary text-xs flex items-center gap-1.5">
                    <Lock size={13} /> Lock MSR Snapshot
                  </button>
                )}
              </div>
            </div>

            <div className="panel overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-950/60 text-left">
                    <tr>
                      <th className="p-2.5">SCF #</th>
                      <th className="p-2.5">Source</th>
                      <th className="p-2.5 text-center">People</th>
                      <th className="p-2.5 text-center">Process</th>
                      <th className="p-2.5 text-center">Tech</th>
                      <th className="p-2.5 text-center">Data</th>
                      <th className="p-2.5 text-center">Facility</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {filteredMsr.map((m) => (
                      <tr key={m.scfId} className="hover:bg-slate-800/30">
                        <td className="p-2.5">
                          <span className="font-mono font-semibold text-sky-300">{m.scfId}</span>
                          {m.controlName && <div className="text-[11px] opacity-75 truncate max-w-xs">{m.controlName}</div>}
                        </td>
                        <td className="p-2.5">
                          <span className="badge bg-slate-800 uppercase">{m.sourceType}</span>
                          {m.compensatingControlId && <div className="text-[10px] text-cyan-300 mt-0.5">Comp: {m.compensatingControlId}</div>}
                        </td>
                        {(['people', 'process', 'technology', 'data', 'facility'] as const).map((field) => {
                          const prop = field === 'people' ? m.pptdfPeople : field === 'process' ? m.pptdfProcess : field === 'technology' ? m.pptdfTechnology : field === 'data' ? m.pptdfData : m.pptdfFacility;
                          return (
                            <td key={field} className="p-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(prop)}
                                disabled={!canWrite}
                                onChange={() => togglePptdf(m, field)}
                                aria-label={`${m.scfId} ${field}`}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 space-y-4">
            <div className="panel p-4 space-y-3">
              <h3 className="text-sm font-semibold flex items-center gap-2"><ShieldCheck size={15} className="text-amber-400" /> Governed Risk Acceptances ({riskAcceptances.length})</h3>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {riskAcceptances.map((ra) => (
                  <div key={ra.id} className="panel-secondary p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-amber-300">{ra.scfId}</span>
                      <span className={`badge ${ra.status === 'approved' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>{ra.status}</span>
                    </div>
                    <p className="opacity-80">{ra.justification}</p>
                    <div className="flex flex-wrap gap-1">
                      {(ra.linkedRiskIds || []).slice(0, 4).map((r) => (
                        <span key={r} className="badge bg-red-500/15 text-red-200">{r}</span>
                      ))}
                    </div>
                    {ra.status !== 'approved' && canLock && (
                      <button onClick={() => approveRiskAcceptance(ra.id)} className="btn-primary text-[11px] py-1 px-2.5 mt-1">
                        CISO Approve Risk Acceptance
                      </button>
                    )}
                  </div>
                ))}
                {riskAcceptances.length === 0 && <p className="text-xs opacity-65">No rejected DSR risk acceptances recorded.</p>}
              </div>
            </div>

            <div className="panel p-4 space-y-3">
              <h3 className="text-sm font-semibold flex items-center gap-2"><History size={15} className="text-cyan-400" /> Locked MSR Snapshots ({snapshots.length})</h3>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {snapshots.map((s) => (
                  <div key={s.id} className="panel-secondary p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">Snapshot v{s.versionNumber}</span>
                      <span className="text-[11px] opacity-70">{new Date(s.lockedAt).toLocaleDateString()}</span>
                    </div>
                    <div className="opacity-80">Total: {s.totalControls} (MCR {s.mcrCount} + DSR {s.dsrCount})</div>
                    <div className="font-mono text-[10px] text-cyan-300 truncate">SHA-256: {s.snapshotHash}</div>
                  </div>
                ))}
                {snapshots.length === 0 && <p className="text-xs opacity-65">No MSR snapshot locked yet.</p>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reject DSR Modal */}
      {rejectModalScf && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="panel p-5 max-w-md w-full space-y-3">
            <h3 className="text-sm font-semibold">Reject DSR {rejectModalScf.scfId} — Create Risk Acceptance</h3>
            <p className="text-xs opacity-80">
              Rejecting a recommended DSR automatically opens a governed Risk Acceptance linked to its SCF Risk Catalog entries for CISO sign-off.
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Document risk acceptance justification..."
              className="w-full rounded-md p-2.5 text-xs bg-slate-950/70 border border-slate-700"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setRejectModalScf(null)} className="btn-secondary text-xs">Cancel</button>
              <button onClick={confirmRejectDsr} disabled={rejectReason.trim().length < 3 || busy !== null} className="btn-primary text-xs">
                Confirm Risk Acceptance
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compensating Control Modal */}
      {compModalScf && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="panel p-5 max-w-lg w-full space-y-3 text-xs">
            <h3 className="text-sm font-semibold">Apply Compensating Control for {compModalScf.scfId}</h3>
            <div className="space-y-2">
              {compModalScf.compensating1Id && (
                <label className="flex items-start gap-2 panel-secondary p-2.5 cursor-pointer">
                  <input type="radio" checked={compSlot === 1} onChange={() => setCompSlot(1)} />
                  <span><strong>Pre-Mapped #1 ({compModalScf.compensating1Id}):</strong> {compModalScf.compensating1Name}</span>
                </label>
              )}
              {compModalScf.compensating2Id && (
                <label className="flex items-start gap-2 panel-secondary p-2.5 cursor-pointer">
                  <input type="radio" checked={compSlot === 2} onChange={() => setCompSlot(2)} />
                  <span><strong>Pre-Mapped #2 ({compModalScf.compensating2Id}):</strong> {compModalScf.compensating2Name}</span>
                </label>
              )}
              <label className="flex items-start gap-2 panel-secondary p-2.5 cursor-pointer">
                <input type="radio" checked={compSlot === 0} onChange={() => setCompSlot(0)} />
                <div className="flex-1">
                  <strong>Custom Compensating Control ID</strong>
                  <input
                    value={compCustomId}
                    onChange={(e) => { setCompSlot(0); setCompCustomId(e.target.value); }}
                    placeholder="e.g., MON-01 or CUSTOM-COMP-01"
                    className="mt-1 w-full px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700"
                  />
                </div>
              </label>
            </div>
            <textarea
              rows={2}
              value={compReason}
              onChange={(e) => setCompReason(e.target.value)}
              placeholder="Compensating control justification..."
              className="w-full rounded-md p-2.5 bg-slate-950/70 border border-slate-700"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setCompModalScf(null)} className="btn-secondary text-xs">Cancel</button>
              <button onClick={confirmCompensating} disabled={busy !== null} className="btn-primary text-xs">Apply Compensating Control</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
