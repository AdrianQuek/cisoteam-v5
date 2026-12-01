import React, { useEffect, useState, useCallback } from 'react';
import {
  Cloud, Plus, Play, Activity, CheckCircle2, AlertTriangle, RefreshCw, Trash2,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../lib/auth';

interface IntegrationConnector {
  id: string;
  provider: string;
  name: string;
  status: string;
  eventsCount?: number;
  lastSyncAt?: string | null;
}

interface TelemetryEvent {
  id: string;
  provider: string;
  eventType: string;
  severity: string;
  summary: string;
  mappedScfId: string | null;
  mappedAoId: string | null;
  receivedAt: string;
}

const PROVIDERS = [
  { id: 'aws_security_hub', label: 'AWS Security Hub / Config' },
  { id: 'azure_defender', label: 'Microsoft Defender for Cloud (Azure)' },
  { id: 'gcp_scc', label: 'Google Cloud Security Command Center' },
  { id: 'okta', label: 'Okta Identity & MFA Telemetry' },
  { id: 'github', label: 'GitHub Rulesets & Dependabot' },
  { id: 'jira', label: 'Jira Issue & Remediation Sync' },
];

export const IntegrationsPage: React.FC = () => {
  const { activeWorkspaceId, hasPerm } = useAuth();
  const canManage = hasPerm('integrations:manage');

  const [connectors, setConnectors] = useState<IntegrationConnector[]>([]);
  const [events, setEvents] = useState<TelemetryEvent[]>([]);
  const [provider, setProvider] = useState('aws_security_hub');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cRes, eRes] = await Promise.all([
        apiFetch<{ items?: IntegrationConnector[] }>('/api/integrations'),
        apiFetch<{ items?: TelemetryEvent[] }>('/api/integrations/events?limit=60'),
      ]);
      setConnectors(cRes.items || []);
      setEvents(eRes.items || []);
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to load integrations' });
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll, activeWorkspaceId]);

  const addConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = name.trim() || PROVIDERS.find((p) => p.id === provider)?.label || provider;
    setBusy('create');
    try {
      await apiFetch('/api/integrations', {
        method: 'POST',
        body: JSON.stringify({ provider, name: label, status: 'active' }),
      });
      setName('');
      await loadAll();
      setNotice({ tone: 'ok', text: `Configured ${label} connector.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to add connector' });
    } finally {
      setBusy(null);
    }
  };

  const simulateFeed = async (id: string, connectorName: string) => {
    setBusy(`sim_${id}`);
    try {
      const res = await apiFetch<{ ingestedCount?: number; events?: unknown[] }>(`/api/integrations/${encodeURIComponent(id)}/simulate`, {
        method: 'POST',
        body: JSON.stringify({ count: 3 }),
      });
      await loadAll();
      setNotice({ tone: 'ok', text: `Simulated live telemetry from ${connectorName}: ${res.ingestedCount ?? res.events?.length ?? 3} normalized events mapped to SCF 2026.3.` });
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Simulation failed' });
    } finally {
      setBusy(null);
    }
  };

  const removeConnector = async (id: string) => {
    try {
      await apiFetch(`/api/integrations/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadAll();
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
            <Cloud size={14} /> Continuous Monitoring &amp; Cloud Telemetry
          </div>
          <h1 className="text-2xl font-bold mt-1">External Data &amp; Cloud Integrations</h1>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Normalizers for AWS Security Hub/Config, Azure Defender, GCP SCC, Okta, GitHub Rulesets/Dependabot, and Jira with synthetic live-feed simulation wired into SCF AOs.
          </p>
        </div>
        <button onClick={loadAll} className="btn-secondary text-xs flex items-center gap-1.5"><RefreshCw size={14} /> Refresh</button>
      </div>

      {notice && (
        <div className="panel-secondary px-4 py-2.5 text-xs flex items-center justify-between">
          <span className="flex items-center gap-2">
            {notice.tone === 'ok' ? <CheckCircle2 size={14} className="text-emerald-400" /> : <AlertTriangle size={14} className="text-red-400" />}
            {notice.text}
          </span>
          <button onClick={() => setNotice(null)} className="underline opacity-75">Dismiss</button>
        </div>
      )}

      {canManage && (
        <form onSubmit={addConnector} className="panel p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs">
          <div className="md:col-span-4">
            <label className="block mb-1 opacity-75">Provider Normalizer</label>
            <select value={provider} onChange={(e) => setProvider(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700">
              {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <div className="md:col-span-5">
            <label className="block mb-1 opacity-75">Connector Instance Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Prod AWS US-East Security Hub" className="w-full px-3 py-2 rounded bg-slate-950/70 border border-slate-700" />
          </div>
          <div className="md:col-span-3">
            <button type="submit" disabled={busy !== null} className="btn-primary w-full text-xs flex items-center justify-center gap-1.5">
              <Plus size={14} /> Add Connector
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {connectors.map((c) => (
          <div key={c.id} className="panel p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold text-sm">{c.name}</div>
                <div className="text-[11px] font-mono text-cyan-300">{c.provider}</div>
              </div>
              <span className="badge bg-emerald-500/20 text-emerald-300">{c.status}</span>
            </div>
            <div className="text-[11px] opacity-70">
              Last Sync: {c.lastSyncAt ? new Date(c.lastSyncAt).toLocaleString() : 'Never'}
            </div>
            {canManage && (
              <div className="flex items-center justify-between pt-1">
                <button
                  onClick={() => simulateFeed(c.id, c.name)}
                  disabled={busy !== null}
                  className="btn-primary text-xs flex items-center gap-1.5"
                >
                  <Play size={12} /> {busy === `sim_${c.id}` ? 'Simulating...' : 'Simulate Live Feed'}
                </button>
                <button onClick={() => removeConnector(c.id)} className="text-red-400 hover:text-red-300 cursor-pointer" title="Delete connector">
                  <Trash2 size={14} />
                </button>
              </div>
            )}
          </div>
        ))}
        {connectors.length === 0 && (
          <div className="col-span-full panel p-8 text-center text-xs opacity-70">No cloud connectors configured yet. Add any of the 6 pre-built providers above.</div>
        )}
      </div>

      <div className="panel overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold flex items-center gap-2"><Activity size={15} className="text-cyan-400" /> Normalized Continuous Monitoring Stream ({events.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-950/60 text-left">
              <tr>
                <th className="p-3">Provider</th>
                <th className="p-3">Severity</th>
                <th className="p-3">Normalized Telemetry Summary</th>
                <th className="p-3">SCF / AO Mapping</th>
                <th className="p-3">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {events.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-800/30">
                  <td className="p-3 font-mono text-cyan-300">{ev.provider}</td>
                  <td className="p-3">
                    <span className={`badge ${ev.severity === 'critical' || ev.severity === 'high' ? 'bg-red-500/20 text-red-200' : 'bg-amber-500/20 text-amber-200'}`}>{ev.severity}</span>
                  </td>
                  <td className="p-3">{ev.summary}</td>
                  <td className="p-3 font-mono">{ev.mappedScfId || '—'}{ev.mappedAoId ? ` · ${ev.mappedAoId}` : ''}</td>
                  <td className="p-3 opacity-70 whitespace-nowrap">{new Date(ev.receivedAt).toLocaleString()}</td>
                </tr>
              ))}
              {events.length === 0 && <tr><td colSpan={5} className="p-6 text-center opacity-70">No telemetry events ingested yet. Click "Simulate Live Feed" on a connector.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
