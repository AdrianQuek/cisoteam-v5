import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { BlsFirmSizeTierSchema, RiskAppetiteSchema, type Permission } from '@cisoteam/shared';
import type { ScrmsService } from '../services/scrms.service.js';

export interface ScrmsRouterDeps {
  scrms: ScrmsService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const ProfileUpsertSchema = z.object({
  industry: z.string().min(1).optional(),
  geographies: z.array(z.string()).optional(),
  blsSizeTier: BlsFirmSizeTierSchema.optional(),
  pretaxIncome: z.number().nonnegative().optional(),
  totalAssets: z.number().nonnegative().optional(),
  totalEquity: z.number().nonnegative().optional(),
  totalRevenue: z.number().nonnegative().optional(),
  riskAppetite: RiskAppetiteSchema.optional(),
  targetMaturity: z.number().int().min(0).max(5).optional(),
  selectedFdis: z.array(z.string()).optional(),
  selectedCoreBundles: z.array(z.string()).optional(),
});

const McrCalculateSchema = z.object({
  selectedFdis: z.array(z.string()).optional(),
  selectedCoreBundles: z.array(z.string()).optional(),
});

const McrOverrideSchema = z.object({
  scfId: z.string().min(1),
  action: z.enum(['add', 'exclude']),
  justification: z.string().trim().min(3, 'Mandatory justification (at least 3 characters) is required'),
});

const DsrDecisionBodySchema = z.object({
  decision: z.enum(['accept', 'accepted', 'reject', 'rejected', 'compensating']),
  justification: z.string().optional(),
  compensatingControlId: z.string().optional(),
  preMappedSlot: z.union([z.literal(1), z.literal(2)]).optional(),
});

const CompensatingBodySchema = z.object({
  compensatingControlId: z.string().optional(),
  preMappedSlot: z.union([z.literal(1), z.literal(2)]).optional(),
  justification: z.string().optional(),
});

const PptdfBodySchema = z.object({
  people: z.boolean().optional(),
  process: z.boolean().optional(),
  technology: z.boolean().optional(),
  data: z.boolean().optional(),
  facility: z.boolean().optional(),
  ownerName: z.string().optional(),
});

const MaturityUpsertSchema = z.object({
  peopleLevel: z.number().int().min(0).max(5),
  processLevel: z.number().int().min(0).max(5),
  technologyLevel: z.number().int().min(0).max(5),
  targetLevel: z.number().int().min(0).max(5).optional(),
  gapNotes: z.string().optional(),
});

const SdpUpsertSchema = z.object({
  sdpKey: z.string().min(1).optional(),
  scfId: z.string().optional(),
  label: z.string().min(1).optional(),
  value: z.string(),
  recommendedDefault: z.string().optional(),
});

export function createScrmsRouter(deps: ScrmsRouterDeps): Router {
  const router = Router();
  const { scrms, requireAuth, requirePerm, resolveWorkspace } = deps;

  // --- SCRMS Step 1: Organization & Obligation Profile ---
  router.get('/scrms/profile', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scrms.getProfile(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.put('/scrms/profile', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = ProfileUpsertSchema.parse(req.body);
      res.json(scrms.upsertProfile(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  // --- SCRMS Step 2: MCR Calculation & Governed Overrides ---
  router.get('/scrms/mcr', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scrms.getMcr(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/scrms/mcr/calculate', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = McrCalculateSchema.parse(req.body ?? {});
      res.json(scrms.calculateMcr(req.workspaceId!, req.authUser!, parsed));
    } catch (err) {
      next(err);
    }
  });

  router.post('/scrms/mcr/override', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = McrOverrideSchema.parse(req.body);
      res.json(scrms.overrideMcrControl(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  // --- SCRMS Step 3: 5-Factor Algorithmic DSR Engine ---
  router.post('/scrms/dsr/calculate', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scrms.calculateDsr(req.workspaceId!, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/scrms/dsr', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        scrms.listDsr(req.workspaceId!, {
          decision: typeof req.query.decision === 'string' ? req.query.decision : undefined,
          domainId: typeof req.query.domainId === 'string' ? req.query.domainId : undefined,
          minScore: req.query.minScore !== undefined ? Number(req.query.minScore) : undefined,
          limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
          offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.post('/scrms/dsr/:scfId/decide', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = DsrDecisionBodySchema.parse(req.body);
      const normalizedDecision: 'accept' | 'reject' | 'compensating' =
        parsed.decision === 'accepted'
          ? 'accept'
          : parsed.decision === 'rejected'
            ? 'reject'
            : parsed.decision;
      res.json(
        scrms.decideDsr(
          req.workspaceId!,
          String(req.params.scfId),
          {
            decision: normalizedDecision,
            justification: parsed.justification,
            compensatingControlId: parsed.compensatingControlId,
            preMappedSlot: parsed.preMappedSlot,
          },
          req.authUser!,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  // --- SCRMS Step 4: Compensating Controls, Risk Acceptances, PPTDF & MSR Lock ---
  router.post('/scrms/compensating/:scfId', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CompensatingBodySchema.parse(req.body ?? {});
      res.json(scrms.applyCompensatingControl(req.workspaceId!, String(req.params.scfId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/scrms/risk-acceptances', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json({ items: scrms.listRiskAcceptances(req.workspaceId!) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/scrms/risk-acceptances/:id/approve', requireAuth, requirePerm('scrms:lock'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scrms.approveRiskAcceptance(req.workspaceId!, String(req.params.id), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/scrms/msr', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scrms.getMsr(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/scrms/msr/:scfId/pptdf', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = PptdfBodySchema.parse(req.body);
      res.json(scrms.updatePptdf(req.workspaceId!, String(req.params.scfId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/scrms/msr/lock', requireAuth, requirePerm('scrms:lock'), resolveWorkspace, (req, res, next) => {
    try {
      res.status(201).json(scrms.lockMsr(req.workspaceId!, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/scrms/msr/snapshots', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json({ items: scrms.listSnapshots(req.workspaceId!) });
    } catch (err) {
      next(err);
    }
  });

  // --- Gap & SCR-CMM (L0-L5) Maturity Workbench ---
  router.get('/assessments/maturity/summary', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scrms.getMaturitySummary(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/assessments/maturity', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        scrms.listMaturity(req.workspaceId!, {
          domainId: typeof req.query.domainId === 'string' ? req.query.domainId : undefined,
          limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.put('/assessments/maturity/:scfId', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = MaturityUpsertSchema.parse(req.body);
      res.json(scrms.upsertMaturity(req.workspaceId!, String(req.params.scfId), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  // --- SCF Defined Parameters (SDPs) ---
  router.get('/assessments/sdps', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json({
        items: scrms.listSdps(req.workspaceId!),
        variableMap: scrms.getSdpVariableMap(req.workspaceId!),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/assessments/sdps', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = SdpUpsertSchema.extend({ sdpKey: z.string().min(1) }).parse(req.body);
      res.status(201).json(
        scrms.upsertSdp(
          req.workspaceId!,
          parsed.sdpKey,
          {
            scfId: parsed.scfId,
            label: parsed.label ?? parsed.sdpKey,
            value: parsed.value,
            recommendedDefault: parsed.recommendedDefault,
          },
          req.authUser!,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  router.put('/assessments/sdps/:sdpKey', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = SdpUpsertSchema.parse(req.body);
      const sdpKey = String(req.params.sdpKey);
      res.json(
        scrms.upsertSdp(
          req.workspaceId!,
          sdpKey,
          {
            scfId: parsed.scfId,
            label: parsed.label ?? sdpKey,
            value: parsed.value,
            recommendedDefault: parsed.recommendedDefault,
          },
          req.authUser!,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  router.delete('/assessments/sdps/:sdpKey', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(scrms.deleteSdp(req.workspaceId!, String(req.params.sdpKey), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
