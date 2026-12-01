import React, { useEffect, useState, useRef } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  Bot, Cpu, Send, RefreshCw, ShieldCheck, Globe, Sparkles, StopCircle, CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../../lib/auth';
import {
  getGoogleAuthStatus,
  startGoogleAuth,
  disconnectGoogleAuth,
  streamAiChat,
  type AiCitation,
  type GoogleAuthStatus,
} from '../../lib/ai-client';

type PreferredTier = 'auto' | 'tier3_scf_engine' | 'tier2_chrome' | 'tier1_google' | 'omlx';

interface AssistantMsg {
  role: 'user' | 'assistant';
  content: string;
  citations?: AiCitation[];
  telemetry?: Record<string, unknown>;
  tier?: string;
}

export const AssistantPage: React.FC = () => {
  const { inferenceStatus, chromeAiStatus, activeAiBadge, refreshInference } = useAuth();
  const [searchParams] = useSearchParams();
  const agentId = searchParams.get('agent') || 'ciso';

  const [preferredTier, setPreferredTier] = useState<PreferredTier>('auto');
  const [googleStatus, setGoogleStatus] = useState<GoogleAuthStatus | null>(null);
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);

  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<AssistantMsg[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    getGoogleAuthStatus().then(setGoogleStatus).catch(() => {});
  }, []);

  const ask = async (text?: string) => {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    setInput('');
    setMessages((m) => [...m, { role: 'user', content: q }, { role: 'assistant', content: '' }]);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamAiChat(
        {
          sessionId,
          agentId,
          message: q,
          preferredTier,
          pageContext: { route: '/assistant' },
        },
        (accumulated) => {
          setMessages((prev) => {
            const next = [...prev];
            if (next.length > 0 && next[next.length - 1].role === 'assistant') {
              next[next.length - 1] = { ...next[next.length - 1], content: accumulated };
            }
            return next;
          });
        },
        (done) => {
          if (done.sessionId) setSessionId(done.sessionId);
          setMessages((prev) => {
            const next = [...prev];
            if (next.length > 0 && next[next.length - 1].role === 'assistant') {
              next[next.length - 1] = {
                role: 'assistant',
                content: done.content,
                citations: done.citations,
                telemetry: done.telemetry,
                tier: done.tier,
              };
            }
            return next;
          });
        },
        controller.signal
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        setMessages((prev) => {
          const next = [...prev];
          if (next.length > 0 && next[next.length - 1].role === 'assistant') {
            next[next.length - 1] = {
              role: 'assistant',
              content: `Error: ${e instanceof Error ? e.message : String(e)}`,
            };
          }
          return next;
        });
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  const handleGoogleConnect = async () => {
    setGoogleNotice(null);
    const res = await startGoogleAuth();
    if (res.authUrl) {
      window.location.href = res.authUrl;
    } else {
      setGoogleNotice(res.message);
      getGoogleAuthStatus().then(setGoogleStatus).catch(() => {});
    }
  };

  const handleGoogleDisconnect = async () => {
    const res = await disconnectGoogleAuth();
    setGoogleNotice(res.message);
    getGoogleAuthStatus().then(setGoogleStatus).catch(() => {});
  };

  const citationLink = (c: AiCitation) => {
    if (c.scfId) return `/controls?search=${encodeURIComponent(c.scfId)}`;
    if (c.sourceLocator && c.sourceLocator.startsWith('/')) return c.sourceLocator;
    return '/graph';
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-7rem)]">
      {/* 3-Tier Keyless AI Status Panel */}
      <div className="lg:col-span-4 panel p-4 space-y-3.5 text-xs overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold m-0 flex items-center gap-1.5">
            <Cpu size={16} style={{ color: 'var(--accent-cyan)' }} /> 3-Tier Keyless AI
          </h2>
          <span className="badge bg-emerald-500/20 text-emerald-200 border-emerald-500/40">Zero API Keys</span>
        </div>

        {/* Active Tier Summary */}
        <div className="panel-secondary p-3 space-y-1">
          <div className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>Active Default Engine</div>
          <div className="font-semibold text-cyan-300">{activeAiBadge.label}</div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{activeAiBadge.detail}</div>
        </div>

        {/* Tier Selector */}
        <div>
          <label htmlFor="ai-tier-select" className="block text-[11px] font-semibold mb-1">Inference Tier Selection</label>
          <select
            id="ai-tier-select"
            value={preferredTier}
            onChange={(e) => setPreferredTier(e.target.value as PreferredTier)}
            className="w-full px-2.5 py-1.5 rounded bg-black/30 border text-xs text-white"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <option value="auto">Auto (Best Available Keyless Tier)</option>
            <option value="tier3_scf_engine">Tier 3: Always-On SCF 2026.3 Engine (FTS5 + BM25 + STRM)</option>
            <option value="tier2_chrome" disabled={!chromeAiStatus?.available}>
              Tier 2: Chrome Built-in Gemini (window.LanguageModel) {chromeAiStatus?.available ? '· Ready' : '· Unavailable'}
            </option>
            <option value="tier1_google">Tier 1: Google Account OAuth 2.0 PKCE / ADC</option>
            <option value="omlx">Optional: Local oMLX Loopback</option>
          </select>
        </div>

        {/* Tier 3 Card */}
        <div className="panel-secondary p-3 space-y-1" style={{ borderLeft: '3px solid #22C55E' }}>
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1">
              <CheckCircle2 size={13} className="text-emerald-400" /> Tier 3: SCF 2026.3 Engine
            </span>
            <span className="badge bg-emerald-500/20 text-emerald-300 text-[10px]">ACTIVE</span>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            In-process SQLite FTS5 + BM25 + TF-IDF + STRM Graph Traversal. Always online out-of-the-box with zero keys.
          </div>
        </div>

        {/* Tier 2 Chrome Built-in Gemini Card */}
        <div className="panel-secondary p-3 space-y-1" style={{ borderLeft: '3px solid #22D3EE' }}>
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1">
              <Sparkles size={13} className="text-cyan-400" /> Tier 2: Chrome Gemini
            </span>
            <span className="badge bg-white/10 text-[10px]">
              {chromeAiStatus?.available ? 'AVAILABLE' : chromeAiStatus?.availability?.toUpperCase() || 'PROBING'}
            </span>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {chromeAiStatus?.detail || 'Probing browser window.LanguageModel Prompt API...'}
          </div>
        </div>

        {/* Tier 1 Google Account OAuth / ADC Card */}
        <div className="panel-secondary p-3 space-y-2" style={{ borderLeft: '3px solid #38BDF8' }}>
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1">
              <Globe size={13} className="text-blue-400" /> Tier 1: Google OAuth / ADC
            </span>
            <span className="badge bg-white/10 text-[10px]">
              {googleStatus?.connected ? 'CONNECTED' : 'OPTIONAL'}
            </span>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {googleStatus?.message || 'Sanctioned keyless Google Identity OAuth 2.0 PKCE / Vertex ADC (zero API keys).'}
          </div>
          {googleNotice && <div className="text-[11px] text-cyan-200">{googleNotice}</div>}
          <div className="flex gap-2">
            {googleStatus?.connected ? (
              <button type="button" onClick={handleGoogleDisconnect} className="btn-secondary text-[11px] py-1 px-2.5">
                Disconnect Google
              </button>
            ) : (
              <button type="button" onClick={handleGoogleConnect} className="btn-secondary text-[11px] py-1 px-2.5">
                Connect Google Account
              </button>
            )}
          </div>
        </div>

        {/* Optional Local oMLX Card */}
        <div className="panel-secondary p-3 space-y-1.5" style={{ borderLeft: '3px solid #8B5CF6' }}>
          <div className="flex items-center justify-between">
            <span className="font-semibold">Optional: Local oMLX</span>
            <span className="badge bg-white/10 text-[10px]">{inferenceStatus?.state || 'standby'}</span>
          </div>
          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            Loopback Apple Silicon connector ({inferenceStatus?.baseUrl || '127.0.0.1:18000'}).
          </div>
          <button
            type="button"
            onClick={() => refreshInference(true)}
            className="btn-secondary text-[11px] py-1 px-2.5 flex items-center gap-1"
          >
            <RefreshCw size={12} /> Probe All Tiers
          </button>
        </div>

        <button
          type="button"
          onClick={() => ask('Which SCF 2026.3 controls cover MFA and map across SOC 2, ISO 27001, and HIPAA?')}
          className="btn-primary w-full text-xs flex items-center justify-center gap-1.5"
        >
          <ShieldCheck size={13} /> Run Grounded SCF Citation Prompt
        </button>
      </div>

      {/* Main SSE Streaming Conversation Workspace */}
      <div className="lg:col-span-8 panel flex flex-col overflow-hidden">
        <div className="p-3.5 border-b flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="font-semibold text-sm flex items-center gap-2">
            <Bot size={16} style={{ color: 'var(--accent-ai)' }} /> CISOBot Workspace · Persona: <span className="uppercase text-cyan-300">{agentId}</span>
          </div>
          <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            SSE Streaming · RBAC-Scoped Retrieval · Grounded SCF # / AO # Citations
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
          {messages.length === 0 && (
            <div className="panel-secondary p-4 space-y-2">
              <div className="font-semibold text-cyan-300">Ready for Zero-Key SCF 2026.3 &amp; SPECTRA Queries</div>
              <p className="m-0" style={{ color: 'var(--text-secondary)' }}>
                Responses stream via Server-Sent Events and include clickable citations verified against your RBAC permissions.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                {[
                  'Summarize our top open risks and linked SCF controls.',
                  'Explain what SPECTRARed tested, what SPECTRABlue detected, and what SPECTRAPurple validated.',
                  'What controls are in SCF CORE Fundamentals for third-party vendor questionnaires?',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => ask(sample)}
                    className="btn-secondary text-[11px] py-1 px-2.5 text-left"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <div
              key={i}
              className={`p-3.5 rounded-lg ${m.role === 'user' ? 'ml-12' : 'mr-4'}`}
              style={{
                background: m.role === 'user' ? 'var(--accent-grc)' : 'var(--bg-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div className="whitespace-pre-wrap leading-relaxed">
                {m.content || (busy && i === messages.length - 1 ? 'Streaming grounded response...' : '')}
              </div>
              {m.citations && m.citations.length > 0 && (
                <div className="mt-2 pt-2 border-t border-white/10 flex flex-wrap gap-1.5">
                  {m.citations.slice(0, 10).map((c) => (
                    <Link
                      key={`${c.entityType}-${c.entityId}-${c.scfId || ''}`}
                      to={citationLink(c)}
                      className="text-[10px] px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 no-underline hover:underline"
                    >
                      [{c.scfId || c.aoId || c.entityType}] {c.title || c.entityId}
                    </Link>
                  ))}
                </div>
              )}
              {(m.telemetry || m.tier) && (
                <div className="mt-2 text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                  Tier: {m.tier || 'tier3_scf_engine'}
                  {m.telemetry?.retrievalSourceCount !== undefined && ` · Sources: ${String(m.telemetry.retrievalSourceCount)}`}
                  {m.telemetry?.completionDurationMs !== undefined && ` · Duration: ${String(m.telemetry.completionDurationMs)}ms`}
                </div>
              )}
            </div>
          ))}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="p-3 border-t flex gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask CISOBot about SCF 2026.3 controls, SCRMS DSRs, bitemporal evidence, or SPECTRA validation..."
            className="flex-1 px-3 py-2 rounded bg-black/30 border text-xs text-white"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          {busy ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="btn-secondary px-4 flex items-center gap-1"
            >
              <StopCircle size={14} /> Stop
            </button>
          ) : (
            <button type="submit" className="btn-primary px-4" aria-label="Send prompt">
              <Send size={14} />
            </button>
          )}
        </form>
      </div>
    </div>
  );
};
