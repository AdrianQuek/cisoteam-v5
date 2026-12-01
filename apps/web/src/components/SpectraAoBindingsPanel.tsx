import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Link2, ShieldAlert, CheckCircle2, AlertTriangle, ExternalLink } from 'lucide-react';
import { apiFetch } from '../lib/api';

export interface SpectraBindingRecord {
  id: string;
  sourceModule?: string;
  source_module?: string;
  sourceEntityId?: string;
  source_entity_id?: string;
  sourceTitle?: string;
  source_title?: string;
  scfId?: string;
  scf_id?: string;
  aoId?: string;
  ao_id?: string;
  status?: 'healthy' | 'at_risk' | 'degraded' | string;
  binding_status?: 'healthy' | 'at_risk' | 'degraded' | string;
  candidateClaimId?: string | null;
  candidate_claim_id?: string | null;
  remediationStatus?: string | null;
  remediation_status?: string | null;
}

function normalizeStatus(b: SpectraBindingRecord): 'healthy' | 'at_risk' | 'degraded' {
  const raw = String(b.status || b.binding_status || 'healthy').toLowerCase();
  if (raw === 'degraded') return 'degraded';
  if (raw === 'at_risk' || raw === 'at-risk') return 'at_risk';
  return 'healthy';
}

export const SpectraAoBindingBadge: React.FC<{ scfId: string; aoId?: string; status: 'healthy' | 'at_risk' | 'degraded' }> = ({
  scfId,
  aoId,
  status,
}) => {
  const styles =
    status === 'degraded'
      ? { border: 'rgba(239,68,68,0.5)', bg: 'rgba(239,68,68,0.14)', text: '#FCA5A5', icon: <ShieldAlert size={11} /> }
      : status === 'at_risk'
        ? { border: 'rgba(245,158,11,0.5)', bg: 'rgba(245,158,11,0.14)', text: '#FDE68A', icon: <AlertTriangle size={11} /> }
        : { border: 'rgba(34,197,94,0.45)', bg: 'rgba(34,197,94,0.12)', text: '#86EFAC', icon: <CheckCircle2 size={11} /> };

  return (
    <span
      className="badge inline-flex items-center gap-1 font-mono text-[10px]"
      style={{ borderColor: styles.border, background: styles.bg, color: styles.text }}
    >
      {styles.icon}
      <span>{scfId}</span>
      {aoId && <span className="opacity-80">/ {aoId}</span>}
      <span className="uppercase">· {status.replace('_', ' ')}</span>
    </span>
  );
};

export const SpectraAoBindingsPanel: React.FC<{
  module: 'blue' | 'red' | 'purple';
  refreshKey?: number;
}> = ({ module, refreshKey = 0 }) => {
  const [bindings, setBindings] = useState<SpectraBindingRecord[]>([]);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<{ items?: SpectraBindingRecord[]; bindings?: SpectraBindingRecord[] }>(
      `/api/spectra/bindings?module=${module}`
    )
      .then((res) => {
        if (!active) return;
        const list = res.items || res.bindings || [];
        setBindings(list);
        setLive(true);
      })
      .catch(() => {
        if (!active) return;
        setBindings([]);
        setLive(false);
      });
    return () => {
      active = false;
    };
  }, [module, refreshKey]);

  return (
    <div className="panel p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
          <Link2 size={15} style={{ color: 'var(--accent-cyan)' }} /> Closed-Loop SCF 2026.3 AO Bindings ({bindings.length})
        </h2>
        <span className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
          {live ? 'Live /api/spectra/bindings' : 'Awaiting /api/spectra/bindings (Milestone M2)'} · Human-attested ratings are never silently overwritten
        </span>
      </div>

      {!live ? (
        <div className="panel-secondary p-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
          Awaiting <code>/api/spectra/bindings</code> (Milestone M2). No operational AO bindings loaded.
        </div>
      ) : bindings.length === 0 ? (
        <div className="panel-secondary p-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
          No closed-loop SCF AO bindings recorded for this module yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {bindings.map((b) => {
            const scfId = b.scfId || b.scf_id || 'SCF';
            const aoId = b.aoId || b.ao_id;
            const status = normalizeStatus(b);
            const claimId = b.candidateClaimId || b.candidate_claim_id;
            const remStatus = b.remediationStatus || b.remediation_status;
            const title = b.sourceTitle || b.source_title || b.sourceEntityId || b.source_entity_id || 'Linked Operational Signal';

            return (
              <div key={b.id} className="panel-secondary p-3 flex flex-col justify-between gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{title}</span>
                  <SpectraAoBindingBadge scfId={scfId} aoId={aoId} status={status} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  <span>
                    Remediation/Retest: <strong className="uppercase text-slate-200">{remStatus || 'monitored'}</strong>
                  </span>
                  <div className="flex items-center gap-3">
                    <Link to={`/controls?search=${encodeURIComponent(scfId)}`} className="text-cyan-300 no-underline hover:underline inline-flex items-center gap-0.5">
                      Inspect {scfId} <ExternalLink size={10} />
                    </Link>
                    {claimId && (
                      <Link to="/admin/audit-log" className="text-amber-300 no-underline hover:underline inline-flex items-center gap-0.5">
                        Candidate Claim → Shared Evidence <ExternalLink size={10} />
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
