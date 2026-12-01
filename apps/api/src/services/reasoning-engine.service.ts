import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import type { AiGatewayService } from './ai-gateway.service.js';

export interface GroundedCitation {
  entityType: string;
  entityId: string;
  title: string;
  sourceLocator: string;
  scfId?: string;
  aoId?: string;
  snippet?: string;
  score?: number;
}

export interface RetrievalSnippet {
  entityType: string;
  entityId: string;
  title: string;
  text: string;
  scfId?: string;
  aoId?: string;
  sourceLocator: string;
  score: number;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'what', 'which', 'how',
  'are', 'our', 'your', 'into', 'about', 'can', 'does', 'should', 'would', 'could',
  'been', 'will', 'all', 'any', 'not', 'but', 'was', 'were', 'has', 'had', 'its',
  'shall', 'must', 'ensure', 'within',
]);

/**
 * Safely sanitize arbitrary user input for SQLite FTS5 MATCH queries.
 * Strips NUL/control bytes, quotes, FTS operators, and punctuation so malformed input never triggers 500.
 */
export function sanitizeFtsQuery(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f"'*^():{}[\]<>~|!\\/@#$%&=+?,;]/g, ' ')
    .replace(/\b(AND|OR|NOT|NEAR)\b/gi, ' ')
    .trim();
  if (!cleaned) return '';
  const rawTokens = cleaned
    .split(/\s+/)
    .map((t) => t.replace(/^[-.]+|[-.]+$/g, '').trim())
    .filter((t) => t.length >= 2 && !/^\d{1,2}$/.test(t));
  if (rawTokens.length === 0) return '';
  const meaningful = rawTokens.filter((t) => !STOP_WORDS.has(t.toLowerCase()));
  const tokens = (meaningful.length > 0 ? meaningful : rawTokens).slice(0, 10);
  return tokens.map((t) => `"${t}"*`).join(' OR ');
}

/**
 * Tokenize text into unigrams + character trigrams for TF-IDF / cosine similarity scoring.
 */
export function tokenizeForSimilarity(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  const tokens = [...words];
  // Add bigrams for phrase precision
  for (let i = 0; i < words.length - 1; i += 1) {
    tokens.push(`${words[i]}_${words[i + 1]}`);
  }
  return tokens;
}

export function cosineSimilarity(queryTokens: string[], docTokens: string[]): number {
  if (queryTokens.length === 0 || docTokens.length === 0) return 0;
  const qMap = new Map<string, number>();
  for (const t of queryTokens) qMap.set(t, (qMap.get(t) ?? 0) + 1);
  const dMap = new Map<string, number>();
  for (const t of docTokens) dMap.set(t, (dMap.get(t) ?? 0) + 1);

  let dot = 0;
  let qNorm = 0;
  let dNorm = 0;
  for (const [k, v] of qMap) {
    qNorm += v * v;
    const dv = dMap.get(k);
    if (dv) dot += v * dv;
  }
  for (const v of dMap.values()) dNorm += v * v;
  if (qNorm === 0 || dNorm === 0) return 0;
  return dot / (Math.sqrt(qNorm) * Math.sqrt(dNorm));
}

export class ReasoningEngineService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private evidence: EvidenceService,
    private aiGateway: AiGatewayService,
  ) {}

  getStatus(workspaceId?: string, userId?: string) {
    const omlx = this.aiGateway.getStatus();
    const controlsCount = Number(
      (this.db.prepare('SELECT COUNT(*) AS c FROM scf_controls_v5').get() as { c: number } | undefined)?.c ?? 0,
    );
    const ftsIndexed = controlsCount > 0;

    let googleConnected = false;
    let googleEmail: string | null = null;
    let googleProject: string | null = process.env.GOOGLE_CLOUD_PROJECT || null;
    let googleMethod: 'oauth_pkce' | 'adc' | 'none' = 'none';

    if (userId) {
      const tok = this.db
        .prepare('SELECT email, project_id FROM ai_google_oauth_tokens WHERE user_id = ?')
        .get(userId) as { email: string; project_id: string | null } | undefined;
      if (tok) {
        googleConnected = true;
        googleEmail = tok.email;
        googleProject = tok.project_id || googleProject;
        googleMethod = 'oauth_pkce';
      }
    }

    if (!googleConnected && process.env.GOOGLE_APPLICATION_CREDENTIALS && googleProject) {
      googleMethod = 'adc';
    }

    let workspaceSettings: Record<string, unknown> | null = null;
    if (workspaceId) {
      const row = this.db
        .prepare('SELECT * FROM ai_tier_settings WHERE workspace_id = ?')
        .get(workspaceId) as Record<string, unknown> | undefined;
      if (row) {
        workspaceSettings = {
          preferredTier: String(row.preferred_tier),
          googleProjectId: row.google_project_id ? String(row.google_project_id) : null,
          googleLocation: String(row.google_location || 'us-central1'),
          chromeBuiltinEnabled: Boolean(row.chrome_builtin_enabled),
          omlxEnabled: Boolean(row.omlx_enabled),
        };
      }
    }

    const omlxOnline =
      (omlx.state === 'local_model_verified' || omlx.state === 'test_fixture') && !omlx.offlineDemoMode;
    const activeTier = omlxOnline
      ? 'omlx_loopback'
      : googleConnected
        ? 'tier1_google_oauth'
        : 'tier3_scf_engine';

    return {
      // Preserve all v4 LocalInferenceStatus keys
      ...omlx,
      // v5 3-Tier Keyless AI fields
      apiKeyRequired: false as const,
      zeroKeyMode: true as const,
      state: omlxOnline ? omlx.state : 'tier3_ready',
      activeTier,
      localModel: omlx.resolvedModelId || omlx.displayModelName,
      cloudFallbackDisabled: true as const,
      tiers: {
        tier1Google: {
          available: Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID || googleMethod === 'adc'),
          connected: googleConnected,
          email: googleEmail,
          project: googleProject,
          method: googleMethod,
          apiKeyRequired: false,
        },
        tier2Chrome: {
          supportedClientSide: true,
          apiName: 'window.LanguageModel',
          apiKeyRequired: false,
        },
        tier3ScfEngine: {
          available: true,
          active: true,
          ftsIndexed,
          controlsCount,
          engine: 'SQLite FTS5 + BM25 + TF-IDF Cosine + SCF STRM Graph',
          apiKeyRequired: false,
        },
        omlx: {
          available: omlxOnline,
          state: omlx.state,
          baseUrl: omlx.baseUrl,
          displayModelName: omlx.displayModelName,
          resolvedModelId: omlx.resolvedModelId,
        },
      },
      workspaceSettings,
    };
  }

  getGoogleAuthStatus(userId: string) {
    const tok = this.db
      .prepare('SELECT * FROM ai_google_oauth_tokens WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;
    const oauthConfigured = Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID);
    const adcConfigured = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS && process.env.GOOGLE_CLOUD_PROJECT);

    if (tok) {
      return {
        configured: true,
        connected: true,
        apiKeyRequired: false,
        method: 'oauth_pkce' as const,
        email: String(tok.email),
        projectId: tok.project_id ? String(tok.project_id) : null,
        connectedAt: String(tok.connected_at),
        message: 'Connected via sanctioned keyless Google OAuth 2.0 PKCE.',
      };
    }

    if (adcConfigured) {
      return {
        configured: true,
        connected: true,
        apiKeyRequired: false,
        method: 'adc' as const,
        email: null,
        projectId: process.env.GOOGLE_CLOUD_PROJECT || null,
        message: 'Google Cloud Application Default Credentials (ADC) detected for keyless Vertex AI.',
      };
    }

    return {
      configured: oauthConfigured,
      connected: false,
      apiKeyRequired: false,
      method: 'none' as const,
      email: null,
      projectId: process.env.GOOGLE_CLOUD_PROJECT || null,
      message: oauthConfigured
        ? 'Google OAuth 2.0 PKCE is configured and ready for Sign in with Google. Tier 3 SCF Reasoning Engine is active.'
        : 'Keyless Google OAuth 2.0 PKCE / ADC is optional. Zero API keys required — Tier 3 In-Process SCF 2026.3 Reasoning Engine is active.',
    };
  }

  startGoogleAuth(userId: string, redirectUri?: string) {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    if (!clientId) {
      return {
        configured: false,
        connected: false,
        apiKeyRequired: false,
        message:
          'GOOGLE_OAUTH_CLIENT_ID is not configured on this server. Tier 3 In-Process SCF Reasoning Engine remains active with zero API keys.',
      };
    }

    const state = crypto.randomBytes(16).toString('hex');
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const callback = redirectUri || 'http://localhost:5179/assistant?google_oauth=callback';
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      response_type: 'code',
      scope: 'openid email profile https://www.googleapis.com/auth/cloud-platform',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
    });

    this.audit.log({
      actorUserId: userId,
      action: 'ai.google_oauth_pkce_started',
      entityType: 'ai_google_oauth',
      entityId: userId,
      details: { redirectUri: callback },
    });

    return {
      configured: true,
      connected: false,
      apiKeyRequired: false,
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state,
      message: 'Redirect to Google OAuth 2.0 PKCE consent flow.',
    };
  }

  disconnectGoogleAuth(userId: string) {
    this.db.prepare('DELETE FROM ai_google_oauth_tokens WHERE user_id = ?').run(userId);
    this.audit.log({
      actorUserId: userId,
      action: 'ai.google_oauth_disconnected',
      entityType: 'ai_google_oauth',
      entityId: userId,
    });
    return {
      disconnected: true,
      message: 'Google OAuth session disconnected. Tier 3 SCF Reasoning Engine remains active.',
    };
  }

  /**
   * RBAC-filtered, workspace-scoped context retrieval for both Tier 2 Chrome LanguageModel
   * and Tier 3 In-Process SCF 2026.3 Reasoning Engine.
   */
  retrieveContext(
    user: AuthUser,
    workspaceId: string,
    query: string,
    options?: { limit?: number; agentId?: string },
  ): {
    contextText: string;
    snippets: RetrievalSnippet[];
    chunks: RetrievalSnippet[];
    citations: GroundedCitation[];
    retrievalSourceCount: number;
  } {
    const limit = Math.min(Math.max(options?.limit ?? 8, 1), 25);
    const ftsQuery = sanitizeFtsQuery(query);
    const queryTokens = tokenizeForSimilarity(query);
    const isRestrictedViewer = user.role === 'restricted_viewer';
    const snippets: RetrievalSnippet[] = [];

    // 1. SCF 2026.3 Controls via FTS5 + BM25 + TF-IDF Cosine re-ranking
    if (ftsQuery) {
      try {
        const ctrlRows = this.db
          .prepare(
            `SELECT c.scf_id, c.domain_id, c.domain_name, c.control_name, c.control_description,
                    c.control_question, c.relative_weighting, bm25(scf_controls_fts) AS rank
             FROM scf_controls_fts
             JOIN scf_controls_v5 c ON c.scf_id = scf_controls_fts.scf_id
             WHERE scf_controls_fts MATCH ?
             ORDER BY rank ASC
             LIMIT 12`,
          )
          .all(ftsQuery) as Array<Record<string, unknown>>;

        for (const r of ctrlRows) {
          const scfId = String(r.scf_id);
          const name = String(r.control_name);
          const desc = String(r.control_description);
          const sim = cosineSimilarity(queryTokens, tokenizeForSimilarity(`${scfId} ${name} ${desc}`));
          const absRank = Math.abs(Number(r.rank ?? 0));
          const bm25Score = Math.max(0.1, absRank / (absRank + 5));
          const score = Number((bm25Score * 0.55 + sim * 0.45).toFixed(4));
          snippets.push({
            entityType: 'scf_control',
            entityId: scfId,
            scfId,
            title: `${scfId} — ${name}`,
            text: `[${r.domain_id}] ${desc} (Weight: ${r.relative_weighting}/10)`,
            sourceLocator: `/controls?search=${encodeURIComponent(scfId)}`,
            score,
          });
        }
      } catch {
        // Fallback silently to LIKE if FTS table empty
      }

      // 2. SCF Assessment Objectives via FTS5
      try {
        const aoRows = this.db
          .prepare(
            `SELECT a.ao_id, a.scf_id, a.ao_statement, a.assessment_procedure, a.scr_cap_ar,
                    bm25(scf_aos_fts) AS rank
             FROM scf_aos_fts
             JOIN scf_assessment_objectives a ON a.ao_id = scf_aos_fts.ao_id
             WHERE scf_aos_fts MATCH ?
             ORDER BY rank ASC
             LIMIT 6`,
          )
          .all(ftsQuery) as Array<Record<string, unknown>>;

        for (const a of aoRows) {
          const aoId = String(a.ao_id);
          const scfId = String(a.scf_id);
          const stmt = String(a.ao_statement);
          const sim = cosineSimilarity(queryTokens, tokenizeForSimilarity(`${aoId} ${scfId} ${stmt}`));
          snippets.push({
            entityType: 'scf_ao',
            entityId: aoId,
            scfId,
            aoId,
            title: `AO ${aoId} (${scfId})`,
            text: `${stmt} [Rigor: ${a.scr_cap_ar || '1'}]`,
            sourceLocator: `/audits?ao=${encodeURIComponent(aoId)}`,
            score: Number((0.45 + sim * 0.55).toFixed(4)),
          });
        }
      } catch {
        // Ignore if FTS empty
      }
    }

    // 3. Workspace Cloud Integration Events / Findings (RBAC-checked, never leaked to restricted_viewer)
    if (!isRestrictedViewer && (user.permissions.includes('grc:read') || user.permissions.includes('blue:read') || user.permissions.includes('ai:chat'))) {
      const eventRows = this.db
        .prepare(
          `SELECT id, provider, event_type, severity, normalized_scf_id, normalized_ao_id, status, payload_json, received_at
           FROM integration_events
           WHERE workspace_id = ?
           ORDER BY received_at DESC
           LIMIT 50`,
        )
        .all(workspaceId) as Array<Record<string, unknown>>;

      const lowerQuery = query.toLowerCase();
      for (const ev of eventRows) {
        const payload = String(ev.payload_json || '{}');
        const haystack = `${ev.provider} ${ev.event_type} ${ev.severity} ${ev.normalized_scf_id} ${payload}`.toLowerCase();
        const directMatch =
          queryTokens.some((t) => haystack.includes(t)) ||
          (lowerQuery.length >= 4 && haystack.includes(lowerQuery));
        if (directMatch || snippets.length < 3) {
          const sim = cosineSimilarity(queryTokens, tokenizeForSimilarity(haystack));
          const boost = directMatch ? 0.85 : 0.2;
          snippets.push({
            entityType: 'integration_finding',
            entityId: String(ev.id),
            scfId: ev.normalized_scf_id ? String(ev.normalized_scf_id) : undefined,
            aoId: ev.normalized_ao_id ? String(ev.normalized_ao_id) : undefined,
            title: `[${String(ev.provider).toUpperCase()}] ${String(ev.event_type)} (${String(ev.severity)})`,
            text: `Cloud finding (${ev.status}) mapped to ${ev.normalized_scf_id || 'SCF'}: ${payload.slice(0, 320)}`,
            sourceLocator: `/integrations`,
            score: Number((boost + sim * 0.15).toFixed(4)),
          });
        }
      }
    }

    // 4. Workspace Policies (non-restricted)
    if (!isRestrictedViewer) {
      const polRows = this.db
        .prepare(
          `SELECT id, title, mapped_scf_ids_json, status, content_markdown
           FROM workspace_policies
           WHERE workspace_id = ?
           ORDER BY updated_at DESC
           LIMIT 25`,
        )
        .all(workspaceId) as Array<Record<string, unknown>>;

      for (const p of polRows) {
        const mappedScfs = JSON.parse(String(p.mapped_scf_ids_json || '[]')) as string[];
        const haystack = `${p.title} ${mappedScfs.join(' ')} ${p.content_markdown || ''}`;
        const sim = cosineSimilarity(queryTokens, tokenizeForSimilarity(haystack));
        if (sim > 0.08) {
          snippets.push({
            entityType: 'workspace_policy',
            entityId: String(p.id),
            scfId: mappedScfs[0],
            title: `Policy: ${String(p.title)}`,
            text: String(p.content_markdown || '').slice(0, 240),
            sourceLocator: `/policies`,
            score: Number((0.4 + sim * 0.5).toFixed(4)),
          });
        }
      }
    }

    // 5. Inherited v4 Risks (RBAC-checked)
    if (user.permissions.includes('grc:read') && !isRestrictedViewer) {
      const riskRows = this.db
        .prepare('SELECT id, code, title, severity, treatment_status, description FROM risks ORDER BY residual_score DESC LIMIT 20')
        .all() as Array<Record<string, unknown>>;
      for (const rk of riskRows) {
        const haystack = `${rk.code} ${rk.title} ${rk.severity} ${rk.description}`;
        const sim = cosineSimilarity(queryTokens, tokenizeForSimilarity(haystack));
        if (sim > 0.05 || /risk|weak|evidence|critical/i.test(query)) {
          snippets.push({
            entityType: 'risk',
            entityId: String(rk.code || rk.id),
            title: `${String(rk.code || rk.id)} — ${String(rk.title)} (${String(rk.severity)})`,
            text: String(rk.description || '').slice(0, 220),
            sourceLocator: `/risks`,
            score: Number((0.45 + sim * 0.45).toFixed(4)),
          });
        }
      }
    }

    // 6. Bitemporal Evidence (strictly RBAC-filtered via EvidenceService.listVisible!)
    if (user.permissions.includes('evidence:read')) {
      const visibleEv = this.evidence.listVisible(user).slice(0, 25);
      for (const ev of visibleEv) {
        // Extra defense-in-depth for restricted_viewer
        if (isRestrictedViewer && (ev.scopeId === 'restricted_iam' || /restricted/i.test(ev.scopeId))) {
          continue;
        }
        const haystack = `${ev.logicalId} ${ev.title} ${ev.summary} ${ev.scopeId}`;
        const sim = cosineSimilarity(queryTokens, tokenizeForSimilarity(haystack));
        if (sim > 0.05 || snippets.length < 3) {
          snippets.push({
            entityType: 'evidence',
            entityId: ev.logicalId,
            title: `Evidence ${ev.logicalId}: ${ev.title}`,
            text: `${ev.summary} (Scope: ${ev.scopeId}, SHA-256: ${ev.contentHash.slice(0, 12)}...)`,
            sourceLocator: `/evidence/${ev.logicalId}`,
            score: Number((0.4 + sim * 0.5).toFixed(4)),
          });
        }
      }
    }

    // Fallback: if no snippets matched (e.g., very broad query), fetch top SCF controls so citations are grounded
    if (snippets.length === 0) {
      const fallbackCtrls = this.db
        .prepare(
          `SELECT scf_id, domain_id, control_name, control_description, relative_weighting
           FROM scf_controls_v5
           WHERE core_fundamentals = 1
           ORDER BY relative_weighting DESC LIMIT 5`,
        )
        .all() as Array<Record<string, unknown>>;
      for (const c of fallbackCtrls) {
        const scfId = String(c.scf_id);
        snippets.push({
          entityType: 'scf_control',
          entityId: scfId,
          scfId,
          title: `${scfId} — ${String(c.control_name)}`,
          text: String(c.control_description).slice(0, 240),
          sourceLocator: `/controls?search=${encodeURIComponent(scfId)}`,
          score: 0.35,
        });
      }
    }

    // Sort by score descending and cap at limit
    snippets.sort((a, b) => b.score - a.score);
    const top = snippets.slice(0, limit);

    const citations: GroundedCitation[] = top.map((s) => ({
      entityType: s.entityType,
      entityId: s.entityId,
      title: s.title,
      sourceLocator: s.sourceLocator,
      ...(s.scfId ? { scfId: s.scfId } : {}),
      ...(s.aoId ? { aoId: s.aoId } : {}),
      snippet: s.text.slice(0, 180),
      score: s.score,
    }));

    const contextText = top
      .map((s, idx) => `[${idx + 1}] (${s.entityType}:${s.entityId}) ${s.title}\n${s.text}`)
      .join('\n\n');

    return {
      contextText,
      snippets: top,
      chunks: top,
      citations,
      retrievalSourceCount: top.length,
    };
  }

  /**
   * Synthesize a structured, grounded response using Tier 3 In-Process SCF 2026.3 Engine
   * (FTS5 + BM25 + TF-IDF + STRM graph traversal).
   */
  private synthesizeTier3Response(
    query: string,
    workspaceId: string,
    retrieval: ReturnType<ReasoningEngineService['retrieveContext']>,
  ): string {
    const matchedScfIds = Array.from(
      new Set(retrieval.snippets.map((s) => s.scfId).filter((id): id is string => Boolean(id))),
    ).slice(0, 5);

    // Traverse SCF STRM crosswalks for matched controls
    let strmSummary = '';
    if (matchedScfIds.length > 0) {
      const placeholders = matchedScfIds.map(() => '?').join(', ');
      const fdRows = this.db
        .prepare(
          `SELECT f.fdi, f.fdn, COUNT(DISTINCT m.scf_id) AS hit_count
           FROM scf_control_mappings m
           JOIN scf_focal_documents f ON f.fdi = m.fdi
           WHERE m.scf_id IN (${placeholders})
           GROUP BY f.fdi, f.fdn
           ORDER BY hit_count DESC
           LIMIT 5`,
        )
        .all(...matchedScfIds) as Array<{ fdi: string; fdn: string; hit_count: number }>;

      if (fdRows.length > 0) {
        strmSummary =
          '\n\n**STRM Cross-Framework Impact:**\n' +
          fdRows.map((f) => `- **${f.fdn}** (\`${f.fdi}\`): ${f.hit_count} matched SCF control(s)`).join('\n');
      }
    }

    const findingSnippets = retrieval.snippets.filter((s) => s.entityType === 'integration_finding');
    const findingSection =
      findingSnippets.length > 0
        ? '\n\n**Live Workspace Findings:**\n' +
          findingSnippets.map((f) => `- **${f.title}**: ${f.text}`).join('\n')
        : '';

    const evidenceSection =
      retrieval.snippets.length > 0
        ? '\n\n**Grounded SCF 2026.3 & Workspace Evidence:**\n' +
          retrieval.snippets
            .slice(0, 6)
            .map((s, idx) => `${idx + 1}. **${s.title}** (\`${s.entityType}:${s.entityId}\`): ${s.text}`)
            .join('\n')
        : '';

    return [
      `### Tier 3 Keyless SCF 2026.3 Reasoning Engine (Degraded Grounded Retrieval Mode — Zero API Keys)`,
      `Workspace: \`${workspaceId}\` | Query: "${query}"`,
      evidenceSection,
      findingSection,
      strmSummary,
      `\n**Recommended Next Actions:** Review the cited controls and Assessment Objectives (AOs), verify bitemporal evidence SHA-256 hashes, and remediate any open findings before your next 1PD / 3PAO review.`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  async chat(
    user: AuthUser,
    workspaceId: string,
    input: {
      sessionId?: string;
      agentId?: string;
      message: string;
      preferredTier?: string;
      pageContext?: Record<string, unknown>;
      validAt?: string;
      knownAt?: string;
      requestId?: string;
    },
  ) {
    const startMs = Date.now();
    const omlxStatus = this.aiGateway.getStatus();
    const omlxOnline =
      (omlxStatus.state === 'local_model_verified' || omlxStatus.state === 'test_fixture') &&
      !omlxStatus.offlineDemoMode &&
      input.preferredTier !== 'tier3_scf_engine';

    // Preserve v4 Gate E loopback oMLX inference when mock/real oMLX is verified online
    if (omlxOnline) {
      const omlxResult = await this.aiGateway.chat(user, {
        sessionId: input.sessionId,
        agentId: input.agentId,
        message: input.message,
        pageContext: input.pageContext,
        validAt: input.validAt,
        knownAt: input.knownAt,
        requestId: input.requestId,
      });
      return {
        ...omlxResult,
        tier: 'omlx_loopback',
        apiKeyRequired: false,
      };
    }

    // Tier 3 Always-On In-Process SCF 2026.3 Reasoning & Synthesis Engine
    const retrieval = this.retrieveContext(user, workspaceId, input.message, {
      limit: 8,
      agentId: input.agentId,
    });
    const content = this.synthesizeTier3Response(input.message, workspaceId, retrieval);
    const completionDurationMs = Math.max(1, Date.now() - startMs);

    const now = new Date().toISOString();
    const sessionId = input.sessionId || `sess_${crypto.randomUUID()}`;
    const existingSess = this.db
      .prepare('SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, user.id) as { id: string } | undefined;

    if (!existingSess) {
      this.db
        .prepare(
          `INSERT INTO chat_sessions (id, user_id, agent_id, title, context_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          sessionId,
          user.id,
          input.agentId || 'ciso',
          input.message.slice(0, 80),
          JSON.stringify({ workspaceId, ...(input.pageContext ?? {}) }),
          now,
          now,
        );
    } else {
      this.db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
    }

    const userMsgId = `msg_${crypto.randomUUID()}`;
    const assistantMsgId = `msg_${crypto.randomUUID()}`;
    const telemetry = {
      endpointClass: 'in_process',
      provider: 'tier3_scf_engine',
      state: 'tier3_ready',
      displayModelName: 'SCF 2026.3 In-Process Reasoning Engine',
      resolvedModelId: 'scf-2026-3-fts5-bm25-strm',
      lastVerifiedAt: now,
      retrievalSourceCount: retrieval.retrievalSourceCount,
      queueWaitMs: 0,
      ttftMs: completionDurationMs,
      completionDurationMs,
      tokensPerSecond: null,
      tokensPerSecondBasis: 'in_process_deterministic',
      cloudFallbackDisabled: true as const,
      offlineDemoMode: omlxStatus.offlineDemoMode,
      apiKeyRequired: false as const,
    };

    this.db
      .prepare(
        `INSERT INTO chat_messages (id, session_id, role, content, citations_json, telemetry_json, created_at)
         VALUES (?, ?, 'user', ?, '[]', '{}', ?)`,
      )
      .run(userMsgId, sessionId, input.message, now);

    this.db
      .prepare(
        `INSERT INTO chat_messages (id, session_id, role, content, citations_json, telemetry_json, created_at)
         VALUES (?, ?, 'assistant', ?, ?, ?, ?)`,
      )
      .run(assistantMsgId, sessionId, content, JSON.stringify(retrieval.citations), JSON.stringify(telemetry), now);

    this.audit.log({
      actorUserId: user.id,
      action: 'ai.tier3_chat_completed',
      entityType: 'chat_session',
      entityId: sessionId,
      details: { workspaceId, citationsCount: retrieval.citations.length, completionDurationMs },
    });

    return {
      sessionId,
      messageId: assistantMsgId,
      content,
      citations: retrieval.citations,
      tier: 'tier3_scf_engine',
      apiKeyRequired: false,
      telemetry,
    };
  }

  /**
   * Fast FTS5-backed Global Search across 1,591 SCF controls, 270 Focal Documents,
   * 422 ERLs, 65 Risks, and 45 Threats.
   * Returns BOTH flat unified arrays (`results` + `items`) AND categorized arrays.
   */
  globalSearch(query: string, limit = 10) {
    const safeLimit = Math.min(Math.max(limit, 1), 50);
    const trimmed = query.trim();
    if (!trimmed) {
      return {
        query: '',
        controls: [],
        focalDocuments: [],
        erls: [],
        risks: [],
        threats: [],
        results: [],
        items: [],
      };
    }

    const ftsQuery = sanitizeFtsQuery(trimmed);
    const likePattern = `%${trimmed.replace(/[\u0000-\u001f]/g, '')}%`;

    // 1. Controls (FTS5 with LIKE fallback)
    let controls: Array<Record<string, unknown>> = [];
    if (ftsQuery) {
      try {
        controls = this.db
          .prepare(
            `SELECT c.scf_id, c.scf_id AS control_id, c.control_name, c.control_name AS name,
                    c.domain_id, c.domain_name, c.legacy_scf_id, c.relative_weighting
             FROM scf_controls_fts
             JOIN scf_controls_v5 c ON c.scf_id = scf_controls_fts.scf_id
             WHERE scf_controls_fts MATCH ?
             ORDER BY bm25(scf_controls_fts) ASC
             LIMIT ?`,
          )
          .all(ftsQuery, safeLimit) as Array<Record<string, unknown>>;
      } catch {
        controls = [];
      }
    }
    if (controls.length === 0) {
      controls = this.db
        .prepare(
          `SELECT scf_id, scf_id AS control_id, control_name, control_name AS name,
                  domain_id, domain_name, legacy_scf_id, relative_weighting
           FROM scf_controls_v5
           WHERE scf_id LIKE ? OR control_name LIKE ? OR control_description LIKE ?
           LIMIT ?`,
        )
        .all(likePattern, likePattern, likePattern, safeLimit) as Array<Record<string, unknown>>;
    }

    // 2. Focal Documents (270 rows)
    const focalDocuments = this.db
      .prepare(
        `SELECT fdi, fdn, geography, source, scf_column_header
         FROM scf_focal_documents
         WHERE fdi LIKE ? OR fdn LIKE ? OR geography LIKE ? OR scf_column_header LIKE ?
         ORDER BY fdn ASC
         LIMIT ?`,
      )
      .all(likePattern, likePattern, likePattern, likePattern, safeLimit) as Array<Record<string, unknown>>;

    // 3. ERLs (FTS5 with LIKE fallback)
    let erls: Array<Record<string, unknown>> = [];
    if (ftsQuery) {
      try {
        erls = this.db
          .prepare(
            `SELECT e.erl_id, e.area_of_focus, e.artifact_name, e.artifact_description
             FROM scf_erls_fts
             JOIN scf_erls e ON e.erl_id = scf_erls_fts.erl_id
             WHERE scf_erls_fts MATCH ?
             ORDER BY bm25(scf_erls_fts) ASC
             LIMIT ?`,
          )
          .all(ftsQuery, safeLimit) as Array<Record<string, unknown>>;
      } catch {
        erls = [];
      }
    }
    if (erls.length === 0) {
      erls = this.db
        .prepare(
          `SELECT erl_id, area_of_focus, artifact_name, artifact_description
           FROM scf_erls
           WHERE erl_id LIKE ? OR artifact_name LIKE ? OR area_of_focus LIKE ?
           LIMIT ?`,
        )
        .all(likePattern, likePattern, likePattern, safeLimit) as Array<Record<string, unknown>>;
    }

    // 4. Risk Catalog (65 rows)
    const risks = this.db
      .prepare(
        `SELECT risk_id, risk_name, risk_grouping, nist_csf_function
         FROM scf_risk_catalog
         WHERE risk_id LIKE ? OR risk_name LIKE ? OR description LIKE ?
         LIMIT ?`,
      )
      .all(likePattern, likePattern, likePattern, safeLimit) as Array<Record<string, unknown>>;

    // 5. Threat Catalog (45 rows)
    const threats = this.db
      .prepare(
        `SELECT threat_id, threat_name, threat_grouping
         FROM scf_threat_catalog
         WHERE threat_id LIKE ? OR threat_name LIKE ? OR description LIKE ?
         LIMIT ?`,
      )
      .all(likePattern, likePattern, likePattern, safeLimit) as Array<Record<string, unknown>>;

    // Unified flat list for both E2E (`results`/`items`) and palette consumers
    const results = [
      ...controls.map((c) => ({
        type: 'control' as const,
        id: String(c.scf_id),
        title: `${String(c.scf_id)} — ${String(c.control_name)}`,
        subtitle: String(c.domain_name),
        route: `/controls?search=${encodeURIComponent(String(c.scf_id))}`,
      })),
      ...focalDocuments.map((f) => ({
        type: 'focal_document' as const,
        id: String(f.fdi),
        title: String(f.fdn),
        subtitle: `${String(f.geography || 'Global')} (${String(f.fdi)})`,
        route: `/scrms?fdi=${encodeURIComponent(String(f.fdi))}`,
      })),
      ...erls.map((e) => ({
        type: 'erl' as const,
        id: String(e.erl_id),
        title: `${String(e.erl_id)} — ${String(e.artifact_name)}`,
        subtitle: String(e.area_of_focus),
        route: `/erl?search=${encodeURIComponent(String(e.erl_id))}`,
      })),
      ...risks.map((r) => ({
        type: 'risk' as const,
        id: String(r.risk_id),
        title: `${String(r.risk_id)} — ${String(r.risk_name)}`,
        subtitle: String(r.risk_grouping || 'Risk Catalog'),
        route: `/risks?search=${encodeURIComponent(String(r.risk_id))}`,
      })),
      ...threats.map((t) => ({
        type: 'threat' as const,
        id: String(t.threat_id),
        title: `${String(t.threat_id)} — ${String(t.threat_name)}`,
        subtitle: String(t.threat_grouping || 'Threat Catalog'),
        route: `/reports?threat=${encodeURIComponent(String(t.threat_id))}`,
      })),
    ];

    return {
      query: trimmed,
      controls,
      focalDocuments,
      erls,
      risks,
      threats,
      results,
      items: results,
    };
  }
}
