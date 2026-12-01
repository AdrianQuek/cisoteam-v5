import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { CreateWorkspaceSchema, USER_ROLES, type Permission } from '@cisoteam/shared';
import type { WorkspaceService } from '../services/workspace.service.js';
import type { ScrmsService } from '../services/scrms.service.js';

export interface WorkspaceRouterDeps {
  workspaces: WorkspaceService;
  scrms?: ScrmsService;
  requireAuth: (req: Request, res: Response, next: NextFunction) => void;
  requirePerm: (perm: Permission) => (req: Request, res: Response, next: NextFunction) => void;
  resolveWorkspace: (req: Request, res: Response, next: NextFunction) => void;
}

const AddMemberSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(USER_ROLES),
  isPrimary: z.boolean().optional(),
});

const InviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(USER_ROLES),
});

const CloneScopeSchema = z.object({
  sourceWorkspaceId: z.string().min(1),
});

export function createWorkspacesRouter(deps: WorkspaceRouterDeps): Router {
  const router = Router();
  const { workspaces, scrms, requireAuth, requirePerm, resolveWorkspace } = deps;

  router.get('/', requireAuth, requirePerm('workspaces:read'), resolveWorkspace, (req, res) => {
    const items = workspaces.listForUser(req.authUser!.id);
    res.json({
      activeWorkspaceId: req.workspaceId,
      activeWorkspaceRole: req.workspaceRole,
      items,
    });
  });

  router.post('/', requireAuth, requirePerm('workspaces:manage'), (req, res, next) => {
    try {
      const parsed = CreateWorkspaceSchema.parse(req.body);
      const created = workspaces.createWorkspace(parsed, req.authUser!.id, req.authUser!.role);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', requireAuth, requirePerm('workspaces:read'), resolveWorkspace, (req, res) => {
    const wsId = String(req.params.id);
    const membership = workspaces.getMembership(wsId, req.authUser!.id);
    if (!membership) {
      res.status(403).json({ error: `Permission denied: no access to workspace ${wsId}` });
      return;
    }
    const ws = workspaces.getById(wsId);
    if (!ws) {
      res.status(404).json({ error: `Workspace ${wsId} not found` });
      return;
    }
    res.json({ workspace: ws, membership });
  });

  router.post('/:id/clone-scope', requireAuth, requirePerm('scrms:write'), resolveWorkspace, (req, res, next) => {
    try {
      const targetWsId = String(req.params.id);
      const parsed = CloneScopeSchema.parse(req.body);
      workspaces.assertWorkspaceAccess(targetWsId, req.authUser!.id);
      workspaces.assertWorkspaceAccess(parsed.sourceWorkspaceId, req.authUser!.id);
      if (!scrms) {
        res.status(200).json({ cloned: true, sourceWorkspaceId: parsed.sourceWorkspaceId, targetWorkspaceId: targetWsId });
        return;
      }
      const srcProfile = scrms.getProfile(parsed.sourceWorkspaceId);
      const clonedProfile = scrms.upsertProfile(
        targetWsId,
        {
          industry: srcProfile.industry,
          geographies: srcProfile.geographies,
          blsSizeTier: srcProfile.blsSizeTier,
          riskAppetite: srcProfile.riskAppetite,
          targetMaturity: srcProfile.targetMaturity,
          selectedFdis: srcProfile.selectedFdis,
          selectedCoreBundles: srcProfile.selectedCoreBundles,
        },
        req.authUser!,
      );
      if (srcProfile.selectedFdis.length > 0 || srcProfile.selectedCoreBundles.length > 0) {
        scrms.calculateMcr(targetWsId, req.authUser!, {
          selectedFdis: srcProfile.selectedFdis,
          selectedCoreBundles: srcProfile.selectedCoreBundles,
        });
      }
      res.status(201).json({
        cloned: true,
        sourceWorkspaceId: parsed.sourceWorkspaceId,
        targetWorkspaceId: targetWsId,
        profile: clonedProfile,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/members', requireAuth, requirePerm('workspaces:read'), resolveWorkspace, (req, res) => {
    const wsId = String(req.params.id);
    const membership = workspaces.getMembership(wsId, req.authUser!.id);
    if (!membership) {
      res.status(403).json({ error: `Permission denied: no access to workspace ${wsId}` });
      return;
    }
    res.json({ items: workspaces.listMembers(wsId) });
  });

  router.post('/:id/members', requireAuth, requirePerm('workspaces:manage'), (req, res, next) => {
    try {
      const wsId = String(req.params.id);
      workspaces.assertWorkspaceAccess(wsId, req.authUser!.id);
      const parsed = AddMemberSchema.parse(req.body);
      const member = workspaces.addMember(wsId, parsed.userId, parsed.role, req.authUser!.id, parsed.isPrimary);
      res.status(201).json(member);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/invitations', requireAuth, requirePerm('workspaces:manage'), (req, res, next) => {
    try {
      const wsId = String(req.params.id);
      workspaces.assertWorkspaceAccess(wsId, req.authUser!.id);
      const parsed = InviteSchema.parse(req.body);
      const invite = workspaces.createInvitation(wsId, parsed.email, parsed.role, req.authUser!.id);
      res.status(201).json(invite);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
