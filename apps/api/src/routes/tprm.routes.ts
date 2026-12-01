import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { VendorCriticalityTierSchema, type Permission } from '@cisoteam/shared';
import type { TprmService } from '../services/tprm.service.js';

export interface TprmRouterDeps {
  tprm: TprmService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

function normalizeVendorTier(raw?: string): 'tier_1_critical' | 'tier_2_important' | 'tier_3_low' | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (s === 'tier_1_critical' || s.includes('tier 1') || s.includes('critical')) return 'tier_1_critical';
  if (s === 'tier_2_important' || s.includes('tier 2') || s.includes('important')) return 'tier_2_important';
  if (s === 'tier_3_low' || s.includes('tier 3') || s.includes('low')) return 'tier_3_low';
  return undefined;
}

function normalizeTprmTemplate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (s.includes('fundamental')) return 'core_fundamentals';
  if (s.includes('ai-enabled') || s.includes('ai_enabled')) return 'core_ai_enabled_ops';
  if (s.includes('ai model')) return 'core_ai_model_deploy';
  return raw;
}

const CreateVendorSchema = z.object({
  name: z.string().min(1),
  contactEmail: z.string().email().optional(),
  vendorWorkspaceId: z.string().nullable().optional(),
  workspaceId: z.string().nullable().optional(),
  criticalityTier: z.string().optional(),
  isCommonControlProvider: z.boolean().optional(),
  dataClassification: z.string().optional(),
  scrmTier: z.enum(['tier_1_strategic', 'tier_2_operational', 'tier_3_tactical']).optional(),
  inherentRiskScore: z.number().min(0).max(100).optional(),
  fourthPartyDependencies: z.array(z.string()).optional(),
});

const UpdateVendorSchema = z.object({
  name: z.string().min(1).optional(),
  contactEmail: z.string().email().optional(),
  vendorWorkspaceId: z.string().nullable().optional(),
  criticalityTier: VendorCriticalityTierSchema.optional(),
  isCommonControlProvider: z.boolean().optional(),
  dataClassification: z.string().optional(),
  scrmTier: z.enum(['tier_1_strategic', 'tier_2_operational', 'tier_3_tactical']).optional(),
  inherentRiskScore: z.number().min(0).max(100).optional(),
  status: z.string().optional(),
  residualRiskScore: z.number().min(0).max(100).optional(),
});

const AddDependencySchema = z.object({
  fourthPartyName: z.string().min(1),
  serviceType: z.string().min(1),
  criticality: z.string().optional(),
  notes: z.string().optional(),
});

const CreateAssessmentSchema = z.object({
  vendorId: z.string().min(1),
  templateCode: z.string().optional(),
  template: z.string().optional(),
  title: z.string().optional(),
  dueDate: z.string().optional(),
  scfIds: z.array(z.string()).optional(),
});

const ReviewItemSchema = z.object({
  reviewerStatus: z.enum(['pending', 'approved', 'needs_clarification', 'rejected']),
  createFinding: z.boolean().optional(),
  remediationDueDate: z.string().optional(),
});

const UpdateFindingSchema = z.object({
  status: z.enum(['open', 'in_remediation', 'closed', 'accepted']).optional(),
  remediationDueDate: z.string().optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
});

const VendorResponseSchema = z.object({
  responseStatus: z.enum(['met', 'partial', 'not_met', 'not_applicable']),
  responseText: z.string().optional(),
});

const VendorEvidenceSchema = z.object({
  title: z.string().min(1),
  summary: z.string().optional(),
  content: z.record(z.unknown()),
  sourceLocator: z.string().optional(),
});

const VendorFindingResponseSchema = z.object({
  vendorResponse: z.string().min(1),
});

export function createTprmRouter(deps: TprmRouterDeps): Router {
  const router = Router();
  const { tprm, requireAuth, requirePerm, resolveWorkspace } = deps;

  // ============================================================================
  // OSA TPRM & SCRM ROUTES (/api/tprm/*) — Blocked (403) for vendor_user
  // ============================================================================

  router.get('/tprm/vendors', requireAuth, requirePerm('tprm:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        tprm.listVendors(req.workspaceId!, {
          criticalityTier: typeof req.query.criticalityTier === 'string' ? req.query.criticalityTier : undefined,
          scrmTier: typeof req.query.scrmTier === 'string' ? req.query.scrmTier : undefined,
          isCcp: typeof req.query.isCcp === 'string' ? req.query.isCcp : undefined,
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.post('/tprm/vendors', requireAuth, requirePerm('tprm:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CreateVendorSchema.parse(req.body);
      const slug = parsed.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vendor';
      const created = tprm.createVendor(
        req.workspaceId!,
        {
          name: parsed.name,
          contactEmail: parsed.contactEmail ?? `security@${slug}.local`,
          vendorWorkspaceId: parsed.vendorWorkspaceId ?? parsed.workspaceId ?? null,
          criticalityTier: normalizeVendorTier(parsed.criticalityTier) ?? 'tier_2_important',
          isCommonControlProvider: parsed.isCommonControlProvider,
          dataClassification: parsed.dataClassification,
          scrmTier: parsed.scrmTier,
          inherentRiskScore: parsed.inherentRiskScore,
        },
        req.authUser!,
      ) as Record<string, unknown>;

      const vendorId = String(created.id);
      if (parsed.fourthPartyDependencies && parsed.fourthPartyDependencies.length > 0) {
        for (const depName of parsed.fourthPartyDependencies) {
          if (!depName.trim()) continue;
          tprm.addDependency(
            req.workspaceId!,
            vendorId,
            { fourthPartyName: depName.trim(), serviceType: 'Upstream Cloud / Infrastructure', criticality: 'high' },
            req.authUser!,
          );
        }
      }
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.get('/tprm/vendors/:vendorId', requireAuth, requirePerm('tprm:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(tprm.getVendor(req.workspaceId!, String(req.params.vendorId)));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/tprm/vendors/:vendorId', requireAuth, requirePerm('tprm:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = UpdateVendorSchema.parse(req.body);
      res.json(tprm.updateVendor(req.workspaceId!, String(req.params.vendorId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.delete('/tprm/vendors/:vendorId', requireAuth, requirePerm('tprm:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(tprm.deleteVendor(req.workspaceId!, String(req.params.vendorId), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/tprm/vendors/:vendorId/dependencies', requireAuth, requirePerm('tprm:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json({ items: tprm.listDependencies(req.workspaceId!, String(req.params.vendorId)) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/tprm/vendors/:vendorId/dependencies', requireAuth, requirePerm('tprm:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = AddDependencySchema.parse(req.body);
      res.status(201).json(tprm.addDependency(req.workspaceId!, String(req.params.vendorId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.delete(
    '/tprm/vendors/:vendorId/dependencies/:depId',
    requireAuth,
    requirePerm('tprm:write'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        res.json(
          tprm.deleteDependency(req.workspaceId!, String(req.params.vendorId), String(req.params.depId), req.authUser!),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/tprm/scrm-controls', requireAuth, requirePerm('tprm:read'), resolveWorkspace, (req, res, next) => {
    try {
      const rawTier = String(req.query.tier || 'all');
      const tier = rawTier === '1' || rawTier === '2' || rawTier === '3' ? rawTier : 'all';
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 100;
      res.json(tprm.listScrmControls(tier, limit));
    } catch (err) {
      next(err);
    }
  });

  router.get('/tprm/assessments', requireAuth, requirePerm('tprm:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        tprm.listAssessments(
          req.workspaceId!,
          typeof req.query.vendorId === 'string' ? req.query.vendorId : undefined,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  router.post('/tprm/assessments', requireAuth, requirePerm('tprm:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CreateAssessmentSchema.parse(req.body);
      const created = tprm.createAssessment(
        req.workspaceId!,
        {
          vendorId: parsed.vendorId,
          templateCode: normalizeTprmTemplate(parsed.templateCode ?? parsed.template),
          title: parsed.title,
          scfIds: parsed.scfIds,
        },
        req.authUser!,
      ) as Record<string, unknown>;
      const items = (created.items as unknown[] | undefined) ?? [];
      res.status(201).json({
        ...created,
        controlCount: created.totalItems ?? items.length,
        controls: items,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/tprm/assessments/:assessmentId', requireAuth, requirePerm('tprm:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(tprm.getAssessment(req.workspaceId!, String(req.params.assessmentId)));
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/tprm/assessments/:assessmentId/items/:itemId/review',
    requireAuth,
    requirePerm('tprm:write'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = ReviewItemSchema.parse(req.body);
        res.json(
          tprm.reviewAssessmentItem(
            req.workspaceId!,
            String(req.params.assessmentId),
            String(req.params.itemId),
            parsed,
            req.authUser!,
          ),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/tprm/assessments/:assessmentId/generate-findings',
    requireAuth,
    requirePerm('tprm:write'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const items = tprm.generateFindingsFromAssessment(
          req.workspaceId!,
          String(req.params.assessmentId),
          req.authUser!,
        );
        res.status(201).json({ createdCount: items.length, items });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/tprm/findings', requireAuth, requirePerm('tprm:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        tprm.listFindings(req.workspaceId!, {
          vendorId: typeof req.query.vendorId === 'string' ? req.query.vendorId : undefined,
          assessmentId: typeof req.query.assessmentId === 'string' ? req.query.assessmentId : undefined,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.patch('/tprm/findings/:findingId', requireAuth, requirePerm('tprm:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = UpdateFindingSchema.parse(req.body);
      res.json(tprm.updateFinding(req.workspaceId!, String(req.params.findingId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/tprm/rollup', requireAuth, requirePerm('tprm:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(tprm.getComplianceRollup(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // STRICTLY TENANT-ISOLATED VENDOR PORTAL (/api/vendor-portal/*)
  // ============================================================================

  router.get('/vendor-portal/assessments', requireAuth, requirePerm('tprm:vendor_portal'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(tprm.listVendorPortalAssessments(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/vendor-portal/assessments/:assessmentId',
    requireAuth,
    requirePerm('tprm:vendor_portal'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        res.json(tprm.getVendorPortalAssessment(req.workspaceId!, String(req.params.assessmentId)));
      } catch (err) {
        next(err);
      }
    },
  );

  const handleVendorResponse = (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = VendorResponseSchema.parse(req.body);
      res.json(
        tprm.submitVendorResponse(
          req.workspaceId!,
          String(req.params.assessmentId),
          String(req.params.itemId),
          parsed,
          req.authUser!,
        ),
      );
    } catch (err) {
      next(err);
    }
  };
  router.put(
    '/vendor-portal/assessments/:assessmentId/items/:itemId',
    requireAuth,
    requirePerm('tprm:vendor_portal'),
    resolveWorkspace,
    handleVendorResponse,
  );
  router.post(
    '/vendor-portal/assessments/:assessmentId/items/:itemId',
    requireAuth,
    requirePerm('tprm:vendor_portal'),
    resolveWorkspace,
    handleVendorResponse,
  );

  router.post(
    '/vendor-portal/assessments/:assessmentId/items/:itemId/evidence',
    requireAuth,
    requirePerm('tprm:vendor_portal'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = VendorEvidenceSchema.parse(req.body);
        res.status(201).json(
          tprm.uploadVendorEvidence(
            req.workspaceId!,
            String(req.params.assessmentId),
            String(req.params.itemId),
            parsed,
            req.authUser!,
          ),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/vendor-portal/assessments/:assessmentId/responses',
    requireAuth,
    requirePerm('tprm:vendor_portal'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const assessmentId = String(req.params.assessmentId);
        const detail = tprm.getVendorPortalAssessment(req.workspaceId!, assessmentId) as {
          items?: Array<{ id: string; scfId?: string; scf_id?: string }>;
        };
        const items = detail.items ?? [];
        const responses = Array.isArray(req.body?.responses) ? (req.body.responses as Array<Record<string, unknown>>) : [];
        let updatedCount = 0;

        for (const r of responses) {
          const scfId = String(r.scfId || r.scf_id || '');
          const match = items.find((i) => i.scfId === scfId || i.scf_id === scfId) ?? items[0];
          if (!match) continue;
          const rawStatus = String(r.status || r.responseStatus || 'met').toLowerCase();
          const responseStatus: 'met' | 'partial' | 'not_met' | 'not_applicable' =
            rawStatus === 'implemented' || rawStatus === 'met'
              ? 'met'
              : rawStatus === 'partial'
                ? 'partial'
                : rawStatus === 'not_applicable'
                  ? 'not_applicable'
                  : 'not_met';
          tprm.submitVendorResponse(
            req.workspaceId!,
            assessmentId,
            match.id,
            { responseStatus, responseText: String(r.narrative || r.responseText || '') },
            req.authUser!,
          );
          updatedCount += 1;
        }

        const artifacts = Array.isArray(req.body?.evidenceArtifacts)
          ? (req.body.evidenceArtifacts as Array<Record<string, unknown>>)
          : [];
        for (const a of artifacts) {
          const target = items[0];
          if (!target) break;
          tprm.uploadVendorEvidence(
            req.workspaceId!,
            assessmentId,
            target.id,
            {
              title: String(a.title || 'Vendor Evidence Artifact'),
              summary: String(a.erlId || ''),
              content: { erlId: a.erlId ?? null, content: a.content ?? '' },
            },
            req.authUser!,
          );
        }

        let attestation: Record<string, unknown> | null = null;
        if (req.body?.submitAttestation) {
          attestation = tprm.submitVendorAttestation(req.workspaceId!, assessmentId, req.authUser!);
        }

        res.status(200).json({
          assessmentId,
          updatedCount,
          evidenceCount: artifacts.length,
          attested: Boolean(attestation),
          attestation,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/vendor-portal/assessments/:assessmentId/attest',
    requireAuth,
    requirePerm('tprm:vendor_portal'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        res.json(tprm.submitVendorAttestation(req.workspaceId!, String(req.params.assessmentId), req.authUser!));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/vendor-portal/findings/:findingId/respond',
    requireAuth,
    requirePerm('tprm:vendor_portal'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = VendorFindingResponseSchema.parse(req.body);
        res.json(tprm.respondToVendorFinding(req.workspaceId!, String(req.params.findingId), parsed, req.authUser!));
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
