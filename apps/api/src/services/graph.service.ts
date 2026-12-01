import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuthUser } from './auth.service.js';

export interface GraphNodeDTO {
  id: string;
  entityType: string;
  entityId: string;
  label: string;
  domain: string | null;
  module: string;
  metadata: Record<string, unknown>;
  validFrom: string;
  validTo: string | null;
  recordedAt: string;
}

export interface GraphEdgeDTO {
  id: string;
  source: string;
  target: string;
  relationship: string;
  sourceRevision: string;
  confidence: number | null;
  validFrom: string;
  validTo: string | null;
  recordedFrom: string;
}

export class GraphService {
  constructor(private db: Db) {}

  upsertNode(params: {
    entityType: string;
    entityId: string;
    label: string;
    domain?: string | null;
    module: string;
    metadata?: Record<string, unknown>;
    permittedRoles?: string[];
    validFrom?: string;
  }): string {
    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT id FROM graph_nodes WHERE entity_type = ? AND entity_id = ?')
      .get(params.entityType, params.entityId) as { id: string } | undefined;

    const roles = JSON.stringify(
      params.permittedRoles ?? [
        'administrator',
        'ciso',
        'grc_analyst',
        'blue_analyst',
        'red_operator',
        'purple_lead',
        'auditor_readonly',
        'restricted_viewer',
      ]
    );

    if (existing) {
      this.db
        .prepare('UPDATE graph_nodes SET label = ?, domain = ?, metadata_json = ?, permitted_roles_json = ? WHERE id = ?')
        .run(params.label, params.domain ?? null, JSON.stringify(params.metadata ?? {}), roles, existing.id);
      return existing.id;
    }

    const id = `gn_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO graph_nodes (id, entity_type, entity_id, label, domain, module, metadata_json, permitted_roles_json, valid_from, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.entityType,
        params.entityId,
        params.label,
        params.domain ?? null,
        params.module,
        JSON.stringify(params.metadata ?? {}),
        roles,
        params.validFrom || now,
        now
      );
    return id;
  }

  upsertEdge(params: {
    idempotencyKey: string;
    sourceNodeId: string;
    targetNodeId: string;
    relationship: string;
    sourceRevision: string;
    confidence?: number | null;
    validFrom?: string;
    metadata?: Record<string, unknown>;
  }): string {
    const existing = this.db
      .prepare('SELECT id FROM graph_edges WHERE idempotency_key = ?')
      .get(params.idempotencyKey) as { id: string } | undefined;
    if (existing) return existing.id;

    const id = `ge_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO graph_edges (id, idempotency_key, source_node_id, target_node_id, relationship, source_revision, confidence, valid_from, recorded_from, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.idempotencyKey,
        params.sourceNodeId,
        params.targetNodeId,
        params.relationship,
        params.sourceRevision,
        params.confidence ?? null,
        params.validFrom || now,
        now,
        JSON.stringify(params.metadata ?? {})
      );
    return id;
  }

  private canViewNode(row: Record<string, unknown>, user: AuthUser): boolean {
    if (user.role === 'administrator') return true;
    if (String(row.entity_type) === 'Evidence' && !user.permissions.includes('evidence:read')) {
      return false;
    }
    const roles = JSON.parse(String(row.permitted_roles_json || '[]')) as string[];
    return roles.includes(user.role);
  }

  /**
   * Section 10.4: RBAC and as-of date applied in the server query BEFORE calculating totals, clusters or paths.
   */
  queryAtlas(
    user: AuthUser,
    options: {
      domain?: string;
      search?: string;
      asOf?: string;
      knownAt?: string;
      maxNodes?: number;
      maxEdges?: number;
    }
  ): {
    nodes: GraphNodeDTO[];
    edges: GraphEdgeDTO[];
    domains: Array<{ domain: string; count: number }>;
    totalPermittedNodes: number;
    visibleNodes: number;
    truncated: boolean;
    truncationReason: string | null;
    asOf: string;
  } {
    const asOf = options.asOf || new Date().toISOString();
    const knownAt = options.knownAt || asOf;
    const maxNodes = Math.min(options.maxNodes ?? 200, 1000);
    const maxEdges = Math.min(options.maxEdges ?? 500, 2500);

    const allNodeRows = this.db
      .prepare(
        `SELECT * FROM graph_nodes
         WHERE valid_from <= ? AND (valid_to IS NULL OR valid_to > ?) AND recorded_at <= ?`
      )
      .all(asOf, asOf, knownAt) as Array<Record<string, unknown>>;

    const permitted = allNodeRows.filter((r) => this.canViewNode(r, user));

    const domainCounts = new Map<string, number>();
    for (const r of permitted) {
      const dom = String(r.domain || r.module || 'General');
      domainCounts.set(dom, (domainCounts.get(dom) || 0) + 1);
    }

    let filtered = permitted;
    if (options.domain) {
      filtered = filtered.filter((r) => String(r.domain || r.module) === options.domain);
    }
    if (options.search && options.search.trim()) {
      const q = options.search.trim().toLowerCase();
      filtered = filtered.filter((r) =>
        `${r.label} ${r.entity_id} ${r.entity_type} ${r.domain ?? ''} ${r.metadata_json}`.toLowerCase().includes(q)
      );
    }

    const totalPermittedNodes = filtered.length;
    const sliced = filtered.slice(0, maxNodes);
    const visibleIds = new Set(sliced.map((r) => String(r.id)));

    const edgeRows = this.db
      .prepare(
        `SELECT * FROM graph_edges
         WHERE valid_from <= ? AND (valid_to IS NULL OR valid_to > ?)
           AND recorded_from <= ? AND (recorded_to IS NULL OR recorded_to > ?)`
      )
      .all(asOf, asOf, knownAt, knownAt) as Array<Record<string, unknown>>;

    const permittedEdges = edgeRows.filter(
      (e) => visibleIds.has(String(e.source_node_id)) && visibleIds.has(String(e.target_node_id))
    );
    const slicedEdges = permittedEdges.slice(0, maxEdges);

    const truncated = totalPermittedNodes > maxNodes || permittedEdges.length > maxEdges;
    const truncationReason = truncated
      ? `Bounded neighbourhood cap applied (nodes=${maxNodes}, edges=${maxEdges}). Filter by domain or search to narrow.`
      : null;

    return {
      nodes: sliced.map((r) => ({
        id: String(r.id),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        label: String(r.label),
        domain: r.domain ? String(r.domain) : null,
        module: String(r.module),
        metadata: JSON.parse(String(r.metadata_json || '{}')),
        validFrom: String(r.valid_from),
        validTo: r.valid_to ? String(r.valid_to) : null,
        recordedAt: String(r.recorded_at),
      })),
      edges: slicedEdges.map((e) => ({
        id: String(e.id),
        source: String(e.source_node_id),
        target: String(e.target_node_id),
        relationship: String(e.relationship),
        sourceRevision: String(e.source_revision),
        confidence: e.confidence !== null ? Number(e.confidence) : null,
        validFrom: String(e.valid_from),
        validTo: e.valid_to ? String(e.valid_to) : null,
        recordedFrom: String(e.recorded_from),
      })),
      domains: Array.from(domainCounts.entries())
        .map(([domain, count]) => ({ domain, count }))
        .sort((a, b) => b.count - a.count),
      totalPermittedNodes,
      visibleNodes: sliced.length,
      truncated,
      truncationReason,
      asOf,
    };
  }

  compareDates(user: AuthUser, dateA: string, dateB: string): Record<string, unknown> {
    const snapA = this.queryAtlas(user, { asOf: dateA, knownAt: dateA, maxNodes: 500 });
    const snapB = this.queryAtlas(user, { asOf: dateB, knownAt: dateB, maxNodes: 500 });
    const mapA = new Map(snapA.nodes.map((n) => [n.id, n]));
    const mapB = new Map(snapB.nodes.map((n) => [n.id, n]));

    const added = snapB.nodes.filter((n) => !mapA.has(n.id));
    const retired = snapA.nodes.filter((n) => !mapB.has(n.id));
    const revised = snapB.nodes.filter((n) => {
      const prev = mapA.get(n.id);
      return prev && prev.label !== n.label;
    });

    return {
      dateA,
      dateB,
      addedCount: added.length,
      retiredCount: retired.length,
      revisedCount: revised.length,
      added,
      retired,
      revised,
    };
  }
}
