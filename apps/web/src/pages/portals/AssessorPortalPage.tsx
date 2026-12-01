import React, { useEffect, useState, useCallback } from 'react';
import {
  Award, ClipboardList, MessageSquare, CalendarClock, ShieldAlert,
  CheckCircle2, Lock, FileCheck2,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface AoQueueItem {
  id: string;
  scfId: string;
  aoId: string;
  aoStatement: string;
  eitMethod: 'Examine' | 'Interview' | 'Test';
  rigor: string;
  status: 'pending' | 'met' | 'not_met' | 'needs_clarification';
  assessorNotes?: string;
}

interface ClarificationItem {
  id: string;
  aoId: string;
  question: string;
  response?: string;
  status: 'open' | 'resolved';
  createdAt: string;
}

interface BackBriefItem {
  id: string;
  cadence: 'daily' | 'weekly';
  summary: string;
  author: string;
  createdAt: string;
}

interface CertRecord {
  id: string;
  track: string;
  issuedAt: string;
  expiresAt: string;
  status: string;
  qcReviewer: string;
}

function formatMutationError(err: unknown, endpoint: string): string {
  const status = (err as Error & { status?: number })?.status;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 404 || status === 501) {
    return `3PAO API endpoint not yet mounted (HTTP ${status}) for ${endpoint}. No changes were saved.`;
  }
  if (status === 403) {
    return `Access denied / Separation of Duties enforced (HTTP 403): ${msg}`;
  }
  return status ? `Request failed (HTTP ${status}): ${msg}` : `Request failed: ${msg}`;
}

export const AssessorPortalPage: React.FC = () => {
  const { user, activeWorkspace } = useAuth();

  const [assessmentId, setAssessmentId] = useState<string>('cap_3paac_active');
  const [aoQueue, setAoQueue] = useState<AoQueueItem[]>([]);
  const [eitFilter, setEitFilter] = useState<'ALL' | 'Examine' | 'Interview' | 'Test'>('ALL');
  const [clarifications, setClarifications] = useState<ClarificationItem[]>([]);
  const [backBriefs, setBackBriefs] = useState<BackBriefItem[]>([]);
  const [certificates, setCertificates] = useState<CertRecord[]>([]);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [apiConnected, setApiConnected] = useState(false);

  // Clarification form
  const [clarAoId, setClarAoId] = useState('GOV-01.A1');
  const [clarQuestion, setClarQuestion] = useState('');

  // Back-brief form
  const [briefCadence, setBriefCadence] = useState<'daily' | 'weekly'>('daily');
  const [briefSummary, setBriefSummary] = useState('');

  // QC Gate state
  const [qcNotes, setQcNotes] = useState('');
  const [certTrack, setCertTrack] = useState('SCF CORE Fundamentals (104 controls)');
  const [qcApproved, setQcApproved] = useState(false);

  // Enforced Separation of Duties (SoD) role checks
  const isQcReviewer = user?.role === '3pao_qc_reviewer';
  const isAdminPreview = user?.role === 'administrator';
  const isAssessorBlockedFromQc = user?.role === '3pao_assessor' || user?.role === '3pao_lead_assessor';
  const canExecuteQc = isQcReviewer || isAdminPreview;

  const loadPortal = useCallback(async () => {
    try {
      const res = await apiFetch<{
        assessmentId?: string;
        aoQueue?: AoQueueItem[];
        clarifications?: ClarificationItem[];
        backBriefs?: BackBriefItem[];
        certificates?: CertRecord[];
        qcApproved?: boolean;
      }>('/api/assessor-portal/dashboard');
      setApiConnected(true);
      if (res.assessmentId) setAssessmentId(res.assessmentId);
      if (Array.isArray(res.aoQueue)) setAoQueue(res.aoQueue);
      if (Array.isArray(res.clarifications)) setClarifications(res.clarifications);
      if (Array.isArray(res.backBriefs)) setBackBriefs(res.backBriefs);
      if (Array.isArray(res.certificates)) setCertificates(res.certificates);
      if (typeof res.qcApproved === 'boolean') setQcApproved(res.qcApproved);
    } catch {
      setApiConnected(false);
      setAoQueue([]);
    }
  }, []);

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  const handleEvaluateAo = async (item: AoQueueItem, nextStatus: AoQueueItem['status']) => {
    setNotice(null);
    try {
      await apiFetch(`/api/assessor-portal/aos/${item.id}/evaluate`, {
        method: 'POST',
        body: JSON.stringify({
          assessmentId,
          aoId: item.aoId,
          status: nextStatus,
          assessorNotes: item.assessorNotes || '',
        }),
      });
      setNotice({
        kind: 'success',
        text: `Recorded ${item.eitMethod} determination "${nextStatus.toUpperCase()}" for ${item.aoId}.`,
      });
      loadPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/assessor-portal/aos/:id/evaluate'),
      });
    }
  };

  const handleCreateClarification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clarQuestion.trim()) return;
    setNotice(null);
    try {
      await apiFetch('/api/assessor-portal/clarifications', {
        method: 'POST',
        body: JSON.stringify({ assessmentId, aoId: clarAoId, question: clarQuestion.trim() }),
      });
      setClarQuestion('');
      setNotice({ kind: 'success', text: `Issued Clarification Request for ${clarAoId}.` });
      loadPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/assessor-portal/clarifications'),
      });
    }
  };

  const handleResolveClarification = async (id: string) => {
    setNotice(null);
    try {
      await apiFetch(`/api/assessor-portal/clarifications/${id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ response: 'Clarification verified by 3PAO assessor.' }),
      });
      setNotice({ kind: 'success', text: `Resolved Clarification Request ${id}.` });
      loadPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/assessor-portal/clarifications/:id/resolve'),
      });
    }
  };

  const handleAddBackBrief = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!briefSummary.trim()) return;
    setNotice(null);
    try {
      await apiFetch('/api/assessor-portal/back-briefs', {
        method: 'POST',
        body: JSON.stringify({ assessmentId, cadence: briefCadence, summary: briefSummary.trim() }),
      });
      setBriefSummary('');
      setNotice({ kind: 'success', text: `Logged ${briefCadence} back-brief.` });
      loadPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/assessor-portal/back-briefs'),
      });
    }
  };

  const handleQcApprove = async () => {
    if (!canExecuteQc) return;
    setNotice(null);
    try {
      await apiFetch(`/api/scf-cap/assessments/${assessmentId}/qc-approve`, {
        method: 'POST',
        body: JSON.stringify({ qcNotes: qcNotes.trim() || 'Independent workpaper review passed.' }),
      });
      setQcApproved(true);
      setNotice({
        kind: 'success',
        text: 'Independent 3PAO Quality Control (QC) Gate APPROVED. Ready to issue 3-Year SCF Certified™ Designation.',
      });
      loadPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/scf-cap/assessments/:id/qc-approve'),
      });
    }
  };

  const handleIssueCertificate = async () => {
    if (!canExecuteQc || !qcApproved) return;
    setNotice(null);
    try {
      await apiFetch('/api/scf-cap/certificates/issue', {
        method: 'POST',
        body: JSON.stringify({ assessmentId, track: certTrack }),
      });
      setNotice({
        kind: 'success',
        text: `Issued verifiable 3-Year SCF Certified™ Conformity Designation (${certTrack}).`,
      });
      loadPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/scf-cap/certificates/issue'),
      });
    }
  };

  const filteredQueue = eitFilter === 'ALL' ? aoQueue : aoQueue.filter((a) => a.eitMethod === eitFilter);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold m-0 flex items-center gap-2">
            <Award size={20} style={{ color: 'var(--accent-grc)' }} /> 3PAO / SCF-CAP Assessor Portal (Phase 2 — 3PAAC)
          </h1>
          <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
            Cyber AB–accredited Phase 2 Conformity Assessment ({activeWorkspace?.name || '3PAO Assessment Instance'}) · EIT Execution, Clarifications, Back-Briefs &amp; Enforced SoD QC Gate
          </p>
        </div>
        <div className="badge text-[11px] bg-purple-500/15 text-purple-200 border-purple-500/40">
          Role: {user?.role} · {apiConnected ? 'Live SCF-CAP API' : 'Standby Mode'}
        </div>
      </div>

      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          aria-live={notice.kind === 'error' ? 'assertive' : 'polite'}
          className={
            notice.kind === 'error'
              ? 'panel p-3 text-xs border-red-500/40 bg-red-500/10 text-red-200'
              : 'panel p-3 text-xs border-cyan-500/40 text-cyan-200'
          }
        >
          {notice.text}
        </div>
      )}

      {/* Phase 2 3PAAC AO Examine / Interview / Test (EIT) Execution Queue */}
      <div className="panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <ClipboardList size={15} style={{ color: 'var(--accent-cyan)' }} /> Phase 2 3PAAC — AO Examine / Interview / Test (EIT) Queue
          </h2>
          <div className="flex gap-1.5 text-[11px]">
            {(['ALL', 'Examine', 'Interview', 'Test'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setEitFilter(m)}
                className={eitFilter === m ? 'btn-primary text-[11px]' : 'btn-secondary text-[11px]'}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2.5">
          {filteredQueue.length === 0 ? (
            <div className="panel-secondary p-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {apiConnected
                ? 'No Assessment Objectives assigned yet or matching the current EIT filter.'
                : 'Awaiting 3PAO Assessor Portal API (Milestone M3 — /api/assessor-portal/dashboard). No Phase 2 AO queue loaded.'}
            </div>
          ) : (
            filteredQueue.map((item) => (
              <div key={item.id} className="panel-secondary p-3.5 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-cyan-300">{item.aoId}</span>
                    <span className="badge bg-white/10 text-[10px]">{item.scfId}</span>
                    <span className="badge bg-blue-500/20 text-blue-200 text-[10px]">{item.eitMethod}</span>
                    <span className="badge bg-white/10 text-[10px]">Rigor {item.rigor}</span>
                  </div>
                  <span
                    className="badge uppercase text-[10px]"
                    style={{
                      borderColor:
                        item.status === 'met' ? '#22C55E' : item.status === 'not_met' ? '#EF4444' : '#F59E0B',
                    }}
                  >
                    {item.status.replace('_', ' ')}
                  </span>
                </div>
                <p className="m-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>{item.aoStatement}</p>
                <div className="flex flex-wrap gap-2 items-center">
                  <input
                    value={item.assessorNotes || ''}
                    onChange={(e) =>
                      setAoQueue((prev) =>
                        prev.map((a) => (a.id === item.id ? { ...a, assessorNotes: e.target.value } : a))
                      )
                    }
                    placeholder="Workpaper observation / evidence reference..."
                    className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded bg-black/30 border text-white text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button type="button" onClick={() => handleEvaluateAo(item, 'met')} className="btn-primary text-[11px]">
                    Mark Met
                  </button>
                  <button type="button" onClick={() => handleEvaluateAo(item, 'needs_clarification')} className="btn-secondary text-[11px]">
                    Clarify
                  </button>
                  <button type="button" onClick={() => handleEvaluateAo(item, 'not_met')} className="btn-secondary text-[11px] text-red-300 border-red-500/40">
                    Not Met
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Clarification Requests & Daily/Weekly Back-Briefs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-3 text-xs">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <MessageSquare size={15} style={{ color: 'var(--status-warn)' }} /> Clarification Requests ({clarifications.length})
          </h2>
          <form onSubmit={handleCreateClarification} className="flex flex-col sm:flex-row gap-2">
            <input
              value={clarAoId}
              onChange={(e) => setClarAoId(e.target.value)}
              placeholder="AO #"
              className="w-28 px-2.5 py-1.5 rounded bg-black/30 border text-white font-mono text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <input
              value={clarQuestion}
              onChange={(e) => setClarQuestion(e.target.value)}
              placeholder="Issue clarification question to OSA..."
              className="flex-1 px-2.5 py-1.5 rounded bg-black/30 border text-white text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <button type="submit" className="btn-primary text-xs">Issue</button>
          </form>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {clarifications.map((c) => (
              <div key={c.id} className="panel-secondary p-2.5 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">
                    <span className="font-mono text-amber-300 mr-1.5">{c.aoId}</span>
                    {c.question}
                  </div>
                  {c.response && <div className="text-[11px] text-teal-300 mt-0.5">{c.response}</div>}
                </div>
                {c.status === 'open' ? (
                  <button type="button" onClick={() => handleResolveClarification(c.id)} className="btn-secondary text-[10px]">
                    Resolve
                  </button>
                ) : (
                  <span className="badge text-[10px] bg-teal-500/20 text-teal-200">Resolved</span>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="panel p-4 space-y-3 text-xs">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <CalendarClock size={15} style={{ color: 'var(--accent-blue)' }} /> Daily / Weekly Back-Briefs Log ({backBriefs.length})
          </h2>
          <form onSubmit={handleAddBackBrief} className="flex flex-col sm:flex-row gap-2">
            <select
              value={briefCadence}
              onChange={(e) => setBriefCadence(e.target.value as 'daily' | 'weekly')}
              className="w-28 px-2 py-1.5 rounded bg-black/30 border text-white text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
            <input
              value={briefSummary}
              onChange={(e) => setBriefSummary(e.target.value)}
              placeholder="Log OSA back-brief summary, blockers, or evidence gaps..."
              className="flex-1 px-2.5 py-1.5 rounded bg-black/30 border text-white text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <button type="submit" className="btn-primary text-xs">Log Brief</button>
          </form>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {backBriefs.map((b) => (
              <div key={b.id} className="panel-secondary p-2.5">
                <div className="flex justify-between text-[11px]">
                  <span className="uppercase font-semibold text-cyan-300">{b.cadence} Back-Brief · {b.author}</span>
                  <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>{b.createdAt.slice(0, 16)}Z</span>
                </div>
                <div className="mt-1">{b.summary}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Enforced Separation of Duties (SoD) QC Gate Panel */}
      <div className="panel p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <FileCheck2 size={16} style={{ color: 'var(--status-success)' }} /> Independent 3PAO Quality Control (QC) Gate &amp; SCF Certified™ Issuance
          </h2>
          <span className="badge text-[10px] bg-white/10 uppercase">Enforced Separation of Duties (SoD)</span>
        </div>

        {isAssessorBlockedFromQc && (
          <div
            role="alert"
            className="panel-secondary p-3.5 border border-red-500/50 bg-red-500/10 text-red-200 flex items-start gap-2.5"
          >
            <ShieldAlert size={18} className="shrink-0 mt-0.5 text-red-400" />
            <div className="space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <Lock size={13} /> Separation of Duties (SoD) Lock Active — QC Sign-Off Blocked
              </div>
              <p className="m-0 text-[11px]">
                Your account role (<code>{user?.role}</code>) performed Phase 2 AO Examine/Interview/Test execution and is strictly prohibited by SCF-CAP rules from performing independent Quality Control (QC) sign-off or issuing a Conformity Designation. Sign in as an independent <code>3pao_qc_reviewer</code> (e.g., <code>qc@cyber3pao.local</code>) to approve QC.
              </p>
            </div>
          </div>
        )}

        {isAdminPreview && !isQcReviewer && (
          <div className="panel-secondary p-2.5 text-[11px] text-amber-200 border border-amber-500/40">
            Administrator Preview Mode: In production 3PAO engagements, only an independent <code>3pao_qc_reviewer</code> may execute QC approval.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] mb-1" style={{ color: 'var(--text-secondary)' }}>QC Workpaper Review Notes</label>
            <textarea
              rows={2}
              disabled={!canExecuteQc}
              value={qcNotes}
              onChange={(e) => setQcNotes(e.target.value)}
              placeholder="Verify 100% MSR AO EIT sampling, evidence SHA-256 integrity, and closed clarifications..."
              className="w-full px-2.5 py-1.5 rounded bg-black/30 border text-white text-xs disabled:opacity-50"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div>
            <label className="block text-[11px] mb-1" style={{ color: 'var(--text-secondary)' }}>3-Year SCF Certified™ Conformity Track</label>
            <select
              disabled={!canExecuteQc}
              value={certTrack}
              onChange={(e) => setCertTrack(e.target.value)}
              className="w-full px-2.5 py-2 rounded bg-black/30 border text-white text-xs disabled:opacity-50"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <option value="SCF CORE Fundamentals (104 controls)">SCF CORE Fundamentals (104 controls — SCF 2026.3 authoritative)</option>
              <option value="NIST CSF 2.0">NIST CSF 2.0</option>
              <option value="HIPAA Security Rule">HIPAA Security Rule</option>
              <option value="Multi-Certification Bundle (SOC 2 + ISO 27001 + NIST CSF 2.0)">Multi-Certification Bundle</option>
            </select>
            <div className="text-[10px] mt-1.5" style={{ color: 'var(--text-secondary)' }}>
              3-Year Validity Window · Mandatory Annual 1PD Check-in · 180-Day Deficiency Remediation Clock
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!canExecuteQc}
            onClick={handleQcApprove}
            className="btn-primary text-xs disabled:opacity-40"
          >
            {qcApproved ? 'QC Gate Approved ✓' : 'Approve Independent QC Gate'}
          </button>
          <button
            type="button"
            disabled={!canExecuteQc || !qcApproved}
            onClick={handleIssueCertificate}
            className="btn-secondary text-xs disabled:opacity-40 flex items-center gap-1.5"
          >
            <Award size={13} /> Issue 3-Year SCF Certified™ Designation
          </button>
        </div>

        {certificates.length > 0 && (
          <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            {certificates.map((cert) => (
              <div key={cert.id} className="panel-secondary p-3 flex flex-wrap justify-between items-center gap-2 border border-teal-500/40">
                <div>
                  <div className="font-semibold text-teal-300 flex items-center gap-1.5">
                    <CheckCircle2 size={14} /> SCF Certified™ — {cert.track}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    Certificate ID: <code>{cert.id}</code> · Independent QC: {cert.qcReviewer}
                  </div>
                </div>
                <div className="text-right font-mono text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  Issued: {cert.issuedAt.slice(0, 10)}<br />
                  Valid Until: {cert.expiresAt.slice(0, 10)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
