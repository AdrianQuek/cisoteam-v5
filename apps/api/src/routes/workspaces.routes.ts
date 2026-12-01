import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { CreateWorkspaceSchema, USER_ROLES, type Permission } from '@cisoteam/shared';
import type { WorkspaceService } from '../services/workspace.service.js';

export interface WorkspaceRouterDeps {
  workspaces: WorkspaceService;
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

export function createWorkspacesRouter(deps: WorkspaceRouterDeps): Router {
  const router = Router();
  const { workspaces, requireAuth, requirePerm, resolveWorkspace } = deps;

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
