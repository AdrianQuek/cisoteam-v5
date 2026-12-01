import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { z } from 'zod';
import { type Permission } from '@cisoteam/shared';
import type { AppConfig } from './config.js';
import { openDatabase, createConsistentBackup, type Db } from './db/connection.js';
import { runMigrations } from './db/migrations.js';
import { AuditService } from './services/audit.service.js';
import { AuthService, type AuthUser } from './services/auth.service.js';
import { EvidenceService } from './services/evidence.service.js';
import { GraphService } from './services/graph.service.js';
import { AiGatewayService } from './services/ai-gateway.service.js';
import { GrcService } from './services/grc.service.js';
import { BlueService } from './services/blue.service.js';
import { RedService } from './services/red.service.js';
import { PurpleService } from './services/purple.service.js';
import { IsoService } from './services/iso.service.js';
import { LearningService } from './services/learning.service.js';
import { WorkspaceService } from './services/workspace.service.js';
import { Scf20263ImporterService } from './services/scf-2026-3-importer.js';
import { ScrmsService } from './services/scrms.service.js';
import { PolicyStudioService } from './services/policy-studio.service.js';
import { ErlAoService } from './services/erl-ao.service.js';
import { SpectraBindingService } from './services/spectra-binding.service.js';
import { IntegrationsService } from './services/integrations.service.js';
import { TprmService } from './services/tprm.service.js';
import { ScfCapService } from './services/scf-cap.service.js';
import { ReasoningEngineService } from './services/reasoning-engine.service.js';
import { LabsService } from './services/labs.service.js';
import { OscalService } from './services/oscal.service.js';
import { ReportsService } from './services/reports.service.js';
import { createWorkspaceMiddleware } from './middleware/workspace.js';
import { createWorkspacesRouter } from './routes/workspaces.routes.js';
import { createScfCatalogRouter } from './routes/scf-catalog.routes.js';
import { createScrmsRouter } from './routes/scrms.routes.js';
import { createPoliciesRouter } from './routes/policies.routes.js';
import { createErlAoRouter } from './routes/erl-ao.routes.js';
import { createIntegrationsRouter } from './routes/integrations.routes.js';
import { createTprmRouter } from './routes/tprm.routes.js';
import { createScfCapRouter } from './routes/scf-cap.routes.js';
import { createAiRouter } from './routes/ai.routes.js';
import { createLabsRouter } from './routes/labs.routes.js';
import { createReportsRouter } from './routes/reports.routes.js';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      sessionId?: string;
      sessionToken?: string;
      mfaVerified?: boolean;
      workspaceId?: string;
      workspaceRole?: string;
    }
  }
}

export interface AppContext {
  app: express.Express;
  db: Db;
  config: AppConfig;
  services: {
    audit: AuditService;
    auth: AuthService;
    evidence: EvidenceService;
    graph: GraphService;
    ai: AiGatewayService;
    grc: GrcService;
    blue: BlueService;
    red: RedService;
    purple: PurpleService;
    iso: IsoService;
    learning: LearningService;
    workspaces: WorkspaceService;
    scfImporter: Scf20263ImporterService;
    scrms: ScrmsService;
    policies: PolicyStudioService;
    erlAo: ErlAoService;
    spectraBinding: SpectraBindingService;
    integrations: IntegrationsService;
    tprm: TprmService;
    scfCap: ScfCapService;
    reasoning: ReasoningEngineService;
    labs: LabsService;
    oscal: OscalService;
    reports: ReportsService;
  };
  close: () => void;
}

export function createApp(config: AppConfig): AppContext {
  const db = openDatabase(config.databasePath);
  runMigrations(db);

  const audit = new AuditService(db);
  const auth = new AuthService(db, config, audit);
  const evidence = new EvidenceService(db, config.evidenceDir, audit);
  const graph = new GraphService(db);
  const ai = new AiGatewayService(db, config, audit, evidence);
  const grc = new GrcService(db, config, audit, evidence, graph);
  const blue = new BlueService(db, audit, evidence, graph);
  const red = new RedService(db, config, audit, evidence, blue, graph);
  const purple = new PurpleService(db, audit, evidence);
  const iso = new IsoService(db, audit, evidence);
  const learning = new LearningService(db, config, audit, ai);
  const workspaces = new WorkspaceService(db, audit);
  const scfImporter = new Scf20263ImporterService(db, audit);
  const scrms = new ScrmsService(db, audit);
  const policies = new PolicyStudioService(db, audit, scrms);
  const erlAo = new ErlAoService(db, audit, evidence);
  const spectraBinding = new SpectraBindingService(db, audit, evidence);
  const integrations = new IntegrationsService(db, audit, spectraBinding);
  const tprm = new TprmService(db, audit, evidence);
  const scfCap = new ScfCapService(db, audit);
  const reasoning = new ReasoningEngineService(db, audit, evidence, ai);
  const labs = new LabsService(db, audit);
  const oscal = new OscalService(db, audit);
  const reports = new ReportsService(db, audit, evidence, graph);

  // Wire strictly additive closed-loop SPECTRA AO binding hooks (non-fatal, preserves v4 Gates A-E)
  const spectraHook = (event: Parameters<SpectraBindingService['handleSpectraGapEvent']>[0]) => {
    spectraBinding.handleSpectraGapEvent(event);
  };
  blue.setSpectraBindingHook(spectraHook);
  red.setSpectraBindingHook(spectraHook);
  purple.setSpectraBindingHook(spectraHook);

  const resolveWorkspace = createWorkspaceMiddleware(workspaces, audit);

  const app = express();
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: config.corsOrigin, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: '25mb' }));

  // Simple in-memory rate limiter for auth endpoints
  const authHits = new Map<string, { count: number; resetAt: number }>();
  const authRateLimit = (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || 'local';
    const now = Date.now();
    const rec = authHits.get(key);
    if (!rec || rec.resetAt < now) {
      authHits.set(key, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    rec.count += 1;
    if (rec.count > 60) {
      return res.status(429).json({ error: 'Rate limit exceeded. Retry shortly.' });
    }
    next();
  };

  // Authentication middleware
  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    const token = bearer || (req.cookies?.cisoteam_session as string | undefined);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const sess = auth.getSession(token);
    if (!sess) {
      return res.status(401).json({ error: 'Session invalid, expired, or revoked' });
    }
    req.authUser = sess.user;
    req.sessionId = sess.sessionId;
    req.sessionToken = token;
    req.mfaVerified = sess.mfaVerified;
    next();
  };

  const requireMfaComplete = (req: Request, res: Response, next: NextFunction) => {
    if (req.authUser?.totpEnabled && !req.mfaVerified) {
      return res.status(403).json({ error: 'MFA verification required', requiresMfa: true });
    }
    next();
  };

  const requirePerm = (perm: Permission) => (req: Request, res: Response, next: NextFunction) => {
    if (!req.authUser) return res.status(401).json({ error: 'Authentication required' });
    if (req.authUser.totpEnabled && !req.mfaVerified) {
      return res.status(403).json({ error: 'MFA verification required', requiresMfa: true });
    }
    if (!auth.hasPermission(req.authUser, perm)) {
      audit.log({
        actorUserId: req.authUser.id,
        action: 'rbac.permission_denied',
        entityType: 'endpoint',
        entityId: req.path,
        outcome: 'denied',
        details: { requiredPermission: perm, role: req.authUser.role },
      });
      return res.status(403).json({ error: `Permission denied: ${perm} required` });
    }
    next();
  };

  const handle =
    (fn: (req: Request, res: Response) => Promise<void> | void) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await fn(req, res);
      } catch (err) {
        next(err);
      }
    };

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      product: 'CISOTeam v5.0',
      version: '5.0.0',
      timestamp: new Date().toISOString(),
      demoMode: config.demoMode,
      offlineMode: config.offlineMode,
      localInference: ai.getStatus(),
    });
  });

  // --- AUTH ROUTES ---
  app.post(
    '/api/auth/login',
    authRateLimit,
    handle(async (req, res) => {
      const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
      const result = await auth.login(body.email, body.password, req.headers['user-agent']);
      res.cookie('cisoteam_session', result.token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        maxAge: config.sessionTtlHours * 3600 * 1000,
      });
      res.json(result);
    })
  );

  app.post(
    '/api/auth/register',
    authRateLimit,
    handle(async (req, res) => {
      const body = z
        .object({
          email: z.string().email(),
          displayName: z.string().min(2),
          password: z.string().min(8),
        })
        .parse(req.body);
      const user = await auth.registerUser({ ...body, role: 'grc_analyst', accountType: 'standard' });
      res.status(201).json({ user });
    })
  );

  app.post(
    '/api/auth/logout',
    requireAuth,
    handle((req, res) => {
      if (req.sessionToken) auth.revokeSession(req.sessionToken, req.authUser?.id);
      res.clearCookie('cisoteam_session');
      res.json({ ok: true });
    })
  );

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.authUser, mfaVerified: req.mfaVerified });
  });

  app.post(
    '/api/auth/totp/setup',
    requireAuth,
    handle((req, res) => {
      res.json(auth.setupTotp(req.authUser!.id));
    })
  );

  app.post(
    '/api/auth/totp/verify',
    requireAuth,
    handle((req, res) => {
      const { code } = z.object({ code: z.string().min(4) }).parse(req.body);
      const ok = auth.verifyAndEnableTotp(req.authUser!.id, code, req.sessionId);
      if (!ok) {
        res.status(400).json({ error: 'Invalid TOTP or recovery code' });
        return;
      }
      res.json({ ok: true, mfaVerified: true });
    })
  );

  app.get('/api/admin/users', requireAuth, requirePerm('admin:users'), (_req, res) => {
    res.json({ users: auth.listUsers() });
  });

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requirePerm('admin:users'),
    handle((req, res) => {
      const body = z
        .object({
          role: z.string().optional(),
          accountType: z.enum(['standard', 'premium', 'administrator']).optional(),
          isActive: z.boolean().optional(),
        })
        .parse(req.body);
      const user = auth.updateUserRoleAndAccess(String(req.params.id), body, req.authUser!.id);
      res.json({ user });
    })
  );

  app.post(
    '/api/admin/users/:id/revoke-sessions',
    requireAuth,
    requirePerm('admin:users'),
    handle((req, res) => {
      auth.revokeAllUserSessions(String(req.params.id), req.authUser!.id);
      res.json({ ok: true });
    })
  );

  // --- GRC & SCF ROUTES ---
  app.get('/api/grc/dashboard', requireAuth, requirePerm('grc:read'), (_req, res) => {
    res.json(grc.getExecutiveDashboard());
  });

  app.get('/api/grc/controls', requireAuth, requirePerm('grc:read'), (req, res) => {
    res.json(
      grc.listControls({
        search: req.query.search ? String(req.query.search) : undefined,
        domain: req.query.domain ? String(req.query.domain) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        sortBy: req.query.sortBy ? String(req.query.sortBy) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 25,
      })
    );
  });

  app.get('/api/grc/controls/export', requireAuth, requirePerm('reports:export'), (req, res) => {
    const format = String(req.query.format || 'json');
    const data = grc.listControls({
      search: req.query.search ? String(req.query.search) : undefined,
      domain: req.query.domain ? String(req.query.domain) : undefined,
      pageSize: 200,
    });
    const items = data.items as Array<Record<string, unknown>>;
    if (format === 'csv') {
      const header = 'control_id,legacy_id,domain,name,status,maturity,owner';
      const lines = items.map(
        (c) =>
          `"${c.control_id}","${c.legacy_id ?? ''}","${c.domain}","${String(c.name).replace(/"/g, '""')}","${c.implementation_status}","${c.maturity_level}","${c.owner_name}"`
      );
      res.type('text/csv').send([header, ...lines].join('\n'));
      return;
    }
    res.json(data);
  });

  app.get('/api/grc/controls/:id', requireAuth, requirePerm('grc:read'), (req, res) => {
    const detail = grc.getControlDetail(String(req.params.id), req.authUser!);
    if (!detail) {
      res.status(404).json({ error: 'Control not found' });
      return;
    }
    res.json(detail);
  });

  app.put(
    '/api/grc/controls/:id/assessment',
    requireAuth,
    requirePerm('grc:assess'),
    handle((req, res) => {
      const body = z
        .object({
          implementationStatus: z.string(),
          maturityLevel: z.number().int().min(0).max(5),
          ownerName: z.string().min(1),
          notes: z.string().default(''),
          cadenceDays: z.number().int().positive().optional(),
        })
        .parse(req.body);
      res.json(grc.updateControlAssessment(String(req.params.id), body, req.authUser!));
    })
  );

  app.get('/api/grc/scf/status', requireAuth, requirePerm('frameworks:read'), (_req, res) => {
    res.json({
      activeVersion: grc.getActiveFrameworkVersion('SCF') ?? null,
      versions: grc.listFrameworkVersions(),
      updateCheck: grc.getScfUpdateStatus(),
    });
  });

  app.post(
    '/api/grc/scf/check-updates',
    requireAuth,
    requirePerm('frameworks:check_updates'),
    handle(async (req, res) => {
      const result = await grc.checkForScfUpdates(req.authUser!, {
        offlineOverride: req.body?.offlineOverride,
      });
      res.json(result);
    })
  );

  app.post(
    '/api/grc/scf/stage',
    requireAuth,
    requirePerm('frameworks:admin'),
    handle((req, res) => {
      res.status(201).json(grc.stageScfUpdate(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/grc/scf/apply',
    requireAuth,
    requirePerm('frameworks:admin'),
    handle((req, res) => {
      const body = z.object({ stagingId: z.string(), expectedDigest: z.string() }).parse(req.body);
      res.json(grc.applyStagedScfUpdate(req.authUser!, body.stagingId, body.expectedDigest));
    })
  );

  app.post(
    '/api/grc/scf/rollback',
    requireAuth,
    requirePerm('frameworks:admin'),
    handle((req, res) => {
      const body = z.object({ targetVersionId: z.string() }).parse(req.body);
      res.json(grc.rollbackFrameworkVersion(req.authUser!, body.targetVersionId));
    })
  );

  app.get('/api/grc/assets', requireAuth, requirePerm('grc:read'), (_req, res) => {
    res.json({ items: grc.listAssets() });
  });

  app.post(
    '/api/grc/assets',
    requireAuth,
    requirePerm('grc:manage'),
    handle((req, res) => {
      const body = z
        .object({
          code: z.string().min(2),
          name: z.string().min(2),
          assetType: z.string().min(2),
          businessUnit: z.string().min(2),
          ownerName: z.string().min(2),
          environment: z.string().optional(),
          criticality: z.string().optional(),
          exposureScore: z.number().optional(),
          description: z.string().optional(),
        })
        .parse(req.body);
      res.status(201).json(grc.createAsset(body, req.authUser!));
    })
  );

  app.get('/api/grc/risks', requireAuth, requirePerm('grc:read'), (_req, res) => {
    res.json({ items: grc.listRisks() });
  });

  app.post(
    '/api/grc/risks',
    requireAuth,
    requirePerm('grc:manage'),
    handle((req, res) => {
      const body = z
        .object({
          code: z.string().min(2),
          title: z.string().min(2),
          domain: z.string().min(2),
          assetId: z.string().nullable().optional(),
          controlInternalId: z.string().nullable().optional(),
          likelihood: z.number().int().min(1).max(5),
          impact: z.number().int().min(1).max(5),
          ownerName: z.string().min(2),
          description: z.string().optional(),
        })
        .parse(req.body);
      res.status(201).json(grc.createRisk(body, req.authUser!));
    })
  );

  app.get('/api/grc/incidents', requireAuth, requirePerm('grc:read'), (_req, res) => {
    res.json({ items: grc.listIncidents() });
  });

  app.post(
    '/api/grc/incidents/:id/transition',
    requireAuth,
    requirePerm('grc:manage'),
    handle((req, res) => {
      const body = z.object({ nextStatus: z.string(), note: z.string().default('') }).parse(req.body);
      res.json(grc.transitionIncident(String(req.params.id), body.nextStatus, body.note, req.authUser!));
    })
  );

  // --- BITEMPORAL EVIDENCE ROUTES (Section 11 & 24) ---
  app.get('/api/evidence', requireAuth, requirePerm('evidence:read'), (req, res) => {
    res.json({
      items: evidence.listVisible(req.authUser!, {
        sourceModule: req.query.sourceModule ? String(req.query.sourceModule) : undefined,
        sourceEntityId: req.query.sourceEntityId ? String(req.query.sourceEntityId) : undefined,
      }),
    });
  });

  app.get('/api/evidence/eligible', requireAuth, requirePerm('evidence:read'), (req, res) => {
    const validAt = String(req.query.validAt || new Date().toISOString());
    const knownAt = String(req.query.knownAt || new Date().toISOString());
    res.json({
      validAt,
      knownAt,
      items: evidence.queryEligible(req.authUser!, {
        sourceEntityType: req.query.sourceEntityType ? String(req.query.sourceEntityType) : undefined,
        sourceEntityId: req.query.sourceEntityId ? String(req.query.sourceEntityId) : undefined,
        scopeId: req.query.scopeId ? String(req.query.scopeId) : undefined,
        validAt,
        knownAt,
      }),
    });
  });

  app.post(
    '/api/evidence',
    requireAuth,
    requirePerm('evidence:write'),
    handle((req, res) => {
      res.status(201).json(evidence.createRevision(req.body, req.authUser!.id));
    })
  );

  app.post(
    '/api/evidence/:logicalId/correct',
    requireAuth,
    requirePerm('evidence:write'),
    handle((req, res) => {
      res.status(201).json(evidence.recordCorrection(String(req.params.logicalId), req.body, req.authUser!.id));
    })
  );

  app.get('/api/evidence/:versionId/verify', requireAuth, requirePerm('evidence:read'), (req, res) => {
    const item = evidence.getByVersionId(String(req.params.versionId), req.authUser!);
    if (!item) {
      res.status(404).json({ error: 'Evidence revision not found or access denied' });
      return;
    }
    res.json({ evidence: item, integrity: evidence.verifyIntegrity(item.versionId) });
  });

  app.post(
    '/api/evidence/claims',
    requireAuth,
    requirePerm('grc:assess'),
    handle((req, res) => {
      res.status(201).json(evidence.createClaimAndEvaluateGate(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/evidence/decisions/:id/review',
    requireAuth,
    requirePerm('evidence:review'),
    handle((req, res) => {
      const body = z
        .object({
          decision: z.enum(['approved', 'rejected']),
          rationale: z.string().min(3),
          expectedVersion: z.number().int().positive(),
        })
        .parse(req.body);
      res.json(evidence.recordHumanDecision(req.authUser!, String(req.params.id), body));
    })
  );

  app.get('/api/evidence/decisions/:id/replay', requireAuth, requirePerm('evidence:read'), (req, res) => {
    res.json(evidence.replayDecision(String(req.params.id), req.authUser!));
  });

  // --- SHARED KNOWLEDGE GRAPH / CONTROL ATLAS & 3-TIER KEYLESS AI ROUTES (M3 UPGRADED, V4 COMPATIBLE) ---
  app.use('/api', createReportsRouter({ reports, graph, requireAuth, requirePerm, resolveWorkspace }));
  app.use('/api', createAiRouter({ ai, reasoning, requireAuth, requireMfaComplete, requirePerm, resolveWorkspace }));

  // --- SPECTRABLUE ROUTES ---
  app.get('/api/blue/dashboard', requireAuth, requirePerm('blue:read'), (_req, res) => {
    res.json(blue.getDashboard());
  });

  app.get('/api/blue/sources', requireAuth, requirePerm('blue:read'), (_req, res) => {
    res.json({ items: blue.listTelemetrySources() });
  });

  app.post(
    '/api/blue/telemetry/ingest',
    requireAuth,
    requirePerm('blue:detections_manage'),
    handle((req, res) => {
      res.status(201).json(blue.ingestSyntheticEvents(req.authUser!, req.body));
    })
  );

  app.get('/api/blue/detections', requireAuth, requirePerm('blue:read'), (_req, res) => {
    res.json({ items: blue.listDetectionRules() });
  });

  app.post(
    '/api/blue/detections',
    requireAuth,
    requirePerm('blue:detections_manage'),
    handle((req, res) => {
      res.status(201).json(blue.createDetectionRule(req.authUser!, req.body));
    })
  );

  app.put(
    '/api/blue/detections/:id/logic',
    requireAuth,
    requirePerm('blue:detections_manage'),
    handle((req, res) => {
      const body = z.object({ logic: z.any(), changeNote: z.string().min(2) }).parse(req.body);
      res.json(blue.updateDetectionRuleLogic(req.authUser!, String(req.params.id), body.logic, body.changeNote));
    })
  );

  app.post(
    '/api/blue/detections/evaluate',
    requireAuth,
    requirePerm('blue:detections_manage'),
    handle((req, res) => {
      res.status(201).json(blue.evaluateDetection(req.authUser!, req.body));
    })
  );

  app.get('/api/blue/alerts', requireAuth, requirePerm('blue:read'), (_req, res) => {
    res.json({ items: blue.listAlerts() });
  });

  app.post(
    '/api/blue/alerts/:id/triage',
    requireAuth,
    requirePerm('blue:alerts_triage'),
    handle((req, res) => {
      res.json(blue.triageAlert(req.authUser!, String(req.params.id), req.body));
    })
  );

  app.post(
    '/api/blue/alerts/:id/promote',
    requireAuth,
    requirePerm('blue:alerts_triage'),
    handle((req, res) => {
      res.status(201).json(blue.promoteAlertToIncident(req.authUser!, String(req.params.id)));
    })
  );

  app.get('/api/blue/hunts', requireAuth, requirePerm('blue:read'), (_req, res) => {
    res.json({ items: blue.listThreatHunts() });
  });

  // --- SPECTRARED ROUTES ---
  app.get('/api/red/dashboard', requireAuth, requirePerm('red:read'), (_req, res) => {
    res.json(red.getDashboard());
  });

  app.get('/api/red/engagements', requireAuth, requirePerm('red:read'), (_req, res) => {
    res.json({ items: red.listEngagements() });
  });

  app.post(
    '/api/red/engagements',
    requireAuth,
    requirePerm('red:engagement_create'),
    handle((req, res) => {
      res.status(201).json(red.createEngagement(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/red/engagements/:id/transition',
    requireAuth,
    requirePerm('red:engagement_create'),
    handle((req, res) => {
      const { nextStatus } = z.object({ nextStatus: z.string() }).parse(req.body);
      res.json(red.transitionEngagement(req.authUser!, String(req.params.id), nextStatus));
    })
  );

  app.get('/api/red/scenarios', requireAuth, requirePerm('red:read'), (_req, res) => {
    res.json({ items: red.listScenarios() });
  });

  app.post(
    '/api/red/scenarios',
    requireAuth,
    requirePerm('red:test_author'),
    handle((req, res) => {
      res.status(201).json(red.createScenario(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/red/scenarios/:id/approve',
    requireAuth,
    requirePerm('red:test_approve'),
    handle((req, res) => {
      res.status(201).json(red.approveScenario(req.authUser!, String(req.params.id), req.body));
    })
  );

  app.post(
    '/api/red/execute',
    requireAuth,
    requirePerm('red:test_execute'),
    handle((req, res) => {
      const out = red.executeScenario(req.authUser!, req.body);
      res.status(out.allowed ? 201 : 403).json(out);
    })
  );

  app.get('/api/red/runs', requireAuth, requirePerm('red:read'), (_req, res) => {
    res.json({ items: red.listRuns() });
  });

  app.get('/api/red/findings', requireAuth, requirePerm('red:read'), (_req, res) => {
    res.json({ items: red.listFindings() });
  });

  app.get('/api/red/policy-decisions', requireAuth, requirePerm('red:read'), (_req, res) => {
    res.json({ items: red.listPolicyDecisions() });
  });

  // --- SPECTRAPURPLE ROUTES ---
  app.get('/api/purple/dashboard', requireAuth, requirePerm('purple:read'), (_req, res) => {
    res.json(purple.getDashboard());
  });

  app.post(
    '/api/purple/campaigns',
    requireAuth,
    requirePerm('purple:campaign_manage'),
    handle((req, res) => {
      res.status(201).json(purple.createCampaign(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/purple/correlate',
    requireAuth,
    requirePerm('purple:campaign_manage'),
    handle((req, res) => {
      res.status(201).json(purple.correlateRedBlue(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/purple/remediations',
    requireAuth,
    requirePerm('purple:campaign_manage'),
    handle((req, res) => {
      res.status(201).json(purple.createRemediation(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/purple/remediations/:id/transition',
    requireAuth,
    requirePerm('purple:campaign_manage'),
    handle((req, res) => {
      res.json(purple.transitionRemediation(req.authUser!, String(req.params.id), req.body));
    })
  );

  app.post(
    '/api/purple/retests',
    requireAuth,
    requirePerm('purple:campaign_manage'),
    handle((req, res) => {
      res.status(201).json(purple.recordRetest(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/purple/reports',
    requireAuth,
    requirePerm('purple:campaign_manage'),
    handle((req, res) => {
      const { campaignId } = z.object({ campaignId: z.string() }).parse(req.body);
      res.status(201).json(purple.generateAssuranceReport(req.authUser!, campaignId));
    })
  );

  app.get('/api/purple/reports', requireAuth, requirePerm('purple:read'), (_req, res) => {
    res.json({ items: purple.listReports() });
  });

  // --- ISO 27001 / 42001 PROGRAMME ROUTES (Section 25) ---
  app.get('/api/iso/programmes', requireAuth, requirePerm('iso:read'), (req, res) => {
    res.json({ items: iso.listProgrammes(req.authUser!) });
  });

  app.get('/api/iso/programmes/:id', requireAuth, requirePerm('iso:read'), (req, res) => {
    res.json(iso.getProgrammeDetail(req.authUser!, String(req.params.id)));
  });

  app.post(
    '/api/iso/documents/:id/transition',
    requireAuth,
    requirePerm('iso:manage'),
    handle((req, res) => {
      res.json(iso.transitionDocument(req.authUser!, String(req.params.id), req.body));
    })
  );

  app.patch(
    '/api/iso/soa/:id',
    requireAuth,
    requirePerm('iso:manage'),
    handle((req, res) => {
      res.json(iso.updateSoaEntry(req.authUser!, String(req.params.id), req.body));
    })
  );

  app.get('/api/iso/programmes/:id/export-soa', requireAuth, requirePerm('reports:export'), (req, res) => {
    const standard = String(req.query.standard || 'ISO/IEC 27001:2022');
    res.json(iso.exportSoA(req.authUser!, String(req.params.id), standard));
  });

  app.get('/api/iso/programmes/:id/export-auditor-pack', requireAuth, requirePerm('reports:export'), (req, res) => {
    res.json(iso.exportAuditorPack(req.authUser!, String(req.params.id)));
  });

  // --- LEARNING & RSI-0..9 ROUTES (Section 26) ---
  app.get('/api/learning/control-centre', requireAuth, requirePerm('learning:read'), (req, res) => {
    res.json(learning.getControlCentre(req.authUser!));
  });

  app.post(
    '/api/learning/sources/ingest',
    requireAuth,
    requirePerm('learning:review'),
    handle((req, res) => {
      res.status(201).json(learning.ingestSourceNotice(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/learning/feedback',
    requireAuth,
    requirePerm('learning:feedback'),
    handle((req, res) => {
      res.status(201).json(learning.submitFeedback(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/learning/feedback/:id/adjudicate',
    requireAuth,
    requirePerm('learning:review'),
    handle((req, res) => {
      res.json(learning.adjudicateFeedback(req.authUser!, String(req.params.id), req.body));
    })
  );

  app.post(
    '/api/learning/nightly/run',
    requireAuth,
    requirePerm('learning:review'),
    handle((req, res) => {
      res.json(learning.runNightlyConsolidation(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/learning/improvements/propose',
    requireAuth,
    requirePerm('learning:review'),
    handle((req, res) => {
      res.status(201).json(learning.proposeAndEvaluateImprovement(req.authUser!, req.body));
    })
  );

  app.post(
    '/api/learning/improvements/:id/release',
    requireAuth,
    requirePerm('learning:review'),
    handle((req, res) => {
      const { reviewNote } = z.object({ reviewNote: z.string().min(3) }).parse(req.body);
      res.json(learning.releaseImprovement(req.authUser!, String(req.params.id), reviewNote));
    })
  );

  app.post(
    '/api/learning/improvements/:id/rollback',
    requireAuth,
    requirePerm('learning:review'),
    handle((req, res) => {
      const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
      res.json(learning.rollbackImprovement(req.authUser!, String(req.params.id), reason));
    })
  );

  app.post(
    '/api/learning/study-sessions',
    requireAuth,
    requirePerm('learning:feedback'),
    handle((req, res) => {
      res.status(201).json(learning.recordStudySession(req.authUser!, req.body));
    })
  );

  // --- ADMIN AUDIT & BACKUP ---
  app.get('/api/admin/audit-log', requireAuth, requirePerm('admin:audit'), (req, res) => {
    res.json({ items: audit.list(Number(req.query.limit || 100)), chain: audit.verifyChain() });
  });

  app.post(
    '/api/admin/backup',
    requireAuth,
    requirePerm('admin:settings'),
    handle(async (req, res) => {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupDir = path.join(config.dataDir, 'backups', `backup-${stamp}`);
      const manifest = await createConsistentBackup(db, config.evidenceDir, backupDir);
      audit.log({
        actorUserId: req.authUser!.id,
        action: 'admin.backup_created',
        entityType: 'system',
        details: { backupDir, dbSha256: manifest.dbSha256, blobs: manifest.evidenceBlobs.length },
      });
      res.json({ backupDir, manifest });
    })
  );

  // --- V5.0 MULTI-WORKSPACE & SCF 2026.3 CATALOG ROUTES ---
  const defaultWorkbookPath = path.resolve(
    import.meta.dirname,
    '../../../data/catalogs/secure-controls-framework-scf-2026-3.xlsx',
  );
  app.use(
    '/api/workspaces',
    createWorkspacesRouter({ workspaces, scrms, requireAuth, requirePerm, resolveWorkspace }),
  );
  app.use(
    '/api/grc/scf',
    createScfCatalogRouter({
      db,
      importer: scfImporter,
      workspaces,
      defaultWorkbookPath,
      requireAuth,
      requirePerm,
      resolveWorkspace,
    }),
  );

  // --- V5.0 M2 CORE GRC ENGINES (SCRMS, POLICY STUDIO, ERL/AO, SPECTRA BINDING, INTEGRATIONS, TPRM) ---
  app.use('/api', createScrmsRouter({ scrms, requireAuth, requirePerm, resolveWorkspace }));
  app.use('/api/policies', createPoliciesRouter({ policies, requireAuth, requirePerm, resolveWorkspace }));
  app.use('/api', createErlAoRouter({ erlAo, spectraBinding, requireAuth, requirePerm, resolveWorkspace }));
  app.use('/api/integrations', createIntegrationsRouter({ integrations, requireAuth, requirePerm, resolveWorkspace }));
  app.use('/api', createTprmRouter({ tprm, requireAuth, requirePerm, resolveWorkspace }));

  // --- V5.0 M3 SCF-CAP 3PAO CERTIFICATION & 6 SCF CONNECT LABS ---
  app.use('/api', createScfCapRouter({ scfCap, requireAuth, requirePerm, resolveWorkspace }));
  app.use('/api/labs', createLabsRouter({ labs, oscal, requireAuth, requirePerm, resolveWorkspace }));

  // Centralized Error Handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', issues: err.issues });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Internal server error';
    const status = /permission|denied|prohibited|cannot approve|cannot verify|evidence-based closure|blocked|invalid.*transition/i.test(msg)
      ? 403
      : /not found/i.test(msg)
        ? 404
        : /invalid email|locked|conflict|stale/i.test(msg)
          ? 409
          : 400;
    res.status(status).json({ error: msg });
  });

  return {
    app,
    db,
    config,
    services: {
      audit,
      auth,
      evidence,
      graph,
      ai,
      grc,
      blue,
      red,
      purple,
      iso,
      learning,
      workspaces,
      scfImporter,
      scrms,
      policies,
      erlAo,
      spectraBinding,
      integrations,
      tprm,
      scfCap,
      reasoning,
      labs,
      oscal,
      reports,
    },
    close: () => db.close(),
  };
}
