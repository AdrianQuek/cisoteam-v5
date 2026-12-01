import crypto from 'node:crypto';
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
  status: z.enum(['not_tested', 'in_progress', 'met', 'not_met', 'not_applicable', 'satisfied', 'not_satisfied']).optional(),
  method: z.enum(['examine', 'interview', 'test']).optional(),
  methodExamine: z.boolean().optional(),
  methodInterview: z.boolean().optional(),
  methodTest: z.boolean().optional(),
  inherited: z.boolean().optional(),
  ccpVendorId: z.string().nullable().optional(),
  findingsNotes: z.string().optional(),
  notes: z.string().optional(),
  assessorName: z.string().optional(),
  evidenceContent: z.record(z.unknown()).optional(),
});

const CreateBindingSchema = z.object({
  spectraModule: z.enum(['blue', 'red', 'purple']).optional(),
  sourceModule: z.enum(['blue', 'red', 'purple']).optional(),
  spectraEntityType: z.string().min(1).optional(),
  bindingType: z.string().min(1).optional(),
  spectraEntityId: z.string().min(1).optional(),
  sourceEntityId: z.string().min(1).optional(),
  scfId: z.string().min(1),
  aoId: z.string().optional(),
});

const TriggerEventSchema = z.object({
  spectraModule: z.enum(['blue', 'red', 'purple']).optional(),
  sourceModule: z.enum(['blue', 'red', 'purple']).optional(),
  spectraEntityType: z.string().min(1).optional(),
  spectraEntityId: z.string().min(1).optional(),
  sourceEntityId: z.string().min(1).optional(),
  eventKind: z.enum(['gap', 'degraded', 'alert_escalated', 'finding_detected', 'retest_passed']).optional(),
  outcome: z.string().optional(),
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
      let out = erlAo.listErls(req.workspaceId!, {
        areaOfFocus: typeof req.query.areaOfFocus === 'string' ? req.query.areaOfFocus : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
        offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
      });
      if (out.total === 0 && !req.query.status && !req.query.areaOfFocus && !req.query.q) {
        erlAo.generateScopedErls(req.workspaceId!, req.authUser!);
        out = erlAo.listErls(req.workspaceId!, {
          limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
          offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
        });
      }
      res.json(out);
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

  router.post('/audits/aos/verify-evidence', requireAuth, requirePerm('erl_ao:read'), resolveWorkspace, (req, res) => {
    const content = req.body?.content ?? {};
    const expectedSha256 = String(req.body?.expectedSha256 || '').trim().toLowerCase();
    const computedSha256 = crypto
      .createHash('sha256')
      .update(typeof content === 'string' ? content : JSON.stringify(content))
      .digest('hex');
    const valid = Boolean(expectedSha256) && computedSha256 === expectedSha256;
    res.status(200).json({
      valid,
      tampered: !valid,
      mismatch: !valid,
      expectedSha256,
      computedSha256,
      message: valid ? 'SHA-256 evidence digest verified intact.' : 'SHA-256 tamper verification failed: hash mismatch detected.',
    });
  });

  router.get('/audits/aos', requireAuth, requirePerm('erl_ao:read'), resolveWorkspace, (req, res, next) => {
    try {
      let out = erlAo.listAos(req.workspaceId!, {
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
      }) as { total?: number; items?: unknown[] };
      if ((out.total ?? out.items?.length ?? 0) === 0 && !req.query.status && !req.query.operationalFlag && !req.query.q) {
        if (typeof req.query.scfId === 'string' && req.query.scfId.trim()) {
          erlAo.ensureScopedAosForControl(req.workspaceId!, req.query.scfId.trim());
        } else {
          erlAo.generateScopedAos(req.workspaceId!, req.authUser!);
        }
        out = erlAo.listAos(req.workspaceId!, {
          scrCapAr: typeof req.query.scrCapAr === 'string' ? req.query.scrCapAr : undefined,
          method: typeof req.query.method === 'string' ? req.query.method : undefined,
          inherited: typeof req.query.inherited === 'string' ? req.query.inherited : undefined,
          fdi: typeof req.query.fdi === 'string' ? req.query.fdi : undefined,
          owner: typeof req.query.owner === 'string' ? req.query.owner : undefined,
          scfId: typeof req.query.scfId === 'string' ? req.query.scfId : undefined,
          limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
          offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
        }) as { total?: number; items?: unknown[] };
      }
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  const normalizeAoStatus = (s?: string) => {
    if (s === 'satisfied') return 'met' as const;
    if (s === 'not_satisfied') return 'not_met' as const;
    return s as 'not_tested' | 'in_progress' | 'met' | 'not_met' | 'not_applicable' | undefined;
  };

  router.patch('/audits/aos/:aoId', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = UpdateAoSchema.parse(req.body);
      res.json(
        erlAo.updateAo(
          req.workspaceId!,
          String(req.params.aoId),
          {
            status: normalizeAoStatus(parsed.status),
            methodExamine: parsed.methodExamine ?? (parsed.method === 'examine' ? true : undefined),
            methodInterview: parsed.methodInterview ?? (parsed.method === 'interview' ? true : undefined),
            methodTest: parsed.methodTest ?? (parsed.method === 'test' ? true : undefined),
            inherited: parsed.inherited,
            ccpVendorId: parsed.ccpVendorId,
            findingsNotes: parsed.findingsNotes ?? parsed.notes,
            assessorName: parsed.assessorName,
          },
          req.authUser!,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  router.post('/audits/aos/:aoId/assess', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      const aoId = String(req.params.aoId);
      const parsed = UpdateAoSchema.parse(req.body ?? {});
      const updated = erlAo.updateAo(
        req.workspaceId!,
        aoId,
        {
          status: normalizeAoStatus(parsed.status) ?? 'met',
          methodExamine: parsed.methodExamine ?? (parsed.method === 'examine' ? true : undefined),
          methodInterview: parsed.methodInterview ?? (parsed.method === 'interview' ? true : undefined),
          methodTest: parsed.methodTest ?? (parsed.method === 'test' ? true : undefined),
          inherited: parsed.inherited,
          ccpVendorId: parsed.ccpVendorId,
          findingsNotes: parsed.findingsNotes ?? parsed.notes,
          assessorName: parsed.assessorName,
        },
        req.authUser!,
      ) as Record<string, unknown>;

      let evidenceSha256: string | null = null;
      if (parsed.evidenceContent) {
        const linked = erlAo.linkAoEvidence(
          req.workspaceId!,
          aoId,
          {
            title: `AO Evidence — ${aoId}`,
            summary: parsed.notes ?? parsed.findingsNotes ?? `Assessed ${aoId}`,
            content: parsed.evidenceContent,
          },
          req.authUser!,
        ) as Record<string, unknown>;
        evidenceSha256 = String(linked.evidenceSha256 ?? linked.contentHash ?? linked.sha256 ?? '');
      }

      res.status(200).json({
        ...updated,
        evidenceSha256,
        sha256: evidenceSha256,
        reciprocalUpdated: updated.reciprocalUpdated ?? updated.reciprocalAosUpdated ?? [],
      });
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

  const requireSpectraWrite = (req: Request, res: Response, next: NextFunction) => {
    const perms = req.authUser?.permissions ?? [];
    if (
      !perms.includes('erl_ao:write') &&
      !perms.includes('purple:campaign_manage') &&
      !perms.includes('red:test_execute') &&
      !perms.includes('blue:detections_manage')
    ) {
      res.status(403).json({ error: 'Permission denied: erl_ao:write or SPECTRA operator permission required' });
      return;
    }
    next();
  };

  router.post('/spectra/bindings', requireAuth, requireSpectraWrite, resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CreateBindingSchema.parse(req.body);
      const spectraModule = parsed.spectraModule ?? parsed.sourceModule;
      const spectraEntityId = parsed.spectraEntityId ?? parsed.sourceEntityId;
      const spectraEntityType = parsed.spectraEntityType ?? parsed.bindingType ?? 'scenario';
      if (!spectraModule || !spectraEntityId) {
        res.status(400).json({ error: 'spectraModule/sourceModule and spectraEntityId/sourceEntityId are required' });
        return;
      }
      res.status(201).json(
        spectraBinding.createBinding(
          req.workspaceId!,
          {
            spectraModule,
            spectraEntityType,
            spectraEntityId,
            scfId: parsed.scfId,
            aoId: parsed.aoId,
          },
          req.authUser!,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  const handleSpectraEvent = (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = TriggerEventSchema.parse(req.body);
      const spectraModule = parsed.spectraModule ?? parsed.sourceModule ?? 'red';
      const spectraEntityId = parsed.spectraEntityId ?? parsed.sourceEntityId ?? 'spectra_event';
      const spectraEntityType = parsed.spectraEntityType ?? 'scenario';
      let eventKind = parsed.eventKind;
      if (!eventKind) {
        const out = (parsed.outcome || '').toLowerCase();
        if (/pass|verif|remediat|recover|validat|healthy|resolved/.test(out)) eventKind = 'retest_passed';
        else if (out.includes('degrad')) eventKind = 'degraded';
        else eventKind = 'gap';
      }
      res.status(201).json(
        spectraBinding.handleSpectraGapEvent({
          workspaceId: req.workspaceId!,
          spectraModule,
          spectraEntityType,
          spectraEntityId,
          eventKind,
          severity: parsed.severity,
          scfId: parsed.scfId,
          aoId: parsed.aoId,
          summary: parsed.summary,
          details: parsed.details,
          campaignId: parsed.campaignId,
          correlationId: parsed.correlationId,
          findingId: parsed.findingId,
          actorUserId: req.authUser!.id,
        }),
      );
    } catch (err) {
      next(err);
    }
  };

  router.post('/spectra/bindings/trigger-event', requireAuth, requireSpectraWrite, resolveWorkspace, handleSpectraEvent);
  router.post('/spectra/bindings/events', requireAuth, requireSpectraWrite, resolveWorkspace, handleSpectraEvent);

  router.delete('/spectra/bindings/:id', requireAuth, requirePerm('erl_ao:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(spectraBinding.deleteBinding(req.workspaceId!, String(req.params.id), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
