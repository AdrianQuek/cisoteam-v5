import React, { useEffect, useState, useCallback } from 'react';
import { Brain, Play, AlertOctagon, MessageSquarePlus } from 'lucide-react';
import { apiFetch } from '../../lib/api';

export const LearningPage: React.FC = () => {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fbText, setFbText] = useState('');

  const load = useCallback(() => {
    apiFetch<Record<string, unknown>>('/api/learning/control-centre').then(setData).catch(console.error);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const runNightly = async (simulateCrash = false) => {
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/learning/nightly/run', {
        method: 'POST',
        body: JSON.stringify({ logicalWindow: new Date().toISOString().slice(0, 10), simulateCrash }),
      });
      setNotice(`Nightly run status: ${res.status}${res.coalesced ? ' (coalesced replay)' : ''}`);
      load();
    } catch (e) {
      setNotice(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const submitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbText.trim()) return;
    await apiFetch('/api/learning/feedback', {
      method: 'POST',
      body: JSON.stringify({
        targetEntityType: 'control',
        targetEntityId: 'ctrl_aat_01',
        targetVersion: '2026.3',
        category: 'guidance_improvement',
        rationale: fbText.trim(),
      }),
    });
    setFbText('');
    setNotice('Practitioner feedback recorded for adjudication.');
    load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold m-0 flex items-center gap-2">
            <Brain size={20} style={{ color: 'var(--accent-ai)' }} /> Learning Control Centre (RSI-0 through RSI-9)
          </h1>
          <p className="text-xs mt-1 m-0" style={{ color: 'var(--text-secondary)' }}>
            Source observatory · Practitioner feedback · Institutional memory · Nightly consolidation (Asia/Singapore) · Dream Engine
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => runNightly(false)} className="btn-primary text-xs flex items-center gap-1">
            <Play size={13} /> Run Nightly Consolidation
          </button>
          <button type="button" onClick={() => runNightly(true)} className="btn-secondary text-xs flex items-center gap-1">
            <AlertOctagon size={13} /> Simulate Mid-Run Crash
          </button>
        </div>
      </div>

      {notice && <div className="panel p-3 text-xs text-cyan-200">{notice}</div>}

      {data && (
        <>
          <div className="panel p-3 text-xs border-amber-500/30 text-amber-200">
            <strong>RSI-9 Policy Boundary:</strong> {(data.rsi0Foundation as Record<string, string>).rsi9Note}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="panel p-4 space-y-3 text-xs">
              <h2 className="text-sm font-semibold m-0">Submit Practitioner Feedback (RSI-2)</h2>
              <form onSubmit={submitFeedback} className="flex gap-2">
                <input
                  value={fbText}
                  onChange={(e) => setFbText(e.target.value)}
                  placeholder="Report stale guidance, counterexample, or disputed mapping..."
                  className="flex-1 px-3 py-1.5 rounded bg-black/30 border text-white"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <button type="submit" className="btn-primary flex items-center gap-1"><MessageSquarePlus size={13} /> Submit</button>
              </form>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {((data.feedback as Array<Record<string, unknown>>) || []).map((f) => (
                  <div key={String(f.id)} className="panel-secondary p-2.5 flex justify-between">
                    <span>{String(f.rationale)}</span>
                    <span className="badge uppercase bg-white/10">{String(f.disposition)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel p-4 space-y-3 text-xs">
              <h2 className="text-sm font-semibold m-0">Institutional Memory Lessons (RSI-3)</h2>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {((data.lessons as Array<Record<string, unknown>>) || []).map((l) => (
                  <div key={String(l.id)} className="panel-secondary p-3">
                    <div className="flex justify-between font-semibold">
                      <span>{String(l.code)} — {String(l.title)}</span>
                      <span className="badge uppercase" style={{ borderColor: '#22C55E' }}>{String(l.status)}</span>
                    </div>
                    <p className="mt-1 mb-0" style={{ color: 'var(--text-secondary)' }}>{String(l.guidance_text)}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="panel p-4 space-y-2 text-xs">
            <h2 className="text-sm font-semibold m-0">Nightly Consolidation Runs & Morning Digest (RSI-4)</h2>
            {((data.nightlyRuns as Array<Record<string, unknown>>) || []).length === 0 ? (
              <div style={{ color: 'var(--text-secondary)' }}>No nightly consolidation runs executed yet.</div>
            ) : (
              ((data.nightlyRuns as Array<Record<string, unknown>>) || []).map((r) => (
                <div key={String(r.id)} className="panel-secondary p-3 flex justify-between">
                  <div>
                    <div className="font-mono font-semibold">{String(r.job_key)}</div>
                    <div style={{ color: 'var(--text-secondary)' }}>{String(r.error_message || 'Completed cleanly')}</div>
                  </div>
                  <span className="badge uppercase bg-white/10">{String(r.status)}</span>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
};
