import { apiFetch, apiStream } from './api';

export interface AiCitation {
  entityType: string;
  entityId: string;
  title: string;
  sourceLocator: string;
  scfId?: string;
  aoId?: string;
}

export interface ServerAiStatus {
  state?: string;
  activeTier?: 'tier1_google' | 'tier2_chrome' | 'tier3_scf_engine' | 'omlx';
  zeroKeyMode?: boolean;
  tiers?: {
    tier1Google?: { available: boolean; connected?: boolean; email?: string | null; project?: string | null; method?: string };
    tier2Chrome?: { supportedClientSide: boolean };
    tier3ScfEngine?: { available: boolean; active: boolean; ftsIndexed?: boolean; controlsCount?: number };
    omlx?: { available: boolean; state?: string; baseUrl?: string; displayModelName?: string; resolvedModelId?: string | null };
  };
  baseUrl?: string;
  endpointClass?: string;
  displayModelName?: string;
  resolvedModelId?: string | null;
  availableModels?: string[];
  lastVerifiedAt?: string | null;
  lastError?: string | null;
  cloudFallbackDisabled?: boolean;
  offlineDemoMode?: boolean;
}

export interface ChromeLanguageModelStatus {
  available: boolean;
  availability: 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported';
  detail: string;
}

export interface GoogleAuthStatus {
  configured: boolean;
  connected: boolean;
  method: 'oauth_pkce' | 'adc' | 'none';
  email: string | null;
  projectId: string | null;
  message: string;
}

export interface ActiveAiTierBadge {
  tier: 'tier2_chrome' | 'tier1_google' | 'tier3_scf_engine' | 'omlx';
  label: string;
  detail: string;
  tone: 'emerald' | 'cyan' | 'blue' | 'violet';
}

interface ChromeLanguageModelSession {
  prompt: (input: string) => Promise<string>;
  destroy?: () => void;
}

interface ChromeLanguageModelApi {
  availability: () => Promise<string>;
  create: (options?: { systemPrompt?: string }) => Promise<ChromeLanguageModelSession>;
}

function getChromeLanguageModelApi(): ChromeLanguageModelApi | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { LanguageModel?: ChromeLanguageModelApi };
  if (w.LanguageModel && typeof w.LanguageModel.availability === 'function' && typeof w.LanguageModel.create === 'function') {
    return w.LanguageModel;
  }
  return null;
}

export async function detectChromeLanguageModel(): Promise<ChromeLanguageModelStatus> {
  const api = getChromeLanguageModelApi();
  if (!api) {
    return {
      available: false,
      availability: 'unsupported',
      detail: 'Chrome Built-in Gemini (window.LanguageModel) not detected in this browser. Tier 3 SCF Engine is active.',
    };
  }
  try {
    const raw = String(await api.availability()).toLowerCase();
    if (raw === 'available' || raw === 'readily') {
      return {
        available: true,
        availability: 'available',
        detail: 'Chrome Built-in Gemini Nano is ready on-device (zero API keys).',
      };
    }
    if (raw === 'downloadable' || raw === 'after-download') {
      return {
        available: false,
        availability: 'downloadable',
        detail: 'Chrome Built-in Gemini model is downloadable; Tier 3 SCF Engine active until ready.',
      };
    }
    if (raw === 'downloading') {
      return {
        available: false,
        availability: 'downloading',
        detail: 'Chrome Built-in Gemini model is downloading in browser.',
      };
    }
    return {
      available: false,
      availability: 'unavailable',
      detail: `Chrome Built-in Gemini reported status: ${raw}`,
    };
  } catch (err) {
    return {
      available: false,
      availability: 'unavailable',
      detail: err instanceof Error ? err.message : 'Unable to probe window.LanguageModel',
    };
  }
}

export async function runChromeLanguageModelPrompt(
  prompt: string,
  contextBundle?: { route?: string; agentId?: string }
): Promise<{
  available: boolean;
  content?: string;
  citations?: AiCitation[];
  telemetry?: Record<string, unknown>;
  error?: string;
}> {
  const api = getChromeLanguageModelApi();
  if (!api) {
    return { available: false, error: 'window.LanguageModel unavailable' };
  }
  const status = await detectChromeLanguageModel();
  if (!status.available) {
    return { available: false, error: status.detail };
  }

  const t0 = performance.now();
  let retrievedContext = '';
  let citations: AiCitation[] = [];

  try {
    const ret = await apiFetch<{
      contextText?: string;
      snippets?: Array<{ title?: string; text?: string; scfId?: string }>;
      citations?: AiCitation[];
    }>('/api/ai/retrieve', {
      method: 'POST',
      body: JSON.stringify({
        query: prompt,
        agentId: contextBundle?.agentId || 'ciso',
        pageContext: { route: contextBundle?.route || '/assistant' },
      }),
    });
    citations = Array.isArray(ret.citations) ? ret.citations : [];
    retrievedContext =
      ret.contextText ||
      (ret.snippets || [])
        .map((s) => `${s.scfId ? `[${s.scfId}] ` : ''}${s.title || ''}: ${s.text || ''}`)
        .join('\n');
  } catch {
    // Graceful fallback if /api/ai/retrieve is not yet mounted
    retrievedContext = 'No server retrieval snippets returned; answer concisely using SCF 2026.3 principles.';
  }

  let session: ChromeLanguageModelSession | null = null;
  try {
    session = await api.create({
      systemPrompt:
        'You are CISOBot running on-device via Chrome Built-in Gemini (Tier 2 Keyless AI). Answer strictly from the provided RBAC-scoped CISOTeam context. Never claim to execute commands or mutate approvals.',
    });
    const combinedPrompt = retrievedContext
      ? `RBAC-Scoped Context:\n${retrievedContext}\n\nOperator Question:\n${prompt}`
      : prompt;
    const answer = await session.prompt(combinedPrompt);
    return {
      available: true,
      content: answer,
      citations,
      telemetry: {
        tier: 'tier2_chrome',
        retrievalSourceCount: citations.length,
        completionDurationMs: Math.round(performance.now() - t0),
      },
    };
  } catch (err) {
    return {
      available: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      session?.destroy?.();
    } catch {
      // ignore
    }
  }
}

export async function getGoogleAuthStatus(): Promise<GoogleAuthStatus> {
  try {
    const res = await apiFetch<Partial<GoogleAuthStatus>>('/api/ai/google-auth/status');
    return {
      configured: Boolean(res.configured),
      connected: Boolean(res.connected),
      method: res.method || 'none',
      email: res.email ?? null,
      projectId: res.projectId ?? null,
      message:
        res.message ||
        (res.connected
          ? 'Connected via Google Account OAuth 2.0 PKCE / ADC (Zero API Keys).'
          : 'Optional Tier 1 Google Account OAuth 2.0 PKCE / ADC available when GCP project is configured.'),
    };
  } catch {
    return {
      configured: false,
      connected: false,
      method: 'none',
      email: null,
      projectId: null,
      message: 'Tier 1 Google Account OAuth 2.0 PKCE / ADC is optional. Tier 3 SCF 2026.3 Engine is active with zero keys.',
    };
  }
}

export async function startGoogleAuth(): Promise<{ authUrl?: string; connected?: boolean; message: string }> {
  try {
    const res = await apiFetch<{ authUrl?: string; connected?: boolean; message?: string }>('/api/ai/google-auth/start', {
      method: 'POST',
      body: JSON.stringify({ redirectUri: `${window.location.origin}/assistant` }),
    });
    return {
      authUrl: res.authUrl,
      connected: res.connected,
      message: res.message || (res.authUrl ? 'Redirecting to Google OAuth 2.0 PKCE...' : 'Google OAuth/ADC status checked.'),
    };
  } catch (err) {
    return {
      message:
        err instanceof Error
          ? `${err.message}. Configure GOOGLE_OAUTH_CLIENT_ID or GCP ADC on the server to enable Tier 1; Tier 3 SCF Engine remains 100% active with zero keys.`
          : 'Google OAuth/ADC is not configured on this server; Tier 3 SCF Engine remains active.',
    };
  }
}

export async function disconnectGoogleAuth(): Promise<{ disconnected: boolean; message: string }> {
  try {
    const res = await apiFetch<{ disconnected?: boolean; message?: string }>('/api/ai/google-auth/disconnect', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return {
      disconnected: res.disconnected ?? true,
      message: res.message || 'Disconnected Google Account OAuth session.',
    };
  } catch (err) {
    return {
      disconnected: false,
      message: err instanceof Error ? err.message : 'Unable to disconnect Google session.',
    };
  }
}

export interface StreamChatParams {
  message: string;
  sessionId?: string;
  agentId?: string;
  preferredTier?: 'auto' | 'tier3_scf_engine' | 'tier2_chrome' | 'tier1_google' | 'omlx';
  pageContext?: { route?: string };
}

export interface StreamChatDone {
  sessionId?: string;
  content: string;
  citations: AiCitation[];
  telemetry?: Record<string, unknown>;
  tier?: string;
}

export async function streamAiChat(
  params: StreamChatParams,
  onToken: (accumulated: string, delta: string) => void,
  onDone: (result: StreamChatDone) => void,
  signal?: AbortSignal
): Promise<void> {
  // If operator explicitly chose Tier 2 Chrome Gemini, run on-device first
  if (params.preferredTier === 'tier2_chrome') {
    const chromeRes = await runChromeLanguageModelPrompt(params.message, {
      route: params.pageContext?.route,
      agentId: params.agentId,
    });
    if (chromeRes.available && chromeRes.content) {
      onToken(chromeRes.content, chromeRes.content);
      onDone({
        sessionId: params.sessionId,
        content: chromeRes.content,
        citations: chromeRes.citations || [],
        telemetry: chromeRes.telemetry,
        tier: 'tier2_chrome',
      });
      return;
    }
  }

  let accumulated = '';
  let finalCitations: AiCitation[] = [];
  let finalTelemetry: Record<string, unknown> | undefined;
  let finalSessionId = params.sessionId;
  let finalTier: string | undefined;

  try {
    await apiStream(
      '/api/ai/chat/stream',
      params,
      (ev) => {
        if (typeof ev.sessionId === 'string') finalSessionId = ev.sessionId;
        if (typeof ev.tier === 'string') finalTier = ev.tier;
        if (ev.type === 'token' || typeof ev.delta === 'string') {
          const delta = String(ev.delta ?? ev.token ?? '');
          accumulated += delta;
          onToken(accumulated, delta);
        } else if (ev.type === 'citations' && Array.isArray(ev.citations)) {
          finalCitations = ev.citations as AiCitation[];
        } else if (ev.type === 'done' || ev.type === 'complete') {
          if (typeof ev.content === 'string' && ev.content.length > accumulated.length) {
            accumulated = ev.content;
            onToken(accumulated, '');
          }
          if (Array.isArray(ev.citations)) finalCitations = ev.citations as AiCitation[];
          if (ev.telemetry && typeof ev.telemetry === 'object') {
            finalTelemetry = ev.telemetry as Record<string, unknown>;
          }
        }
      },
      signal
    );

    onDone({
      sessionId: finalSessionId,
      content: accumulated,
      citations: finalCitations,
      telemetry: finalTelemetry,
      tier: finalTier || 'tier3_scf_engine',
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    const status = (err as { status?: number })?.status;
    // Fallback cleanly to POST /api/ai/chat if SSE endpoint returns 404/405/501
    if (status === 404 || status === 405 || status === 501 || !accumulated) {
      const res = await apiFetch<{
        sessionId?: string;
        content: string;
        citations?: AiCitation[];
        telemetry?: Record<string, unknown>;
        tier?: string;
      }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: params.sessionId,
          agentId: params.agentId,
          message: params.message,
          pageContext: params.pageContext,
        }),
        signal,
      });
      onToken(res.content, res.content);
      onDone({
        sessionId: res.sessionId,
        content: res.content,
        citations: res.citations || [],
        telemetry: res.telemetry,
        tier: res.tier || 'tier3_scf_engine',
      });
      return;
    }
    throw err;
  }
}

export function resolveActiveAiTier(
  serverStatus: ServerAiStatus | null,
  chromeStatus: ChromeLanguageModelStatus | null
): ActiveAiTierBadge {
  if (chromeStatus?.available) {
    return {
      tier: 'tier2_chrome',
      label: 'Chrome Gemini (On-Device)',
      detail: 'Tier 2 Browser-Native Gemini Nano + Server RBAC Citations (Zero-Key)',
      tone: 'cyan',
    };
  }
  if (serverStatus?.activeTier === 'tier1_google' || serverStatus?.tiers?.tier1Google?.connected) {
    return {
      tier: 'tier1_google',
      label: 'Google Account (OAuth/ADC)',
      detail: 'Tier 1 Sanctioned Keyless Google Identity / Vertex ADC',
      tone: 'blue',
    };
  }
  if (
    serverStatus?.activeTier === 'omlx' ||
    serverStatus?.state === 'local_model_verified' ||
    serverStatus?.tiers?.omlx?.available
  ) {
    return {
      tier: 'omlx',
      label: 'Local oMLX (Verified)',
      detail: serverStatus?.resolvedModelId || serverStatus?.displayModelName || 'Optional Local Loopback Model',
      tone: 'violet',
    };
  }
  return {
    tier: 'tier3_scf_engine',
    label: 'SCF AI Engine · Ready (Zero-Key)',
    detail: 'Tier 3 Always-On In-Process SCF 2026.3 FTS5 + BM25 + STRM Synthesis Engine',
    tone: 'emerald',
  };
}
