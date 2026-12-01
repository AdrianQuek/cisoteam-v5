import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import { SCF_CC_BY_ND_ATTRIBUTION } from './scf-2026-3-importer.js';

export class ErlAoService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private evidence: EvidenceService,
  ) {}

  private validateWorkspaceEvidenceVersion(workspaceId: string, versionId: string): { contentHash: string } {
    const rev = this.db
      .prepare('SELECT content_hash, scope_id FROM evidence_revisions WHERE version_id = ?')
      .get(versionId) as { content_hash: string; scope_id: string } | undefined;
    if (!rev) {
      throw new Error(`Evidence version ${versionId} not found`);
    }
    if (rev.scope_id !== workspaceId) {
      throw new Error(`Permission denied: evidence version ${versionId} does not belong to workspace ${workspaceId}`);
    }
    const check = this.evidence.verifyIntegrity(versionId);
    if (!check.valid) {
      throw new Error(`Evidence integrity check failed: ${check.reason}`);
    }
    return { contentHash: rev.content_hash };
  }

  /**
   * Auto-generate scoped workspace_erls from scf_erls (422 total) matching active workspace_msr_controls.
   */
  generateScopedErls(workspaceId: string, user: AuthUser): Record<string, unknown> {
    const msrRows = this.db
      .prepare("SELECT scf_id, owner_name FROM workspace_msr_controls WHERE workspace_id = ? AND status = 'in_scope'")
      .all(workspaceId) as Array<{ scf_id: string; owner_name: string }>;

    const scopedScfSet = new Set(msrRows.map((r) => r.scf_id));
    if (scopedScfSet.size === 0) {
      return { workspaceId, generatedCount: 0, totalScopedErls: 0, items: [] };
    }

    const matchedErlIds = new Set<string>();

    // 1. From scf_controls_v5.erl_ids_json
    const placeholders = Array.from(scopedScfSet).map(() => '?').join(',');
    const ctrlRows = this.db
      .prepare(`SELECT scf_id, erl_ids_json FROM scf_controls_v5 WHERE scf_id IN (${placeholders})`)
      .all(...Array.from(scopedScfSet)) as Array<{ scf_id: string; erl_ids_json: string }>;

    for (const row of ctrlRows) {
      try {
        const erls = JSON.parse(row.erl_ids_json || '[]') as string[];
        for (const e of erls) {
          if (e && e.trim()) matchedErlIds.add(e.trim());
        }
      } catch {
        // ignore malformed json
      }
    }

    // 2. From scf_erls.scf_control_mappings_json
    const allErls = this.db
      .prepare('SELECT erl_id, scf_control_mappings_json FROM scf_erls')
      .all() as Array<{ erl_id: string; scf_control_mappings_json: string }>;

    for (const erl of allErls) {
      try {
        const mappings = JSON.parse(erl.scf_control_mappings_json || '[]') as string[];
        for (const scfId of mappings) {
          if (scopedScfSet.has(scfId.trim())) {
            matchedErlIds.add(erl.erl_id);
            break;
          }
        }
      } catch {
        // ignore
      }
    }

    // Filter to valid erl_ids present in scf_erls
    const validErlIdSet = new Set(allErls.map((e) => e.erl_id));
    const finalErlIds = Array.from(matchedErlIds).filter((id) => validErlIdSet.has(id)).sort();

    const now = new Date().toISOString();
    let generatedCount = 0;

    const tx = this.db.transaction(() => {
      const stmt = this.db.prepare(
        `INSERT INTO workspace_erls (id, workspace_id, erl_id, status, owner_name, notes, updated_at)
         VALUES (?, ?, ?, 'requested', '', '', ?)
         ON CONFLICT(workspace_id, erl_id) DO NOTHING`,
      );
      for (const erlId of finalErlIds) {
        const res = stmt.run(`werl_${crypto.randomUUID()}`, workspaceId, erlId, now);
        if (res.changes > 0) generatedCount += 1;
      }
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'erl.scoped_generated',
      entityType: 'workspace_erls',
      entityId: workspaceId,
      details: { generatedCount, matchedErls: finalErlIds.length, scopedControls: scopedScfSet.size },
    });

    const list = this.listErls(workspaceId, { limit: 500, offset: 0 });
    return {
      workspaceId,
      generatedCount,
      totalScopedErls: list.total,
      items: list.items,
    };
  }

  listErls(
    workspaceId: string,
    query: { status?: string; areaOfFocus?: string; q?: string; limit?: number; offset?: number } = {},
  ): { workspaceId: string; total: number; limit: number; offset: number; items: Array<Record<string, unknown>> } {
    const conditions: string[] = ['we.workspace_id = ?'];
    const bindings: unknown[] = [workspaceId];

    if (query.status) {
      conditions.push('we.status = ?');
      bindings.push(query.status);
    }
    if (query.areaOfFocus) {
      conditions.push('e.area_of_focus = ?');
      bindings.push(query.areaOfFocus);
    }
    if (query.q) {
      const like = `%${query.q.trim()}%`;
      conditions.push('(we.erl_id LIKE ? OR e.artifact_name LIKE ? OR e.artifact_description LIKE ?)');
      bindings.push(like, like, like);
    }

    const where = conditions.join(' AND ');
    const total = Number(
      (
        this.db
          .prepare(`SELECT COUNT(*) AS c FROM workspace_erls we JOIN scf_erls e ON e.erl_id = we.erl_id WHERE ${where}`)
          .get(...bindings) as { c: number }
      ).c,
    );

    const limit = Math.min(500, Math.max(1, query.limit ?? 100));
    const offset = Math.max(0, query.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT we.*, e.seq_num, e.area_of_focus, e.artifact_name, e.artifact_description,
                e.scf_control_mappings_json, e.cmmc_l2_control,
                er.content_hash AS evidence_sha256, er.title AS evidence_title
         FROM workspace_erls we
         JOIN scf_erls e ON e.erl_id = we.erl_id
         LEFT JOIN evidence_revisions er ON er.version_id = we.evidence_version_id AND er.scope_id = we.workspace_id
         WHERE ${where}
         ORDER BY e.seq_num ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...bindings, limit, offset) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      total,
      limit,
      offset,
      items: rows.map((r) => ({
        id: r.id,
        erlId: r.erl_id,
        seqNum: Number(r.seq_num),
        areaOfFocus: r.area_of_focus,
        artifactName: r.artifact_name,
        artifactDescription: r.artifact_description,
        scfControlMappings: JSON.parse(String(r.scf_control_mappings_json || '[]')),
        cmmcL2Control: r.cmmc_l2_control,
        status: r.status,
        ownerName: r.owner_name,
        evidenceVersionId: r.evidence_version_id,
        evidenceSha256: r.evidence_sha256 ?? null,
        evidenceTitle: r.evidence_title ?? null,
        notes: r.notes,
        updatedAt: r.updated_at,
      })),
    };
  }

  updateErl(
    workspaceId: string,
    erlId: string,
    input: { status?: string; ownerName?: string; notes?: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM workspace_erls WHERE workspace_id = ? AND erl_id = ?')
      .get(workspaceId, erlId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error(`Scoped ERL ${erlId} not found in workspace`);

    const now = new Date().toISOString();
    this.db
      .prepare(
        'UPDATE workspace_erls SET status = ?, owner_name = ?, notes = ?, updated_at = ? WHERE workspace_id = ? AND erl_id = ?',
      )
      .run(
        input.status ?? existing.status,
        input.ownerName ?? existing.owner_name,
        input.notes ?? existing.notes,
        now,
        workspaceId,
        erlId,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'erl.updated',
      entityType: 'workspace_erl',
      entityId: `${workspaceId}:${erlId}`,
      details: input,
    });

    return this.listErls(workspaceId, { q: erlId, limit: 1 }).items[0]!;
  }

  linkErlEvidence(
    workspaceId: string,
    erlId: string,
    input: {
      evidenceVersionId?: string;
      title?: string;
      summary?: string;
      content?: Record<string, unknown>;
      sourceLocator?: string;
      validFrom?: string;
      validTo?: string | null;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM workspace_erls WHERE workspace_id = ? AND erl_id = ?')
      .get(workspaceId, erlId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error(`Scoped ERL ${erlId} not found in workspace`);

    let versionId = input.evidenceVersionId;
    let contentHash = '';

    if (versionId) {
      const validated = this.validateWorkspaceEvidenceVersion(workspaceId, versionId);
      contentHash = validated.contentHash;
    } else {
      const rev = this.evidence.createRevision(
        {
          sourceModule: 'erl',
          sourceEntityType: 'workspace_erl',
          sourceEntityId: erlId,
          scopeId: workspaceId,
          title: input.title || `ERL Artifact: ${erlId}`,
          summary: input.summary || `Bitemporal evidence linked to ${erlId}`,
          content: input.content || { erlId, workspaceId, uploadedBy: user.email },
          sourceLocator: input.sourceLocator || `/erl/${erlId}`,
          collector: user.email,
          validFrom: input.validFrom,
          validTo: input.validTo,
          permittedRoles: [
            'administrator',
            'ciso',
            'grc_manager',
            'grc_analyst',
            'control_owner',
            'vciso_practitioner',
            '3pao_lead_assessor',
            '3pao_assessor',
            '3pao_qc_reviewer',
            'auditor_readonly',
            'blue_analyst',
            'red_operator',
            'purple_lead',
          ],
        },
        user.id,
      );
      versionId = rev.versionId;
      contentHash = rev.contentHash;
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE workspace_erls SET evidence_version_id = ?, status = 'provided', updated_at = ? WHERE workspace_id = ? AND erl_id = ?",
      )
      .run(versionId, now, workspaceId, erlId);

    this.audit.log({
      actorUserId: user.id,
      action: 'erl.evidence_linked',
      entityType: 'workspace_erl',
      entityId: `${workspaceId}:${erlId}`,
      details: { evidenceVersionId: versionId, contentHash },
    });

    const integrity = this.evidence.verifyIntegrity(versionId);
    return {
      workspaceId,
      erlId,
      evidenceVersionId: versionId,
      contentHash,
      integrity,
      status: 'provided',
    };
  }

  // ============================================================================
  // Assessment Objective (EIT) Audit Workbench
  // ============================================================================

  generateScopedAos(workspaceId: string, user: AuthUser): Record<string, unknown> {
    const msrRows = this.db
      .prepare("SELECT scf_id FROM workspace_msr_controls WHERE workspace_id = ? AND status = 'in_scope'")
      .all(workspaceId) as Array<{ scf_id: string }>;

    if (msrRows.length === 0) {
      return { workspaceId, generatedCount: 0, totalScopedAos: 0 };
    }

    const scfIds = msrRows.map((r) => r.scf_id);
    const placeholders = scfIds.map(() => '?').join(',');
    const aoRows = this.db
      .prepare(`SELECT ao_id, scf_id, inherited_default FROM scf_assessment_objectives WHERE scf_id IN (${placeholders})`)
      .all(...scfIds) as Array<{ ao_id: string; scf_id: string; inherited_default: string }>;

    const now = new Date().toISOString();
    let generatedCount = 0;

    const tx = this.db.transaction(() => {
      const ins = this.db.prepare(
        `INSERT INTO workspace_ao_assessments (
          id, workspace_id, ao_id, scf_id, status, operational_flag, inherited, updated_at
        ) VALUES (?, ?, ?, ?, 'not_tested', 'normal', ?, ?)
        ON CONFLICT(workspace_id, ao_id) DO NOTHING`,
      );
      for (const ao of aoRows) {
        const isInherited = /^y(es)?$/i.test(String(ao.inherited_default || '').trim()) ? 1 : 0;
        const res = ins.run(`wao_${crypto.randomUUID()}`, workspaceId, ao.ao_id, ao.scf_id, isInherited, now);
        if (res.changes > 0) generatedCount += 1;
      }
    });
    tx();

    const totalScopedAos = Number(
      (
        this.db
          .prepare('SELECT COUNT(*) AS c FROM workspace_ao_assessments WHERE workspace_id = ?')
          .get(workspaceId) as { c: number }
      ).c,
    );

    this.audit.log({
      actorUserId: user.id,
      action: 'audits.aos_generated',
      entityType: 'workspace_ao_assessments',
      entityId: workspaceId,
      details: { generatedCount, totalScopedAos, scopedControls: scfIds.length },
    });

    return { workspaceId, generatedCount, totalScopedAos };
  }

  listAos(
    workspaceId: string,
    filters: {
      scrCapAr?: string;
      method?: string;
      inherited?: string;
      fdi?: string;
      owner?: string;
      scfId?: string;
      status?: string;
      operationalFlag?: string;
      q?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): Record<string, unknown> {
    const conditions: string[] = ['wa.workspace_id = ?'];
    const bindings: unknown[] = [workspaceId];

    if (filters.scrCapAr) {
      conditions.push('ao.scr_cap_ar = ?');
      bindings.push(filters.scrCapAr);
    }
    if (filters.method) {
      const m = filters.method.toLowerCase();
      if (m === 'examine' || m === 'interview' || m === 'test') {
        const like = `%${m}%`;
        conditions.push('(LOWER(ao.asset_type) LIKE ? OR LOWER(ao.assessment_procedure) LIKE ?)');
        bindings.push(like, like);
      }
    }
    if (filters.inherited === 'true' || filters.inherited === '1') {
      conditions.push('wa.inherited = 1');
    } else if (filters.inherited === 'false' || filters.inherited === '0') {
      conditions.push('wa.inherited = 0');
    }
    if (filters.fdi) {
      conditions.push(
        'EXISTS (SELECT 1 FROM scf_control_mappings m WHERE m.scf_id = wa.scf_id AND m.fdi = ?)',
      );
      bindings.push(filters.fdi);
    }
    if (filters.owner) {
      conditions.push("LOWER(COALESCE(msr.owner_name, '')) LIKE ?");
      bindings.push(`%${filters.owner.toLowerCase()}%`);
    }
    if (filters.scfId) {
      conditions.push('wa.scf_id = ?');
      bindings.push(filters.scfId);
    }
    if (filters.status) {
      conditions.push('wa.status = ?');
      bindings.push(filters.status);
    }
    if (filters.operationalFlag) {
      conditions.push('wa.operational_flag = ?');
      bindings.push(filters.operationalFlag);
    }
    if (filters.q) {
      const like = `%${filters.q.trim()}%`;
      conditions.push('(wa.ao_id LIKE ? OR wa.scf_id LIKE ? OR ao.ao_statement LIKE ?)');
      bindings.push(like, like, like);
    }

    const where = conditions.join(' AND ');
    const total = Number(
      (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c
             FROM workspace_ao_assessments wa
             LEFT JOIN scf_assessment_objectives ao ON ao.ao_id = wa.ao_id
             LEFT JOIN workspace_msr_controls msr ON msr.workspace_id = wa.workspace_id AND msr.scf_id = wa.scf_id
             WHERE ${where}`,
          )
          .get(...bindings) as { c: number }
      ).c,
    );

    const limit = Math.min(200, Math.max(1, filters.limit ?? 50));
    const offset = Math.max(0, filters.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT wa.*, ao.ao_statement, ao.reciprocal_aos, ao.sdp_recommended, ao.pptdf_applicability,
                ao.scr_cap_ar, ao.ao_origins, ao.cmmc_l1_ao, ao.nist_800_53a, ao.nist_800_171a,
                ao.asset_type, ao.assessment_procedure, ao.expected_results,
                msr.owner_name,
                (SELECT COUNT(*) FROM ao_evidence_links l WHERE l.workspace_id = wa.workspace_id AND l.ao_id = wa.ao_id) AS evidence_count
         FROM workspace_ao_assessments wa
         LEFT JOIN scf_assessment_objectives ao ON ao.ao_id = wa.ao_id
         LEFT JOIN workspace_msr_controls msr ON msr.workspace_id = wa.workspace_id AND msr.scf_id = wa.scf_id
         WHERE ${where}
         ORDER BY wa.scf_id ASC, wa.ao_id ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...bindings, limit, offset) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      total,
      limit,
      offset,
      items: rows.map((r) => {
        const statusStr = String(r.status || 'not_tested');
        const humanAttestedStatus =
          statusStr === 'met' ? 'satisfied' : statusStr === 'not_met' ? 'not_satisfied' : statusStr;
        return {
          id: r.id,
          aoId: r.ao_id,
          scfId: r.scf_id,
          aoStatement: r.ao_statement || '',
          reciprocalAos: r.reciprocal_aos || '',
          sdpRecommended: r.sdp_recommended || '',
          pptdfApplicability: r.pptdf_applicability || '',
          scrCapAr: r.scr_cap_ar || '',
          aoOrigins: r.ao_origins || '',
          cmmcL1Ao: r.cmmc_l1_ao || '',
          nist80053a: r.nist_800_53a || '',
          nist800171a: r.nist_800_171a || '',
          assetType: r.asset_type || '',
          assessmentProcedure: r.assessment_procedure || '',
          expectedResults: r.expected_results || '',
          ownerName: r.owner_name || '',
          status: statusStr,
          humanAttestedStatus,
          operationalFlag: r.operational_flag,
          operationalStatus: r.operational_flag,
          inherited: Number(r.inherited) === 1,
          ccpVendorId: r.ccp_vendor_id ?? null,
          methodExamine: Number(r.method_examine) === 1,
          methodInterview: Number(r.method_interview) === 1,
          methodTest: Number(r.method_test) === 1,
          findingsNotes: r.findings_notes || '',
          assessorName: r.assessor_name || '',
          assessedAt: r.assessed_at ?? null,
          evidenceCount: Number(r.evidence_count ?? 0),
          updatedAt: r.updated_at,
        };
      }),
      attribution: SCF_CC_BY_ND_ATTRIBUTION,
    };
  }

  /**
   * Parse reciprocal AO identifiers from SCF's plain-text `reciprocal_aos` column
   * and propagate satisfaction credit to matching scoped AOs that are currently `not_tested`.
   */
  private extractReciprocalTokens(raw: string): string[] {
    if (!raw || !raw.trim()) return [];
    const tokens = new Set<string>();
    // Match explicit AO IDs like "GOV-01 A1", "IAC-02.1 A2", "AST-01.A1", or control IDs "GOV-01"
    const aoRegex = /[A-Z]{2,4}-\d+(?:\.\d+)*(?:[\s.]A\d+)?/g;
    const matches = raw.match(aoRegex) ?? [];
    for (const m of matches) {
      tokens.add(m.trim());
    }
    for (const part of raw.split(/[\r\n,;]+/)) {
      const cleaned = part.trim();
      if (cleaned.length >= 5 && cleaned.length <= 40) tokens.add(cleaned);
    }
    return Array.from(tokens);
  }

  resolveCanonicalAoId(rawAoId: string): { aoId: string; scfId: string; reciprocalAos: string } | undefined {
    const clean = rawAoId.trim();
    let row = this.db
      .prepare('SELECT ao_id, scf_id, reciprocal_aos FROM scf_assessment_objectives WHERE ao_id = ?')
      .get(clean) as { ao_id: string; scf_id: string; reciprocal_aos: string } | undefined;
    if (!row) {
      // Support dot-notation alias such as AAT-01.1 -> AAT-01_A01
      const m = clean.match(/^([A-Z]+-\d+(?:\.\d+)?)\.(\d+)$/);
      if (m) {
        const scfBase = m[1];
        const ord = Number(m[2]);
        const padded = `${scfBase}_A${String(ord).padStart(2, '0')}`;
        row = this.db
          .prepare('SELECT ao_id, scf_id, reciprocal_aos FROM scf_assessment_objectives WHERE ao_id = ?')
          .get(padded) as { ao_id: string; scf_id: string; reciprocal_aos: string } | undefined;
        if (!row) {
          const allForScf = this.db
            .prepare('SELECT ao_id, scf_id, reciprocal_aos FROM scf_assessment_objectives WHERE scf_id = ? ORDER BY ao_id ASC')
            .all(scfBase) as Array<{ ao_id: string; scf_id: string; reciprocal_aos: string }>;
          row = allForScf[Math.max(0, ord - 1)] ?? allForScf[0];
        }
      }
    }
    if (!row) return undefined;
    return { aoId: row.ao_id, scfId: row.scf_id, reciprocalAos: row.reciprocal_aos || '' };
  }

  ensureScopedAosForControl(workspaceId: string, scfId: string): void {
    const catalogAos = this.db
      .prepare('SELECT ao_id, scf_id FROM scf_assessment_objectives WHERE scf_id = ? ORDER BY ao_id ASC')
      .all(scfId) as Array<{ ao_id: string; scf_id: string }>;
    const now = new Date().toISOString();
    for (const ao of catalogAos) {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO workspace_ao_assessments (
             id, workspace_id, ao_id, scf_id, status, updated_at
           ) VALUES (?, ?, ?, ?, 'not_tested', ?)`,
        )
        .run(`wao_${crypto.randomUUID()}`, workspaceId, ao.ao_id, ao.scf_id, now);
    }
  }

  updateAo(
    workspaceId: string,
    rawAoId: string,
    input: {
      status?: 'not_tested' | 'in_progress' | 'met' | 'not_met' | 'not_applicable';
      methodExamine?: boolean;
      methodInterview?: boolean;
      methodTest?: boolean;
      inherited?: boolean;
      ccpVendorId?: string | null;
      findingsNotes?: string;
      assessorName?: string;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const resolved = this.resolveCanonicalAoId(rawAoId);
    const aoId = resolved?.aoId ?? rawAoId;

    let existing = this.db
      .prepare(
        `SELECT wa.*, ao.reciprocal_aos
         FROM workspace_ao_assessments wa
         JOIN scf_assessment_objectives ao ON ao.ao_id = wa.ao_id
         WHERE wa.workspace_id = ? AND wa.ao_id = ?`,
      )
      .get(workspaceId, aoId) as Record<string, unknown> | undefined;

    if (!existing && resolved) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT OR IGNORE INTO workspace_ao_assessments (
             id, workspace_id, ao_id, scf_id, status, updated_at
           ) VALUES (?, ?, ?, ?, 'not_tested', ?)`,
        )
        .run(`wao_${crypto.randomUUID()}`, workspaceId, resolved.aoId, resolved.scfId, now);
      existing = this.db
        .prepare(
          `SELECT wa.*, ao.reciprocal_aos
           FROM workspace_ao_assessments wa
           JOIN scf_assessment_objectives ao ON ao.ao_id = wa.ao_id
           WHERE wa.workspace_id = ? AND wa.ao_id = ?`,
        )
        .get(workspaceId, aoId) as Record<string, unknown> | undefined;
    }
    if (!existing) throw new Error(`Scoped AO ${rawAoId} not found in workspace`);

    const now = new Date().toISOString();
    const nextStatus = input.status ?? String(existing.status);
    const assessedAt =
      nextStatus !== 'not_tested' ? now : existing.assessed_at ? String(existing.assessed_at) : null;

    const mEx = input.methodExamine === undefined ? existing.method_examine : input.methodExamine ? 1 : 0;
    const mIn = input.methodInterview === undefined ? existing.method_interview : input.methodInterview ? 1 : 0;
    const mTe = input.methodTest === undefined ? existing.method_test : input.methodTest ? 1 : 0;
    const inh = input.inherited === undefined ? existing.inherited : input.inherited ? 1 : 0;
    const ccp = input.ccpVendorId === undefined ? existing.ccp_vendor_id : input.ccpVendorId;
    const notes = input.findingsNotes === undefined ? existing.findings_notes : input.findingsNotes;
    const assessor = input.assessorName === undefined ? existing.assessor_name || user.displayName : input.assessorName;

    this.db
      .prepare(
        `UPDATE workspace_ao_assessments
         SET status = ?, method_examine = ?, method_interview = ?, method_test = ?,
             inherited = ?, ccp_vendor_id = ?, findings_notes = ?, assessor_name = ?,
             assessed_at = ?, updated_at = ?
         WHERE workspace_id = ? AND ao_id = ?`,
      )
      .run(nextStatus, mEx, mIn, mTe, inh, ccp, notes, assessor, assessedAt, now, workspaceId, aoId);

    if (resolved && rawAoId.trim() !== aoId) {
      this.db
        .prepare(
          `INSERT INTO workspace_ao_assessments (
             id, workspace_id, ao_id, scf_id, status, operational_flag, inherited, ccp_vendor_id,
             method_examine, method_interview, method_test, findings_notes, assessor_name, assessed_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'normal', ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, ao_id) DO UPDATE SET
             status = excluded.status, inherited = excluded.inherited, ccp_vendor_id = excluded.ccp_vendor_id,
             method_examine = excluded.method_examine, method_interview = excluded.method_interview,
             method_test = excluded.method_test, findings_notes = excluded.findings_notes,
             assessor_name = excluded.assessor_name, assessed_at = excluded.assessed_at, updated_at = excluded.updated_at`,
        )
        .run(
          `wao_${crypto.randomUUID()}`,
          workspaceId,
          rawAoId.trim(),
          resolved.scfId,
          nextStatus,
          inh,
          ccp,
          mEx,
          mIn,
          mTe,
          notes,
          assessor,
          assessedAt,
          now,
        );
    }

    // Reciprocal AO propagation when marked 'met'
    const reciprocalUpdated: string[] = [];
    if (nextStatus === 'met') {
      const tokens = this.extractReciprocalTokens(String(existing.reciprocal_aos || ''));
      if (tokens.length > 0) {
        const placeholders = tokens.map(() => '?').join(',');
        const matching = this.db
          .prepare(
            `SELECT ao_id, findings_notes FROM workspace_ao_assessments
             WHERE workspace_id = ? AND ao_id != ? AND status = 'not_tested'
               AND (ao_id IN (${placeholders}) OR scf_id IN (${placeholders}))`,
          )
          .all(workspaceId, aoId, ...tokens, ...tokens) as Array<{ ao_id: string; findings_notes: string }>;

        const updStmt = this.db.prepare(
          `UPDATE workspace_ao_assessments
           SET status = 'met', findings_notes = ?, assessor_name = ?, assessed_at = ?, updated_at = ?
           WHERE workspace_id = ? AND ao_id = ?`,
        );

        for (const m of matching) {
          const notePrefix = m.findings_notes ? `${m.findings_notes}\n` : '';
          const recNote = `${notePrefix}[Reciprocal AO Credit] Satisfied via reciprocal objective ${aoId} at ${now}.`;
          updStmt.run(recNote, user.displayName, now, now, workspaceId, m.ao_id);
          reciprocalUpdated.push(m.ao_id);
        }
      }
    }

    this.audit.log({
      actorUserId: user.id,
      action: 'audits.ao_updated',
      entityType: 'workspace_ao_assessment',
      entityId: `${workspaceId}:${aoId}`,
      details: { status: nextStatus, reciprocalUpdatedCount: reciprocalUpdated.length },
    });

    const updated = this.listAos(workspaceId, { q: aoId, limit: 1 });
    const items = updated.items as Array<Record<string, unknown>>;
    return {
      ao: items.find((i) => i.aoId === aoId) ?? items[0],
      reciprocalUpdated,
    };
  }

  linkAoEvidence(
    workspaceId: string,
    rawAoId: string,
    input: {
      evidenceVersionId?: string;
      title?: string;
      summary?: string;
      content?: Record<string, unknown>;
      sourceLocator?: string;
      validFrom?: string;
      validTo?: string | null;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const aoId = this.resolveCanonicalAoId(rawAoId)?.aoId ?? rawAoId;
    const existing = this.db
      .prepare('SELECT ao_id, scf_id FROM workspace_ao_assessments WHERE workspace_id = ? AND ao_id = ?')
      .get(workspaceId, aoId) as { ao_id: string; scf_id: string } | undefined;
    if (!existing) throw new Error(`Scoped AO ${rawAoId} not found in workspace`);

    let versionId = input.evidenceVersionId;
    let contentHash = '';

    if (versionId) {
      const validated = this.validateWorkspaceEvidenceVersion(workspaceId, versionId);
      contentHash = validated.contentHash;
    } else {
      const rev = this.evidence.createRevision(
        {
          sourceModule: 'erl_ao',
          sourceEntityType: 'workspace_ao_assessment',
          sourceEntityId: aoId,
          scopeId: workspaceId,
          title: input.title || `AO Evidence: ${aoId}`,
          summary: input.summary || `Bitemporal evidence linked to ${aoId} (${existing.scf_id})`,
          content: input.content || { aoId, scfId: existing.scf_id, workspaceId, uploadedBy: user.email },
          sourceLocator: input.sourceLocator || `/audits/aos/${aoId}`,
          collector: user.email,
          validFrom: input.validFrom,
          validTo: input.validTo,
          permittedRoles: [
            'administrator',
            'ciso',
            'grc_manager',
            'grc_analyst',
            'control_owner',
            'vciso_practitioner',
            '3pao_lead_assessor',
            '3pao_assessor',
            '3pao_qc_reviewer',
            'auditor_readonly',
            'blue_analyst',
            'red_operator',
            'purple_lead',
          ],
        },
        user.id,
      );
      versionId = rev.versionId;
      contentHash = rev.contentHash;
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO ao_evidence_links (id, workspace_id, ao_id, evidence_version_id, linked_by, linked_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, ao_id, evidence_version_id) DO NOTHING`,
      )
      .run(`aoev_${crypto.randomUUID()}`, workspaceId, aoId, versionId, user.id, now);

    this.audit.log({
      actorUserId: user.id,
      action: 'audits.ao_evidence_linked',
      entityType: 'ao_evidence_link',
      entityId: `${workspaceId}:${aoId}`,
      details: { evidenceVersionId: versionId, contentHash },
    });

    return {
      workspaceId,
      aoId,
      evidenceVersionId: versionId,
      contentHash,
      integrity: this.evidence.verifyIntegrity(versionId),
      linkedAt: now,
    };
  }

  listAoEvidence(
    workspaceId: string,
    aoId: string,
    user: AuthUser,
    temporal?: { validAt?: string; knownAt?: string },
  ): Record<string, unknown> {
    const links = this.db
      .prepare(
        `SELECT l.evidence_version_id, l.linked_by, l.linked_at
         FROM ao_evidence_links l
         WHERE l.workspace_id = ? AND l.ao_id = ?
         ORDER BY l.linked_at DESC`,
      )
      .all(workspaceId, aoId) as Array<{ evidence_version_id: string; linked_by: string; linked_at: string }>;

    const linkedVersionSet = new Set(links.map((l) => l.evidence_version_id));

    if (temporal?.validAt && temporal?.knownAt) {
      const eligible = this.evidence
        .queryEligible(user, {
          scopeId: workspaceId,
          validAt: temporal.validAt,
          knownAt: temporal.knownAt,
        })
        .filter((ev) => linkedVersionSet.has(ev.versionId));

      return {
        workspaceId,
        aoId,
        queryMode: 'bitemporal_point_in_time',
        validAt: temporal.validAt,
        knownAt: temporal.knownAt,
        total: eligible.length,
        items: eligible.map((ev) => ({
          ...ev,
          integrity: this.evidence.verifyIntegrity(ev.versionId),
        })),
      };
    }

    const items = links
      .map((l) => {
        const ev = this.evidence.getByVersionId(l.evidence_version_id, user);
        if (!ev || ev.scopeId !== workspaceId) return null;
        return {
          ...ev,
          linkedBy: l.linked_by,
          linkedAt: l.linked_at,
          integrity: this.evidence.verifyIntegrity(ev.versionId),
        };
      })
      .filter(Boolean);

    return {
      workspaceId,
      aoId,
      queryMode: 'all_linked',
      total: items.length,
      items,
    };
  }

  /**
   * STRM Multi-Framework Readiness Rollup across all 270 Focal Documents
   * mapped to the workspace's scoped AOs.
   */
  getMultiFrameworkReadiness(workspaceId: string): Record<string, unknown> {
    const overallRow = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_aos,
           SUM(CASE WHEN status = 'met' THEN 1 ELSE 0 END) AS met_aos,
           SUM(CASE WHEN status = 'not_met' THEN 1 ELSE 0 END) AS not_met_aos,
           SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_aos,
           SUM(CASE WHEN status = 'not_applicable' THEN 1 ELSE 0 END) AS na_aos,
           SUM(CASE WHEN operational_flag != 'normal' THEN 1 ELSE 0 END) AS at_risk_aos
         FROM workspace_ao_assessments
         WHERE workspace_id = ?`,
      )
      .get(workspaceId) as Record<string, unknown>;

    const totalAos = Number(overallRow?.total_aos ?? 0);
    const metAos = Number(overallRow?.met_aos ?? 0);
    const naAos = Number(overallRow?.na_aos ?? 0);
    const applicableAos = Math.max(0, totalAos - naAos);
    const overallReadinessPct = applicableAos > 0 ? Number(((metAos / applicableAos) * 100).toFixed(2)) : 0;

    // Rollup per Focal Document via STRM crosswalks
    const fwRows = this.db
      .prepare(
        `SELECT fd.fdi, fd.fdn, fd.geography,
                COUNT(DISTINCT wa.ao_id) AS total_aos,
                COUNT(DISTINCT CASE WHEN wa.status = 'met' THEN wa.ao_id END) AS met_aos,
                COUNT(DISTINCT CASE WHEN wa.operational_flag != 'normal' THEN wa.ao_id END) AS at_risk_aos,
                COUNT(DISTINCT wa.scf_id) AS mapped_controls
         FROM workspace_ao_assessments wa
         JOIN scf_control_mappings cm ON cm.scf_id = wa.scf_id
         JOIN scf_focal_documents fd ON fd.fdi = cm.fdi
         WHERE wa.workspace_id = ?
         GROUP BY fd.fdi, fd.fdn, fd.geography
         ORDER BY met_aos DESC, total_aos DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      summary: {
        totalAos,
        metAos,
        notMetAos: Number(overallRow?.not_met_aos ?? 0),
        inProgressAos: Number(overallRow?.in_progress_aos ?? 0),
        notApplicableAos: naAos,
        atRiskAos: Number(overallRow?.at_risk_aos ?? 0),
        overallReadinessPct,
      },
      frameworksCount: fwRows.length,
      frameworks: fwRows.map((r) => {
        const t = Number(r.total_aos ?? 0);
        const m = Number(r.met_aos ?? 0);
        return {
          fdi: r.fdi,
          fdn: r.fdn,
          geography: r.geography,
          mappedControls: Number(r.mapped_controls ?? 0),
          totalAos: t,
          metAos: m,
          atRiskAos: Number(r.at_risk_aos ?? 0),
          readinessPct: t > 0 ? Number(((m / t) * 100).toFixed(2)) : 0,
        };
      }),
    };
  }
}
