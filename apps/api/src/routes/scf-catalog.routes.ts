import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  LineagePreviewInputSchema,
  ScfCatalogControlsQuerySchema,
  type Permission,
} from '@cisoteam/shared';
import type { Db } from '../db/connection.js';
import type { WorkspaceService } from '../services/workspace.service.js';
import {
  SCF_2026_3_EXPECTED_SHA256,
  SCF_CC_BY_ND_ATTRIBUTION,
  type Scf20263ImporterService,
} from '../services/scf-2026-3-importer.js';

export interface ScfCatalogRouterDeps {
  db: Db;
  importer: Scf20263ImporterService;
  workspaces: WorkspaceService;
  defaultWorkbookPath: string;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const ImportWorkbookBodySchema = z.object({
  workbookPath: z.string().optional(),
  fileBase64: z.string().optional(),
  expectedSha256: z.string().optional(),
});

export function createScfCatalogRouter(deps: ScfCatalogRouterDeps): Router {
  const router = Router();
  const { db, importer, workspaces, defaultWorkbookPath, requireAuth, requirePerm, resolveWorkspace } = deps;
  const allowedCatalogDir = path.resolve(path.dirname(defaultWorkbookPath));

  router.post(
    '/import-workbook',
    requireAuth,
    requirePerm('scf_catalog:import'),
    async (req, res, next) => {
      let tempPath: string | null = null;
      try {
        const body = ImportWorkbookBodySchema.parse(req.body ?? {});
        let targetPath = defaultWorkbookPath;

        if (body.fileBase64) {
          const buf = Buffer.from(body.fileBase64, 'base64');
          tempPath = path.join(os.tmpdir(), `scf-upload-${crypto.randomBytes(6).toString('hex')}.xlsx`);
          await fs.promises.writeFile(tempPath, buf);
          targetPath = tempPath;
        } else if (body.workbookPath) {
          const resolved = path.resolve(body.workbookPath);
          if (!resolved.startsWith(allowedCatalogDir + path.sep)) {
            res.status(400).json({ error: 'Invalid workbookPath: must reside inside data/catalogs/' });
            return;
          }
          targetPath = resolved;
        }

        const result = await importer.importFromFile(targetPath, {
          expectedSha256: body.expectedSha256 ?? SCF_2026_3_EXPECTED_SHA256,
          actorUserId: req.authUser!.id,
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      } finally {
        if (tempPath) {
          await fs.promises.unlink(tempPath).catch(() => {});
        }
      }
    },
  );

  router.get('/catalog/summary', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (_req, res) => {
    res.json(importer.getCatalogSummary());
  });

  router.get('/catalog/controls', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = ScfCatalogControlsQuerySchema.parse(req.query);
      const result = importer.queryControls(parsed);
      res.json({ ...result, attribution: SCF_CC_BY_ND_ATTRIBUTION });
    } catch (err) {
      next(err);
    }
  });

  router.get('/catalog/controls/:scfId', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (req, res) => {
    const detail = importer.getControlDetail(String(req.params.scfId));
    if (!detail) {
      res.status(404).json({ error: `SCF control ${req.params.scfId} not found` });
      return;
    }
    res.json(detail);
  });

  router.get('/catalog/strm-query', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (req, res) => {
    const rawFdis = String(req.query.fdis || '');
    const fdis = rawFdis.split(',').map((s) => s.trim()).filter(Boolean);
    const mode = req.query.mode === 'intersection' ? 'intersection' : 'union';
    res.json(importer.queryStrmCrosswalk(fdis, mode));
  });

  router.get('/domains', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (_req, res) => {
    const items = db.prepare('SELECT * FROM scf_domains ORDER BY domain_number ASC').all();
    res.json({ total: items.length, items, attribution: SCF_CC_BY_ND_ATTRIBUTION });
  });

  router.get('/focal-documents', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (req, res) => {
    const geo = typeof req.query.geography === 'string' ? req.query.geography.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    let items = db.prepare('SELECT * FROM scf_focal_documents ORDER BY col_index ASC').all() as Array<
      Record<string, unknown>
    >;
    if (geo) {
      items = items.filter((d) => String(d.geography || '').toLowerCase().includes(geo.toLowerCase()));
    }
    if (q) {
      items = items.filter(
        (d) =>
          String(d.fdi || '').toLowerCase().includes(q) ||
          String(d.fdn || '').toLowerCase().includes(q) ||
          String(d.scf_column_header || '').toLowerCase().includes(q),
      );
    }
    res.json({ total: items.length, items, attribution: SCF_CC_BY_ND_ATTRIBUTION });
  });

  router.get('/risk-catalog', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (_req, res) => {
    const items = db.prepare('SELECT * FROM scf_risk_catalog ORDER BY risk_id ASC').all();
    res.json({ total: items.length, items, attribution: SCF_CC_BY_ND_ATTRIBUTION });
  });

  router.get('/threat-catalog', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (_req, res) => {
    const items = db.prepare('SELECT * FROM scf_threat_catalog ORDER BY threat_id ASC').all();
    res.json({ total: items.length, items, attribution: SCF_CC_BY_ND_ATTRIBUTION });
  });

  router.get('/privacy-principles', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (_req, res) => {
    const items = db.prepare('SELECT * FROM scf_privacy_principles ORDER BY id ASC').all();
    res.json({ total: items.length, items, attribution: SCF_CC_BY_ND_ATTRIBUTION });
  });

  router.get('/strm-errata', requireAuth, requirePerm('scf_catalog:read'), resolveWorkspace, (_req, res) => {
    const items = db.prepare('SELECT * FROM scf_strm_errata ORDER BY id ASC').all();
    res.json({ total: items.length, items, attribution: SCF_CC_BY_ND_ATTRIBUTION });
  });

  router.post(
    '/lineage/preview',
    requireAuth,
    requirePerm('scf_catalog:read'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = LineagePreviewInputSchema.parse(req.body);
        const wsId = parsed.workspaceId || req.workspaceId;
        if (!wsId) {
          res.status(403).json({ error: 'Permission denied: workspace context required' });
          return;
        }
        workspaces.assertWorkspaceAccess(wsId, req.authUser!.id);
        res.json(importer.previewLegacyLineageMigration(wsId, parsed.legacyControlIds));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/lineage/apply',
    requireAuth,
    requirePerm('grc:manage'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const parsed = LineagePreviewInputSchema.parse(req.body);
        const wsId = parsed.workspaceId || req.workspaceId;
        if (!wsId) {
          res.status(403).json({ error: 'Permission denied: workspace context required' });
          return;
        }
        workspaces.assertWorkspaceAccess(wsId, req.authUser!.id);
        res.json(importer.applyLegacyLineageMigration(wsId, parsed.legacyControlIds, req.authUser!.id));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/lineage/:migrationId/rollback',
    requireAuth,
    requirePerm('grc:manage'),
    resolveWorkspace,
    (req, res, next) => {
      try {
        const migrationId = String(req.params.migrationId);
        const rec = importer.getLineageMigration(migrationId);
        if (!rec) {
          res.status(404).json({ error: `Lineage migration ${migrationId} not found` });
          return;
        }
        workspaces.assertWorkspaceAccess(rec.workspace_id, req.authUser!.id);
        const rawHeader = req.headers['x-workspace-id'];
        const hasExplicitHeader =
          (Array.isArray(rawHeader) ? rawHeader[0]?.trim() : typeof rawHeader === 'string' ? rawHeader.trim() : '') !==
          '';
        if (hasExplicitHeader && req.workspaceId !== rec.workspace_id) {
          throw new Error(`Permission denied: no access to workspace ${rec.workspace_id}`);
        }
        res.json(
          importer.rollbackLegacyLineageMigration(
            migrationId,
            req.authUser!.id,
            hasExplicitHeader ? req.workspaceId : rec.workspace_id,
          ),
        );
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
