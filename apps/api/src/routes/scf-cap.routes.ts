import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { Permission } from '@cisoteam/shared';
import type { ScfCapService } from '../services/scf-cap.service.js';

export interface ScfCapRouterDeps {
  scfCap: ScfCapService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const Attest1pdSchema = z.object({
  assessmentId: z.string().optional(),
  track: z.string().optional(),
  attestorName: z.string().optional(),
  statement: z.string().optional(),
  targetFrameworks: z.array(z.string()).optional(),
});

const CreateAssessmentSchema = z.object({
  onePdId: z.string().optional(),
  track: z.string().optional(),
  title: z.string().optional(),
  threePaoWorkspaceId: z.string().optional(),
  targetFrameworks: z.array(z.string()).optional(),
  leadAssessorId: z.string().optional(),
});

const EitSchema = z.object({
  assessmentId: z.string().optional(),
  aoId: z.string().min(1),
  scfId: z.string().optional(),
  method: z.enum(['examine', 'interview', 'test']).optional(),
  result: z.string().optional(),
  status: z.string().optional(),
  notes: z.string().optional(),
  assessorNotes: z.string().optional(),
});

const CreateClarificationSchema = z.object({
  assessmentId: z.string().optional(),
  aoId: z.string().optional(),
  question: z.string().min(1),
});

const ResolveClarificationSchema = z.object({
  response: z.string().min(1),
});

const BackBriefSchema = z.object({
  assessmentId: z.string().optional(),
  cadence: z.string().optional(),
  summary: z.string().min(1),
  findingsCount: z.number().int().min(0).optional(),
});

const QcApproveSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'revisions_required']).optional(),
  notes: z.string().optional(),
  qcNotes: z.string().optional(),
  issueCertificate: z.boolean().optional(),
  track: z.string().optional(),
});

const IssueCertSchema = z.object({
  assessmentId: z.string().min(1),
  track: z.string().optional(),
  issuedBy3pao: z.string().optional(),
});

const DeficiencySchema = z.object({
  scfId: z.string().min(1),
  description: z.string().min(1),
  openedAt: z.string().optional(),
  certificateId: z.string().optional(),
  yearNumber: z.number().int().min(1).max(3).optional(),
});

const EvaluateClockSchema = z.object({
  asOf: z.string().optional(),
  asOfDate: z.string().optional(),
});

export function createScfCapRouter(deps: ScfCapRouterDeps): Router {
  const router = Router();
  const { scfCap, requireAuth, requirePerm, resolveWorkspace } = deps;

  // ============================================================================
  // PHASE 1 — FIRST PARTY DECLARATION (1PD)
  // ============================================================================

  router.get('/scf-cap/1pd/readiness', requireAuth, requirePerm('scf_cap:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scfCap.getReadiness(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/scf-cap/1pd/attestations', requireAuth, requirePerm('scf_cap:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scfCap.list1pdAttestations(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/scf-cap/1pd/attest', requireAuth, requirePerm('scf_cap:1pd'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = Attest1pdSchema.parse(req.body ?? {});
      res.status(201).json(scfCap.attest1pd(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // PHASE 2 — SCF-CAP ASSESSMENTS & CROSS-WORKSPACE 3PAO LINKAGE
  // ============================================================================

  router.get('/scf-cap/assessments', requireAuth, requirePerm('scf_cap:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scfCap.listAssessments(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/scf-cap/assessments', requireAuth, requirePerm('scf_cap:1pd'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CreateAssessmentSchema.parse(req.body ?? {});
      res.status(201).json(scfCap.createAssessment(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/scf-cap/assessments/:assessmentId', requireAuth, requirePerm('scf_cap:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scfCap.getAssessmentDetail(req.workspaceId!, String(req.params.assessmentId)));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // 3PAO ASSESSOR PORTAL (/api/assessor-portal/*)
  // ============================================================================

  router.get('/assessor-portal/dashboard', requireAuth, requirePerm('scf_cap:read'), resolveWorkspace, (req, res, next) => {
    try {
      const assessmentId = typeof req.query.assessmentId === 'string' ? req.query.assessmentId : undefined;
      res.json(scfCap.getAssessorPortalDashboard(req.workspaceId!, assessmentId));
    } catch (err) {
      next(err);
    }
  });

  // EIT evaluation — E2E route: POST /api/assessor-portal/assessments/:assessmentId/eit
  router.post(
    '/assessor-portal/assessments/:assessmentId/eit',
    requireAuth,
    requirePerm('scf_cap:assess'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = EitSchema.parse(req.body);
        res.status(201).json(
          scfCap.recordEitWorkpaper(req.workspaceId!, String(req.params.assessmentId), parsed, req.authUser!),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  // EIT evaluation — UI alias: POST /api/assessor-portal/aos/:id/evaluate
  router.post(
    '/assessor-portal/aos/:id/evaluate',
    requireAuth,
    requirePerm('scf_cap:assess'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = EitSchema.parse({
          ...req.body,
          aoId: req.body?.aoId || String(req.params.id),
        });
        const assessmentId = parsed.assessmentId;
        if (!assessmentId) {
          throw new Error('assessmentId is required');
        }
        res.status(200).json(
          scfCap.recordEitWorkpaper(req.workspaceId!, assessmentId, parsed, req.authUser!),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  // Clarifications — E2E route & UI alias
  router.post(
    '/assessor-portal/assessments/:assessmentId/clarifications',
    requireAuth,
    requirePerm('scf_cap:assess'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = CreateClarificationSchema.parse(req.body);
        res.status(201).json(
          scfCap.createClarification(req.workspaceId!, String(req.params.assessmentId), parsed, req.authUser!),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/assessor-portal/clarifications',
    requireAuth,
    requirePerm('scf_cap:assess'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = CreateClarificationSchema.parse(req.body);
        if (!parsed.assessmentId) {
          throw new Error('assessmentId is required');
        }
        res.status(201).json(
          scfCap.createClarification(req.workspaceId!, parsed.assessmentId, parsed, req.authUser!),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  // Resolve clarification — both OSA (/scf-cap/assessments/:assessmentId/clarifications/:clarificationId/resolve)
  // and 3PAO (/assessor-portal/clarifications/:id/resolve)
  router.post(
    '/assessor-portal/clarifications/:id/resolve',
    requireAuth,
    requirePerm('scf_cap:read'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = ResolveClarificationSchema.parse(req.body);
        res.json(scfCap.resolveClarification(req.workspaceId!, String(req.params.id), parsed.response, req.authUser!));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/scf-cap/assessments/:assessmentId/clarifications/:clarificationId/resolve',
    requireAuth,
    requirePerm('scf_cap:read'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = ResolveClarificationSchema.parse(req.body);
        res.json(
          scfCap.resolveClarification(
            req.workspaceId!,
            String(req.params.clarificationId),
            parsed.response,
            req.authUser!,
            String(req.params.assessmentId),
          ),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  // Back-Briefs — E2E route & UI alias
  router.post(
    '/assessor-portal/assessments/:assessmentId/back-briefs',
    requireAuth,
    requirePerm('scf_cap:assess'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = BackBriefSchema.parse(req.body);
        res.status(201).json(
          scfCap.logBackBrief(req.workspaceId!, String(req.params.assessmentId), parsed, req.authUser!),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/assessor-portal/back-briefs',
    requireAuth,
    requirePerm('scf_cap:assess'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = BackBriefSchema.parse(req.body);
        if (!parsed.assessmentId) {
          throw new Error('assessmentId is required');
        }
        res.status(201).json(
          scfCap.logBackBrief(req.workspaceId!, parsed.assessmentId, parsed, req.authUser!),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  // ============================================================================
  // ENFORCED SEPARATION OF DUTIES (SoD) QC GATE — BOTH ROUTE ALIASES
  // ============================================================================

  const handleQcApprove = (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = QcApproveSchema.parse(req.body ?? {});
      res.json(scfCap.approveQc(req.workspaceId!, String(req.params.assessmentId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  };

  router.post(
    '/scf-cap/assessments/:assessmentId/qc-approve',
    requireAuth,
    requirePerm('scf_cap:qc_review'),
    resolveWorkspace,
    handleQcApprove,
  );

  router.post(
    '/assessor-portal/assessments/:assessmentId/qc-approve',
    requireAuth,
    requirePerm('scf_cap:qc_review'),
    resolveWorkspace,
    handleQcApprove,
  );

  // ============================================================================
  // CERTIFICATES & SURVEILLANCE (180-DAY REMEDIATION CLOCK)
  // ============================================================================

  router.post(
    '/scf-cap/certificates/issue',
    requireAuth,
    requirePerm('scf_cap:certify'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = IssueCertSchema.parse(req.body);
        res.status(201).json(scfCap.issueCertificate(req.workspaceId!, parsed, req.authUser!));
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/scf-cap/surveillance', requireAuth, requirePerm('scf_cap:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scfCap.getSurveillance(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/scf-cap/surveillance/deficiencies',
    requireAuth,
    requirePerm('scf_cap:1pd'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = DeficiencySchema.parse(req.body);
        res.status(201).json(scfCap.logSurveillanceDeficiency(req.workspaceId!, parsed, req.authUser!));
      } catch (err) {
        next(err);
      }
    },
  );

  const requireSurveillanceWrite = (req: Request, res: Response, next: NextFunction) => {
    const perms = req.authUser?.permissions ?? [];
    if (!perms.includes('scf_cap:1pd') && !perms.includes('scf_cap:certify')) {
      res.status(403).json({ error: 'Permission denied: scf_cap:1pd or scf_cap:certify required' });
      return;
    }
    next();
  };

  router.post(
    '/scf-cap/surveillance/evaluate-clock',
    requireAuth,
    requirePerm('scf_cap:read'),
    requireSurveillanceWrite,
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = EvaluateClockSchema.parse(req.body ?? {});
        res.json(scfCap.evaluateSurveillanceClock(req.workspaceId!, parsed.asOfDate ?? parsed.asOf, req.authUser!));
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
