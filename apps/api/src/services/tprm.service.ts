import crypto from 'node:crypto';
import type { UserRole } from '@cisoteam/shared';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import { SCF_CC_BY_ND_ATTRIBUTION } from './scf-2026-3-importer.js';

const CORE_BUNDLE_COLUMN_MAP: Record<string, string> = {
  core_fundamentals: 'core_fundamentals',
  core_scrms: 'core_scrms',
  core_ai_enabled_ops: 'core_ai_enabled_ops',
  core_ai_model_deploy: 'core_ai_model_deploy',
  core_esp_l1: 'core_esp_l1',
  core_esp_l2: 'core_esp_l2',
  core_esp_l3: 'core_esp_l3',
  core_mad: 'core_mad',
  core_mso_l1: 'core_mso_l1',
  core_mso_l2: 'core_mso_l2',
  core_mso_l3: 'core_mso_l3',
};

const VENDOR_EVIDENCE_PERMITTED_ROLES: UserRole[] = [
  'vendor_user',
  'administrator',
  'ciso',
  'grc_manager',
  'grc_analyst',
  'control_owner',
  'vciso_practitioner',
  'auditor_readonly',
  '3pao_lead_assessor',
  '3pao_assessor',
  '3pao_qc_reviewer',
];

export class TprmService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private evidence: EvidenceService,
  ) {}

  // ============================================================================
  // Vendor & 4th-Party Dependency Registry (OSA-scoped)
  // ============================================================================

  listVendors(
    workspaceId: string,
    filters: { criticalityTier?: string; scrmTier?: string; isCcp?: string; q?: string } = {},
  ): Record<string, unknown> {
    const conditions: string[] = ['v.workspace_id = ?'];
    const bindings: unknown[] = [workspaceId];

    if (filters.criticalityTier) {
      conditions.push('v.criticality_tier = ?');
      bindings.push(filters.criticalityTier);
    }
    if (filters.scrmTier) {
      conditions.push('v.scrm_tier = ?');
      bindings.push(filters.scrmTier);
    }
    if (filters.isCcp === 'true' || filters.isCcp === '1') {
      conditions.push('v.is_common_control_provider = 1');
    } else if (filters.isCcp === 'false' || filters.isCcp === '0') {
      conditions.push('v.is_common_control_provider = 0');
    }
    if (filters.q) {
      const like = `%${filters.q.trim()}%`;
      conditions.push('(v.name LIKE ? OR v.contact_email LIKE ?)');
      bindings.push(like, like);
    }

    const rows = this.db
      .prepare(
        `SELECT v.*,
                (SELECT COUNT(*) FROM vendor_dependencies d WHERE d.vendor_id = v.id) AS dependency_count,
                (SELECT COUNT(*) FROM vendor_assessments a WHERE a.vendor_id = v.id) AS assessment_count,
                (SELECT COUNT(*) FROM vendor_findings f WHERE f.vendor_id = v.id AND f.status = 'open') AS open_findings_count,
                (SELECT a.score_percent FROM vendor_assessments a WHERE a.vendor_id = v.id ORDER BY a.updated_at DESC LIMIT 1) AS latest_score
         FROM vendors v
         WHERE ${conditions.join(' AND ')}
         ORDER BY v.created_at DESC`,
      )
      .all(...bindings) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      total: rows.length,
      items: rows.map((r) => this.mapVendorRow(r)),
    };
  }

  private mapVendorRow(r: Record<string, unknown>): Record<string, unknown> {
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      vendorWorkspaceId: r.vendor_workspace_id ?? null,
      name: r.name,
      contactEmail: r.contact_email,
      criticalityTier: r.criticality_tier,
      isCommonControlProvider: Number(r.is_common_control_provider) === 1,
      dataClassification: r.data_classification,
      scrmTier: r.scrm_tier,
      status: r.status,
      inherentRiskScore: Number(r.inherent_risk_score ?? 50),
      residualRiskScore: Number(r.residual_risk_score ?? 50),
      dependencyCount: Number(r.dependency_count ?? 0),
      assessmentCount: Number(r.assessment_count ?? 0),
      openFindingsCount: Number(r.open_findings_count ?? 0),
      latestScorePercent: r.latest_score !== undefined && r.latest_score !== null ? Number(r.latest_score) : null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  getVendor(workspaceId: string, vendorId: string): Record<string, unknown> {
    const row = this.db
      .prepare(
        `SELECT v.*,
                (SELECT COUNT(*) FROM vendor_dependencies d WHERE d.vendor_id = v.id) AS dependency_count,
                (SELECT COUNT(*) FROM vendor_assessments a WHERE a.vendor_id = v.id) AS assessment_count,
                (SELECT COUNT(*) FROM vendor_findings f WHERE f.vendor_id = v.id AND f.status = 'open') AS open_findings_count,
                (SELECT a.score_percent FROM vendor_assessments a WHERE a.vendor_id = v.id ORDER BY a.updated_at DESC LIMIT 1) AS latest_score
         FROM vendors v
         WHERE v.id = ? AND v.workspace_id = ?`,
      )
      .get(vendorId, workspaceId) as Record<string, unknown> | undefined;
    if (!row) throw new Error(`Vendor ${vendorId} not found in workspace`);

    const dependencies = this.listDependencies(workspaceId, vendorId);
    const assessments = this.listAssessments(workspaceId, vendorId);
    const findings = this.listFindings(workspaceId, { vendorId });

    return {
      ...this.mapVendorRow(row),
      dependencies,
      assessments: assessments.items,
      findings: findings.items,
    };
  }

  createVendor(
    workspaceId: string,
    input: {
      name: string;
      contactEmail: string;
      vendorWorkspaceId?: string | null;
      criticalityTier?: 'tier_1_critical' | 'tier_2_important' | 'tier_3_low';
      isCommonControlProvider?: boolean;
      dataClassification?: string;
      scrmTier?: 'tier_1_strategic' | 'tier_2_operational' | 'tier_3_tactical';
      inherentRiskScore?: number;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const id = `vnd_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const criticality = input.criticalityTier ?? 'tier_2_important';
    const inherent =
      input.inherentRiskScore ??
      (criticality === 'tier_1_critical' ? 85 : criticality === 'tier_2_important' ? 55 : 25);

    // If vendorWorkspaceId was not explicitly provided, attempt to resolve from contactEmail's vendor_portal workspace
    let vendorWorkspaceId = input.vendorWorkspaceId ?? null;
    if (!vendorWorkspaceId && input.contactEmail) {
      const wsRow = this.db
        .prepare(
          `SELECT w.id
           FROM users u
           JOIN workspace_memberships m ON m.user_id = u.id
           JOIN workspaces w ON w.id = m.workspace_id
           WHERE LOWER(u.email) = LOWER(?) AND w.workspace_type = 'vendor_portal'
           LIMIT 1`,
        )
        .get(input.contactEmail.trim()) as { id: string } | undefined;
      if (wsRow) vendorWorkspaceId = wsRow.id;
    }

    this.db
      .prepare(
        `INSERT INTO vendors (
          id, workspace_id, vendor_workspace_id, name, contact_email,
          criticality_tier, is_common_control_provider, data_classification,
          scrm_tier, status, inherent_risk_score, residual_risk_score, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        vendorWorkspaceId,
        input.name.trim(),
        input.contactEmail.trim(),
        criticality,
        input.isCommonControlProvider ? 1 : 0,
        input.dataClassification ?? 'confidential',
        input.scrmTier ?? (criticality === 'tier_1_critical' ? 'tier_1_strategic' : 'tier_2_operational'),
        inherent,
        inherent,
        now,
        now,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'tprm.vendor_created',
      entityType: 'vendor',
      entityId: id,
      details: { workspaceId, name: input.name, criticality, vendorWorkspaceId },
    });

    return this.getVendor(workspaceId, id);
  }

  updateVendor(
    workspaceId: string,
    vendorId: string,
    input: {
      name?: string;
      contactEmail?: string;
      vendorWorkspaceId?: string | null;
      criticalityTier?: 'tier_1_critical' | 'tier_2_important' | 'tier_3_low';
      isCommonControlProvider?: boolean;
      dataClassification?: string;
      scrmTier?: 'tier_1_strategic' | 'tier_2_operational' | 'tier_3_tactical';
      status?: string;
      inherentRiskScore?: number;
      residualRiskScore?: number;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM vendors WHERE id = ? AND workspace_id = ?')
      .get(vendorId, workspaceId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error(`Vendor ${vendorId} not found in workspace`);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE vendors
         SET name = ?, contact_email = ?, vendor_workspace_id = ?, criticality_tier = ?,
             is_common_control_provider = ?, data_classification = ?, scrm_tier = ?,
             status = ?, inherent_risk_score = ?, residual_risk_score = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        input.contactEmail !== undefined ? input.contactEmail.trim() : existing.contact_email,
        input.vendorWorkspaceId !== undefined ? input.vendorWorkspaceId : existing.vendor_workspace_id,
        input.criticalityTier ?? existing.criticality_tier,
        input.isCommonControlProvider === undefined
          ? existing.is_common_control_provider
          : input.isCommonControlProvider
            ? 1
            : 0,
        input.dataClassification ?? existing.data_classification,
        input.scrmTier ?? existing.scrm_tier,
        input.status ?? existing.status,
        input.inherentRiskScore ?? existing.inherent_risk_score,
        input.residualRiskScore ?? existing.residual_risk_score,
        now,
        vendorId,
        workspaceId,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'tprm.vendor_updated',
      entityType: 'vendor',
      entityId: vendorId,
      details: { workspaceId },
    });

    return this.getVendor(workspaceId, vendorId);
  }

  deleteVendor(workspaceId: string, vendorId: string, user: AuthUser): { deleted: boolean } {
    const res = this.db
      .prepare('DELETE FROM vendors WHERE id = ? AND workspace_id = ?')
      .run(vendorId, workspaceId);
    if (res.changes > 0) {
      this.audit.log({
        actorUserId: user.id,
        action: 'tprm.vendor_deleted',
        entityType: 'vendor',
        entityId: vendorId,
        details: { workspaceId },
      });
    }
    return { deleted: res.changes > 0 };
  }

  listDependencies(workspaceId: string, vendorId: string): Array<Record<string, unknown>> {
    const v = this.db
      .prepare('SELECT id FROM vendors WHERE id = ? AND workspace_id = ?')
      .get(vendorId, workspaceId);
    if (!v) throw new Error(`Vendor ${vendorId} not found in workspace`);

    const rows = this.db
      .prepare('SELECT * FROM vendor_dependencies WHERE vendor_id = ? ORDER BY created_at DESC')
      .all(vendorId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id,
      vendorId: r.vendor_id,
      fourthPartyName: r.fourth_party_name,
      serviceType: r.service_type,
      criticality: r.criticality,
      notes: r.notes || '',
      createdAt: r.created_at,
    }));
  }

  addDependency(
    workspaceId: string,
    vendorId: string,
    input: { fourthPartyName: string; serviceType: string; criticality?: string; notes?: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const v = this.db
      .prepare('SELECT id FROM vendors WHERE id = ? AND workspace_id = ?')
      .get(vendorId, workspaceId);
    if (!v) throw new Error(`Vendor ${vendorId} not found in workspace`);

    const id = `vdep_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO vendor_dependencies (id, vendor_id, fourth_party_name, service_type, criticality, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        vendorId,
        input.fourthPartyName.trim(),
        input.serviceType.trim(),
        input.criticality ?? 'important',
        input.notes ?? '',
        now,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'tprm.fourth_party_added',
      entityType: 'vendor_dependency',
      entityId: id,
      details: { workspaceId, vendorId, fourthPartyName: input.fourthPartyName },
    });

    return this.listDependencies(workspaceId, vendorId).find((d) => d.id === id)!;
  }

  deleteDependency(workspaceId: string, vendorId: string, depId: string, user: AuthUser): { deleted: boolean } {
    const v = this.db
      .prepare('SELECT id FROM vendors WHERE id = ? AND workspace_id = ?')
      .get(vendorId, workspaceId);
    if (!v) throw new Error(`Vendor ${vendorId} not found in workspace`);

    const res = this.db
      .prepare('DELETE FROM vendor_dependencies WHERE id = ? AND vendor_id = ?')
      .run(depId, vendorId);
    if (res.changes > 0) {
      this.audit.log({
        actorUserId: user.id,
        action: 'tprm.fourth_party_deleted',
        entityType: 'vendor_dependency',
        entityId: depId,
        details: { workspaceId, vendorId },
      });
    }
    return { deleted: res.changes > 0 };
  }

  // ============================================================================
  // SCRM Focus Tier 1-3 Control Views (SCF 2026.3 Cols Q1..S1)
  // ============================================================================

  listScrmControls(tier: '1' | '2' | '3' | 'all' = 'all', limit = 100): Record<string, unknown> {
    const counts = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN scrm_tier1 = 1 THEN 1 ELSE 0 END) AS tier1_count,
           SUM(CASE WHEN scrm_tier2 = 1 THEN 1 ELSE 0 END) AS tier2_count,
           SUM(CASE WHEN scrm_tier3 = 1 THEN 1 ELSE 0 END) AS tier3_count
         FROM scf_controls_v5`,
      )
      .get() as Record<string, unknown>;

    const where =
      tier === '1'
        ? 'scrm_tier1 = 1'
        : tier === '2'
          ? 'scrm_tier2 = 1'
          : tier === '3'
            ? 'scrm_tier3 = 1'
            : '(scrm_tier1 = 1 OR scrm_tier2 = 1 OR scrm_tier3 = 1)';

    const clampedLimit = Math.min(500, Math.max(1, limit));
    const rows = this.db
      .prepare(
        `SELECT scf_id, domain_id, domain_name, control_name, control_question, relative_weighting,
                scrm_tier1, scrm_tier2, scrm_tier3, core_fundamentals
         FROM scf_controls_v5
         WHERE ${where}
         ORDER BY scf_id ASC
         LIMIT ?`,
      )
      .all(clampedLimit) as Array<Record<string, unknown>>;

    return {
      tier,
      counts: {
        tier1Strategic: Number(counts?.tier1_count ?? 0),
        tier2Operational: Number(counts?.tier2_count ?? 0),
        tier3Tactical: Number(counts?.tier3_count ?? 0),
      },
      totalReturned: rows.length,
      items: rows.map((r) => ({
        scfId: r.scf_id,
        domainId: r.domain_id,
        domainName: r.domain_name,
        controlName: r.control_name,
        controlQuestion: r.control_question,
        relativeWeighting: Number(r.relative_weighting ?? 5),
        scrmTier1: Number(r.scrm_tier1) === 1,
        scrmTier2: Number(r.scrm_tier2) === 1,
        scrmTier3: Number(r.scrm_tier3) === 1,
        coreFundamentals: Number(r.core_fundamentals) === 1,
      })),
      attribution: SCF_CC_BY_ND_ATTRIBUTION,
    };
  }

  // ============================================================================
  // Vendor Assessments (OSA-scoped)
  // ============================================================================

  createAssessment(
    workspaceId: string,
    input: {
      vendorId: string;
      templateCode?: string;
      title?: string;
      scfIds?: string[];
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const vendor = this.db
      .prepare('SELECT * FROM vendors WHERE id = ? AND workspace_id = ?')
      .get(input.vendorId, workspaceId) as Record<string, unknown> | undefined;
    if (!vendor) throw new Error(`Vendor ${input.vendorId} not found in workspace`);

    const templateCode = (input.templateCode || 'core_fundamentals').trim();
    let controls: Array<{ scf_id: string; control_name: string; control_question: string; control_description: string }> = [];

    if (templateCode === 'custom') {
      const requested = Array.from(new Set((input.scfIds ?? []).map((s) => s.trim()).filter(Boolean)));
      if (requested.length === 0) {
        throw new Error('scfIds is required when templateCode is custom');
      }
      const placeholders = requested.map(() => '?').join(',');
      controls = this.db
        .prepare(
          `SELECT scf_id, control_name, control_question, control_description
           FROM scf_controls_v5
           WHERE scf_id IN (${placeholders})
           ORDER BY scf_id ASC`,
        )
        .all(...requested) as typeof controls;
    } else {
      const col = CORE_BUNDLE_COLUMN_MAP[templateCode];
      if (!col) {
        throw new Error(`Unsupported TPRM templateCode: ${templateCode}`);
      }
      controls = this.db
        .prepare(
          `SELECT scf_id, control_name, control_question, control_description
           FROM scf_controls_v5
           WHERE ${col} = 1
           ORDER BY scf_id ASC`,
        )
        .all() as typeof controls;
    }

    if (controls.length === 0) {
      throw new Error(`No SCF 2026.3 controls found for template ${templateCode}`);
    }

    const assessmentId = `vasm_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const title =
      input.title?.trim() ||
      `${String(vendor.name)} — ${templateCode === 'core_fundamentals' ? 'SCF CORE Fundamentals' : templateCode} Assessment`;

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO vendor_assessments (
            id, workspace_id, vendor_id, template_code, title, status, score_percent, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'assigned', 0, ?, ?)`,
        )
        .run(assessmentId, workspaceId, input.vendorId, templateCode, title, now, now);

      const insItem = this.db.prepare(
        `INSERT INTO vendor_questionnaire_items (
          id, assessment_id, scf_id, question_text, response_status, response_text, reviewer_status, updated_at
        ) VALUES (?, ?, ?, ?, 'unanswered', '', 'pending', ?)`,
      );

      for (const c of controls) {
        const question = (c.control_question || '').trim() || `${c.control_name}: ${c.control_description}`;
        insItem.run(`vqi_${crypto.randomUUID()}`, assessmentId, c.scf_id, question, now);
      }
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'tprm.assessment_created',
      entityType: 'vendor_assessment',
      entityId: assessmentId,
      details: { workspaceId, vendorId: input.vendorId, templateCode, controlCount: controls.length },
    });

    return this.getAssessment(workspaceId, assessmentId);
  }

  listAssessments(workspaceId: string, vendorId?: string): Record<string, unknown> {
    const conditions: string[] = ['a.workspace_id = ?'];
    const bindings: unknown[] = [workspaceId];
    if (vendorId) {
      conditions.push('a.vendor_id = ?');
      bindings.push(vendorId);
    }

    const rows = this.db
      .prepare(
        `SELECT a.*, v.name AS vendor_name, v.criticality_tier,
                (SELECT COUNT(*) FROM vendor_questionnaire_items i WHERE i.assessment_id = a.id) AS total_items,
                (SELECT COUNT(*) FROM vendor_questionnaire_items i WHERE i.assessment_id = a.id AND i.response_status != 'unanswered') AS answered_items
         FROM vendor_assessments a
         JOIN vendors v ON v.id = a.vendor_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY a.created_at DESC`,
      )
      .all(...bindings) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      total: rows.length,
      items: rows.map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        vendorId: r.vendor_id,
        vendorName: r.vendor_name,
        criticalityTier: r.criticality_tier,
        templateCode: r.template_code,
        title: r.title,
        status: r.status,
        scorePercent: Number(r.score_percent ?? 0),
        totalItems: Number(r.total_items ?? 0),
        answeredItems: Number(r.answered_items ?? 0),
        submittedAt: r.submitted_at ?? null,
        attestedBy: r.attested_by ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    };
  }

  getAssessment(workspaceId: string, assessmentId: string): Record<string, unknown> {
    const row = this.db
      .prepare(
        `SELECT a.*, v.name AS vendor_name, v.criticality_tier, v.vendor_workspace_id
         FROM vendor_assessments a
         JOIN vendors v ON v.id = a.vendor_id
         WHERE a.id = ? AND a.workspace_id = ?`,
      )
      .get(assessmentId, workspaceId) as Record<string, unknown> | undefined;
    if (!row) throw new Error(`Vendor assessment ${assessmentId} not found in workspace`);

    return this.hydrateAssessment(row);
  }

  private hydrateAssessment(row: Record<string, unknown>): Record<string, unknown> {
    const assessmentId = String(row.id);
    const items = this.db
      .prepare(
        `SELECT i.*, c.control_name, c.domain_id, c.relative_weighting, c.erl_ids_json
         FROM vendor_questionnaire_items i
         LEFT JOIN scf_controls_v5 c ON c.scf_id = i.scf_id
         WHERE i.assessment_id = ?
         ORDER BY i.scf_id ASC`,
      )
      .all(assessmentId) as Array<Record<string, unknown>>;

    const findings = this.db
      .prepare('SELECT * FROM vendor_findings WHERE assessment_id = ? ORDER BY created_at DESC')
      .all(assessmentId) as Array<Record<string, unknown>>;

    return {
      id: row.id,
      workspaceId: row.workspace_id,
      vendorId: row.vendor_id,
      vendorName: row.vendor_name,
      criticalityTier: row.criticality_tier,
      templateCode: row.template_code,
      title: row.title,
      status: row.status,
      scorePercent: Number(row.score_percent ?? 0),
      totalItems: items.length,
      answeredItems: items.filter((i) => i.response_status !== 'unanswered').length,
      submittedAt: row.submitted_at ?? null,
      attestedBy: row.attested_by ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      items: items.map((i) => ({
        id: i.id,
        assessmentId: i.assessment_id,
        scfId: i.scf_id,
        controlName: i.control_name || '',
        domainId: i.domain_id || '',
        relativeWeighting: Number(i.relative_weighting ?? 5),
        erlIds: JSON.parse(String(i.erl_ids_json || '[]')),
        questionText: i.question_text,
        responseStatus: i.response_status,
        responseText: i.response_text || '',
        evidenceVersionId: i.evidence_version_id ?? null,
        reviewerStatus: i.reviewer_status,
        updatedAt: i.updated_at,
      })),
      findings: findings.map((f) => this.mapFindingRow(f)),
    };
  }

  private mapFindingRow(f: Record<string, unknown>): Record<string, unknown> {
    return {
      id: f.id,
      assessmentId: f.assessment_id,
      vendorId: f.vendor_id,
      scfId: f.scf_id,
      severity: f.severity,
      title: f.title,
      description: f.description || '',
      remediationDueDate: f.remediation_due_date ?? null,
      vendorResponse: f.vendor_response || '',
      status: f.status,
      createdAt: f.created_at,
      updatedAt: f.updated_at,
    };
  }

  private recalculateAssessmentScore(assessmentId: string): number {
    const items = this.db
      .prepare('SELECT response_status FROM vendor_questionnaire_items WHERE assessment_id = ?')
      .all(assessmentId) as Array<{ response_status: string }>;

    let applicable = 0;
    let earned = 0;
    for (const item of items) {
      if (item.response_status === 'not_applicable') continue;
      applicable += 1;
      if (item.response_status === 'met') earned += 1;
      else if (item.response_status === 'partial') earned += 0.5;
    }

    const score = applicable > 0 ? Number(((earned / applicable) * 100).toFixed(2)) : 0;
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE vendor_assessments SET score_percent = ?, updated_at = ? WHERE id = ?')
      .run(score, now, assessmentId);

    // Update vendor residual risk score inversely from latest assessment score
    const asm = this.db
      .prepare('SELECT vendor_id FROM vendor_assessments WHERE id = ?')
      .get(assessmentId) as { vendor_id: string } | undefined;
    if (asm) {
      const v = this.db
        .prepare('SELECT inherent_risk_score FROM vendors WHERE id = ?')
        .get(asm.vendor_id) as { inherent_risk_score: number } | undefined;
      if (v) {
        const residual = Number(Math.max(5, v.inherent_risk_score * (1 - (score / 100) * 0.75)).toFixed(2));
        this.db
          .prepare('UPDATE vendors SET residual_risk_score = ?, updated_at = ? WHERE id = ?')
          .run(residual, now, asm.vendor_id);
      }
    }

    return score;
  }

  generateFindingsFromAssessment(workspaceId: string, assessmentId: string, user?: AuthUser): Array<Record<string, unknown>> {
    const asm = this.db
      .prepare('SELECT id, vendor_id FROM vendor_assessments WHERE id = ? AND workspace_id = ?')
      .get(assessmentId, workspaceId) as { id: string; vendor_id: string } | undefined;
    if (!asm) throw new Error(`Vendor assessment ${assessmentId} not found in workspace`);

    const deficient = this.db
      .prepare(
        `SELECT i.scf_id, i.response_status, i.response_text, c.control_name, c.relative_weighting
         FROM vendor_questionnaire_items i
         LEFT JOIN scf_controls_v5 c ON c.scf_id = i.scf_id
         WHERE i.assessment_id = ? AND i.response_status IN ('not_met', 'partial')`,
      )
      .all(assessmentId) as Array<Record<string, unknown>>;

    const now = new Date();
    const nowIso = now.toISOString();
    const created: Array<Record<string, unknown>> = [];

    for (const d of deficient) {
      const scfId = String(d.scf_id);
      const exists = this.db
        .prepare("SELECT id FROM vendor_findings WHERE assessment_id = ? AND scf_id = ? AND status != 'closed'")
        .get(assessmentId, scfId);
      if (exists) continue;

      const weight = Number(d.relative_weighting ?? 5);
      const isNotMet = d.response_status === 'not_met';
      const severity = isNotMet && weight >= 8 ? 'high' : isNotMet ? 'medium' : 'low';
      const days = severity === 'high' ? 30 : severity === 'medium' ? 60 : 90;
      const dueDate = new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
      const id = `vfnd_${crypto.randomUUID()}`;
      const title = `${scfId} (${String(d.control_name || scfId)}) — ${isNotMet ? 'Control Not Met' : 'Partial Implementation'}`;
      const desc = String(d.response_text || '').trim() || `Vendor reported ${String(d.response_status)} for ${scfId}.`;

      this.db
        .prepare(
          `INSERT INTO vendor_findings (
            id, assessment_id, vendor_id, scf_id, severity, title, description,
            remediation_due_date, vendor_response, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', 'open', ?, ?)`,
        )
        .run(id, assessmentId, asm.vendor_id, scfId, severity, title, desc, dueDate, nowIso, nowIso);

      created.push({ id, assessmentId, vendorId: asm.vendor_id, scfId, severity, title, remediationDueDate: dueDate, status: 'open' });
    }

    if (created.length > 0) {
      this.audit.log({
        actorUserId: user?.id ?? null,
        action: 'tprm.findings_generated',
        entityType: 'vendor_assessment',
        entityId: assessmentId,
        details: { workspaceId, findingsCreated: created.length },
      });
    }

    return created;
  }

  reviewAssessmentItem(
    workspaceId: string,
    assessmentId: string,
    itemIdOrScfId: string,
    input: { reviewerStatus: 'pending' | 'approved' | 'needs_clarification' | 'rejected'; createFinding?: boolean; remediationDueDate?: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const asm = this.db
      .prepare('SELECT id, vendor_id FROM vendor_assessments WHERE id = ? AND workspace_id = ?')
      .get(assessmentId, workspaceId) as { id: string; vendor_id: string } | undefined;
    if (!asm) throw new Error(`Vendor assessment ${assessmentId} not found in workspace`);

    const item = this.db
      .prepare('SELECT * FROM vendor_questionnaire_items WHERE assessment_id = ? AND (id = ? OR scf_id = ?)')
      .get(assessmentId, itemIdOrScfId, itemIdOrScfId) as Record<string, unknown> | undefined;
    if (!item) throw new Error(`Questionnaire item ${itemIdOrScfId} not found`);

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE vendor_questionnaire_items SET reviewer_status = ?, updated_at = ? WHERE id = ?')
      .run(input.reviewerStatus, now, String(item.id));

    let finding: Record<string, unknown> | null = null;
    if (input.createFinding || input.reviewerStatus === 'rejected') {
      const fId = `vfnd_${crypto.randomUUID()}`;
      const due = input.remediationDueDate || new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      this.db
        .prepare(
          `INSERT INTO vendor_findings (
            id, assessment_id, vendor_id, scf_id, severity, title, description,
            remediation_due_date, vendor_response, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'high', ?, ?, ?, '', 'open', ?, ?)`,
        )
        .run(
          fId,
          assessmentId,
          asm.vendor_id,
          String(item.scf_id),
          `Reviewer Deficiency: ${String(item.scf_id)}`,
          `OSA reviewer marked ${String(item.scf_id)} as ${input.reviewerStatus}.`,
          due,
          now,
          now,
        );
      finding = { id: fId, scfId: item.scf_id, severity: 'high', remediationDueDate: due, status: 'open' };
    }

    this.audit.log({
      actorUserId: user.id,
      action: 'tprm.item_reviewed',
      entityType: 'vendor_questionnaire_item',
      entityId: String(item.id),
      details: { workspaceId, assessmentId, scfId: item.scf_id, reviewerStatus: input.reviewerStatus },
    });

    return {
      id: item.id,
      assessmentId,
      scfId: item.scf_id,
      reviewerStatus: input.reviewerStatus,
      finding,
    };
  }

  listFindings(
    workspaceId: string,
    filters: { vendorId?: string; assessmentId?: string; status?: string } = {},
  ): Record<string, unknown> {
    const conditions: string[] = ['a.workspace_id = ?'];
    const bindings: unknown[] = [workspaceId];

    if (filters.vendorId) {
      conditions.push('f.vendor_id = ?');
      bindings.push(filters.vendorId);
    }
    if (filters.assessmentId) {
      conditions.push('f.assessment_id = ?');
      bindings.push(filters.assessmentId);
    }
    if (filters.status) {
      conditions.push('f.status = ?');
      bindings.push(filters.status);
    }

    const rows = this.db
      .prepare(
        `SELECT f.*, v.name AS vendor_name
         FROM vendor_findings f
         JOIN vendor_assessments a ON a.id = f.assessment_id
         JOIN vendors v ON v.id = f.vendor_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY f.created_at DESC`,
      )
      .all(...bindings) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      total: rows.length,
      items: rows.map((r) => ({ ...this.mapFindingRow(r), vendorName: r.vendor_name })),
    };
  }

  updateFinding(
    workspaceId: string,
    findingId: string,
    input: { status?: 'open' | 'in_remediation' | 'closed' | 'accepted'; remediationDueDate?: string; severity?: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const row = this.db
      .prepare(
        `SELECT f.* FROM vendor_findings f
         JOIN vendor_assessments a ON a.id = f.assessment_id
         WHERE f.id = ? AND a.workspace_id = ?`,
      )
      .get(findingId, workspaceId) as Record<string, unknown> | undefined;
    if (!row) throw new Error(`Vendor finding ${findingId} not found in workspace`);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE vendor_findings
         SET status = ?, remediation_due_date = ?, severity = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.status ?? row.status,
        input.remediationDueDate ?? row.remediation_due_date,
        input.severity ?? row.severity,
        now,
        findingId,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'tprm.finding_updated',
      entityType: 'vendor_finding',
      entityId: findingId,
      details: { workspaceId, status: input.status },
    });

    const updated = this.db.prepare('SELECT * FROM vendor_findings WHERE id = ?').get(findingId) as Record<string, unknown>;
    return this.mapFindingRow(updated);
  }

  /**
   * Cross-Framework TPRM Compliance Rollup via SCF 2026.3 STRM Crosswalks
   * (SOC 2, ISO 27001, NIST 800-53, CMMC, DORA, NIS2, etc.)
   */
  getComplianceRollup(workspaceId: string): Record<string, unknown> {
    const vendorStats = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_vendors,
           SUM(CASE WHEN criticality_tier = 'tier_1_critical' THEN 1 ELSE 0 END) AS tier1_vendors,
           SUM(CASE WHEN criticality_tier = 'tier_2_important' THEN 1 ELSE 0 END) AS tier2_vendors,
           SUM(CASE WHEN criticality_tier = 'tier_3_low' THEN 1 ELSE 0 END) AS tier3_vendors,
           SUM(CASE WHEN is_common_control_provider = 1 THEN 1 ELSE 0 END) AS ccp_vendors,
           ROUND(AVG(residual_risk_score), 2) AS avg_residual_risk
         FROM vendors
         WHERE workspace_id = ?`,
      )
      .get(workspaceId) as Record<string, unknown>;

    const depCount = Number(
      (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c FROM vendor_dependencies d
             JOIN vendors v ON v.id = d.vendor_id
             WHERE v.workspace_id = ?`,
          )
          .get(workspaceId) as { c: number }
      ).c,
    );

    const findingStats = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_findings,
           SUM(CASE WHEN f.status = 'open' THEN 1 ELSE 0 END) AS open_findings
         FROM vendor_findings f
         JOIN vendor_assessments a ON a.id = f.assessment_id
         WHERE a.workspace_id = ?`,
      )
      .get(workspaceId) as Record<string, unknown>;

    const fwRows = this.db
      .prepare(
        `SELECT fd.fdi, fd.fdn, fd.geography,
                COUNT(DISTINCT i.id) AS total_responses,
                COUNT(DISTINCT CASE WHEN i.response_status = 'met' THEN i.id END) AS met_responses,
                COUNT(DISTINCT CASE WHEN i.response_status = 'partial' THEN i.id END) AS partial_responses,
                COUNT(DISTINCT CASE WHEN i.response_status = 'not_met' THEN i.id END) AS not_met_responses,
                COUNT(DISTINCT i.scf_id) AS mapped_controls
         FROM vendor_questionnaire_items i
         JOIN vendor_assessments a ON a.id = i.assessment_id
         JOIN scf_control_mappings cm ON cm.scf_id = i.scf_id
         JOIN scf_focal_documents fd ON fd.fdi = cm.fdi
         WHERE a.workspace_id = ? AND i.response_status != 'not_applicable'
         GROUP BY fd.fdi, fd.fdn, fd.geography
         ORDER BY met_responses DESC, mapped_controls DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const frameworks = fwRows.map((r) => {
      const total = Number(r.total_responses ?? 0);
      const met = Number(r.met_responses ?? 0);
      const partial = Number(r.partial_responses ?? 0);
      const readinessPct = total > 0 ? Number((((met + partial * 0.5) / total) * 100).toFixed(2)) : 0;
      return {
        fdi: r.fdi,
        fdn: r.fdn,
        geography: r.geography,
        mappedControls: Number(r.mapped_controls ?? 0),
        totalResponses: total,
        metResponses: met,
        partialResponses: partial,
        notMetResponses: Number(r.not_met_responses ?? 0),
        readinessPct,
      };
    });

    const vendorRows = this.db
      .prepare(
        `SELECT v.id, v.name, v.criticality_tier, v.status,
                COUNT(a.id) AS assessment_count,
                MAX(a.score_percent) AS latest_score_pct,
                MAX(a.status) AS latest_assessment_status
         FROM vendors v
         LEFT JOIN vendor_assessments a ON a.vendor_id = v.id
         WHERE v.workspace_id = ?
         GROUP BY v.id
         ORDER BY v.created_at DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const vendors = vendorRows.map((v) => ({
      id: String(v.id),
      name: String(v.name),
      criticalityTier: String(v.criticality_tier),
      status: String(v.status),
      assessmentCount: Number(v.assessment_count ?? 0),
      latestScorePct: Number(v.latest_score_pct ?? 0),
      latestAssessmentStatus: v.latest_assessment_status ? String(v.latest_assessment_status) : null,
    }));
    const assessedVendors = vendors.filter((v) => v.assessmentCount > 0).length;

    return {
      workspaceId,
      assessedVendors,
      vendors,
      summary: {
        totalVendors: Number(vendorStats?.total_vendors ?? 0),
        assessedVendors,
        tier1Critical: Number(vendorStats?.tier1_vendors ?? 0),
        tier2Important: Number(vendorStats?.tier2_vendors ?? 0),
        tier3Low: Number(vendorStats?.tier3_vendors ?? 0),
        commonControlProviders: Number(vendorStats?.ccp_vendors ?? 0),
        fourthPartyDependencies: depCount,
        averageResidualRisk: Number(vendorStats?.avg_residual_risk ?? 0),
        totalFindings: Number(findingStats?.total_findings ?? 0),
        openFindings: Number(findingStats?.open_findings ?? 0),
      },
      frameworksCount: frameworks.length,
      frameworks,
    };
  }

  // ============================================================================
  // STRICTLY TENANT-ISOLATED VENDOR PORTAL (/api/vendor-portal/*)
  // Resolves vendors ONLY by `vendor_workspace_id = req.workspaceId`
  // ============================================================================

  listVendorPortalAssessments(vendorWorkspaceId: string): Record<string, unknown> {
    const rows = this.db
      .prepare(
        `SELECT a.id, a.vendor_id, a.template_code, a.title, a.status, a.score_percent,
                a.submitted_at, a.attested_by, a.created_at, a.updated_at,
                v.name AS vendor_name,
                (SELECT COUNT(*) FROM vendor_questionnaire_items i WHERE i.assessment_id = a.id) AS total_items,
                (SELECT COUNT(*) FROM vendor_questionnaire_items i WHERE i.assessment_id = a.id AND i.response_status != 'unanswered') AS answered_items
         FROM vendor_assessments a
         JOIN vendors v ON v.id = a.vendor_id
         WHERE v.vendor_workspace_id = ?
         ORDER BY a.created_at DESC`,
      )
      .all(vendorWorkspaceId) as Array<Record<string, unknown>>;

    return {
      vendorWorkspaceId,
      total: rows.length,
      items: rows.map((r) => ({
        id: r.id,
        vendorId: r.vendor_id,
        vendorName: r.vendor_name,
        templateCode: r.template_code,
        title: r.title,
        status: r.status,
        scorePercent: Number(r.score_percent ?? 0),
        totalItems: Number(r.total_items ?? 0),
        answeredItems: Number(r.answered_items ?? 0),
        submittedAt: r.submitted_at ?? null,
        attestedBy: r.attested_by ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    };
  }

  getVendorPortalAssessment(vendorWorkspaceId: string, assessmentId: string): Record<string, unknown> {
    const row = this.db
      .prepare(
        `SELECT a.id, a.vendor_id, a.template_code, a.title, a.status, a.score_percent,
                a.submitted_at, a.attested_by, a.created_at, a.updated_at,
                v.name AS vendor_name
         FROM vendor_assessments a
         JOIN vendors v ON v.id = a.vendor_id
         WHERE a.id = ? AND v.vendor_workspace_id = ?`,
      )
      .get(assessmentId, vendorWorkspaceId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`Permission denied or assessment ${assessmentId} not found for this vendor workspace`);
    }

    const hydrated = this.hydrateAssessment(row);
    // Strip OSA internal workspaceId before returning to external vendor portal
    delete hydrated.workspaceId;
    delete hydrated.criticalityTier;
    return hydrated;
  }

  submitVendorResponse(
    vendorWorkspaceId: string,
    assessmentId: string,
    itemIdOrScfId: string,
    input: { responseStatus: 'met' | 'partial' | 'not_met' | 'not_applicable'; responseText?: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const owned = this.db
      .prepare(
        `SELECT a.id, a.status
         FROM vendor_assessments a
         JOIN vendors v ON v.id = a.vendor_id
         WHERE a.id = ? AND v.vendor_workspace_id = ?`,
      )
      .get(assessmentId, vendorWorkspaceId) as { id: string; status: string } | undefined;
    if (!owned) {
      throw new Error(`Permission denied or assessment ${assessmentId} not found for this vendor workspace`);
    }

    const item = this.db
      .prepare('SELECT * FROM vendor_questionnaire_items WHERE assessment_id = ? AND (id = ? OR scf_id = ?)')
      .get(assessmentId, itemIdOrScfId, itemIdOrScfId) as Record<string, unknown> | undefined;
    if (!item) throw new Error(`Questionnaire item ${itemIdOrScfId} not found`);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE vendor_questionnaire_items
         SET response_status = ?, response_text = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(input.responseStatus, input.responseText ?? String(item.response_text || ''), now, String(item.id));

    if (owned.status === 'assigned') {
      this.db
        .prepare("UPDATE vendor_assessments SET status = 'in_progress', updated_at = ? WHERE id = ?")
        .run(now, assessmentId);
    }

    const scorePercent = this.recalculateAssessmentScore(assessmentId);

    this.audit.log({
      actorUserId: user.id,
      action: 'vendor_portal.response_submitted',
      entityType: 'vendor_questionnaire_item',
      entityId: String(item.id),
      details: { vendorWorkspaceId, assessmentId, scfId: item.scf_id, responseStatus: input.responseStatus },
    });

    return {
      id: item.id,
      assessmentId,
      scfId: item.scf_id,
      responseStatus: input.responseStatus,
      responseText: input.responseText ?? String(item.response_text || ''),
      scorePercent,
      updatedAt: now,
    };
  }

  uploadVendorEvidence(
    vendorWorkspaceId: string,
    assessmentId: string,
    itemIdOrScfId: string,
    input: { title: string; summary?: string; content: Record<string, unknown>; sourceLocator?: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const owned = this.db
      .prepare(
        `SELECT a.id, a.workspace_id
         FROM vendor_assessments a
         JOIN vendors v ON v.id = a.vendor_id
         WHERE a.id = ? AND v.vendor_workspace_id = ?`,
      )
      .get(assessmentId, vendorWorkspaceId) as { id: string; workspace_id: string } | undefined;
    if (!owned) {
      throw new Error(`Permission denied or assessment ${assessmentId} not found for this vendor workspace`);
    }

    const item = this.db
      .prepare('SELECT * FROM vendor_questionnaire_items WHERE assessment_id = ? AND (id = ? OR scf_id = ?)')
      .get(assessmentId, itemIdOrScfId, itemIdOrScfId) as Record<string, unknown> | undefined;
    if (!item) throw new Error(`Questionnaire item ${itemIdOrScfId} not found`);

    const rev = this.evidence.createRevision(
      {
        sourceModule: 'tprm_vendor_portal',
        sourceEntityType: 'vendor_questionnaire_item',
        sourceEntityId: String(item.id),
        scopeId: vendorWorkspaceId,
        title: input.title.trim(),
        summary: input.summary ?? `Vendor ERL evidence for ${String(item.scf_id)}`,
        content: {
          ...input.content,
          scfId: item.scf_id,
          assessmentId,
          uploadedBy: user.email,
        },
        sourceLocator: input.sourceLocator ?? `/vendor-portal/assessments/${assessmentId}/items/${String(item.scf_id)}`,
        collector: user.email,
        permittedRoles: VENDOR_EVIDENCE_PERMITTED_ROLES,
      },
      user.id,
    );

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE vendor_questionnaire_items SET evidence_version_id = ?, updated_at = ? WHERE id = ?')
      .run(rev.versionId, now, String(item.id));

    this.audit.log({
      actorUserId: user.id,
      action: 'vendor_portal.evidence_uploaded',
      entityType: 'vendor_questionnaire_item',
      entityId: String(item.id),
      details: { vendorWorkspaceId, assessmentId, scfId: item.scf_id, evidenceVersionId: rev.versionId, contentHash: rev.contentHash },
    });

    return {
      itemId: item.id,
      assessmentId,
      scfId: item.scf_id,
      evidenceVersionId: rev.versionId,
      contentHash: rev.contentHash,
      integrity: this.evidence.verifyIntegrity(rev.versionId),
    };
  }

  respondToVendorFinding(
    vendorWorkspaceId: string,
    findingId: string,
    input: { vendorResponse: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const finding = this.db
      .prepare(
        `SELECT f.*
         FROM vendor_findings f
         JOIN vendors v ON v.id = f.vendor_id
         WHERE f.id = ? AND v.vendor_workspace_id = ?`,
      )
      .get(findingId, vendorWorkspaceId) as Record<string, unknown> | undefined;
    if (!finding) {
      throw new Error(`Permission denied or finding ${findingId} not found for this vendor workspace`);
    }

    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE vendor_findings SET vendor_response = ?, status = 'in_remediation', updated_at = ? WHERE id = ?")
      .run(input.vendorResponse.trim(), now, findingId);

    this.audit.log({
      actorUserId: user.id,
      action: 'vendor_portal.finding_responded',
      entityType: 'vendor_finding',
      entityId: findingId,
      details: { vendorWorkspaceId },
    });

    const updated = this.db.prepare('SELECT * FROM vendor_findings WHERE id = ?').get(findingId) as Record<string, unknown>;
    return this.mapFindingRow(updated);
  }

  submitVendorAttestation(vendorWorkspaceId: string, assessmentId: string, user: AuthUser): Record<string, unknown> {
    const owned = this.db
      .prepare(
        `SELECT a.id, a.workspace_id
         FROM vendor_assessments a
         JOIN vendors v ON v.id = a.vendor_id
         WHERE a.id = ? AND v.vendor_workspace_id = ?`,
      )
      .get(assessmentId, vendorWorkspaceId) as { id: string; workspace_id: string } | undefined;
    if (!owned) {
      throw new Error(`Permission denied or assessment ${assessmentId} not found for this vendor workspace`);
    }

    const now = new Date().toISOString();
    const scorePercent = this.recalculateAssessmentScore(assessmentId);

    this.db
      .prepare(
        `UPDATE vendor_assessments
         SET status = 'submitted', submitted_at = ?, attested_by = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, user.email, now, assessmentId);

    // Auto-generate OSA deficiency findings for any not_met / partial responses
    const generatedFindings = this.generateFindingsFromAssessment(owned.workspace_id, assessmentId, user);

    this.audit.log({
      actorUserId: user.id,
      action: 'vendor_portal.attestation_submitted',
      entityType: 'vendor_assessment',
      entityId: assessmentId,
      details: { vendorWorkspaceId, scorePercent, generatedFindingsCount: generatedFindings.length },
    });

    return {
      assessmentId,
      status: 'submitted',
      scorePercent,
      submittedAt: now,
      attestedBy: user.email,
      generatedFindingsCount: generatedFindings.length,
    };
  }
}
