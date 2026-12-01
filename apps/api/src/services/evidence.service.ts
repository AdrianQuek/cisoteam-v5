import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ClaimLabel } from '@cisoteam/shared';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';

export interface EvidenceRevisionInput {
  logicalId?: string;
  organisation?: string;
  sourceModule: string;
  sourceEntityType: string;
  sourceEntityId: string;
  scopeId?: string;
  title: string;
  summary: string;
  content: Record<string, unknown>;
  sourceLocator: string;
  collector: string;
  observedAt?: string;
  acquiredAt?: string;
  validFrom?: string | null;
  validTo?: string | null;
  validityKnown?: boolean;
  recordedFrom?: string;
  sourceRights?: string;
  accessClass?: string;
  permittedRoles?: string[];
  retentionPolicy?: string;
  reviewStatus?: string;
  persistBlob?: boolean;
}

export interface EvidenceRevision {
  versionId: string;
  logicalId: string;
  organisation: string;
  sourceModule: string;
  sourceEntityType: string;
  sourceEntityId: string;
  scopeId: string;
  title: string;
  summary: string;
  content: Record<string, unknown>;
  sourceLocator: string;
  blobPath: string | null;
  contentHash: string;
  hashAlgorithm: string;
  collector: string;
  observedAt: string;
  acquiredAt: string;
  validFrom: string | null;
  validTo: string | null;
  validityKnown: boolean;
  recordedFrom: string;
  recordedTo: string | null;
  sourceRights: string;
  accessClass: string;
  permittedRoles: string[];
  retentionPolicy: string;
  reviewStatus: string;
  isTombstoned: boolean;
  supersedesVersionId: string | null;
}

export function computeContentHash(content: Record<string, unknown>): string {
  const canonical = JSON.stringify(content, Object.keys(content).sort());
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export class EvidenceService {
  constructor(
    private db: Db,
    private evidenceDir: string,
    private audit: AuditService
  ) {}

  private mapRow(r: Record<string, unknown>): EvidenceRevision {
    return {
      versionId: String(r.version_id),
      logicalId: String(r.logical_id),
      organisation: String(r.organisation),
      sourceModule: String(r.source_module),
      sourceEntityType: String(r.source_entity_type),
      sourceEntityId: String(r.source_entity_id),
      scopeId: String(r.scope_id),
      title: String(r.title),
      summary: String(r.summary),
      content: JSON.parse(String(r.content_json || '{}')),
      sourceLocator: String(r.source_locator),
      blobPath: r.blob_path ? String(r.blob_path) : null,
      contentHash: String(r.content_hash),
      hashAlgorithm: String(r.hash_algorithm),
      collector: String(r.collector),
      observedAt: String(r.observed_at),
      acquiredAt: String(r.acquired_at),
      validFrom: r.valid_from ? String(r.valid_from) : null,
      validTo: r.valid_to ? String(r.valid_to) : null,
      validityKnown: Number(r.validity_known) === 1,
      recordedFrom: String(r.recorded_from),
      recordedTo: r.recorded_to ? String(r.recorded_to) : null,
      sourceRights: String(r.source_rights),
      accessClass: String(r.access_class),
      permittedRoles: JSON.parse(String(r.permitted_roles_json || '[]')),
      retentionPolicy: String(r.retention_policy),
      reviewStatus: String(r.review_status),
      isTombstoned: Number(r.is_tombstoned) === 1,
      supersedesVersionId: r.supersedes_version_id ? String(r.supersedes_version_id) : null,
    };
  }

  canUserRead(ev: EvidenceRevision, user: AuthUser): boolean {
    if (!user.permissions.includes('evidence:read')) return false;
    if (user.role === 'administrator') return true;
    return ev.permittedRoles.includes(user.role);
  }

  createRevision(input: EvidenceRevisionInput, actorUserId?: string | null): EvidenceRevision {
    const now = new Date().toISOString();
    const versionId = `evv_${crypto.randomUUID()}`;
    const logicalId = input.logicalId || `evl_${crypto.randomUUID()}`;
    const contentHash = computeContentHash(input.content);
    const contentJson = JSON.stringify(input.content);
    const recordedFrom = input.recordedFrom || now;

    let blobPath: string | null = null;
    if (input.persistBlob !== false) {
      fs.mkdirSync(this.evidenceDir, { recursive: true });
      const fileName = `${versionId}.json`;
      const fullPath = path.join(this.evidenceDir, fileName);
      fs.writeFileSync(fullPath, contentJson, 'utf8');
      blobPath = fileName;
    }

    const permittedRoles = input.permittedRoles ?? [
      'administrator',
      'ciso',
      'grc_analyst',
      'blue_analyst',
      'red_operator',
      'purple_lead',
      'auditor_readonly',
    ];

    this.db
      .prepare(
        `INSERT INTO evidence_revisions (
          version_id, logical_id, organisation, source_module, source_entity_type, source_entity_id,
          scope_id, title, summary, content_json, source_locator, blob_path, content_hash, hash_algorithm,
          collector, observed_at, acquired_at, valid_from, valid_to, validity_known,
          recorded_from, recorded_to, source_rights, access_class, permitted_roles_json,
          retention_policy, review_status, is_tombstoned, supersedes_version_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SHA-256', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, NULL)`
      )
      .run(
        versionId,
        logicalId,
        input.organisation || 'SPECTRA Synthetic Org',
        input.sourceModule,
        input.sourceEntityType,
        input.sourceEntityId,
        input.scopeId || 'default',
        input.title,
        input.summary,
        contentJson,
        input.sourceLocator,
        blobPath,
        contentHash,
        input.collector,
        input.observedAt || now,
        input.acquiredAt || now,
        input.validFrom === undefined ? now : input.validFrom,
        input.validTo === undefined ? null : input.validTo,
        input.validityKnown === false ? 0 : 1,
        recordedFrom,
        input.sourceRights || 'synthetic-open',
        input.accessClass || 'internal',
        JSON.stringify(permittedRoles),
        input.retentionPolicy || '7-years',
        input.reviewStatus || 'unreviewed'
      );

    this.audit.log({
      actorUserId: actorUserId ?? null,
      action: 'evidence.revision_created',
      entityType: 'evidence',
      entityId: versionId,
      details: { logicalId, sourceModule: input.sourceModule, contentHash },
    });

    const row = this.db.prepare('SELECT * FROM evidence_revisions WHERE version_id = ?').get(versionId) as Record<string, unknown>;
    return this.mapRow(row);
  }

  /**
   * Section 24: Recorded correction in one transaction.
   * Closes the previous registry interval (recorded_to = recordTime) and appends the new immutable revision.
   */
  recordCorrection(
    logicalId: string,
    correction: Omit<EvidenceRevisionInput, 'logicalId'> & { recordTime?: string },
    actorUserId?: string | null
  ): EvidenceRevision {
    const recordTime = correction.recordTime || new Date().toISOString();
    let createdVersionId = '';

    const tx = this.db.transaction(() => {
      const current = this.db
        .prepare(
          `SELECT * FROM evidence_revisions
           WHERE logical_id = ? AND recorded_to IS NULL
           ORDER BY recorded_from DESC LIMIT 1`
        )
        .get(logicalId) as Record<string, unknown> | undefined;

      if (!current) {
        throw new Error(`No open evidence revision found for logicalId=${logicalId}`);
      }

      this.db
        .prepare('UPDATE evidence_revisions SET recorded_to = ? WHERE version_id = ?')
        .run(recordTime, String(current.version_id));

      const versionId = `evv_${crypto.randomUUID()}`;
      createdVersionId = versionId;
      const contentHash = computeContentHash(correction.content);
      const contentJson = JSON.stringify(correction.content);

      let blobPath: string | null = null;
      if (correction.persistBlob !== false) {
        fs.mkdirSync(this.evidenceDir, { recursive: true });
        const fileName = `${versionId}.json`;
        fs.writeFileSync(path.join(this.evidenceDir, fileName), contentJson, 'utf8');
        blobPath = fileName;
      }

      const permittedRoles =
        correction.permittedRoles ?? JSON.parse(String(current.permitted_roles_json || '[]'));

      this.db
        .prepare(
          `INSERT INTO evidence_revisions (
            version_id, logical_id, organisation, source_module, source_entity_type, source_entity_id,
            scope_id, title, summary, content_json, source_locator, blob_path, content_hash, hash_algorithm,
            collector, observed_at, acquired_at, valid_from, valid_to, validity_known,
            recorded_from, recorded_to, source_rights, access_class, permitted_roles_json,
            retention_policy, review_status, is_tombstoned, supersedes_version_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SHA-256', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?)`
        )
        .run(
          versionId,
          logicalId,
          correction.organisation || String(current.organisation),
          correction.sourceModule || String(current.source_module),
          correction.sourceEntityType || String(current.source_entity_type),
          correction.sourceEntityId || String(current.source_entity_id),
          correction.scopeId || String(current.scope_id),
          correction.title,
          correction.summary,
          contentJson,
          correction.sourceLocator,
          blobPath,
          contentHash,
          correction.collector,
          correction.observedAt || recordTime,
          correction.acquiredAt || recordTime,
          correction.validFrom === undefined ? current.valid_from : correction.validFrom,
          correction.validTo === undefined ? current.valid_to : correction.validTo,
          correction.validityKnown === false ? 0 : 1,
          recordTime,
          correction.sourceRights || String(current.source_rights),
          correction.accessClass || String(current.access_class),
          JSON.stringify(permittedRoles),
          correction.retentionPolicy || String(current.retention_policy),
          correction.reviewStatus || 'unreviewed',
          String(current.version_id)
        );
    });

    tx();

    this.audit.log({
      actorUserId: actorUserId ?? null,
      action: 'evidence.correction_recorded',
      entityType: 'evidence',
      entityId: createdVersionId,
      details: { logicalId, recordTime },
    });

    const row = this.db.prepare('SELECT * FROM evidence_revisions WHERE version_id = ?').get(createdVersionId) as Record<string, unknown>;
    return this.mapRow(row);
  }

  /**
   * Section 24: Bitemporal eligibility query with half-open intervals [start, end)
   * Always enforces CURRENT user permissions even on historical queries!
   */
  queryEligible(
    user: AuthUser,
    params: {
      sourceEntityType?: string;
      sourceEntityId?: string;
      scopeId?: string;
      validAt: string;
      knownAt: string;
    }
  ): EvidenceRevision[] {
    if (!user.permissions.includes('evidence:read')) {
      return [];
    }

    const conditions: string[] = [
      'is_tombstoned = 0',
      'recorded_from <= ?',
      '(recorded_to IS NULL OR recorded_to > ?)',
      'validity_known = 1',
      'valid_from IS NOT NULL',
      'valid_from <= ?',
      '(valid_to IS NULL OR valid_to > ?)',
    ];
    const bindings: unknown[] = [params.knownAt, params.knownAt, params.validAt, params.validAt];

    if (params.sourceEntityType) {
      conditions.push('source_entity_type = ?');
      bindings.push(params.sourceEntityType);
    }
    if (params.sourceEntityId) {
      conditions.push('source_entity_id = ?');
      bindings.push(params.sourceEntityId);
    }
    if (params.scopeId) {
      conditions.push('scope_id = ?');
      bindings.push(params.scopeId);
    }

    const rows = this.db
      .prepare(`SELECT * FROM evidence_revisions WHERE ${conditions.join(' AND ')} ORDER BY recorded_from DESC`)
      .all(...bindings) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapRow(r)).filter((ev) => this.canUserRead(ev, user));
  }

  getByVersionId(versionId: string, user: AuthUser): EvidenceRevision | null {
    const row = this.db.prepare('SELECT * FROM evidence_revisions WHERE version_id = ?').get(versionId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    const ev = this.mapRow(row);
    if (!this.canUserRead(ev, user)) return null;
    return ev;
  }

  listVisible(user: AuthUser, filter?: { sourceModule?: string; sourceEntityId?: string }): EvidenceRevision[] {
    if (!user.permissions.includes('evidence:read')) return [];
    const conditions: string[] = ['is_tombstoned = 0'];
    const bindings: unknown[] = [];
    if (filter?.sourceModule) {
      conditions.push('source_module = ?');
      bindings.push(filter.sourceModule);
    }
    if (filter?.sourceEntityId) {
      conditions.push('source_entity_id = ?');
      bindings.push(filter.sourceEntityId);
    }
    const rows = this.db
      .prepare(`SELECT * FROM evidence_revisions WHERE ${conditions.join(' AND ')} ORDER BY recorded_from DESC LIMIT 200`)
      .all(...bindings) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRow(r)).filter((ev) => this.canUserRead(ev, user));
  }

  verifyIntegrity(versionId: string): { valid: boolean; reason: string } {
    const row = this.db.prepare('SELECT * FROM evidence_revisions WHERE version_id = ?').get(versionId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return { valid: false, reason: 'Evidence revision not found' };
    const content = JSON.parse(String(row.content_json || '{}')) as Record<string, unknown>;
    const recomputed = computeContentHash(content);
    if (recomputed !== row.content_hash) {
      return { valid: false, reason: 'Content SHA-256 mismatch (tamper detected)' };
    }
    if (row.blob_path) {
      const fullPath = path.join(this.evidenceDir, String(row.blob_path));
      if (!fs.existsSync(fullPath)) {
        return { valid: false, reason: 'Managed evidence blob file missing' };
      }
      const diskContent = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Record<string, unknown>;
      if (computeContentHash(diskContent) !== row.content_hash) {
        return { valid: false, reason: 'Evidence blob on disk failed SHA-256 verification' };
      }
    }
    return { valid: true, reason: 'SHA-256 hash and blob verified (tamper-evident check passed; note SQLite local storage is not hardware-immutable)' };
  }

  /**
   * Section 24: Create a candidate claim and run the independent deterministic verification gate.
   */
  createClaimAndEvaluateGate(
    user: AuthUser,
    input: {
      controlInternalId: string;
      scopeId: string;
      validAt: string;
      knownAt: string;
      label: ClaimLabel;
      rationale: string;
      reliedEvidenceVersionIds: string[];
      contraryEvidenceVersionIds?: string[];
      assumptions?: string[];
      applicabilityRationale?: string;
      idempotencyKey: string;
      modelRevision?: string;
    }
  ): {
    claimId: string;
    decisionId: string;
    gatePassed: boolean;
    gateReasons: string[];
    humanDecision: string;
  } {
    const existingDecision = this.db
      .prepare('SELECT * FROM evidence_decisions WHERE idempotency_key = ?')
      .get(input.idempotencyKey) as Record<string, unknown> | undefined;
    if (existingDecision) {
      return {
        claimId: String(existingDecision.claim_id),
        decisionId: String(existingDecision.id),
        gatePassed: Number(existingDecision.gate_passed) === 1,
        gateReasons: JSON.parse(String(existingDecision.gate_reasons_json)),
        humanDecision: String(existingDecision.human_decision),
      };
    }

    const gateReasons: string[] = [];
    const eligible = this.queryEligible(user, {
      scopeId: input.scopeId,
      validAt: input.validAt,
      knownAt: input.knownAt,
    });
    const eligibleById = new Map(eligible.map((e) => [e.versionId, e]));

    if (input.label === 'NOT_APPLICABLE' && (!input.applicabilityRationale || input.applicabilityRationale.trim().length < 10)) {
      gateReasons.push('NOT_APPLICABLE requires a separately authorised applicability rationale');
    }

    if (input.label === 'SATISFIED' && input.reliedEvidenceVersionIds.length === 0) {
      gateReasons.push('SATISFIED claim requires at least one eligible evidence revision');
    }

    const pinnedEvidence: Array<{ versionId: string; contentHash: string; sourceLocator: string }> = [];
    for (const vid of input.reliedEvidenceVersionIds) {
      const ev = eligibleById.get(vid);
      if (!ev) {
        gateReasons.push(`Evidence ${vid} is not temporally eligible, out of scope, or denied by current permissions`);
        continue;
      }
      if (!ev.sourceLocator || ev.sourceLocator.trim().length < 3) {
        gateReasons.push(`Evidence ${vid} lacks a valid precise source locator`);
      }
      const integrity = this.verifyIntegrity(vid);
      if (!integrity.valid) {
        gateReasons.push(`Evidence ${vid} failed integrity check: ${integrity.reason}`);
      }
      pinnedEvidence.push({
        versionId: ev.versionId,
        contentHash: ev.contentHash,
        sourceLocator: ev.sourceLocator,
      });
    }

    const gatePassed = gateReasons.length === 0;
    const manifestObj = {
      controlInternalId: input.controlInternalId,
      scopeId: input.scopeId,
      validAt: input.validAt,
      knownAt: input.knownAt,
      label: input.label,
      pinnedEvidence,
    };
    const manifestHash = computeContentHash(manifestObj);
    const claimId = `clm_${crypto.randomUUID()}`;
    const decisionId = `dec_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO evidence_claims (
            id, control_internal_id, scope_id, valid_at, known_at, label, rationale,
            relied_evidence_json, contrary_evidence_json, assumptions_json, applicability_rationale,
            manifest_hash, model_revision, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          claimId,
          input.controlInternalId,
          input.scopeId,
          input.validAt,
          input.knownAt,
          input.label,
          input.rationale,
          JSON.stringify(input.reliedEvidenceVersionIds),
          JSON.stringify(input.contraryEvidenceVersionIds ?? []),
          JSON.stringify(input.assumptions ?? []),
          input.applicabilityRationale ?? null,
          manifestHash,
          input.modelRevision ?? 'deterministic-human',
          user.id,
          now
        );

      this.db
        .prepare(
          `INSERT INTO evidence_decisions (
            id, claim_id, idempotency_key, gate_passed, gate_reasons_json,
            human_decision, pinned_manifest_json, created_at
          ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
        )
        .run(
          decisionId,
          claimId,
          input.idempotencyKey,
          gatePassed ? 1 : 0,
          JSON.stringify(gateReasons),
          JSON.stringify(manifestObj),
          now
        );
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'evidence.claim_evaluated',
      entityType: 'evidence_decision',
      entityId: decisionId,
      details: { claimId, gatePassed, gateReasons, label: input.label },
    });

    return {
      claimId,
      decisionId,
      gatePassed,
      gateReasons,
      humanDecision: 'pending',
    };
  }

  /**
   * Human reviewer decides whether the evidence semantically supports the claim.
   * Preserves historical signed decision even after later corrections arrive.
   */
  recordHumanDecision(
    user: AuthUser,
    decisionId: string,
    input: { decision: 'approved' | 'rejected'; rationale: string; expectedVersion: number }
  ): Record<string, unknown> {
    if (!user.permissions.includes('evidence:review')) {
      throw new Error('Permission evidence:review required to sign assurance decisions');
    }
    const existing = this.db.prepare('SELECT * FROM evidence_decisions WHERE id = ?').get(decisionId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new Error('Decision not found');
    if (Number(existing.version) !== input.expectedVersion) {
      throw new Error('Optimistic concurrency conflict: decision was updated by another reviewer');
    }
    if (input.decision === 'approved' && Number(existing.gate_passed) !== 1) {
      throw new Error('Cannot approve a claim that failed the independent deterministic verification gate');
    }

    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE evidence_decisions
         SET human_decision = ?, human_rationale = ?, reviewer_user_id = ?, decided_at = ?, version = version + 1
         WHERE id = ? AND version = ?`
      )
      .run(input.decision, input.rationale, user.id, now, decisionId, input.expectedVersion);

    if (res.changes === 0) {
      throw new Error('Optimistic concurrency conflict while saving human decision');
    }

    this.audit.log({
      actorUserId: user.id,
      action: 'evidence.human_decision_recorded',
      entityType: 'evidence_decision',
      entityId: decisionId,
      details: { decision: input.decision, rationale: input.rationale },
    });

    return this.db.prepare('SELECT * FROM evidence_decisions WHERE id = ?').get(decisionId) as Record<string, unknown>;
  }

  replayDecision(decisionId: string, user: AuthUser): Record<string, unknown> {
    const row = this.db
      .prepare(
        `SELECT d.*, c.control_internal_id, c.scope_id, c.valid_at, c.known_at, c.label, c.rationale
         FROM evidence_decisions d
         JOIN evidence_claims c ON c.id = d.claim_id
         WHERE d.id = ?`
      )
      .get(decisionId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Decision not found');

    const manifest = JSON.parse(String(row.pinned_manifest_json || '{}')) as {
      pinnedEvidence?: Array<{ versionId: string; contentHash: string; sourceLocator: string }>;
    };
    const accessibleEvidence: EvidenceRevision[] = [];
    const withheldCount = { count: 0 };
    for (const item of manifest.pinnedEvidence ?? []) {
      const ev = this.getByVersionId(item.versionId, user);
      if (ev) accessibleEvidence.push(ev);
      else withheldCount.count += 1;
    }

    return {
      decisionId: row.id,
      claimId: row.claim_id,
      label: row.label,
      validAt: row.valid_at,
      knownAt: row.known_at,
      gatePassed: Number(row.gate_passed) === 1,
      gateReasons: JSON.parse(String(row.gate_reasons_json || '[]')),
      humanDecision: row.human_decision,
      humanRationale: row.human_rationale,
      decidedAt: row.decided_at,
      accessibleEvidence,
      withheldEvidenceCount: withheldCount.count,
    };
  }
}
