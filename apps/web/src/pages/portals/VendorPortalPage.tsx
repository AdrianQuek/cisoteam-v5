import React, { useEffect, useState, useCallback } from 'react';
import {
  Building2, ClipboardCheck, Upload, MessageSquareWarning, FileCheck2,
  ShieldCheck, Lock, CheckCircle2,
} from 'lucide-react';
import { apiFetch, getStoredToken, getActiveWorkspaceId } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface VendorAssessment {
  id: string;
  title: string;
  templateName: string;
  controlCount: number;
  status: string;
  dueDate: string;
  completedCount: number;
  attestedAt?: string | null;
}

interface VendorQuestion {
  id: string;
  scfId: string;
  controlName: string;
  question: string;
  status: 'implemented' | 'partially_implemented' | 'planned' | 'not_applicable' | 'pending';
  responseText: string;
  compensatingNotes?: string;
}

interface VendorFinding {
  id: string;
  scfId: string;
  severity: string;
  title: string;
  status: string;
  dueDate: string;
  vendorResponse?: string;
}

interface UploadedEvidence {
  id: string;
  filename: string;
  erlRef: string;
  sha256: string;
  uploadedAt: string;
}

function formatMutationError(err: unknown, endpoint: string): string {
  const status = (err as Error & { status?: number })?.status;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 404 || status === 501) {
    return `Vendor Portal API endpoint not yet mounted (HTTP ${status}) for ${endpoint}. No changes were saved.`;
  }
  return status ? `Request failed (HTTP ${status}): ${msg}` : `Request failed: ${msg}`;
}

async function computeSha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Isolated External Subcontractor / Vendor Portal.
 * RBAC CONTRACT: Strictly calls ONLY `/api/vendor-portal/*`.
 * NEVER calls `/api/grc/scf/*` or internal OSA endpoints (which return 403 for `vendor_user`).
 */
export const VendorPortalPage: React.FC = () => {
  const { user, activeWorkspace } = useAuth();

  const [assessments, setAssessments] = useState<VendorAssessment[]>([]);
  const [selectedAssessmentId, setSelectedAssessmentId] = useState<string>('');
  const [questions, setQuestions] = useState<VendorQuestion[]>([]);
  const [findings, setFindings] = useState<VendorFinding[]>([]);
  const [evidenceList, setEvidenceList] = useState<UploadedEvidence[]>([]);
  const [apiConnected, setApiConnected] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Evidence upload state
  const [erlRef, setErlRef] = useState('E-GOV-01');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [computedHash, setComputedHash] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Finding reply drafts
  const [findingDrafts, setFindingDrafts] = useState<Record<string, string>>({});

  // Attestation state
  const [signerName, setSignerName] = useState(user?.displayName || '');
  const [signerTitle, setSignerTitle] = useState('VP of Security & Compliance');
  const [attestConfirmed, setAttestConfirmed] = useState(false);
  const [attesting, setAttesting] = useState(false);

  const loadVendorPortal = useCallback(async () => {
    try {
      const data = await apiFetch<{
        assessments?: VendorAssessment[];
        questions?: VendorQuestion[];
        findings?: VendorFinding[];
        evidence?: UploadedEvidence[];
      }>('/api/vendor-portal/dashboard');
      setApiConnected(true);
      if (Array.isArray(data.assessments)) {
        setAssessments(data.assessments);
        setSelectedAssessmentId(data.assessments[0]?.id ?? '');
      }
      if (Array.isArray(data.questions)) {
        setQuestions(data.questions);
      }
      if (Array.isArray(data.findings)) {
        setFindings(data.findings);
      }
      if (Array.isArray(data.evidence)) {
        setEvidenceList(data.evidence);
      }
    } catch {
      setApiConnected(false);
      setAssessments([]);
      setSelectedAssessmentId('');
      setQuestions([]);
    }
  }, []);

  useEffect(() => {
    loadVendorPortal();
  }, [loadVendorPortal]);

  const handleSaveResponse = async (q: VendorQuestion) => {
    if (!selectedAssessmentId) return;
    setNotice(null);
    try {
      await apiFetch(`/api/vendor-portal/assessments/${selectedAssessmentId}/responses`, {
        method: 'POST',
        body: JSON.stringify({
          questionId: q.id,
          scfId: q.scfId,
          status: q.status,
          responseText: q.responseText,
          compensatingNotes: q.compensatingNotes || '',
        }),
      });
      setNotice({ kind: 'success', text: `Saved response for ${q.scfId} (${q.status}).` });
      loadVendorPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/vendor-portal/assessments/:id/responses'),
      });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
    setComputedHash(null);
    if (file) {
      try {
        const hash = await computeSha256Hex(file);
        setComputedHash(hash);
      } catch {
        setComputedHash(null);
      }
    }
  };

  const handleUploadEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !selectedAssessmentId) return;
    setUploading(true);
    setNotice(null);

    try {
      const sha256 = computedHash || (await computeSha256Hex(selectedFile));
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('assessmentId', selectedAssessmentId);
      formData.append('erlRef', erlRef);
      formData.append('sha256', sha256);

      const token = getStoredToken();
      const wsId = getActiveWorkspaceId();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (wsId) headers['X-Workspace-Id'] = wsId;

      const resp = await fetch('/api/vendor-portal/evidence', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: formData,
      });
      if (!resp.ok) {
        let errMessage = `HTTP ${resp.status}`;
        try {
          const body = await resp.json();
          if (body?.error || body?.message) errMessage = String(body.error || body.message);
        } catch {
          // non-JSON response
        }
        const httpErr = new Error(errMessage) as Error & { status?: number };
        httpErr.status = resp.status;
        throw httpErr;
      }
      setNotice({
        kind: 'success',
        text: `Uploaded ERL artifact "${selectedFile.name}" (SHA-256: ${sha256.slice(0, 16)}...)`,
      });
      setSelectedFile(null);
      setComputedHash(null);
      await loadVendorPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/vendor-portal/evidence'),
      });
    } finally {
      setUploading(false);
    }
  };

  const handleFindingRespond = async (findingId: string) => {
    const responseText = findingDrafts[findingId]?.trim();
    if (!responseText) return;
    setNotice(null);
    try {
      await apiFetch(`/api/vendor-portal/findings/${findingId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ responseText }),
      });
      setNotice({ kind: 'success', text: `Submitted vendor remediation response for finding ${findingId}.` });
      setFindingDrafts((prev) => ({ ...prev, [findingId]: '' }));
      loadVendorPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/vendor-portal/findings/:id/respond'),
      });
    }
  };

  const handleSubmitAttestation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attestConfirmed || !signerName.trim() || !selectedAssessmentId) return;
    setAttesting(true);
    setNotice(null);
    try {
      await apiFetch(`/api/vendor-portal/assessments/${selectedAssessmentId}/attest`, {
        method: 'POST',
        body: JSON.stringify({
          signerName: signerName.trim(),
          signerTitle: signerTitle.trim(),
          confirmed: true,
        }),
      });
      setNotice({
        kind: 'success',
        text: `Formal vendor attestation submitted by ${signerName.trim()} (${signerTitle.trim()}).`,
      });
      loadVendorPortal();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: formatMutationError(err, '/api/vendor-portal/assessments/:id/attest'),
      });
    } finally {
      setAttesting(false);
    }
  };

  const activeAssessment = assessments.find((a) => a.id === selectedAssessmentId) ?? assessments[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold m-0 flex items-center gap-2">
            <Building2 size={20} style={{ color: 'var(--accent-cyan)' }} /> External Subcontractor / Vendor Portal
          </h1>
          <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
            Isolated third-party TPRM workspace ({activeWorkspace?.name || 'Vendor Portal'}) · Complete assigned questionnaires, upload SHA-256 ERL evidence &amp; submit formal attestations
          </p>
        </div>
        <div className="badge text-[11px] bg-cyan-500/15 text-cyan-200 border-cyan-500/40 flex items-center gap-1.5">
          <Lock size={12} /> Strict Vendor Isolation Active ({apiConnected ? 'Live API' : 'Standby Mode'})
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

      {/* Assigned TPRM Questionnaires */}
      <div className="panel p-4 space-y-3">
        <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
          <ClipboardCheck size={15} style={{ color: 'var(--accent-grc)' }} /> Assigned TPRM Questionnaires
        </h2>
        {assessments.length === 0 ? (
          <div className="panel-secondary p-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
            {apiConnected
              ? 'No TPRM assessments assigned yet.'
              : 'Awaiting Vendor Portal API (Milestone M2 — /api/vendor-portal/dashboard).'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {assessments.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setSelectedAssessmentId(a.id)}
                className="panel-secondary p-3.5 text-left cursor-pointer border text-xs space-y-1.5"
                style={{
                  borderColor: a.id === selectedAssessmentId ? 'var(--accent-cyan)' : 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{a.title}</span>
                  <span className="badge uppercase bg-white/10 text-[10px]">{a.status}</span>
                </div>
                <div className="text-[11px] text-cyan-300">{a.templateName}</div>
                <div className="text-[11px] flex justify-between" style={{ color: 'var(--text-secondary)' }}>
                  <span>Due: {a.dueDate}</span>
                  <span>{a.completedCount}/{a.controlCount} controls completed</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Per-Control Response Form */}
      <div className="panel p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <ShieldCheck size={15} style={{ color: 'var(--accent-teal)' }} /> Control Questionnaire Responses
            {activeAssessment ? ` (${activeAssessment.title})` : ''}
          </h2>
          <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            SCF CORE Fundamentals (104 controls — SCF 2026.3 authoritative; expanded from 68 in prior editions)
          </span>
        </div>
        {questions.length === 0 ? (
          <div className="panel-secondary p-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
            {apiConnected
              ? 'No TPRM questionnaire items assigned yet.'
              : 'Awaiting Vendor Portal API (Milestone M2 — /api/vendor-portal/dashboard). Questionnaire items will appear once live.'}
          </div>
        ) : (
          <div className="space-y-3">
            {questions.map((q) => (
              <div key={q.id} className="panel-secondary p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-cyan-300 mr-2">{q.scfId}</span>
                    <span className="font-semibold">{q.controlName}</span>
                  </div>
                  <select
                    value={q.status}
                    onChange={(e) =>
                      setQuestions((prev) =>
                        prev.map((item) =>
                          item.id === q.id ? { ...item, status: e.target.value as VendorQuestion['status'] } : item
                        )
                      )
                    }
                    className="px-2 py-1 rounded bg-black/30 border text-white text-[11px]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <option value="pending">Pending</option>
                    <option value="implemented">Implemented</option>
                    <option value="partially_implemented">Partially Implemented</option>
                    <option value="planned">Planned (POA&amp;M)</option>
                    <option value="not_applicable">Not Applicable</option>
                  </select>
                </div>
                <p className="m-0 text-[11px]" style={{ color: 'var(--text-secondary)' }}>{q.question}</p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <textarea
                    rows={2}
                    value={q.responseText}
                    onChange={(e) =>
                      setQuestions((prev) =>
                        prev.map((item) => (item.id === q.id ? { ...item, responseText: e.target.value } : item))
                      )
                    }
                    placeholder="Describe control implementation, compensating controls, or evidence references..."
                    className="flex-1 px-2.5 py-1.5 rounded bg-black/30 border text-white text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveResponse(q)}
                    className="btn-primary text-xs self-end whitespace-nowrap"
                  >
                    Save Response
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ERL Evidence Artifact Upload (FormData + SHA-256) & Deficiency Findings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form onSubmit={handleUploadEvidence} className="panel p-4 space-y-3 text-xs">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <Upload size={15} style={{ color: 'var(--accent-blue)' }} /> ERL Evidence Artifact Upload (SHA-256 Verified)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--text-secondary)' }}>ERL Reference #</label>
              <input
                value={erlRef}
                onChange={(e) => setErlRef(e.target.value)}
                placeholder="e.g. E-GOV-01, E-IAC-04"
                className="w-full px-2.5 py-1.5 rounded bg-black/30 border text-white font-mono text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--text-secondary)' }}>Evidence Artifact File</label>
              <input
                type="file"
                onChange={handleFileChange}
                className="w-full text-[11px] text-slate-300"
              />
            </div>
          </div>
          {computedHash && (
            <div className="panel-secondary p-2 font-mono text-[10px] text-teal-300 break-all">
              Client SHA-256 Digest: {computedHash}
            </div>
          )}
          <button type="submit" disabled={!selectedFile || !selectedAssessmentId || uploading} className="btn-primary text-xs disabled:opacity-40">
            {uploading ? 'Uploading & Hashing...' : 'Upload Verified ERL Artifact'}
          </button>

          {evidenceList.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              {evidenceList.map((ev) => (
                <div key={ev.id} className="panel-secondary p-2 flex justify-between items-center gap-2 text-[11px]">
                  <div>
                    <span className="font-mono text-cyan-300 mr-1.5">{ev.erlRef}</span>
                    <span className="font-medium">{ev.filename}</span>
                  </div>
                  <span className="font-mono text-[10px] text-teal-300">{ev.sha256.slice(0, 14)}…</span>
                </div>
              ))}
            </div>
          )}
        </form>

        {/* Deficiency Finding Response Thread */}
        <div className="panel p-4 space-y-3 text-xs">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <MessageSquareWarning size={15} style={{ color: 'var(--status-warn)' }} /> Deficiency Findings &amp; Remediation Thread ({findings.length})
          </h2>
          {findings.length === 0 ? (
            <div className="panel-secondary p-4 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              No open TPRM deficiency findings assigned to your vendor organization.
            </div>
          ) : (
            <div className="space-y-2.5">
              {findings.map((f) => (
                <div key={f.id} className="panel-secondary p-3 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="font-semibold">
                      <span className="font-mono text-amber-300 mr-1.5">{f.scfId}</span>{f.title}
                    </span>
                    <span className="badge uppercase text-[10px] bg-amber-500/20 text-amber-200">{f.severity}</span>
                  </div>
                  {f.vendorResponse && (
                    <div className="text-[11px] text-teal-300">Latest Response: {f.vendorResponse}</div>
                  )}
                  <div className="flex gap-2">
                    <input
                      value={findingDrafts[f.id] || ''}
                      onChange={(e) => setFindingDrafts((prev) => ({ ...prev, [f.id]: e.target.value }))}
                      placeholder="Submit remediation plan & target closeout date..."
                      className="flex-1 px-2.5 py-1.5 rounded bg-black/30 border text-white text-xs"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                    <button type="button" onClick={() => handleFindingRespond(f.id)} className="btn-secondary text-[11px]">
                      Respond
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Formal Vendor Attestation Submission */}
      <form onSubmit={handleSubmitAttestation} className="panel p-4 space-y-3 text-xs">
        <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
          <FileCheck2 size={15} style={{ color: 'var(--status-success)' }} /> Formal Vendor Attestation Submission
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] mb-1" style={{ color: 'var(--text-secondary)' }}>Authorized Signer Name</label>
            <input
              required
              value={signerName}
              onChange={(e) => setSignerName(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded bg-black/30 border text-white text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div>
            <label className="block text-[11px] mb-1" style={{ color: 'var(--text-secondary)' }}>Title / Role</label>
            <input
              required
              value={signerTitle}
              onChange={(e) => setSignerTitle(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded bg-black/30 border text-white text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>
        <label className="flex items-start gap-2 cursor-pointer text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          <input
            type="checkbox"
            checked={attestConfirmed}
            onChange={(e) => setAttestConfirmed(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            I formally attest on behalf of my organization that all questionnaire responses and uploaded SHA-256 ERL evidence artifacts are accurate and complete as of today.
          </span>
        </label>
        <div className="flex items-center justify-between flex-wrap gap-2">
          {activeAssessment?.attestedAt ? (
            <span className="text-teal-300 flex items-center gap-1 text-[11px]">
              <CheckCircle2 size={13} /> Attested at {activeAssessment.attestedAt.slice(0, 19)}Z
            </span>
          ) : (
            <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              Submitting locks this response snapshot for OSA TPRM scoring.
            </span>
          )}
          <button type="submit" disabled={!attestConfirmed || !selectedAssessmentId || attesting} className="btn-primary text-xs disabled:opacity-40">
            {attesting ? 'Submitting Attestation...' : 'Sign & Submit Vendor Attestation'}
          </button>
        </div>
      </form>
    </div>
  );
};
