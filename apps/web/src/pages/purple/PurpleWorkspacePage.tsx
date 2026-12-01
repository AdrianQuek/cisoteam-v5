import React, { useEffect, useState, useCallback } from 'react';
import { Layers, FileCheck2, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { SpectraAoBindingsPanel } from '../../components/SpectraAoBindingsPanel';

export const PurpleWorkspacePage: React.FC = () => {
  const [dash, setDash] = useState<Record<string, unknown> | null>(null);
  const [reports, setReports] = useState<Array<Record<string, unknown>>>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [bindingRefresh, setBindingRefresh] = useState(0);

  const load = useCallback(() => {
    Promise.all([
      apiFetch<Record<string, unknown>>('/api/purple/dashboard'),
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/purple/reports'),
    ])
      .then(([d, r]) => {
        setDash(d);
        setReports(r.items);
      })
      .catch((e) => setNotice(`Error: ${e instanceof Error ? e.message : String(e)}`));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const publishReport = async (campaignId: string) => {
    try {
      const rep = await apiFetch<Record<string, unknown>>('/api/purple/reports', {
        method: 'POST',
        body: JSON.stringify({ campaignId }),
      });
      setNotice(`Published versioned SPECTRAPurple Assurance Report v${rep.version}.`);
      setBindingRefresh((n) => n + 1);
      load();
    } catch (e) {
      setNotice(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold m-0 flex items-center gap-2">
          <Layers size={20} style={{ color: 'var(--accent-purple)' }} /> SPECTRAPurple — Joint Red/Blue Assurance
        </h1>
        <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
          Correlates SPECTRARed simulations with SPECTRABlue detections, manages evidence-based remediation, retesting & versioned assurance reports
        </p>
      </div>

      {notice && <div className="panel p-3 text-xs text-purple-200 border-purple-500/40">{notice}</div>}

      {dash && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Tested Detection Coverage</div>
            <div className="text-2xl font-bold mt-1">{dash.testedDetectionCoveragePct !== null ? `${dash.testedDetectionCoveragePct}%` : 'N/A'}</div>
          </div>
          <div className="panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Detection Gaps</div>
            <div className="text-2xl font-bold mt-1">{String(dash.gapsIdentified)}</div>
          </div>
          <div className="panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Retest Pass Rate</div>
            <div className="text-2xl font-bold mt-1">{dash.retestPassRatePct !== null ? `${dash.retestPassRatePct}%` : 'N/A'}</div>
          </div>
          <div className="panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Assurance Reports</div>
            <div className="text-2xl font-bold mt-1">{String(dash.reportsCount)}</div>
          </div>
        </div>
      )}

      {/* Campaigns */}
      <div className="panel p-4 space-y-3">
        <h2 className="text-sm font-semibold m-0">Active Purple Campaigns</h2>
        {((dash?.campaigns as Array<Record<string, unknown>>) || []).map((c) => (
          <div key={String(c.id)} className="panel-secondary p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <div className="font-semibold"><span className="font-mono text-purple-300">{String(c.code)}</span> — {String(c.name)}</div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>{String(c.threat_hypothesis)}</div>
            </div>
            <button type="button" onClick={() => publishReport(String(c.id))} className="btn-primary text-xs flex items-center gap-1">
              <FileCheck2 size={13} /> Publish Assurance Report
            </button>
          </div>
        ))}
      </div>

      {/* Remediations & Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-2">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <RefreshCw size={14} style={{ color: 'var(--accent-cyan)' }} /> Remediations & Retests
          </h2>
          {((dash?.remediations as Array<Record<string, unknown>>) || []).length === 0 ? (
            <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              No remediations yet. Run the integrated demo script or correlate a Red test with a Blue gap.
            </div>
          ) : (
            ((dash?.remediations as Array<Record<string, unknown>>) || []).map((rm) => (
              <div key={String(rm.id)} className="panel-secondary p-3 text-xs flex justify-between">
                <div>
                  <div className="font-semibold">{String(rm.title)}</div>
                  <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Owner: {String(rm.owner_name)}</div>
                </div>
                <span className="badge uppercase bg-white/10">{String(rm.status)}</span>
              </div>
            ))
          )}
        </div>

        <div className="panel p-4 space-y-2">
          <h2 className="text-sm font-semibold m-0">Versioned Assurance Reports ({reports.length})</h2>
          {reports.map((rep) => (
            <div key={String(rep.id)} className="panel-secondary p-3 text-xs">
              <div className="font-semibold">{String(rep.title)}</div>
              <div className="text-[11px] mt-1 whitespace-pre-wrap" style={{ color: 'var(--text-secondary)' }}>
                {String(rep.summary_markdown).slice(0, 260)}...
              </div>
            </div>
          ))}
        </div>
      </div>
      {/* Closed-Loop SCF 2026.3 AO Bindings */}
      <SpectraAoBindingsPanel module="purple" refreshKey={bindingRefresh} />
    </div>
  );
};
