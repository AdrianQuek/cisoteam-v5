import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { Permission } from '@cisoteam/shared';
import {
  SUPPORTED_INTEGRATION_PROVIDERS,
  type IntegrationsService,
} from '../services/integrations.service.js';

export interface IntegrationsRouterDeps {
  integrations: IntegrationsService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const CreateIntegrationSchema = z.object({
  provider: z.enum(SUPPORTED_INTEGRATION_PROVIDERS),
  name: z.string().min(1),
  status: z.enum(['configured', 'active', 'paused', 'error']).optional(),
  config: z.record(z.unknown()).optional(),
});

const UpdateIntegrationSchema = z.object({
  name: z.string().min(1).optional(),
  status: z.enum(['configured', 'active', 'paused', 'error']).optional(),
  config: z.record(z.unknown()).optional(),
});

const SimulateFeedSchema = z.object({
  count: z.number().int().min(1).max(10).optional(),
});

export function createIntegrationsRouter(deps: IntegrationsRouterDeps): Router {
  const router = Router();
  const { integrations, requireAuth, requirePerm, resolveWorkspace } = deps;

  router.get('/', requireAuth, requirePerm('integrations:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json({
        workspaceId: req.workspaceId,
        supportedProviders: SUPPORTED_INTEGRATION_PROVIDERS,
        items: integrations.listIntegrations(req.workspaceId!),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/events', requireAuth, requirePerm('integrations:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(
        integrations.listEvents(req.workspaceId!, {
          integrationId: typeof req.query.integrationId === 'string' ? req.query.integrationId : undefined,
          provider: typeof req.query.provider === 'string' ? req.query.provider : undefined,
          severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
          scfId: typeof req.query.scfId === 'string' ? req.query.scfId : undefined,
          limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
        }),
      );
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireAuth, requirePerm('integrations:manage'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = CreateIntegrationSchema.parse(req.body);
      res.status(201).json(integrations.createIntegration(req.workspaceId!, parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', requireAuth, requirePerm('integrations:read'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(integrations.getIntegration(req.workspaceId!, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', requireAuth, requirePerm('integrations:manage'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = UpdateIntegrationSchema.parse(req.body);
      res.json(integrations.updateIntegration(req.workspaceId!, String(req.params.id), parsed, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', requireAuth, requirePerm('integrations:manage'), resolveWorkspace, (req, res, next) => {
    try {
      res.json(integrations.deleteIntegration(req.workspaceId!, String(req.params.id), req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/simulate-feed', requireAuth, resolveWorkspace, (req, res, next) => {
    try {
      const perms = req.authUser?.permissions ?? [];
      if (!perms.includes('integrations:manage') && !perms.includes('blue:detections_manage')) {
        res.status(403).json({ error: 'Permission denied: integrations:manage or blue:detections_manage required' });
        return;
      }
      const requested = Array.isArray(req.body?.providers)
        ? (req.body.providers as string[])
        : [...SUPPORTED_INTEGRATION_PROVIDERS];
      const existing = integrations.listIntegrations(req.workspaceId!) as Array<{ id: string; provider: string }>;
      const results: Array<Record<string, unknown>> = [];
      for (const rawProv of requested) {
        const prov = rawProv.replace(/-/g, '_') as (typeof SUPPORTED_INTEGRATION_PROVIDERS)[number];
        if (!SUPPORTED_INTEGRATION_PROVIDERS.includes(prov)) continue;
        let conn = existing.find((c) => c.provider === prov);
        if (!conn) {
          conn = integrations.createIntegration(
            req.workspaceId!,
            { provider: prov, name: `Auto ${prov}`, status: 'active' },
            req.authUser!,
          ) as { id: string; provider: string };
          existing.push(conn);
        }
        results.push(integrations.simulateFeed(req.workspaceId!, conn.id, 1, req.authUser!));
      }
      res.status(201).json({ simulatedProviders: results.length, results });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:provider/ingest', requireAuth, requirePerm('integrations:manage'), resolveWorkspace, (req, res, next) => {
    try {
      const slug = String(req.params.provider).replace(/-/g, '_') as (typeof SUPPORTED_INTEGRATION_PROVIDERS)[number];
      if (!SUPPORTED_INTEGRATION_PROVIDERS.includes(slug)) {
        res.status(400).json({ error: `Unsupported integration provider: ${req.params.provider}` });
        return;
      }
      const existing = integrations.listIntegrations(req.workspaceId!) as Array<{ id: string; provider: string }>;
      let conn = existing.find((c) => c.provider === slug);
      if (!conn) {
        conn = integrations.createIntegration(
          req.workspaceId!,
          { provider: slug, name: `Auto ${slug}`, status: 'active' },
          req.authUser!,
        ) as { id: string; provider: string };
      }
      const payload = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? req.body
        : {}) as Record<string, unknown>;
      res.status(201).json(integrations.ingestWebhook(req.workspaceId!, conn.id, payload, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/webhook', requireAuth, requirePerm('integrations:manage'), resolveWorkspace, (req, res, next) => {
    try {
      if (req.body !== undefined && (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body))) {
        res.status(400).json({ error: 'Invalid webhook payload: expected a JSON object' });
        return;
      }
      const payload = (req.body ?? {}) as Record<string, unknown>;
      res.status(201).json(integrations.ingestWebhook(req.workspaceId!, String(req.params.id), payload, req.authUser!));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/simulate', requireAuth, requirePerm('integrations:manage'), resolveWorkspace, (req, res, next) => {
    try {
      const parsed = SimulateFeedSchema.parse(req.body ?? {});
      res.status(201).json(
        integrations.simulateFeed(req.workspaceId!, String(req.params.id), parsed.count ?? 3, req.authUser!),
      );
    } catch (err) {
      next(err);
    }
  });

  return router;
}
