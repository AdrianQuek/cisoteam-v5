import React, { useEffect, useState, useCallback } from 'react';
import { Crosshair, ShieldAlert, Play, CheckCircle2, Ban } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { SpectraAoBindingsPanel } from '../../components/SpectraAoBindingsPanel';

export const RedWorkspacePage: React.FC = () => {
  const [scenarios, setScenarios] = useState<Array<Record<string, unknown>>>([]);
  const [runs, setRuns] = useState<Array<Record<string, unknown>>>([]);
  const [decisions, setDecisions] = useState<Array<Record<string, unknown>>>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [bindingRefresh, setBindingRefresh] = useState(0);

  const load = useCallback(() => {
    Promise.all([
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/red/scenarios'),
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/red/runs'),
      apiFetch<{ items: Array<Record<string, unknown>> }>('/api/red/policy-decisions'),
    ])
      .then(([s, r, d]) => {
        setScenarios(s.items);
        setRuns(r.items);
        setDecisions(d.items);
      })
      .catch((e) => setNotice(`Error: ${e instanceof Error ? e.message : String(e)}`));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const approveAndRun = async (scenarioId: string, isProhibited: boolean) => {
    setNotice(null);
    try {
      let approvalId: string | undefined;
      if (!isProhibited) {
        const apr = await apiFetch<{ id: string }>(`/api/red/scenarios/${scenarioId}/approve`, {
          method: 'POST',
          body: JSON.stringify({ expiresInMinutes: 60 }),
        });
        approvalId = apr.id;
      }
      const res = await apiFetch<{ allowed: boolean; reasons: string[]; run?: { id: string } }>('/api/red/execute', {
        method: 'POST',
        body: JSON.stringify({ scenarioId, approvalId, seed: 42 }),
      });
      setNotice(`Policy Gate ALLOWED execution (Run ID: ${res.run?.id}). Synthetic SIL telemetry ingested into SPECTRABlue.`);
      setBindingRefresh((n) => n + 1);
      load();
    } catch (e) {
      setNotice(`Independent Policy Gate DENIED execution: ${e instanceof Error ? e.message : String(e)}`);
      setBindingRefresh((n) => n + 1);
      load();
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold m-0 flex items-center gap-2">
          <Crosshair size={20} style={{ color: 'var(--accent-red)' }} /> SPECTRARed — Authorised Adversarial Assessments
        </h1>
        <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
          Independent default-deny policy gate · Registered defensive fixtures & isolated SIL only · No exploits, scanning, or live RF
        </p>
      </div>

      {notice && (
        <div role="status" className="panel p-3 text-xs border-amber-500/40 text-amber-200">
          {notice}
        </div>
      )}

      {/* Scenario Catalogue */}
      <div className="panel p-4 space-y-3">
        <h2 className="text-sm font-semibold m-0">Scenario Catalogue & Policy Execution Gate</h2>
        <div className="space-y-2">
          {scenarios.map((s) => {
            const prohibited = Boolean(s.isProhibited);
            return (
              <div key={String(s.id)} className="panel-secondary p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold flex items-center gap-2">
                    <span className="font-mono text-red-300">{String(s.code)}</span>
                    <span>{String(s.name)}</span>
                    <span className="badge bg-white/10 uppercase">{String(s.attack_plane)}</span>
                    <span className="badge bg-white/10">{String(s.execution_mode)}</span>
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    Fixture: <code>{String(s.fixture_id)}</code> · {String(s.hypothesis)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => approveAndRun(String(s.id), prohibited)}
                  className={prohibited ? 'btn-secondary text-xs flex items-center gap-1 border-red-500/50 text-red-300' : 'btn-primary text-xs flex items-center gap-1'}
                >
                  {prohibited ? <><Ban size={12} /> Test Gate Denial</> : <><Play size={12} /> Approve & Execute SIL</>}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Test Runs & Policy Decisions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-3">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <CheckCircle2 size={15} style={{ color: 'var(--status-success)' }} /> SIL & Fixture Test Runs ({runs.length})
          </h2>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {runs.map((r) => (
              <div key={String(r.id)} className="panel-secondary p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="font-semibold">{String(r.scenario_code)} ({String(r.fixture_id)})</span>
                  <span className="badge uppercase" style={{ borderColor: r.status === 'completed' ? '#22C55E' : '#EF4444' }}>
                    {String(r.status)}
                  </span>
                </div>
                <div className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                  Adapter: {String(r.adapter_version)} · Seed: {String(r.seed)} · Digest: {String(r.input_digest).slice(0, 12)}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="panel p-4 space-y-3">
          <h2 className="text-sm font-semibold m-0 flex items-center gap-1.5">
            <ShieldAlert size={15} style={{ color: 'var(--status-critical)' }} /> Independent Policy Gate Audit ({decisions.length})
          </h2>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {decisions.map((d) => (
              <div key={String(d.id)} className="panel-secondary p-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="font-mono font-semibold uppercase" style={{ color: d.decision === 'allow' ? '#22C55E' : '#EF4444' }}>
                    {String(d.decision)}
                  </span>
                  <span className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>{String(d.created_at).slice(0, 19)}Z</span>
                </div>
                <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                  {(d.reasons as string[]).join('; ') || 'All policy checks passed.'}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* Closed-Loop SCF 2026.3 AO Bindings */}
      <SpectraAoBindingsPanel module="red" refreshKey={bindingRefresh} />
    </div>
  );
};
