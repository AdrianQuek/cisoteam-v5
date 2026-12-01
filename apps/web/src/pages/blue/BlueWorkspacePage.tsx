import React, { useEffect, useState, useCallback } from 'react';
import { Activity, Play, AlertTriangle, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { SpectraAoBindingsPanel } from '../../components/SpectraAoBindingsPanel';

export const BlueWorkspacePage: React.FC = () => {
  const [dash, setDash] = useState<Record<string, unknown> | null>(null);
  const [rules, setRules] = useState<Array<Record<string, unknown>>>([]);
  const [alerts, setAlerts] = useState<Array<Record<string, unknown>>>([]);
  const [hunts, setHunts] = useState<Array<Record<string, unknown>>>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [bindingRefresh, setBindingRefresh] = useState(0);

  const load = useCallback(() => {
    Promise.all([
      apiFetch<Record<string, unknown>>('/api/blue/dashboard'),
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/blue/detections'),
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/blue/alerts'),
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/blue/hunts'),
    ])
      .then(([d, r, a, h]) => {
        setDash(d);
        setRules(r.items);
        setAlerts(a.items);
        setHunts(h.items);
      })
      .catch((e) => setNotice(`Error: ${e instanceof Error ? e.message : String(e)}`));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const evaluateRule = async (ruleId: string) => {
    setNotice(null);
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/blue/detections/evaluate', {
        method: 'POST',
        body: JSON.stringify({ ruleId }),
      });
      setNotice(`Evaluated rule (v${res.ruleVersion}): matched=${res.matchedCount}, TP=${res.tp}, FP=${res.fp}, TN=${res.tn}, FN=${res.fn}`);
      setBindingRefresh((n) => n + 1);
      load();
    } catch (e) {
      setNotice(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const promoteAlert = async (alertId: string) => {
    try {
      const inc = await apiFetch<Record<string, unknown>>(`/api/blue/alerts/${alertId}/promote`, { method: 'POST' });
      setNotice(`Promoted alert to canonical GRC Incident ${inc.code}.`);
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
          <Activity size={20} style={{ color: 'var(--accent-blue)' }} /> SPECTRABlue — Defensive Operations
        </h1>
        <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
          Synthetic telemetry ingestion, detection engineering, local evaluation, alert triage & formal incident promotion
        </p>
      </div>

      {notice && <div className="panel p-3 text-xs text-cyan-200 border-cyan-500/40">{notice}</div>}

      {dash && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Active Detection Rules</div>
            <div className="text-2xl font-bold mt-1">{String(dash.activeRules)}</div>
          </div>
          <div className="panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Triage Backlog</div>
            <div className="text-2xl font-bold mt-1">{String(dash.triageBacklog)}</div>
          </div>
          <div className="panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>Detection Pass Rate</div>
            <div className="text-2xl font-bold mt-1">{dash.detectionTestPassRatePct !== null ? `${dash.detectionTestPassRatePct}%` : 'N/A'}</div>
          </div>
          <div className="panel p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>False-Positive Rate</div>
            <div className="text-2xl font-bold mt-1">{dash.falsePositiveRate !== null ? String(dash.falsePositiveRate) : 'N/A'}</div>
          </div>
        </div>
      )}

      {/* Detection Rules */}
      <div className="panel p-4 space-y-3">
        <h2 className="text-sm font-semibold m-0">Detection Rule Catalogue & Local Evaluator</h2>
        <div className="space-y-2">
          {rules.map((r) => (
            <div key={String(r.id)} className="panel-secondary p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-semibold">
                  <span className="font-mono text-cyan-300">{String(r.code)}</span> v{String(r.current_version)} — {String(r.name)}
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  Technique: {String(r.technique_id)} · Logic: <code className="text-cyan-200">{String(r.logic_json)}</code>
                </div>
              </div>
              <button type="button" onClick={() => evaluateRule(String(r.id))} className="btn-primary text-xs flex items-center gap-1">
                <Play size={12} /> Evaluate Against Telemetry
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Alert Queue & Hunts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-3">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <AlertTriangle size={15} style={{ color: 'var(--status-warn)' }} /> Alert Queue & Triage ({alerts.length})
          </h2>
          {alerts.length === 0 ? (
            <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>No alerts yet. Run a SPECTRARed SIL test and evaluate detections.</div>
          ) : (
            <div className="space-y-2">
              {alerts.map((a) => (
                <div key={String(a.id)} className="panel-secondary p-3 text-xs flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">{String(a.code)} — {String(a.title)}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      State: {String(a.triage_state)} {a.promoted_incident_id ? `· Incident Linked` : ''}
                    </div>
                  </div>
                  {!a.promoted_incident_id && (
                    <button type="button" onClick={() => promoteAlert(String(a.id))} className="btn-secondary text-[11px] flex items-center gap-1">
                      Promote to GRC <ArrowUpRight size={12} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel p-4 space-y-3">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <CheckCircle2 size={15} style={{ color: 'var(--accent-teal)' }} /> Active Threat Hunts ({hunts.length})
          </h2>
          <div className="space-y-2">
            {hunts.map((h) => (
              <div key={String(h.id)} className="panel-secondary p-3 text-xs">
                <div className="font-semibold">{String(h.title)} ({String(h.technique_id)})</div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>{String(h.hypothesis)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* Closed-Loop SCF 2026.3 AO Bindings */}
      <SpectraAoBindingsPanel module="blue" refreshKey={bindingRefresh} />
    </div>
  );
};
