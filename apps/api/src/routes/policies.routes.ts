import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { PolicyBundleCodeSchema, type Permission } from '@cisoteam/shared';
import type { PolicyStudioService } from '../services/policy-studio.service.js';

export interface PoliciesRouterDeps {
  policies: PolicyStudioService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const BulkAdoptSchema = z.object({
  bundleCode: PolicyBundleCodeSchema.optional(),
  bundleId: z.string().min(1).optional(),
});

const OverridePolicySchema = z.object({
  title: z.string().min(1).optional(),
  contentMarkdown: z.string().min(1),
  mappedScfIds: z.array(z.string()).optional(),
  rationale: z.string().optional(),
});

const ImportPolicySchema = z.object({
  title: z.string().min(1),
  policyCode: z.string().optional(),
  docType: z.string().optional(),
  format: z.enum(['md', 'docx']),
  contentText: z.string().optional(),
  content: z.string().optional(),
  fileBase64: z.string().optional(),
  mappedScfIds: z.array(z.string()).optional(),
  scfId: z.string().optional(),
});

export function createPoliciesRouter(deps: PoliciesRouterDeps): Router {
  const router = Router();
  const { policies, requireAuth, requirePerm, resolveWorkspace } = deps;

  router.get('/bundles', requireAuth, requirePerm('policies:read'), resolveWorkspace, (_req, res, next) => {
    try {
      res.json({ items: policies.listBundles() });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', requireAuth, requirePerm('policies:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json({
        workspaceId: req.workspaceId,
        items: policies.listWorkspacePolicies(req.workspaceId!),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/bulk-adopt', requireAuth, requirePerm('policies:write'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = BulkAdoptSchema.parse(req.body);
      let resolvedCode = parsed.bundleCode;
      if (!resolvedCode && parsed.bundleId) {
        const bundles = policies.listBundles() as Array<{ id: string; code: string }>;
        const found = bundles.find((b) => b.id === parsed.bundleId || b.code === parsed.bundleId);
        resolvedCode = found?.code as typeof parsed.bundleCode;
      }
      if (!resolvedCode) {
        res.status(400).json({ error: 'bundleCode or valid bundleId is required' });
        return;
      }
      const out = policies.bulkAdoptBundle(req.workspaceId!, resolvedCode, req.authUser!);
      const wsPolicies = policies.listWorkspacePolicies(req.workspaceId!);
      res.status(201).json({ ...out, items: wsPolicies, policies: wsPolicies });
    } catch (err) {
      next(err);
    }
  });

  router.post('/import', requireAuth, requirePerm('policies:write'), resolveWorkspace, async (req, res, next) => {
    try {
      const parsed = ImportPolicySchema.parse(req.body);
      const mappedScfIds = parsed.mappedScfIds ?? (parsed.scfId ? [parsed.scfId] : undefined);
      const imported = await policies.importPolicy(
        req.workspaceId!,
        {
          title: parsed.title,
          policyCode: parsed.policyCode,
          docType: parsed.docType,
          format: parsed.format,
          contentText: parsed.contentText ?? parsed.content,
          fileBase64: parsed.fileBase64,
          mappedScfIds,
        },
        req.authUser!,
      );
      res.status(201).json(imported);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', requireAuth, requirePerm('policies:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(policies.getWorkspacePolicy(req.workspaceId!, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/adopt', requireAuth, requirePerm('policies:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(policies.adoptPolicy(req.workspaceId!, String(req.params.id), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  const handleOverride = (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = OverridePolicySchema.parse(req.body);
      res.json(policies.overridePolicy(req.workspaceId!, String(req.params.id), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  };
  router.put('/:id/override', requireAuth, requirePerm('policies:write'), resolveWorkspace, handleOverride);
  router.post('/:id/override', requireAuth, requirePerm('policies:write'), resolveWorkspace, handleOverride);

  router.get('/:id/diff', requireAuth, requirePerm('policies:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(policies.diffPolicy(req.workspaceId!, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/merge', requireAuth, requirePerm('policies:write'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(policies.mergePolicy(req.workspaceId!, String(req.params.id), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/approve', requireAuth, requirePerm('policies:approve'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(policies.approvePolicy(req.workspaceId!, String(req.params.id), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/export', requireAuth, requirePerm('policies:export'), resolveWorkspace, async (req, res, next) => {
    try {
      const rawFormat = String(req.query.format || 'md').toLowerCase();
      if (rawFormat !== 'docx' && rawFormat !== 'md' && rawFormat !== 'html') {
        res.status(400).json({ error: `Unsupported export format: ${rawFormat}. Supported: docx, md, html` });
        return;
      }
      const exported = await policies.exportPolicy(req.workspaceId!, String(req.params.id), rawFormat);
      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.buffer);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
