import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { Permission } from '@cisoteam/shared';
import type { ErlAoService } from '../services/erl-ao.service.js';
import type { SpectraBindingService } from '../services/spectra-binding.service.js';

export interface ErlAoRouterDeps {
  erlAo: ErlAoService;
  spectraBinding: SpectraBindingService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const UpdateErlSchema = z.object({
  status: z.enum(['requested', 'in_progress', 'provided', 'verified', 'not_applicable']).optional(),
  ownerName: z.string().optional(),
  notes: z.string().optional(),
});

const LinkEvidenceSchema = z.object({
  evidenceVersionId: z.string().optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
  content: z.record(z.unknown()).optional(),
  sourceLocator: z.string().optional(),
  validFrom: z.string().optional(),
  validTo: z.string().nullable().optional(),
});

const UpdateAoSchema = z.object({
  status: z.enum(['not_tested', 'in_progress', 'met', 'not_met', 'not_applicable']).optional(),
  methodExamine: z.boolean().optional(),
  methodInterview: z.boolean().optional(),
  methodTest: z.boolean().optional(),
  inherited: z.boolean().optional(),
  ccpVendorId: z.string().nullable().optional(),
  findingsNotes: z.string().optional(),
  assessorName: z.string().optional(),
});

const CreateBindingSchema = z.object({
  spectraModule: z.enum(['blue', 'red', 'purple']),
  spectraEntityType: z.string().min(1),
  spectraEntityId: z.string().min(1),
  scfId: z.string().min(1),
  aoId: z.string().optional(),
});

const TriggerEventSchema = z.object({
  spectraModule: z.enum(['blue', 'red', 'purple']),
  spectraEntityType: z.string().min(1),
  spectraEntityId: z.string().min(1),
  eventKind: z.enum(['gap', 'degraded', 'alert_escalated', 'finding_detected', 'retest_passed']),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  scfId: z.string().optional(),
  aoId: z.string().optional(),
  summary: z.string().min(1),
  details: z.record(z.unknown()).optional(),
  campaignId: z.string().optional(),
  correlationId: z.string().optional(),
  findingId: z.string().optional(),
});

export function createErlAoRouter(deps: ErlAoRouterDeps): Router {
  const router = Router();
  const { erlAo, spectraBinding, requireAuth, requirePerm, resolveWorkspace } = deps;

  // --- Scoped Evidence Request List (ERL) ---
  router.post('/erl/generate', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.status(201).json(erlAo.generateScopedErls(req.workspaceId!, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/erl', requireAuth, requirePerm('erl_ao:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        erlAo.listErls(req.workspaceId!, {
          areaOfFocus: typeof req.query.areaOfFocus === 'string' ? req.query.areaOfFocus : undefined,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
          limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
          offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.patch('/erl/:erlId', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = UpdateErlSchema.parse(req.body);
      res.json(erlAo.updateErl(req.workspaceId!, String(req.params.erlId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/erl/:erlId/evidence', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = LinkEvidenceSchema.parse(req.body ?? {});
      res.status(201).json(erlAo.linkErlEvidence(req.workspaceId!, String(req.params.erlId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  // --- Assessment Objective (EIT) Audit Workbench ---
  router.post('/audits/aos/generate', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.status(201).json(erlAo.generateScopedAos(req.workspaceId!, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/audits/aos/readiness', requireAuth, requirePerm('erl_ao:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(erlAo.getMultiFrameworkReadiness(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/audits/aos', requireAuth, requirePerm('erl_ao:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        erlAo.listAos(req.workspaceId!, {
          scrCapAr: typeof req.query.scrCapAr === 'string' ? req.query.scrCapAr : undefined,
          method: typeof req.query.method === 'string' ? req.query.method : undefined,
          inherited: typeof req.query.inherited === 'string' ? req.query.inherited : undefined,
          fdi: typeof req.query.fdi === 'string' ? req.query.fdi : undefined,
          owner: typeof req.query.owner === 'string' ? req.query.owner : undefined,
          scfId: typeof req.query.scfId === 'string' ? req.query.scfId : undefined,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          operationalFlag: typeof req.query.operationalFlag === 'string' ? req.query.operationalFlag : undefined,
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
          limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
          offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.patch('/audits/aos/:aoId', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = UpdateAoSchema.parse(req.body);
      res.json(erlAo.updateAo(req.workspaceId!, String(req.params.aoId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/audits/aos/:aoId/evidence', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = LinkEvidenceSchema.parse(req.body ?? {});
      res.status(201).json(erlAo.linkAoEvidence(req.workspaceId!, String(req.params.aoId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/audits/aos/:aoId/evidence', requireAuth, requirePerm('erl_ao:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        erlAo.listAoEvidence(req.workspaceId!, String(req.params.aoId), req.authUser!, {
          validAt: typeof req.query.validAt === 'string' ? req.query.validAt : undefined,
          knownAt: typeof req.query.knownAt === 'string' ? req.query.knownAt : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  // --- SPECTRA Closed-Loop AO Bindings ---
  router.get('/spectra/bindings/at-risk', requireAuth, requirePerm('erl_ao:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json({
        workspaceId: req.workspaceId,
        items: spectraBinding.listAtRiskAos(req.workspaceId!),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/spectra/bindings', requireAuth, requirePerm('erl_ao:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json({
        workspaceId: req.workspaceId,
        items: spectraBinding.listBindings(req.workspaceId!, {
          spectraModule: typeof req.query.spectraModule === 'string' ? req.query.spectraModule : undefined,
          scfId: typeof req.query.scfId === 'string' ? req.query.scfId : undefined,
          aoId: typeof req.query.aoId === 'string' ? req.query.aoId : undefined,
        }),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/spectra/bindings', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CreateBindingSchema.parse(req.body);
      res.status(201).json(spectraBinding.createBinding(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/spectra/bindings/trigger-event', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = TriggerEventSchema.parse(req.body);
      res.status(201).json(
        spectraBinding.handleSpectraGapEvent({
          ...parsed,
          workspaceId: req.workspaceId!,
          actorUserId: req.authUser!.id,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.delete('/spectra/bindings/:id', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(spectraBinding.deleteBinding(req.workspaceId!, String(req.params.id), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
