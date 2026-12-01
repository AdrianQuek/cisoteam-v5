import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { CreateWorkspaceInput } from '@cisoteam/shared';

export interface WorkspaceRecord {
  id: string;
  slug: string;
  name: string;
  workspace_type: 'osa' | 'client' | 'vendor_portal' | '3pao_assessment';
  parent_workspace_id: string | null;
  industry: string;
  bls_size_tier: string;
  status: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceMembershipRecord {
  id: string;
  workspace_id: string;
  user_id: string;
  role: string;
  is_primary: number;
  created_at: string;
}

export class WorkspaceService {
  constructor(
    private readonly db: Db,
    private readonly audit?: AuditService,
  ) {}

  listForUser(userId: string) {
    return this.db
      .prepare(
        `SELECT w.*, wm.role AS member_role, wm.is_primary
         FROM workspaces w
         INNER JOIN workspace_memberships wm ON wm.workspace_id = w.id
         WHERE wm.user_id = ?
         ORDER BY wm.is_primary DESC, w.created_at ASC`,
      )
      .all(userId);
  }

  getById(workspaceId: string): WorkspaceRecord | undefined {
    return this.db
      .prepare('SELECT * FROM workspaces WHERE id = ?')
      .get(workspaceId) as WorkspaceRecord | undefined;
  }

  getPrimaryWorkspaceForUser(userId: string): { workspaceId: string; role: string } | null {
    const row = this.db
      .prepare(
        `SELECT workspace_id, role
         FROM workspace_memberships
         WHERE user_id = ?
         ORDER BY is_primary DESC, created_at ASC
         LIMIT 1`,
      )
      .get(userId) as { workspace_id: string; role: string } | undefined;
    return row ? { workspaceId: row.workspace_id, role: row.role } : null;
  }

  getMembership(workspaceId: string, userId: string): WorkspaceMembershipRecord | undefined {
    return this.db
      .prepare('SELECT * FROM workspace_memberships WHERE workspace_id = ? AND user_id = ?')
      .get(workspaceId, userId) as WorkspaceMembershipRecord | undefined;
  }

  assertWorkspaceAccess(workspaceId: string, userId: string): WorkspaceMembershipRecord {
    const membership = this.getMembership(workspaceId, userId);
    if (!membership) {
      throw new Error(`Permission denied: user is not a member of workspace ${workspaceId}`);
    }
    return membership;
  }

  createWorkspace(input: CreateWorkspaceInput, actorUserId: string, actorRole: string): WorkspaceRecord {
    const id = `ws_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO workspaces (
            id, slug, name, workspace_type, parent_workspace_id, industry, bls_size_tier,
            status, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        )
        .run(
          id,
          input.slug,
          input.name,
          input.workspaceType,
          input.parentWorkspaceId ?? null,
          input.industry ?? 'Technology & AI',
          input.blsSizeTier ?? 'medium',
          actorUserId,
          now,
          now,
        );

      this.db
        .prepare(
          `INSERT INTO workspace_memberships (id, workspace_id, user_id, role, is_primary, created_at)
           VALUES (?, ?, ?, ?, 0, ?)`,
        )
        .run(`wm_${crypto.randomBytes(6).toString('hex')}`, id, actorUserId, actorRole, now);
    });
    tx();

    if (this.audit) {
      this.audit.log({
        actorUserId,
        action: 'workspace.created',
        entityType: 'workspace',
        entityId: id,
        details: { slug: input.slug, name: input.name, workspaceType: input.workspaceType },
      });
    }

    return this.getById(id)!;
  }

  addMember(
    workspaceId: string,
    userId: string,
    role: string,
    actorUserId?: string,
    isPrimary = false,
  ) {
    const ws = this.getById(workspaceId);
    if (!ws) throw new Error(`Workspace ${workspaceId} not found`);

    const id = `wm_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO workspace_memberships (id, workspace_id, user_id, role, is_primary, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, user_id) DO UPDATE SET
           role = excluded.role,
           is_primary = CASE WHEN excluded.is_primary = 1 THEN 1 ELSE workspace_memberships.is_primary END`,
      )
      .run(id, workspaceId, userId, role, isPrimary ? 1 : 0, now);

    if (this.audit && actorUserId) {
      this.audit.log({
        actorUserId,
        action: 'workspace.member_added',
        entityType: 'workspace',
        entityId: workspaceId,
        details: { userId, role, isPrimary },
      });
    }

    return this.getMembership(workspaceId, userId);
  }

  listMembers(workspaceId: string) {
    return this.db
      .prepare(
        `SELECT wm.id, wm.workspace_id, wm.user_id, wm.role, wm.is_primary, wm.created_at,
                u.email, u.display_name, u.account_type
         FROM workspace_memberships wm
         INNER JOIN users u ON u.id = wm.user_id
         WHERE wm.workspace_id = ?
         ORDER BY wm.created_at ASC`,
      )
      .all(workspaceId);
  }

  createInvitation(workspaceId: string, email: string, role: string, invitedBy: string) {
    const ws = this.getById(workspaceId);
    if (!ws) throw new Error(`Workspace ${workspaceId} not found`);

    const id = `wsinv_${crypto.randomBytes(6).toString('hex')}`;
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO workspace_invitations (
          id, workspace_id, email, role, token_hash, status, invited_by, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      )
      .run(id, workspaceId, email.toLowerCase().trim(), role, tokenHash, invitedBy, expiresAt, now.toISOString());

    if (this.audit) {
      this.audit.log({
        actorUserId: invitedBy,
        action: 'workspace.invitation_created',
        entityType: 'workspace',
        entityId: workspaceId,
        details: { invitationId: id, email: email.toLowerCase().trim(), role },
      });
    }

    return {
      id,
      workspaceId,
      email: email.toLowerCase().trim(),
      role,
      inviteToken: rawToken,
      status: 'pending',
      expiresAt,
    };
  }
}
