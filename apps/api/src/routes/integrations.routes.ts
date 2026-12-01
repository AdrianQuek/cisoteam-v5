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
