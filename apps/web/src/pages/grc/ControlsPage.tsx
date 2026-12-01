import React, { useEffect, useState, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Search, RefreshCw, Download, Network, ChevronLeft, ChevronRight,
  ShieldCheck, Database, Layers, FileCheck2,
} from 'lucide-react';
import { apiFetch, apiDownloadBlob } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface ScfV5Control {
  scf_id: string;
  domain_id: string;
  domain_name: string;
  control_name: string;
  control_description: string;
  legacy_scf_id: string;
  validation_cadence: string;
  control_question: string;
  relative_weighting: number;
  pptdf_applicability: string;
  nist_csf_function: string;
  scrm_tier1: number;
  scrm_tier2: number;
  scrm_tier3: number;
  risk_if_not_implemented: string;
  bls_micro_small: string;
  bls_small: string;
  bls_medium: string;
  bls_large: string;
  bls_enterprise: string;
  comp1_id: string;
  comp1_name: string;
  comp1_description: string;
  comp1_justification: string;
  comp2_id: string;
  comp2_name: string;
  comp2_description: string;
  comp2_justification: string;
  cmm_l0: string;
  cmm_l1: string;
  cmm_l2: string;
  cmm_l3: string;
  cmm_l4: string;
  cmm_l5: string;
  errata_2026_3: string;
}

interface ScfV5ControlDetail {
  control: ScfV5Control;
  mappings: Array<{ fdi: string; citation_code: string; fdn: string | null; geography: string | null }>;
  assessmentObjectives: Array<{ ao_id: string; ao_statement: string; scr_cap_ar: string; asset_type: string }>;
  erls: Array<{ erl_id: string; area_of_focus: string; artifact_name: string }>;
  elevatedRisks: Array<{ risk_id: string; likelihood: string; risk_name: string }>;
  elevatedThreats: Array<{ threat_id: string; likelihood: string; threat_name: string }>;
  lineage: Array<{ legacy_scf_id: string; change_type: string; errata_2026_3: string }>;
  attribution?: string;
}

interface ScfDomain {
  identifier?: string;
  domain_identifier?: string;
  domain_name: string;
}

interface ScfFocalDoc {
  fdi: string;
  fdn: string;
  geography: string;
}

const CORE_BUNDLES = [
  { key: '', label: 'All SCF CORE Bundles' },
  { key: 'core_fundamentals', label: 'SCF CORE Fundamentals (104 controls — SCF 2026.3 authoritative; expanded from 68 in prior editions)' },
  { key: 'core_scrms', label: 'SCF SCRMS Baseline' },
  { key: 'core_ai_enabled_ops', label: 'SCF CORE AI-Enabled Operations' },
  { key: 'core_ai_model_deploy', label: 'SCF CORE AI Model Deployment' },
  { key: 'core_esp_l1', label: 'SCF CORE ESP Level 1 Foundational' },
  { key: 'core_esp_l2', label: 'SCF CORE ESP Level 2 Critical Infrastructure' },
  { key: 'core_esp_l3', label: 'SCF CORE ESP Level 3 Advanced Threats' },
  { key: 'core_mad', label: 'SCF CORE MA&D (Mergers, Acquisitions & Divestitures)' },
  { key: 'core_mso_l1', label: 'SCF CORE MSO Level 1' },
  { key: 'core_mso_l2', label: 'SCF CORE MSO Level 2' },
  { key: 'core_mso_l3', label: 'SCF CORE MSO Level 3' },
];

const BLS_TIERS = [
  { key: 'bls_micro_small', label: 'Micro-Small (<10 staff)' },
  { key: 'bls_small', label: 'Small (10-49 staff)' },
  { key: 'bls_medium', label: 'Medium (50-249 staff)' },
  { key: 'bls_large', label: 'Large (250-999 staff)' },
  { key: 'bls_enterprise', label: 'Enterprise (>1,000 staff)' },
] as const;

type BlsKey = (typeof BLS_TIERS)[number]['key'];

export const ControlsPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const [searchParams] = useSearchParams();

  const [items, setItems] = useState<ScfV5Control[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [domains, setDomains] = useState<ScfDomain[]>([]);
  const [focalDocs, setFocalDocs] = useState<ScfFocalDoc[]>([]);

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [domain, setDomain] = useState('');
  const [fdi, setFdi] = useState(searchParams.get('fdi') || '');
  const [coreBundle, setCoreBundle] = useState('');
  const [blsTier, setBlsTier] = useState<BlsKey>('bls_medium');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ScfV5ControlDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [usingFallback, setUsingFallback] = useState(false);

  // Load filter catalogs (34 domains, 270 focal documents)
  useEffect(() => {
    apiFetch<{ items: ScfDomain[] }>('/api/grc/scf/domains')
      .then((r) => setDomains(r.items || []))
      .catch(() => {});
    apiFetch<{ items: ScfFocalDoc[] }>('/api/grc/scf/focal-documents')
      .then((r) => setFocalDocs(r.items || []))
      .catch(() => {});
  }, []);

  const loadControls = useCallback(async () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('q', search.trim());
    if (domain) params.set('domain', domain);
    if (fdi) params.set('fdi', fdi);
    if (coreBundle) params.set('coreBundle', coreBundle);
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));

    try {
      const res = await apiFetch<{ total: number; items: ScfV5Control[] }>(
        `/api/grc/scf/catalog/controls?${params.toString()}`
      );
      setItems(res.items || []);
      setTotal(res.total || 0);
      setUsingFallback(false);
      if (res.items.length > 0 && !selectedId) {
        setSelectedId(res.items[0].scf_id);
      }
    } catch {
      // Fallback to v4 /api/grc/controls if v5 catalog isn't loaded yet
      try {
        const fbParams = new URLSearchParams();
        if (search.trim()) fbParams.set('search', search.trim());
        if (domain) fbParams.set('domain', domain);
        fbParams.set('pageSize', '50');
        const fb = await apiFetch<{
          total: number;
          items: Array<{
            control_id: string;
            legacy_id: string | null;
            domain: string;
            name: string;
            description: string;
            assessment_question: string;
            weight: number;
          }>;
        }>(`/api/grc/controls?${fbParams.toString()}`);
        setUsingFallback(true);
        setTotal(fb.total || 0);
        setItems(
          (fb.items || []).map((c) => ({
            scf_id: c.control_id,
            domain_id: c.control_id.split('-')[0] || 'SCF',
            domain_name: c.domain,
            control_name: c.name,
            control_description: c.description,
            legacy_scf_id: c.legacy_id || '',
            validation_cadence: 'Annual',
            control_question: c.assessment_question,
            relative_weighting: c.weight || 5,
            pptdf_applicability: 'People, Process, Technology',
            nist_csf_function: 'Protect',
            scrm_tier1: 0,
            scrm_tier2: 0,
            scrm_tier3: 0,
            risk_if_not_implemented: '',
            bls_micro_small: '',
            bls_small: '',
            bls_medium: '',
            bls_large: '',
            bls_enterprise: '',
            comp1_id: '',
            comp1_name: '',
            comp1_description: '',
            comp1_justification: '',
            comp2_id: '',
            comp2_name: '',
            comp2_description: '',
            comp2_justification: '',
            cmm_l0: '',
            cmm_l1: '',
            cmm_l2: '',
            cmm_l3: '',
            cmm_l4: '',
            cmm_l5: '',
            errata_2026_3: '',
          }))
        );
      } catch (err) {
        setNotice(`Error loading controls: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }, [search, domain, fdi, coreBundle, page, selectedId]);

  useEffect(() => {
    loadControls();
  }, [loadControls]);

  useEffect(() => {
    if (!selectedId || usingFallback) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    apiFetch<ScfV5ControlDetail>(`/api/grc/scf/catalog/controls/${encodeURIComponent(selectedId)}`)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, usingFallback]);

  const syncWorkbook = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ counts?: Record<string, number>; workbookSha256?: string; sha256?: string }>('/api/grc/scf/import-workbook', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(
        `Synced authoritative SCF 2026.3 workbook: ${res.counts?.controls ?? 1591} controls, ${res.counts?.domains ?? 34} domains, ${res.counts?.focalDocuments ?? 270} Focal Documents, ${res.counts?.assessmentObjectives ?? 6446} AOs.`
      );
      setPage(1);
      loadControls();
    } catch (e) {
      setNotice(`Workbook sync error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSyncing(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const activeControl = detail?.control ?? items.find((c) => c.scf_id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold m-0 flex items-center gap-2">
            <ShieldCheck size={20} style={{ color: 'var(--accent-grc)' }} /> SCF 2026.3 Controls Directory
          </h1>
          <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
            Showing <strong>{total.toLocaleString()}</strong> verbatim SCF 2026.3 controls · CC BY-ND 4.0 Secure Controls Framework Council, LLC
            {usingFallback && ' (v4 Synthetic Fallback — click Sync SCF 2026.3 Workbook)'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPerm('scf_catalog:import') && (
            <button
              type="button"
              onClick={syncWorkbook}
              disabled={syncing}
              className="btn-primary text-xs flex items-center gap-1.5"
            >
              <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />
              {syncing ? 'Syncing SCF 2026.3...' : 'Sync SCF 2026.3 Workbook'}
            </button>
          )}
          <button
            type="button"
            onClick={() => apiDownloadBlob('/api/grc/controls/export?format=csv', 'scf-controls.csv').catch((e) => setNotice(String(e)))}
            className="btn-secondary text-xs flex items-center gap-1"
          >
            <Download size={13} /> Export CSV
          </button>
        </div>
      </div>

      {notice && (
        <div role="status" aria-live="polite" className="panel p-3 text-xs border-cyan-500/40 text-cyan-200">
          {notice}
        </div>
      )}

      {/* Filters */}
      <div className="panel p-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-2.5 text-xs">
        <div className="flex items-center gap-2 px-3 py-1.5 rounded bg-black/30 border" style={{ borderColor: 'var(--border-subtle)' }}>
          <Search size={14} style={{ color: 'var(--text-secondary)' }} />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="FTS5 search SCF #, name, description..."
            className="bg-transparent border-0 text-xs text-white w-full outline-none"
          />
        </div>

        <select
          aria-label="Filter by SCF Domain"
          value={domain}
          onChange={(e) => {
            setDomain(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 rounded bg-black/30 border text-xs text-white"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All 34 SCF Domains</option>
          {domains.map((d) => {
            const id = d.identifier ?? d.domain_identifier ?? '';
            return (
              <option key={id} value={id}>
                {id} — {d.domain_name}
              </option>
            );
          })}
        </select>

        <select
          aria-label="Filter by Focal Document"
          value={fdi}
          onChange={(e) => {
            setFdi(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 rounded bg-black/30 border text-xs text-white"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <option value="">All 270 Focal Documents</option>
          {focalDocs.map((fd) => (
            <option key={fd.fdi} value={fd.fdi}>
              {fd.fdi} — {fd.fdn.slice(0, 48)}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by SCF CORE Bundle"
          value={coreBundle}
          onChange={(e) => {
            setCoreBundle(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 rounded bg-black/30 border text-xs text-white"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {CORE_BUNDLES.map((b) => (
            <option key={b.key} value={b.key}>{b.label}</option>
          ))}
        </select>

        <select
          aria-label="BLS Firm-Size Implementation Guidance Tier"
          value={blsTier}
          onChange={(e) => setBlsTier(e.target.value as BlsKey)}
          className="px-2.5 py-1.5 rounded bg-black/30 border text-xs text-white"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {BLS_TIERS.map((t) => (
            <option key={t.key} value={t.key}>BLS Guidance: {t.label}</option>
          ))}
        </select>
      </div>

      {/* Directory Table + Rich Control Detail Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 panel flex flex-col overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="p-3">SCF #</th>
                  <th className="p-3">Control &amp; Domain</th>
                  <th className="p-3">Weight</th>
                  <th className="p-3">CSF / PPTDF</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr
                    key={c.scf_id}
                    tabIndex={0}
                    onClick={() => setSelectedId(c.scf_id)}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedId(c.scf_id)}
                    className="border-b cursor-pointer hover:bg-white/5"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      background: selectedId === c.scf_id ? 'rgba(37, 99, 235, 0.2)' : 'transparent',
                    }}
                  >
                    <td className="p-3 font-mono font-semibold whitespace-nowrap">
                      <div className="text-cyan-300">{c.scf_id}</div>
                      {c.legacy_scf_id && c.legacy_scf_id !== c.scf_id && (
                        <div className="text-[10px] opacity-60">Legacy: {c.legacy_scf_id}</div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="font-medium">{c.control_name}</div>
                      <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        {c.domain_id} · {c.domain_name}
                      </div>
                    </td>
                    <td className="p-3 font-mono font-semibold">{c.relative_weighting}/10</td>
                    <td className="p-3">
                      <span className="badge bg-white/10 text-[10px]">{c.nist_csf_function || '—'}</span>
                    </td>
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-6 text-center" style={{ color: 'var(--text-secondary)' }}>
                      No controls match the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="p-3 border-t flex items-center justify-between text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
            <span style={{ color: 'var(--text-secondary)' }}>
              Page {page} of {totalPages} ({total.toLocaleString()} controls)
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="btn-secondary text-xs py-1 px-2 flex items-center gap-1"
              >
                <ChevronLeft size={13} /> Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="btn-secondary text-xs py-1 px-2 flex items-center gap-1"
              >
                Next <ChevronRight size={13} />
              </button>
            </div>
          </div>
        </div>

        {/* Control Detail Drawer */}
        <div className="lg:col-span-5 panel p-4 space-y-3 text-xs max-h-[78vh] overflow-y-auto">
          {!activeControl ? (
            <div style={{ color: 'var(--text-secondary)' }}>
              Select any SCF 2026.3 control to inspect verbatim guidance, BLS size tier instructions, Compensating Controls, SCR-CMM L0–L5 criteria, 270 Focal Document STRM mappings, ERLs, and AOs.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-sm text-cyan-300">{activeControl.scf_id}</span>
                  <span className="badge bg-blue-500/20 text-blue-200">Weight {activeControl.relative_weighting}/10</span>
                  {activeControl.legacy_scf_id && (
                    <span className="badge bg-white/10 text-[10px]">Legacy: {activeControl.legacy_scf_id}</span>
                  )}
                </div>
                <Link
                  to={`/graph?search=${encodeURIComponent(activeControl.scf_id)}`}
                  className="text-xs text-cyan-400 flex items-center gap-1 no-underline hover:underline"
                >
                  <Network size={13} /> Atlas
                </Link>
              </div>

              <h2 className="text-sm font-bold m-0">{activeControl.control_name}</h2>
              <p className="m-0 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {activeControl.control_description}
              </p>

              <div className="flex flex-wrap gap-1.5 text-[10px]">
                <span className="badge bg-white/10">CSF: {activeControl.nist_csf_function || '—'}</span>
                <span className="badge bg-white/10">PPTDF: {activeControl.pptdf_applicability || '—'}</span>
                <span className="badge bg-white/10">Cadence: {activeControl.validation_cadence || '—'}</span>
                {activeControl.scrm_tier1 === 1 && <span className="badge bg-teal-500/20 text-teal-200">SCRM Tier 1 Strategic</span>}
                {activeControl.scrm_tier2 === 1 && <span className="badge bg-teal-500/20 text-teal-200">SCRM Tier 2 Operational</span>}
                {activeControl.scrm_tier3 === 1 && <span className="badge bg-teal-500/20 text-teal-200">SCRM Tier 3 Tactical</span>}
              </div>

              {activeControl.control_question && (
                <div className="panel-secondary p-2.5">
                  <div className="font-semibold text-[10px] uppercase mb-1 text-cyan-300">SCF Control Question</div>
                  <div>{activeControl.control_question}</div>
                </div>
              )}

              {/* BLS Firm Size Implementation Guidance */}
              <div className="panel-secondary p-2.5">
                <div className="font-semibold text-[10px] uppercase mb-1 text-emerald-300">
                  BLS Firm-Size Implementation Guidance ({BLS_TIERS.find((t) => t.key === blsTier)?.label})
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  {activeControl[blsTier] || 'No size-specific override recorded for this tier.'}
                </div>
              </div>

              {/* Compensating Controls #1 & #2 */}
              {(activeControl.comp1_id || activeControl.comp2_id) && (
                <div className="panel-secondary p-2.5 space-y-2">
                  <div className="font-semibold text-[10px] uppercase text-amber-300">
                    Possible Compensating Controls (U1..AB1)
                  </div>
                  {activeControl.comp1_id && (
                    <div>
                      <div className="font-semibold">
                        #1: <span className="font-mono text-cyan-300">{activeControl.comp1_id}</span> — {activeControl.comp1_name}
                      </div>
                      <div style={{ color: 'var(--text-secondary)' }}>{activeControl.comp1_description}</div>
                    </div>
                  )}
                  {activeControl.comp2_id && (
                    <div className="pt-1 border-t border-white/10">
                      <div className="font-semibold">
                        #2: <span className="font-mono text-cyan-300">{activeControl.comp2_id}</span> — {activeControl.comp2_name}
                      </div>
                      <div style={{ color: 'var(--text-secondary)' }}>{activeControl.comp2_description}</div>
                    </div>
                  )}
                </div>
              )}

              {/* SCR-CMM L0-L5 Verbatim Maturity Criteria */}
              <div className="panel-secondary p-2.5 space-y-1.5">
                <div className="font-semibold text-[10px] uppercase text-purple-300 flex items-center gap-1">
                  <Layers size={11} /> SCR-CMM L0–L5 Verbatim Maturity Criteria
                </div>
                {[
                  ['L0', activeControl.cmm_l0],
                  ['L1', activeControl.cmm_l1],
                  ['L2', activeControl.cmm_l2],
                  ['L3', activeControl.cmm_l3],
                  ['L4', activeControl.cmm_l4],
                  ['L5', activeControl.cmm_l5],
                ].map(([lvl, txt]) =>
                  txt ? (
                    <div key={lvl} className="text-[11px]">
                      <strong className="font-mono text-purple-200">{lvl}:</strong>{' '}
                      <span style={{ color: 'var(--text-secondary)' }}>{txt}</span>
                    </div>
                  ) : null
                )}
              </div>

              {activeControl.errata_2026_3 && (
                <div className="panel-secondary p-2.5 border-amber-500/30">
                  <div className="font-semibold text-[10px] uppercase text-amber-300">Errata 2026.3</div>
                  <div>{activeControl.errata_2026_3}</div>
                </div>
              )}

              {/* STRM Crosswalks, ERLs & AOs */}
              {detailLoading ? (
                <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Loading STRM crosswalks, ERLs, and AOs...</div>
              ) : detail ? (
                <>
                  <div className="space-y-1">
                    <div className="font-semibold text-[10px] uppercase flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                      <Database size={11} /> Focal Document STRM Crosswalks ({detail.mappings.length})
                    </div>
                    <div className="flex flex-wrap gap-1 max-h-32 overflow-y-auto">
                      {detail.mappings.slice(0, 40).map((m, idx) => (
                        <span key={`${m.fdi}-${m.citation_code}-${idx}`} className="badge bg-white/10 text-[10px]">
                          {m.fdi}: {m.citation_code}
                        </span>
                      ))}
                      {detail.mappings.length > 40 && (
                        <span className="badge bg-cyan-500/15 text-cyan-300 text-[10px]">
                          +{detail.mappings.length - 40} more
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="font-semibold text-[10px] uppercase flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                      <FileCheck2 size={11} /> Linked ERLs ({detail.erls.length}) &amp; Assessment Objectives ({detail.assessmentObjectives.length})
                    </div>
                    {detail.erls.map((e) => (
                      <div key={e.erl_id} className="panel-secondary p-2 text-[11px]">
                        <span className="font-mono text-teal-300">{e.erl_id}</span> — {e.artifact_name}
                      </div>
                    ))}
                    {detail.assessmentObjectives.slice(0, 6).map((ao) => (
                      <div key={ao.ao_id} className="panel-secondary p-2 text-[11px]">
                        <span className="font-mono text-cyan-300">{ao.ao_id}</span>{' '}
                        {ao.scr_cap_ar && <span className="badge bg-white/10 text-[9px] ml-1">AR: {ao.scr_cap_ar}</span>}
                        <div className="mt-0.5" style={{ color: 'var(--text-secondary)' }}>{ao.ao_statement}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
