import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { Permission } from '@cisoteam/shared';
import type { ReportsService, EvidenceBinderFormat } from '../services/reports.service.js';
import type { GraphService } from '../services/graph.service.js';

export interface ReportsRouterDeps {
  reports: ReportsService;
  graph: GraphService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const StatisticalBodySchema = z.object({
  includeDomains: z.boolean().optional(),
  includeFrameworks: z.boolean().optional(),
  includeMateriality: z.boolean().optional(),
  domainId: z.string().optional(),
  fdi: z.string().optional(),
  minMaturity: z.number().min(0).max(5).optional(),
  status: z.string().optional(),
});

const VALID_BINDER_FORMATS = new Set<EvidenceBinderFormat>(['zip', 'xlsx', 'csv', 'json', 'md', 'html']);

export function createReportsRouter(deps: ReportsRouterDeps): Router {
  const router = Router();
  const { reports, graph, requireAuth, requirePerm, resolveWorkspace } = deps;

  // ============================================================================
  // EXECUTIVE & STATISTICAL REPORTS
  // ============================================================================

  router.get('/reports/executive', requireAuth, requirePerm('reports:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(reports.getExecutiveReport(req.workspaceId!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/reports/statistical', requireAuth, requirePerm('reports:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        reports.buildStatisticalReport(req.workspaceId!, {
          includeDomains: req.query.includeDomains !== 'false',
          includeFrameworks: req.query.includeFrameworks !== 'false',
          includeMateriality: req.query.includeMateriality !== 'false',
          domainId: typeof req.query.domainId === 'string' ? req.query.domainId : undefined,
          fdi: typeof req.query.fdi === 'string' ? req.query.fdi : undefined,
          minMaturity: req.query.minMaturity ? Number(req.query.minMaturity) : undefined,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.post('/reports/statistical', requireAuth, requirePerm('reports:read'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = StatisticalBodySchema.parse(req.body ?? {});
      res.json(reports.buildStatisticalReport(req.workspaceId!, parsed));
    } catch (err) {
      next(err);
    }
  });

  // ============================================================================
  // MULTI-FORMAT AUDITOR EVIDENCE BINDER (ZIP | XLSX | CSV | JSON | MD | HTML)
  // ============================================================================

  router.get(
    '/reports/evidence-binder',
    requireAuth,
    requirePerm('reports:export'),
    resolveWorkspace,
    async (req, res, next) => {
      try {
        const rawFmt = String(req.query.format || 'zip').toLowerCase() as EvidenceBinderFormat;
        if (!VALID_BINDER_FORMATS.has(rawFmt)) {
          res.status(400).json({
            error: `Unsupported evidence binder format '${rawFmt}'. Supported: zip, xlsx, csv, json, md, html.`,
          });
          return;
        }
        const out = await reports.generateEvidenceBinder(req.workspaceId!, rawFmt, req.authUser!);
        res.setHeader('Content-Type', out.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
        res.send(out.body);
      } catch (err) {
        next(err);
      }
    },
  );

  // ============================================================================
  // 1,591-NODE CONTROL ATLAS & NEIGHBORHOOD GRAPH ROUTES
  // ============================================================================

  router.get('/graph/atlas', requireAuth, requirePerm('grc:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        reports.queryControlAtlas(req.authUser!, req.workspaceId!, {
          domain: req.query.domain ? String(req.query.domain) : undefined,
          search: req.query.search ? String(req.query.search) : undefined,
          asOf: req.query.asOf ? String(req.query.asOf) : undefined,
          knownAt: req.query.knownAt ? String(req.query.knownAt) : undefined,
          maxNodes: req.query.maxNodes ? Number(req.query.maxNodes) : undefined,
          maxEdges: req.query.maxEdges ? Number(req.query.maxEdges) : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.get('/graph/neighborhood', requireAuth, requirePerm('grc:read'), (req, res, next) => {
    try {
      const nodeId = typeof req.query.nodeId === 'string' ? req.query.nodeId : '';
      res.json(reports.getGraphNeighborhood(nodeId));
    } catch (err) {
      next(err);
    }
  });

  router.get('/graph/compare', requireAuth, requirePerm('grc:read'), (req, res, next) => {
    try {
      const dateA = String(req.query.dateA || '2026-03-01T00:00:00.000Z');
      const dateB = String(req.query.dateB || new Date().toISOString());
      res.json(graph.compareDates(req.authUser!, dateA, dateB));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
