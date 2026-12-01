import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { BlsFirmSizeTierSchema, type Permission } from '@cisoteam/shared';
import { CORE_BUNDLE_COLUMNS, type ScrmsService, type RiskAppetite } from '../services/scrms.service.js';

export interface ScrmsRouterDeps {
  scrms: ScrmsService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

function normalizeCoreBundleCode(raw: string): string {
  if (CORE_BUNDLE_COLUMNS[raw]) return raw;
  const lower = raw.trim().toLowerCase();
  for (const [code, meta] of Object.entries(CORE_BUNDLE_COLUMNS)) {
    if (meta.label.toLowerCase() === lower || meta.label.toLowerCase().includes(lower) || lower.includes(code.replace('core_', ''))) {
      return code;
    }
  }
  return raw;
}

const ProfileUpsertSchema = z.object({
  industry: z.string().min(1).optional(),
  geographies: z.array(z.string()).optional(),
  blsSizeTier: BlsFirmSizeTierSchema.optional(),
  pretaxIncome: z.number().nonnegative().optional(),
  totalAssets: z.number().nonnegative().optional(),
  totalEquity: z.number().nonnegative().optional(),
  totalRevenue: z.number().nonnegative().optional(),
  financialMetrics: z
    .object({
      preTaxIncome: z.number().nonnegative().optional(),
      pretaxIncome: z.number().nonnegative().optional(),
      totalAssets: z.number().nonnegative().optional(),
      totalEquity: z.number().nonnegative().optional(),
      totalRevenue: z.number().nonnegative().optional(),
    })
    .optional(),
  riskAppetite: z.string().optional(),
  targetMaturity: z.number().int().min(0).max(5).optional(),
  selectedFdis: z.array(z.string()).optional(),
  focalDocumentIds: z.array(z.string()).optional(),
  selectedCoreBundles: z.array(z.string()).optional(),
  coreBundles: z.array(z.string()).optional(),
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
  decision: z.enum(['accept', 'accepted', 'reject', 'rejected', 'compensating', 'override']),
  justification: z.string().optional(),
  compensatingControlId: z.string().optional(),
  preMappedSlot: z.union([z.literal(1), z.literal(2)]).optional(),
  compensatingControlSlot: z.union([z.literal(1), z.literal(2)]).optional(),
  action: z.enum(['add', 'exclude']).optional(),
  pptdf: z
    .object({
      people: z.boolean().optional(),
      process: z.boolean().optional(),
      technology: z.boolean().optional(),
      data: z.boolean().optional(),
      facility: z.boolean().optional(),
    })
    .optional(),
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
  scfId: z.string().min(1).optional(),
  peopleLevel: z.number().int().min(0).max(5),
  processLevel: z.number().int().min(0).max(5),
  technologyLevel: z.number().int().min(0).max(5),
  targetLevel: z.number().int().min(0).max(5).optional(),
  gapNotes: z.string().optional(),
  notes: z.string().optional(),
});

const SdpUpsertSchema = z.object({
  sdpKey: z.string().min(1).optional(),
  key: z.string().min(1).optional(),
  scfId: z.string().optional(),
  label: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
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
      const fm = parsed.financialMetrics;
      const rawAppetite = parsed.riskAppetite?.trim().toLowerCase();
      let riskAppetite: RiskAppetite | undefined;
      if (rawAppetite !== undefined) {
        if (rawAppetite === 'conservative' || rawAppetite === 'moderate' || rawAppetite === 'aggressive') {
          riskAppetite = rawAppetite;
        } else {
          res.status(400).json({ error: `Invalid riskAppetite: ${parsed.riskAppetite}` });
          return;
        }
      }
      const selectedFdis = parsed.selectedFdis ?? parsed.focalDocumentIds;
      const rawBundles = parsed.selectedCoreBundles ?? parsed.coreBundles;
      const selectedCoreBundles = rawBundles ? rawBundles.map(normalizeCoreBundleCode) : undefined;

      const updated = scrms.upsertProfile(
        req.workspaceId!,
        {
          industry: parsed.industry,
          geographies: parsed.geographies,
          blsSizeTier: parsed.blsSizeTier,
          pretaxIncome: parsed.pretaxIncome ?? fm?.preTaxIncome ?? fm?.pretaxIncome,
          totalAssets: parsed.totalAssets ?? fm?.totalAssets,
          totalEquity: parsed.totalEquity ?? fm?.totalEquity,
          totalRevenue: parsed.totalRevenue ?? fm?.totalRevenue,
          riskAppetite,
          targetMaturity: parsed.targetMaturity,
          selectedFdis,
          selectedCoreBundles,
        },
        req.authUser!,
      );
      // Keep MCR synchronized whenever focal documents or CORE bundles are configured
      if ((selectedFdis && selectedFdis.length > 0) || (selectedCoreBundles && selectedCoreBundles.length > 0)) {
        scrms.calculateMcr(req.workspaceId!, req.authUser!, { selectedFdis, selectedCoreBundles });
      }
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  // --- SCRMS Step 2: MCR Calculation & Governed Overrides ---
  router.get('/scrms/mcr', requireAuth, requirePerm('scrms:read'), resolveWorkspace, (req, res, next) => {
    try {
      let mcr = scrms.getMcr(req.workspaceId!) as { total?: number; items?: unknown[] };
      if ((mcr.total ?? mcr.items?.length ?? 0) === 0) {
        const prof = scrms.getProfile(req.workspaceId!);
        if (prof.selectedFdis.length > 0 || prof.selectedCoreBundles.length > 0) {
          scrms.calculateMcr(req.workspaceId!, req.authUser!);
          mcr = scrms.getMcr(req.workspaceId!) as { total?: number; items?: unknown[] };
        }
      }
      res.json(mcr);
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
      let listed = scrms.listDsr(req.workspaceId!, {
        decision: typeof req.query.decision === 'string' ? req.query.decision : undefined,
        domainId: typeof req.query.domainId === 'string' ? req.query.domainId : undefined,
        minScore: req.query.minScore !== undefined ? Number(req.query.minScore) : undefined,
        limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
        offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
      }) as { total?: number; items?: unknown[] };
      if ((listed.total ?? listed.items?.length ?? 0) === 0 && !req.query.decision && !req.query.domainId) {
        scrms.calculateDsr(req.workspaceId!, req.authUser!);
        listed = scrms.listDsr(req.workspaceId!, {
          limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
          offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
        }) as { total?: number; items?: unknown[] };
      }
      res.json(listed);
    } catch (err) {
      next(err);
    }
  });

  router.post('/scrms/dsr/:scfId/decide', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = DsrDecisionBodySchema.parse(req.body);
      if (parsed.decision === 'override') {
        if (!parsed.justification || parsed.justification.trim().length < 3) {
          res.status(400).json({ error: 'Mandatory justification (at least 3 characters) is required for tailoring override' });
          return;
        }
        res.json(
          scrms.overrideMcrControl(
            req.workspaceId!,
            { scfId: String(req.params.scfId), action: parsed.action ?? 'exclude', justification: parsed.justification.trim() },
            req.authUser!,
          ),
        );
        return;
      }
      const normalizedDecision: 'accept' | 'reject' | 'compensating' =
        parsed.decision === 'accepted'
          ? 'accept'
          : parsed.decision === 'rejected'
            ? 'reject'
            : parsed.decision;
      if (normalizedDecision === 'reject' && (!parsed.justification || parsed.justification.trim().length < 3)) {
        res.status(400).json({ error: 'Mandatory justification is required when rejecting a DSR control' });
        return;
      }
      const out = scrms.decideDsr(
        req.workspaceId!,
        String(req.params.scfId),
        {
          decision: normalizedDecision,
          justification: parsed.justification,
          compensatingControlId: parsed.compensatingControlId,
          preMappedSlot: parsed.preMappedSlot ?? parsed.compensatingControlSlot,
        },
        req.authUser!,
      );
      if (normalizedDecision === 'accept' && parsed.pptdf) {
        scrms.updatePptdf(req.workspaceId!, String(req.params.scfId), parsed.pptdf, req.authUser!);
      }
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  // Unified MSR decision route alias: POST /api/scrms/msr/decisions
  router.post('/scrms/msr/decisions', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const scfId = String(req.body?.scfId || '').trim();
      if (!scfId) {
        res.status(400).json({ error: 'scfId is required' });
        return;
      }
      const parsed = DsrDecisionBodySchema.parse(req.body);
      if (parsed.decision === 'override') {
        if (!parsed.justification || parsed.justification.trim().length < 3) {
          res.status(400).json({ error: 'Mandatory justification (at least 3 characters) is required for MCR tailoring override' });
          return;
        }
        res.status(200).json(
          scrms.overrideMcrControl(
            req.workspaceId!,
            { scfId, action: parsed.action ?? 'exclude', justification: parsed.justification.trim() },
            req.authUser!,
          ),
        );
        return;
      }
      const normalizedDecision: 'accept' | 'reject' | 'compensating' =
        parsed.decision === 'accepted'
          ? 'accept'
          : parsed.decision === 'rejected'
            ? 'reject'
            : parsed.decision;
      if (normalizedDecision === 'reject' && (!parsed.justification || parsed.justification.trim().length < 3)) {
        res.status(400).json({ error: 'Mandatory justification is required when rejecting a DSR control' });
        return;
      }
      const out = scrms.decideDsr(
        req.workspaceId!,
        scfId,
        {
          decision: normalizedDecision,
          justification: parsed.justification,
          compensatingControlId: parsed.compensatingControlId,
          preMappedSlot: parsed.preMappedSlot ?? parsed.compensatingControlSlot,
        },
        req.authUser!,
      );
      if (normalizedDecision === 'accept' && parsed.pptdf) {
        scrms.updatePptdf(req.workspaceId!, scfId, parsed.pptdf, req.authUser!);
      }
      res.status(200).json(out);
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

  router.post('/assessments/maturity', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = MaturityUpsertSchema.parse(req.body);
      const scfId = parsed.scfId?.trim();
      if (!scfId) {
        res.status(400).json({ error: 'scfId is required' });
        return;
      }
      res.status(200).json(
        scrms.upsertMaturity(
          req.workspaceId!,
          scfId,
          {
            peopleLevel: parsed.peopleLevel,
            processLevel: parsed.processLevel,
            technologyLevel: parsed.technologyLevel,
            targetLevel: parsed.targetLevel,
            gapNotes: parsed.gapNotes ?? parsed.notes,
          },
          req.authUser!,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  router.put('/assessments/maturity/:scfId', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = MaturityUpsertSchema.parse(req.body);
      res.json(
        scrms.upsertMaturity(
          req.workspaceId!,
          String(req.params.scfId),
          {
            peopleLevel: parsed.peopleLevel,
            processLevel: parsed.processLevel,
            technologyLevel: parsed.technologyLevel,
            targetLevel: parsed.targetLevel,
            gapNotes: parsed.gapNotes ?? parsed.notes,
          },
          req.authUser!,
        ),
      );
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
      const parsed = SdpUpsertSchema.parse(req.body);
      const sdpKey = (parsed.sdpKey ?? parsed.key ?? '').trim();
      if (!sdpKey) {
        res.status(400).json({ error: 'sdpKey or key is required' });
        return;
      }
      res.status(201).json(
        scrms.upsertSdp(
          req.workspaceId!,
          sdpKey,
          {
            scfId: parsed.scfId,
            label: parsed.label ?? parsed.description ?? sdpKey,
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
