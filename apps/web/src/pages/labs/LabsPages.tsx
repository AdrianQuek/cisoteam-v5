import React, { useEffect, useState, useCallback } from 'react';
import {
  FlaskConical, Sparkles, CheckCircle2, AlertTriangle, ArrowUpRight,
  ShieldCheck, Calculator, FileJson, Download, Upload, ClipboardCheck, Plus,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

// ============================================================================
// LAB 1: SCF POLICY MAPPER (/labs/scf-policy-mapper)
// ============================================================================

const SAMPLE_POLICY = `1. Multi-Factor Authentication: All workforce and privileged accounts accessing corporate cloud infrastructure or sensitive customer data must enforce phishing-resistant multi-factor authentication (FIDO2 or hardware token).
2. Cryptographic Data Protection: All confidential and regulated data must be encrypted in transit using TLS 1.3 and at rest using FIPS 140-3 validated AES-256 encryption with annual key rotation.
3. Vulnerability & Patch Management: Production servers and container images shall be scanned continuously for CVEs, with Critical vulnerabilities remediated within 72 hours and High within 14 days.
4. Incident Response & Breach Notification: The Security Operations Center shall maintain a documented Incident Response Plan tested semi-annually via tabletop exercises and report confirmed personal data breaches within 72 hours.`;

export const ScfPolicyMapperPage: React.FC = () => {
  const { hasPerm } = useAuth();
  const [title, setTitle] = useState('Enterprise Information Security Policy');
  const [content, setContent] = useState(SAMPLE_POLICY);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<{
    runId: string;
    clauseCount: number;
    uniqueControlsMatched: number;
    mappings: Array<{ clauseIndex: number; clauseText: string; scfId: string; controlName: string; domainId: string; confidence: number }>;
    domainHeatmap: Array<{ domainId: string; domainName: string; matchedControls: number; avgConfidence: number }>;
    unmappedGaps: Array<{ clauseIndex: number; clauseText: string; reason: string }>;
  } | null>(null);

  const analyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<NonNullable<typeof result>>('/api/labs/scf-policy-mapper/analyze', {
        method: 'POST',
        body: JSON.stringify({ title, content }),
      });
      setResult(res);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  };

  const promote = async () => {
    if (!result) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ policyId: string; addedToMsr: number; mappedControlCount: number }>('/api/labs/scf-policy-mapper/promote', {
        method: 'POST',
        body: JSON.stringify({ runId: result.runId, title, content }),
      });
      setNotice(`Promoted to Workspace Policy Studio (${res.mappedControlCount} controls mapped, ${res.addedToMsr} newly added to Living MSR).`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Promotion failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5"><FlaskConical size={14} /> SCF Connect Labs · Keyless Engine</div>
        <h1 className="text-2xl font-bold mt-1">SCF Policy Mapper (2026.3)</h1>
        <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
          Segment policy clauses, map directly to SCF 2026.3 controls with BM25 + cosine confidence scores, inspect domain coverage heatmaps, and promote into your workspace in one click.
        </p>
      </div>

      {notice && <div className="panel-secondary px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2"><CheckCircle2 size={14} /> {notice}</div>}

      <form onSubmit={analyze} className="panel p-5 space-y-3 text-xs">
        <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700 font-semibold" placeholder="Policy Document Title" />
        <textarea rows={7} value={content} onChange={(e) => setContent(e.target.value)} className="w-full p-3 rounded bg-slate-950/70 border border-slate-700 font-mono" placeholder="Paste policy clauses (.md / .txt)..." />
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className="btn-primary text-xs flex items-center gap-1.5"><Sparkles size={13} /> {busy ? 'Mapping Clauses...' : 'Map to SCF 2026.3'}</button>
          {result && hasPerm('labs:promote') && (
            <button type="button" onClick={promote} disabled={busy} className="btn-secondary text-xs flex items-center gap-1.5 text-emerald-300">
              <ArrowUpRight size={13} /> One-Click Promote to Workspace
            </button>
          )}
        </div>
      </form>

      {result && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 panel p-4 space-y-3">
            <h2 className="text-sm font-semibold">Domain Coverage Heatmap ({result.uniqueControlsMatched} controls)</h2>
            <div className="space-y-2">
              {result.domainHeatmap.map((d) => (
                <div key={d.domainId} className="panel-secondary p-2.5 text-xs flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-cyan-300 mr-2">{d.domainId}</span>
                    <span>{d.domainName}</span>
                  </div>
                  <span className="badge bg-sky-500/20 text-sky-200">{d.matchedControls} · {Math.round(d.avgConfidence * 100)}%</span>
                </div>
              ))}
            </div>
            {result.unmappedGaps.length > 0 && (
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <div className="text-xs font-semibold text-amber-300">Unmapped Policy Gaps ({result.unmappedGaps.length})</div>
                {result.unmappedGaps.map((g) => (
                  <div key={g.clauseIndex} className="panel-secondary p-2 text-[11px] opacity-80">{g.clauseText}</div>
                ))}
              </div>
            )}
          </div>
          <div className="lg:col-span-8 panel overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-left">
                <tr>
                  <th className="p-3">SCF #</th>
                  <th className="p-3">Control</th>
                  <th className="p-3">Matched Clause</th>
                  <th className="p-3">Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {result.mappings.map((m, idx) => (
                  <tr key={`${m.scfId}-${idx}`}>
                    <td className="p-3 font-mono font-bold text-sky-300 whitespace-nowrap">{m.scfId}</td>
                    <td className="p-3">{m.controlName}</td>
                    <td className="p-3 opacity-80 max-w-md">{m.clauseText}</td>
                    <td className="p-3 font-mono text-emerald-300">{Math.round(m.confidence * 100)}%</td>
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

// ============================================================================
// LAB 2: CMMC POLICY MAPPER (/labs/cmmc-policy-mapper)
// ============================================================================

export const CmmcPolicyMapperPage: React.FC = () => {
  const [title, setTitle] = useState('DoD CUI Access & Media Protection Policy');
  const [level, setLevel] = useState<'L1' | 'L2' | 'both'>('both');
  const [content, setContent] = useState(SAMPLE_POLICY);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    coverageSummary: { l1Matched: number; l1Total: number; l2Matched: number; l2Total: number };
    mappings: Array<{ practiceId: string; level: string; scfId: string; controlName: string; aoIds: string[]; confidence: number }>;
  } | null>(null);

  const analyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<NonNullable<typeof result>>('/api/labs/cmmc-policy-mapper/analyze', {
        method: 'POST',
        body: JSON.stringify({ title, level, content }),
      });
      setResult(res);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5"><FlaskConical size={14} /> SCF Connect Labs</div>
        <h1 className="text-2xl font-bold mt-1">CMMC 2.0 Policy Mapper (L1 &amp; L2)</h1>
        <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
          Map organizational policy text directly to CMMC 2.0 Level 1 (17 practices) and Level 2 (110 NIST SP 800-171 practices) + Assessment Objectives via SCF 2026.3 STRM crosswalks.
        </p>
      </div>

      <form onSubmit={analyze} className="panel p-5 space-y-3 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="md:col-span-9 px-3 py-2 rounded bg-slate-950/70 border border-slate-700 font-semibold" />
          <select value={level} onChange={(e) => setLevel(e.target.value as typeof level)} className="md:col-span-3 px-3 py-2 rounded bg-slate-950/70 border border-slate-700">
            <option value="both">CMMC L1 + L2 (17 + 110)</option>
            <option value="L1">CMMC Level 1 Only (17)</option>
            <option value="L2">CMMC Level 2 Only (110)</option>
          </select>
        </div>
        <textarea rows={6} value={content} onChange={(e) => setContent(e.target.value)} className="w-full p-3 rounded bg-slate-950/70 border border-slate-700 font-mono" />
        <button type="submit" disabled={busy} className="btn-primary text-xs">{busy ? 'Mapping to CMMC...' : 'Map to CMMC 2.0 Practices & AOs'}</button>
      </form>

      {result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="panel p-4"><div className="text-xs opacity-75">CMMC Level 1 Coverage</div><div className="text-2xl font-bold text-teal-300 mt-1">{result.coverageSummary.l1Matched} / {result.coverageSummary.l1Total}</div></div>
            <div className="panel p-4"><div className="text-xs opacity-75">CMMC Level 2 Coverage</div><div className="text-2xl font-bold text-sky-300 mt-1">{result.coverageSummary.l2Matched} / {result.coverageSummary.l2Total}</div></div>
          </div>
          <div className="panel overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-left">
                <tr><th className="p-3">CMMC Practice</th><th className="p-3">Level</th><th className="p-3">SCF #</th><th className="p-3">Assessment Objectives</th><th className="p-3">Confidence</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {result.mappings.map((m, i) => (
                  <tr key={`${m.practiceId}-${i}`}>
                    <td className="p-3 font-mono font-bold text-cyan-300">{m.practiceId}</td>
                    <td className="p-3"><span className="badge bg-slate-800">{m.level}</span></td>
                    <td className="p-3 font-mono">{m.scfId}</td>
                    <td className="p-3 font-mono text-[11px] opacity-80">{m.aoIds.join(', ') || '—'}</td>
                    <td className="p-3 font-mono text-emerald-300">{Math.round(m.confidence * 100)}%</td>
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

// ============================================================================
// LAB 3: CMMC TRIAGE BUDDY (/labs/cmmc-triage)
// ============================================================================

export const CmmcTriagePage: React.FC = () => {
  const [hasDodContracts, setHasDodContracts] = useState(true);
  const [handlesFci, setHandlesFci] = useState(true);
  const [handlesCui, setHandlesCui] = useState(true);
  const [dfarsClauses, setDfarsClauses] = useState<string[]>(['252.204-7012', '252.204-7021']);
  const [usesCloudForCui, setUsesCloudForCui] = useState(true);
  const [fedrampModerateEquivalent, setFedrampModerateEquivalent] = useState(true);
  const [subcontractorFlowdown, setSubcontractorFlowdown] = useState(true);
  const [highValueAssetOrCriticalProgram, setHighValueAssetOrCriticalProgram] = useState(false);

  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    recommendedLevel: string;
    rationale: string[];
    requiredDfars: string[];
    cloudEquivalencyStatus: string;
    workspaceScopeProvisioned: boolean;
    provisionedControls: number;
  } | null>(null);

  const toggleDfars = (c: string) => {
    setDfarsClauses((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  };

  const evaluate = async (provisionWorkspaceScope = false) => {
    setBusy(true);
    try {
      const res = await apiFetch<NonNullable<typeof result>>('/api/labs/cmmc-triage/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          hasDodContracts,
          handlesFci,
          handlesCui,
          dfarsClauses,
          usesCloudForCui,
          fedrampModerateEquivalent,
          subcontractorFlowdown,
          highValueAssetOrCriticalProgram,
          provisionWorkspaceScope,
        }),
      });
      setResult(res);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5"><FlaskConical size={14} /> SCF Connect Labs</div>
        <h1 className="text-2xl font-bold mt-1">CMMC Triage Buddy</h1>
        <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
          Interactive DFARS &amp; CUI decision tree outputting required CMMC Level (None / L1 Self / L2 Self / L2 C3PAO / L3 DIBCAC) with one-click workspace scope provisioning.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 panel p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold">Contract &amp; Information Classification</h2>
          {[
            { label: 'Active or anticipated DoD contracts / subcontracts', v: hasDodContracts, set: setHasDodContracts },
            { label: 'Stores, processes, or transmits Federal Contract Information (FCI)', v: handlesFci, set: setHandlesFci },
            { label: 'Stores, processes, or transmits Controlled Unclassified Information (CUI)', v: handlesCui, set: setHandlesCui },
            { label: 'Uses Cloud Service Provider (CSP) to handle CUI', v: usesCloudForCui, set: setUsesCloudForCui },
            { label: 'CSP holds FedRAMP Moderate or DoD Equivalency', v: fedrampModerateEquivalent, set: setFedrampModerateEquivalent },
            { label: 'Subcontractor flow-down obligations apply', v: subcontractorFlowdown, set: setSubcontractorFlowdown },
            { label: 'Supports High Value Asset (HVA) / Critical Defense Program (NIST 800-172)', v: highValueAssetOrCriticalProgram, set: setHighValueAssetOrCriticalProgram },
          ].map((item) => (
            <label key={item.label} className="flex items-center gap-2.5 panel-secondary p-2.5 cursor-pointer">
              <input type="checkbox" checked={item.v} onChange={(e) => item.set(e.target.checked)} />
              <span>{item.label}</span>
            </label>
          ))}

          <div className="pt-2">
            <div className="font-semibold mb-1.5">DFARS Clauses Present in Solicitations / Contracts</div>
            <div className="flex flex-wrap gap-2">
              {['252.204-7012', '252.204-7019', '252.204-7020', '252.204-7021'].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => toggleDfars(c)}
                  className={dfarsClauses.includes(c) ? 'btn-primary text-xs' : 'btn-secondary text-xs'}
                >
                  DFARS {c}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-3 flex flex-wrap gap-2">
            <button onClick={() => evaluate(false)} disabled={busy} className="btn-primary text-xs">Evaluate CMMC Requirement</button>
            <button onClick={() => evaluate(true)} disabled={busy} className="btn-secondary text-xs text-emerald-300 flex items-center gap-1">
              <ShieldCheck size={13} /> Evaluate &amp; Provision Workspace MSR Scope
            </button>
          </div>
        </div>

        <div className="lg:col-span-6 panel p-5 space-y-4">
          <h2 className="text-sm font-semibold">Triage Determination</h2>
          {result ? (
            <div className="space-y-4 text-xs">
              <div className="panel-secondary p-4 flex items-center justify-between border-cyan-400/40">
                <div>
                  <div className="opacity-70">Recommended CMMC Tier</div>
                  <div className="text-2xl font-bold text-cyan-300 mt-1">{result.recommendedLevel}</div>
                </div>
                <span className="badge bg-sky-500/20 text-sky-200">{result.cloudEquivalencyStatus}</span>
              </div>
              {result.workspaceScopeProvisioned && (
                <div className="panel-secondary p-3 border-emerald-500/40 text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 size={15} /> Provisioned {result.provisionedControls} SCF 2026.3 controls directly into Workspace SCRMS MSR!
                </div>
              )}
              <div className="space-y-1.5">
                <div className="font-semibold">Decision Rationale</div>
                {result.rationale.map((r, idx) => (
                  <div key={idx} className="panel-secondary p-2.5">{r}</div>
                ))}
              </div>
              {result.requiredDfars.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {result.requiredDfars.map((d) => <span key={d} className="badge bg-indigo-500/20 text-indigo-200">{d}</span>)}
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs opacity-70 p-8 text-center">Configure contract parameters on the left and click "Evaluate CMMC Requirement".</div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// LAB 4: CMMC LEVEL 1 ASSESSMENT TOOL (/labs/cmmc-l1)
// ============================================================================

export const CmmcL1Page: React.FC = () => {
  const { activeWorkspaceId } = useAuth();
  const [objectives, setObjectives] = useState<Array<{
    aoId: string; scfId: string; controlName: string; aoStatement: string; cmmcL1Ao: string; status: string;
  }>>([]);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [seniorOfficial, setSeniorOfficial] = useState('Jane Doe, Chief Information Security Officer');
  const [affirmation, setAffirmation] = useState<{ id: string; summary: string; reportMarkdown: string; allMet: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch<{ items: typeof objectives }>('/api/labs/cmmc-l1/objectives');
    const list = res.items || [];
    setObjectives(list);
    const map: Record<string, string> = {};
    list.forEach((i) => { map[i.aoId] = i.status || 'not_tested'; });
    setResponses(map);
  }, []);

  useEffect(() => {
    load();
  }, [load, activeWorkspaceId]);

  const submitAffirmation = async (allMet = false) => {
    setBusy(true);
    try {
      const res = await apiFetch<NonNullable<typeof affirmation>>('/api/labs/cmmc-l1/affirmation', {
        method: 'POST',
        body: JSON.stringify({ seniorOfficial, allMet, responses }),
      });
      setAffirmation(res);
    } finally {
      setBusy(false);
    }
  };

  const downloadReport = () => {
    if (!affirmation) return;
    const blob = new Blob([affirmation.reportMarkdown], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cmmc-l1-affirmation-${affirmation.id}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const metCount = Object.values(responses).filter((v) => v === 'met').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5"><ClipboardCheck size={14} /> SCF Connect Labs · FAR 52.204-21</div>
          <h1 className="text-2xl font-bold mt-1">CMMC Level 1 Self-Assessment Tool ({objectives.length} AOs)</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Covers all 17 NIST SP 800-171 / 15 FAR 52.204-21 Level 1 practices across all 58 SCF Assessment Objectives (Col K) with annual affirmation report export.
          </p>
        </div>
        <div className="panel-secondary px-4 py-2 text-xs">
          Met: <strong className="text-emerald-300">{metCount} / {objectives.length}</strong>
        </div>
      </div>

      <div className="panel p-4 flex flex-wrap items-center gap-3 text-xs">
        <input
          value={seniorOfficial}
          onChange={(e) => setSeniorOfficial(e.target.value)}
          placeholder="Affirming Senior Official Name & Title"
          className="flex-1 min-w-[240px] px-3 py-2 rounded bg-slate-950/70 border border-slate-700"
        />
        <button onClick={() => submitAffirmation(false)} disabled={busy} className="btn-secondary text-xs">Generate Affirmation from Selections</button>
        <button onClick={() => submitAffirmation(true)} disabled={busy} className="btn-primary text-xs">Affirm All 58 Met &amp; Generate Report</button>
      </div>

      {affirmation && (
        <div className="panel p-4 space-y-2 border-emerald-500/40">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-emerald-300">{affirmation.summary}</span>
            <button onClick={downloadReport} className="btn-secondary text-xs flex items-center gap-1"><Download size={12} /> Download .md</button>
          </div>
          <pre className="panel-secondary p-3 text-xs whitespace-pre-wrap">{affirmation.reportMarkdown}</pre>
        </div>
      )}

      <div className="panel overflow-hidden">
        <table className="w-full text-xs">
          <thead className="bg-slate-950/60 text-left">
            <tr><th className="p-3">SCF AO #</th><th className="p-3">CMMC L1 Citation</th><th className="p-3">Objective Statement</th><th className="p-3">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {objectives.map((o) => (
              <tr key={o.aoId}>
                <td className="p-3 font-mono font-semibold text-sky-300 whitespace-nowrap">{o.aoId}</td>
                <td className="p-3 font-mono text-cyan-300 whitespace-nowrap">{o.cmmcL1Ao}</td>
                <td className="p-3">{o.aoStatement}</td>
                <td className="p-3">
                  <select
                    value={responses[o.aoId] || 'not_tested'}
                    onChange={(e) => setResponses((prev) => ({ ...prev, [o.aoId]: e.target.value }))}
                    className="px-2 py-1 rounded bg-slate-950/70 border border-slate-700"
                  >
                    <option value="not_tested">Not Tested</option>
                    <option value="met">Met</option>
                    <option value="not_met">Not Met</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ============================================================================
// LAB 5: AUDITGREMLIN — DoD SPRS (-203..+110), SSP & 180-DAY POA&M (/labs/audit-gremlin)
// ============================================================================

export const AuditGremlinPage: React.FC = () => {
  const { activeWorkspaceId } = useAuth();
  const [sprs, setSprs] = useState<{
    sprsScore: number; maxScore: number; minScore: number; totalDeduction: number;
    metCount: number; partialCount: number; unmetCount: number;
    breakdown: Array<{ practiceId: string; cmmcId: string; family: string; weight: number; status: string; deduction: number }>;
  } | null>(null);
  const [overrides, setOverrides] = useState<Record<string, 'met' | 'partial' | 'not_met'>>({});
  const [systemName, setSystemName] = useState('SPECTRA Defense CUI Enclave');
  const [sspOut, setSspOut] = useState<{ id: string; sections: Array<{ section: string; content: string }> } | null>(null);
  const [poams, setPoams] = useState<Array<{ id: string; practiceId: string; weakness: string; remediationPlan: string; dueDate: string; status: string }>>([]);
  const [poamPractice, setPoamPractice] = useState('3.5.3');
  const [poamWeakness, setPoamWeakness] = useState('');
  const [poamPlan, setPoamPlan] = useState('');

  const recalc = useCallback(async (mode?: 'all_met' | 'all_unmet' | 'workspace_current', nextOverrides?: Record<string, 'met' | 'partial' | 'not_met'>) => {
    const res = await apiFetch<NonNullable<typeof sprs>>('/api/labs/audit-gremlin/sprs', {
      method: 'POST',
      body: JSON.stringify({ mode: mode || 'workspace_current', practiceStatuses: nextOverrides ?? overrides }),
    });
    setSprs(res);
  }, [overrides]);

  const loadPoams = useCallback(async () => {
    const res = await apiFetch<{ items: typeof poams }>('/api/labs/audit-gremlin/poam');
    setPoams(res.items || []);
  }, []);

  useEffect(() => {
    recalc('workspace_current', {});
    loadPoams();
  }, [activeWorkspaceId]);

  const setPractice = (practiceId: string, status: 'met' | 'partial' | 'not_met') => {
    const next = { ...overrides, [practiceId]: status };
    setOverrides(next);
    recalc('workspace_current', next);
  };

  const generateSsp = async () => {
    const res = await apiFetch<NonNullable<typeof sspOut>>('/api/labs/audit-gremlin/ssp', {
      method: 'POST',
      body: JSON.stringify({ systemName, cmmcLevel: 'L2 C3PAO' }),
    });
    setSspOut(res);
  };

  const addPoam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poamWeakness.trim() || !poamPlan.trim()) return;
    await apiFetch('/api/labs/audit-gremlin/poam', {
      method: 'POST',
      body: JSON.stringify({ practiceId: poamPractice, weakness: poamWeakness.trim(), remediationPlan: poamPlan.trim() }),
    });
    setPoamWeakness('');
    setPoamPlan('');
    loadPoams();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5"><Calculator size={14} /> SCF Connect Labs · NIST SP 800-171 Rev 2</div>
          <h1 className="text-2xl font-bold mt-1">AuditGremlin — DoD SPRS Score, SSP &amp; 180-Day POA&amp;M</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Exact DoD Assessment Methodology point weights (-203 to +110 across 110 practices), automated System Security Plan (SSP) generator, and 180-day POA&amp;M closeout tracker.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => recalc('workspace_current')} className="btn-secondary text-xs">Workspace Live</button>
          <button onClick={() => recalc('all_met')} className="btn-secondary text-xs text-emerald-300">All Met (+110)</button>
          <button onClick={() => recalc('all_unmet')} className="btn-secondary text-xs text-red-300">All Unmet (-203)</button>
        </div>
      </div>

      {sprs && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="panel p-4 border-cyan-400/40">
            <div className="text-[11px] opacity-75">Live DoD SPRS Score</div>
            <div className={`text-3xl font-bold mt-1 ${sprs.sprsScore >= 80 ? 'text-emerald-300' : sprs.sprsScore >= 0 ? 'text-amber-300' : 'text-red-400'}`}>
              {sprs.sprsScore}
            </div>
            <div className="text-[10px] opacity-65">Range: -203 to +110</div>
          </div>
          <div className="panel p-4"><div className="text-[11px] opacity-75">Total Deductions</div><div className="text-2xl font-bold text-red-300 mt-1">-{sprs.totalDeduction}</div></div>
          <div className="panel p-4"><div className="text-[11px] opacity-75">Met Practices</div><div className="text-2xl font-bold text-emerald-300 mt-1">{sprs.metCount} / 110</div></div>
          <div className="panel p-4"><div className="text-[11px] opacity-75">Partial</div><div className="text-2xl font-bold text-amber-300 mt-1">{sprs.partialCount}</div></div>
          <div className="panel p-4"><div className="text-[11px] opacity-75">Unmet</div><div className="text-2xl font-bold mt-1">{sprs.unmetCount}</div></div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 panel overflow-hidden">
          <div className="p-3 border-b border-slate-800 text-xs font-semibold">110 NIST SP 800-171 Practices &amp; Exact DoD Weights</div>
          <div className="max-h-[480px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-950/60 text-left sticky top-0">
                <tr><th className="p-2.5">Practice</th><th className="p-2.5">Weight</th><th className="p-2.5">Status</th><th className="p-2.5">Deduction</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {(sprs?.breakdown || []).map((p) => (
                  <tr key={p.practiceId}>
                    <td className="p-2.5 font-mono text-sky-300">{p.cmmcId}</td>
                    <td className="p-2.5"><span className={`badge ${p.weight === 5 ? 'bg-red-500/20 text-red-200' : p.weight === 3 ? 'bg-amber-500/20 text-amber-200' : 'bg-slate-800'}`}>-{p.weight} pts</span></td>
                    <td className="p-2.5">
                      <select value={p.status} onChange={(e) => setPractice(p.practiceId, e.target.value as 'met' | 'partial' | 'not_met')} className="px-2 py-1 rounded bg-slate-950/70 border border-slate-700">
                        <option value="met">Met</option>
                        <option value="partial">Partial</option>
                        <option value="not_met">Not Met</option>
                      </select>
                    </td>
                    <td className="p-2.5 font-mono">{p.deduction > 0 ? `-${p.deduction}` : '0'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="panel p-4 space-y-3 text-xs">
            <h2 className="text-sm font-semibold">System Security Plan (SSP) Builder</h2>
            <div className="flex gap-2">
              <input value={systemName} onChange={(e) => setSystemName(e.target.value)} className="flex-1 px-3 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
              <button onClick={generateSsp} className="btn-primary text-xs">Build SSP</button>
            </div>
            {sspOut && (
              <div className="space-y-2 pt-1">
                {sspOut.sections.map((s) => (
                  <div key={s.section} className="panel-secondary p-2.5">
                    <div className="font-semibold text-cyan-300">{s.section}</div>
                    <div className="opacity-85 mt-0.5">{s.content}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="panel p-4 space-y-3 text-xs">
            <h2 className="text-sm font-semibold">180-Day POA&amp;M Closeout Tracker ({poams.length})</h2>
            <form onSubmit={addPoam} className="space-y-2">
              <div className="flex gap-2">
                <input value={poamPractice} onChange={(e) => setPoamPractice(e.target.value)} placeholder="3.5.3" className="w-24 px-2 py-1.5 rounded bg-slate-950/70 border border-slate-700" />
                <input value={poamWeakness} onChange={(e) => setPoamWeakness(e.target.value)} placeholder="Identified weakness..." className="flex-1 px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700" required />
              </div>
              <div className="flex gap-2">
                <input value={poamPlan} onChange={(e) => setPoamPlan(e.target.value)} placeholder="Remediation plan..." className="flex-1 px-2.5 py-1.5 rounded bg-slate-950/70 border border-slate-700" required />
                <button type="submit" className="btn-primary text-xs flex items-center gap-1"><Plus size={12} /> Add POA&amp;M</button>
              </div>
            </form>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {poams.map((p) => (
                <div key={p.id} className="panel-secondary p-2.5 space-y-0.5">
                  <div className="flex justify-between">
                    <span className="font-mono font-semibold text-amber-300">{p.practiceId}</span>
                    <span className="text-[10px] opacity-75">Due {new Date(p.dueDate).toLocaleDateString()} (180d)</span>
                  </div>
                  <div>{p.weakness}</div>
                  <div className="opacity-70">{p.remediationPlan}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// LAB 6: NIST OSCAL 1.1.2 BIDIRECTIONAL HUB (/labs/oscal)
// ============================================================================

const OSCAL_TYPES = [
  { id: 'catalog', label: 'Catalog (SCF 2026.3)' },
  { id: 'profile', label: 'Profile (Workspace MSR)' },
  { id: 'component-definition', label: 'Component Definition' },
  { id: 'system-security-plan', label: 'System Security Plan (SSP)' },
  { id: 'assessment-plan', label: 'Assessment Plan (AP)' },
  { id: 'assessment-results', label: 'Assessment Results (AR)' },
  { id: 'plan-of-action-and-milestones', label: 'POA&M' },
] as const;

export const OscalHubPage: React.FC = () => {
  const { activeWorkspaceId } = useAuth();
  const [docType, setDocType] = useState<string>('profile');
  const [jsonText, setJsonText] = useState('');
  const [docs, setDocs] = useState<Array<{ id: string; docType: string; title: string; oscalVersion: string; createdAt: string }>>([]);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDocs = useCallback(async () => {
    const res = await apiFetch<{ items: typeof docs }>('/api/labs/oscal/documents').catch(() => ({ items: [] }));
    setDocs(res.items || []);
  }, []);

  useEffect(() => {
    loadDocs();
  }, [loadDocs, activeWorkspaceId]);

  const exportOscal = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<Record<string, unknown>>(`/api/labs/oscal/export?type=${encodeURIComponent(docType)}&limit=60`);
      setJsonText(JSON.stringify(res, null, 2));
      setNotice({ tone: 'ok', text: `Exported schema-valid NIST OSCAL 1.1.2 "${docType}" document.` });
      loadDocs();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Export failed' });
    } finally {
      setBusy(false);
    }
  };

  const importOscal = async () => {
    if (!jsonText.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const parsed = JSON.parse(jsonText);
      const res = await apiFetch<{ docType: string; id: string }>('/api/labs/oscal/import', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      setNotice({ tone: 'ok', text: `Validated & imported NIST OSCAL 1.1.2 "${res.docType}" (ID: ${res.id}).` });
      loadDocs();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'OSCAL import validation failed' });
    } finally {
      setBusy(false);
    }
  };

  const downloadJson = () => {
    if (!jsonText.trim()) return;
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oscal-1.1.2-${docType}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5"><FileJson size={14} /> SCF Connect Labs · NIST OSCAL 1.1.2</div>
        <h1 className="text-2xl font-bold mt-1">NIST OSCAL 1.1.2 Bidirectional Hub</h1>
        <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
          Export and validate/import schema-compliant NIST OSCAL 1.1.2 JSON across all 7 models: Catalog, Profile, Component Definition, SSP, Assessment Plan, Assessment Results, and POA&amp;M.
        </p>
      </div>

      {notice && (
        <div className="panel-secondary px-4 py-2.5 text-xs flex items-center gap-2">
          {notice.tone === 'ok' ? <CheckCircle2 size={14} className="text-emerald-400" /> : <AlertTriangle size={14} className="text-red-400" />}
          {notice.text}
        </div>
      )}

      <div className="panel p-4 flex flex-wrap items-center gap-2 text-xs">
        {OSCAL_TYPES.map((t) => (
          <button key={t.id} onClick={() => setDocType(t.id)} className={docType === t.id ? 'btn-primary text-xs' : 'btn-secondary text-xs'}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 panel p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">OSCAL 1.1.2 JSON Workbench</span>
            <div className="flex gap-2">
              <button onClick={exportOscal} disabled={busy} className="btn-primary text-xs flex items-center gap-1"><Download size={12} /> Generate Export</button>
              <button onClick={importOscal} disabled={busy || !jsonText.trim()} className="btn-secondary text-xs flex items-center gap-1"><Upload size={12} /> Validate &amp; Import</button>
              <button onClick={downloadJson} disabled={!jsonText.trim()} className="btn-secondary text-xs">Save .json</button>
            </div>
          </div>
          <textarea
            rows={18}
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder='Click "Generate Export" or paste any NIST OSCAL 1.1.2 JSON document here to validate and import...'
            className="w-full p-3 rounded bg-slate-950/80 border border-slate-700 font-mono text-[11px]"
          />
        </div>

        <div className="lg:col-span-4 panel p-4 space-y-3 text-xs">
          <h2 className="text-sm font-semibold">Workspace OSCAL Artifacts ({docs.length})</h2>
          <div className="space-y-2 max-h-[420px] overflow-y-auto">
            {docs.map((d) => (
              <div key={d.id} className="panel-secondary p-3 space-y-1">
                <div className="flex justify-between">
                  <span className="badge bg-cyan-500/20 text-cyan-200">{d.docType}</span>
                  <span className="opacity-65">v{d.oscalVersion}</span>
                </div>
                <div className="font-semibold">{d.title}</div>
                <div className="text-[10px] opacity-65">{new Date(d.createdAt).toLocaleString()}</div>
              </div>
            ))}
            {docs.length === 0 && <div className="opacity-65 p-4 text-center">No OSCAL documents saved yet.</div>}
          </div>
        </div>
      </div>
    </div>
  );
};
