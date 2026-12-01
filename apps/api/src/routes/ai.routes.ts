import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { SPECIALIST_AGENTS, type Permission } from '@cisoteam/shared';
import type { AiGatewayService } from '../services/ai-gateway.service.js';
import type { ReasoningEngineService } from '../services/reasoning-engine.service.js';

export interface AiRouterDeps {
  ai: AiGatewayService;
  reasoning: ReasoningEngineService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requireMfaComplete: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const ChatBodySchema = z.object({
  sessionId: z.string().optional(),
  agentId: z.string().optional(),
  message: z.string().min(1),
  preferredTier: z.string().optional(),
  pageContext: z.record(z.unknown()).optional(),
  validAt: z.string().optional(),
  knownAt: z.string().optional(),
  requestId: z.string().optional(),
});

const RetrieveBodySchema = z.object({
  query: z.string().min(1),
  agentId: z.string().optional(),
  pageContext: z.record(z.unknown()).optional(),
  limit: z.number().int().min(1).max(25).optional(),
});

export function createAiRouter(deps: AiRouterDeps): Router {
  const router = Router();
  const { ai, reasoning, requireAuth, requireMfaComplete, requirePerm, resolveWorkspace } = deps;

  const blockVendor = (req: Request, res: Response, next: NextFunction) => {
    if (req.authUser?.role === 'vendor_user') {
      res.status(403).json({ error: 'Permission denied: vendor_user cannot access internal AI or catalog search' });
      return;
    }
    next();
  };

  // ============================================================================
  // 3-TIER KEYLESS AI STATUS & V4 COMPATIBILITY ROUTES
  // ============================================================================

  const handleStatus = (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(reasoning.getStatus(req.workspaceId, req.authUser?.id));
    } catch (err) {
      next(err);
    }
  };

  router.get('/ai/status', requireAuth, requireMfaComplete, blockVendor, resolveWorkspace, handleStatus);
  router.get('/ai/provider-status', requireAuth, requireMfaComplete, blockVendor, resolveWorkspace, handleStatus);

  router.post('/ai/probe', requireAuth, requireMfaComplete, blockVendor, resolveWorkspace, async (req, res, next) => {
    try {
      const probeStatus = await ai.probeHealth();
      const tierStatus = reasoning.getStatus(req.workspaceId, req.authUser?.id);
      // Preserve exact v4 `state` ('unavailable' | 'test_fixture' | 'local_model_verified') and `cloudFallbackDisabled`
      res.json({
        ...tierStatus,
        ...probeStatus,
        apiKeyRequired: false,
        zeroKeyMode: true,
        tiers: tierStatus.tiers,
        activeTier: tierStatus.activeTier,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/ai/offline-mode',
    requireAuth,
    requireMfaComplete,
    blockVendor,
    requirePerm('ai:admin'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
        ai.setOfflineDemoMode(enabled);
        res.json(reasoning.getStatus(req.workspaceId, req.authUser?.id));
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/ai/agents', requireAuth, requireMfaComplete, blockVendor, (_req, res) => {
    res.json({ agents: SPECIALIST_AGENTS });
  });

  // ============================================================================
  // TIER 1 — SANCTIONED KEYLESS GOOGLE OAUTH 2.0 PKCE / ADC
  // ============================================================================

  router.get('/ai/google-auth/status', requireAuth, requireMfaComplete, blockVendor, (req, res, next) => {
    try {
      res.json(reasoning.getGoogleAuthStatus(req.authUser!.id));
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai/google-auth/start', requireAuth, requireMfaComplete, blockVendor, (req, res, next) => {
    try {
      const body = z.object({ redirectUri: z.string().optional() }).parse(req.body ?? {});
      res.json(reasoning.startGoogleAuth(req.authUser!.id, body.redirectUri));
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai/google-auth/disconnect', requireAuth, requireMfaComplete, blockVendor, (req, res, next) => {
    try {
      res.json(reasoning.disconnectGoogleAuth(req.authUser!.id));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // RBAC-FILTERED RETRIEVAL (TIER 2 CHROME & TIER 3 ENGINE)
  // ============================================================================

  router.post('/ai/retrieve', requireAuth, requireMfaComplete, blockVendor, resolveWorkspace, (req, res, next) => {
    try {
      const body = RetrieveBodySchema.parse(req.body);
      res.json(
        reasoning.retrieveContext(req.authUser!, req.workspaceId!, body.query, {
          limit: body.limit,
          agentId: body.agentId,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // CHAT & SSE STREAMING (/api/ai/chat & /api/ai/chat/stream)
  // ============================================================================

  router.post('/ai/chat', requireAuth, requirePerm('ai:chat'), resolveWorkspace, async (req, res, next) => {
    try {
      const body = ChatBodySchema.parse(req.body);
      const out = await reasoning.chat(req.authUser!, req.workspaceId!, body);
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai/chat/stream', requireAuth, requirePerm('ai:chat'), resolveWorkspace, async (req, res, next) => {
    try {
      const body = ChatBodySchema.parse(req.body);
      const result = await reasoning.chat(req.authUser!, req.workspaceId!, body);

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');

      const text = result.content;
      const chunkSize = 96;
      for (let i = 0; i < text.length; i += chunkSize) {
        const delta = text.slice(i, i + chunkSize);
        res.write(
          `data: ${JSON.stringify({
            type: 'token',
            delta,
            token: delta,
            sessionId: result.sessionId,
            tier: result.tier,
          })}\n\n`,
        );
      }

      res.write(
        `data: ${JSON.stringify({
          type: 'citations',
          citations: result.citations,
        })}\n\n`,
      );

      res.write(
        `data: ${JSON.stringify({
          type: 'done',
          sessionId: result.sessionId,
          messageId: 'messageId' in result ? result.messageId : undefined,
          content: result.content,
          citations: result.citations,
          telemetry: result.telemetry,
          tier: result.tier,
          apiKeyRequired: false,
        })}\n\n`,
      );
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        next(err);
      } else {
        res.write(`data: ${JSON.stringify({ type: 'error', error: err instanceof Error ? err.message : 'Stream error' })}\n\n`);
        res.end();
      }
    }
  });

  router.post('/ai/cancel/:requestId', requireAuth, requirePerm('ai:chat'), (req, res) => {
    res.json({ cancelled: ai.cancelRequest(String(req.params.requestId)) });
  });

  router.get('/ai/sessions', requireAuth, requirePerm('ai:chat'), (req, res) => {
    res.json({ sessions: ai.listSessions(req.authUser!.id) });
  });

  router.get('/ai/sessions/:id/messages', requireAuth, requirePerm('ai:chat'), (req, res) => {
    res.json({ messages: ai.getSessionMessages(req.authUser!.id, String(req.params.id)) });
  });

  // ============================================================================
  // GLOBAL FTS5 UNIFIED SEARCH (/api/search/global)
  // ============================================================================

  router.get('/search/global', requireAuth, requireMfaComplete, blockVendor, (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const limit = req.query.limit ? Number(req.query.limit) : 10;
      res.json(reasoning.globalSearch(q, Number.isFinite(limit) ? limit : 10));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
