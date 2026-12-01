import type { Request, Response, NextFunction } from 'express';
import type { WorkspaceService } from '../services/workspace.service.js';
import type { AuditService } from '../services/audit.service.js';

/**
 * Resolves the active workspace from the optional `X-Workspace-Id` header
 * (falling back to the authenticated user's primary workspace) and strictly
 * enforces tenant isolation via `workspace_memberships`.
 */
export function createWorkspaceMiddleware(
  workspaces: WorkspaceService,
  audit?: AuditService,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const headerVal = req.headers['x-workspace-id'];
    const requestedWorkspaceId = Array.isArray(headerVal)
      ? headerVal[0]?.trim()
      : typeof headerVal === 'string'
        ? headerVal.trim()
        : '';

    if (requestedWorkspaceId) {
      const membership = workspaces.getMembership(requestedWorkspaceId, req.authUser.id);
      if (!membership) {
        if (audit) {
          audit.log({
            actorUserId: req.authUser.id,
            action: 'workspace.access_denied',
            entityType: 'workspace',
            entityId: requestedWorkspaceId,
            outcome: 'denied',
            details: { role: req.authUser.role, path: req.path },
          });
        }
        return res.status(403).json({
          error: `Permission denied: no access to workspace ${requestedWorkspaceId}`,
        });
      }
      req.workspaceId = membership.workspace_id;
      req.workspaceRole = membership.role;
      return next();
    }

    const primary = workspaces.getPrimaryWorkspaceForUser(req.authUser.id);
    if (!primary) {
      if (audit) {
        audit.log({
          actorUserId: req.authUser.id,
          action: 'workspace.access_denied',
          entityType: 'workspace',
          entityId: 'none',
          outcome: 'denied',
          details: { role: req.authUser.role, path: req.path, reason: 'no_workspace_membership' },
        });
      }
      return res.status(403).json({
        error: 'Permission denied: no workspace membership assigned',
      });
    }
    req.workspaceId = primary.workspaceId;
    req.workspaceRole = primary.role;
    return next();
  };
}
