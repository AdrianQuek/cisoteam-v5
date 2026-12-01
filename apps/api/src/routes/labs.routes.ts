import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { Permission } from '@cisoteam/shared';
import type { LabsService } from '../services/labs.service.js';
import { OscalService, OscalValidationError, type OscalDocType } from '../services/oscal.service.js';

export interface LabsRouterDeps {
  labs: LabsService;
  oscal: OscalService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const PolicyAnalyzeSchema = z.object({
  title: z.string().optional(),
  content: z.string().optional(),
  docxBase64: z.string().optional(),
});

const PolicyPromoteSchema = z.object({
  runId: z.string().optional(),
  title: z.string().optional(),
  content: z.string().optional(),
  scfIds: z.array(z.string()).optional(),
});

const CmmcPolicyAnalyzeSchema = PolicyAnalyzeSchema.extend({
  level: z.enum(['L1', 'L2', 'both']).optional(),
});

const CmmcTriageSchema = z.object({
  hasDodContracts: z.boolean().default(false),
  handlesFci: z.boolean().default(false),
  handlesCui: z.boolean().default(false),
  dfarsClauses: z.array(z.string()).optional(),
  usesCloudForCui: z.boolean().optional(),
  fedrampModerateEquivalent: z.boolean().optional(),
  subcontractorFlowdown: z.boolean().optional(),
  highValueAssetOrCriticalProgram: z.boolean().optional(),
  provisionWorkspaceScope: z.boolean().optional(),
});

const CmmcL1AffirmSchema = z.object({
  seniorOfficial: z.string().min(1),
  allMet: z.boolean().optional(),
  responses: z.record(z.string()).optional(),
  notes: z.string().optional(),
});

const SprsSchema = z.object({
  mode: z.enum(['all_unmet', 'all_met', 'workspace_current']).optional(),
  practiceStatuses: z
    .record(z.union([z.enum(['met', 'not_met', 'partial']), z.boolean()]))
    .optional(),
});

const SspSchema = z.object({
  systemName: z.string().min(1),
  cmmcLevel: z.string().optional(),
  systemOwner: z.string().optional(),
});

const PoamSchema = z.object({
  practiceId: z.string().min(1),
  scfId: z.string().optional(),
  weakness: z.string().min(1),
  remediationPlan: z.string().min(1),
  openedAt: z.string().optional(),
});

export function createLabsRouter(deps: LabsRouterDeps): Router {
  const router = Router();
  const { labs, oscal, requireAuth, requirePerm, resolveWorkspace } = deps;

  // ============================================================================
  // LAB 1 — SCF POLICY MAPPER
  // ============================================================================

  router.post(
    '/scf-policy-mapper/analyze',
    requireAuth,
    requirePerm('labs:use'),
    resolveWorkspace,
    async (req, res, next) => {
      try {
        const parsed = PolicyAnalyzeSchema.parse(req.body ?? {});
        const out = await labs.analyzeScfPolicy(req.workspaceId!, parsed, req.authUser!);
        res.json(out);
      } catch (err) {
        next(err);
      }
    },
  );

  const handlePromote = (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = PolicyPromoteSchema.parse(req.body ?? {});
      res.status(201).json(labs.promoteScfPolicyMapper(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  };

  router.post('/scf-policy-mapper/promote', requireAuth, requirePerm('labs:promote'), resolveWorkspace, handlePromote);
  router.post('/scf-policy-mapper/import', requireAuth, requirePerm('labs:promote'), resolveWorkspace, handlePromote);

  // ============================================================================
  // LAB 2 — CMMC POLICY MAPPER
  // ============================================================================

  router.post(
    '/cmmc-policy-mapper/analyze',
    requireAuth,
    requirePerm('labs:use'),
    resolveWorkspace,
    async (req, res, next) => {
      try {
        const parsed = CmmcPolicyAnalyzeSchema.parse(req.body ?? {});
        const out = await labs.analyzeCmmcPolicy(req.workspaceId!, parsed, req.authUser!);
        res.json(out);
      } catch (err) {
        next(err);
      }
    },
  );

  // ============================================================================
  // LAB 3 — CMMC TRIAGE BUDDY
  // ============================================================================

  router.post('/cmmc-triage/evaluate', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CmmcTriageSchema.parse(req.body ?? {});
      res.json(labs.evaluateCmmcTriage(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // LAB 4 — CMMC LEVEL 1 ASSESSMENT TOOL (58 AOs)
  // ============================================================================

  router.get('/cmmc-l1/objectives', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(labs.getCmmcL1Objectives(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/cmmc-l1/affirmation', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CmmcL1AffirmSchema.parse(req.body ?? {});
      res.status(201).json(labs.submitCmmcL1Affirmation(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // LAB 5 — AUDITGREMLIN (SPRS -203..+110, SSP, 180-DAY POA&M)
  // ============================================================================

  router.post('/audit-gremlin/sprs', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = SprsSchema.parse(req.body ?? {});
      res.json(labs.calculateSprsScore(req.workspaceId!, parsed));
    } catch (err) {
      next(err);
    }
  });

  router.post('/audit-gremlin/ssp', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = SspSchema.parse(req.body ?? {});
      res.status(201).json(labs.generateAuditGremlinSsp(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/audit-gremlin/poam', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(labs.listAuditGremlinPoams(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/audit-gremlin/poam', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = PoamSchema.parse(req.body ?? {});
      res.status(201).json(labs.createAuditGremlinPoam(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // LAB 6 — NIST OSCAL 1.1.2 BIDIRECTIONAL HUB (7 DOCUMENT TYPES)
  // ============================================================================

  router.get('/oscal/documents', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(oscal.listDocuments(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/oscal/export', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      const docType = String(req.query.type || 'catalog') as OscalDocType;
      const domain = typeof req.query.domain === 'string' ? req.query.domain : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const doc = oscal.exportDocument(req.workspaceId!, docType, req.authUser!, { domain, limit });
      res.json(doc);
    } catch (err) {
      if (err instanceof OscalValidationError) {
        res.status(400).json({ error: err.message, diagnostics: err.diagnostics, issues: err.diagnostics });
        return;
      }
      next(err);
    }
  });

  router.post('/oscal/import', requireAuth, requirePerm('labs:use'), resolveWorkspace, (req, res, next) => {
    try {
      const out = oscal.importDocument(req.workspaceId!, req.body, req.authUser!);
      res.status(201).json(out);
    } catch (err) {
      if (err instanceof OscalValidationError) {
        res.status(400).json({ error: err.message, diagnostics: err.diagnostics, issues: err.diagnostics });
        return;
      }
      next(err);
    }
  });

  return router;
}
