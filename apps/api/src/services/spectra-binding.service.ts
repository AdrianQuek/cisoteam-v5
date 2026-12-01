import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import { computeContentHash } from './evidence.service.js';

export interface SpectraGapEventInput {
  workspaceId?: string;
  spectraModule: 'blue' | 'red' | 'purple';
  spectraEntityType: string;
  spectraEntityId: string;
  eventKind: 'gap' | 'degraded' | 'alert_escalated' | 'finding_detected' | 'retest_passed';
  severity?: 'low' | 'medium' | 'high' | 'critical';
  scfId?: string;
  aoId?: string;
  summary: string;
  details?: Record<string, unknown>;
  campaignId?: string;
  correlationId?: string;
  findingId?: string;
  actorUserId?: string | null;
}

export type SpectraBindingHook = (event: SpectraGapEventInput) => void;

export class SpectraBindingService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private evidence: EvidenceService,
  ) {}

  resolveCanonicalAoId(rawAoId?: string): string | undefined {
    const clean = rawAoId?.trim();
    if (!clean) return undefined;
    const direct = this.db
      .prepare('SELECT ao_id FROM scf_assessment_objectives WHERE ao_id = ?')
      .get(clean) as { ao_id: string } | undefined;
    if (direct) return direct.ao_id;
    const m = clean.match(/^([A-Z]+-\d+(?:\.\d+)?)\.(\d+)$/);
    if (m) {
      const scfBase = m[1];
      const ord = Number(m[2]);
      const padded = `${scfBase}_A${String(ord).padStart(2, '0')}`;
      const alt = this.db
        .prepare('SELECT ao_id FROM scf_assessment_objectives WHERE ao_id = ?')
        .get(padded) as { ao_id: string } | undefined;
      if (alt) return alt.ao_id;
      const allForScf = this.db
        .prepare('SELECT ao_id FROM scf_assessment_objectives WHERE scf_id = ? ORDER BY ao_id ASC')
        .all(scfBase) as Array<{ ao_id: string }>;
      if (allForScf.length > 0) return (allForScf[Math.max(0, ord - 1)] ?? allForScf[0]).ao_id;
    }
    return clean;
  }

  /**
   * Authoritatively validate scfId against `scf_controls_v5` and optional aoId against `scf_assessment_objectives`.
   */
  private assertValidScfAndAo(scfId?: string, aoId?: string): string | undefined {
    const cleanScfId = scfId?.trim();
    const cleanAoId = this.resolveCanonicalAoId(aoId);

    if (cleanScfId) {
      const ctrl = this.db
        .prepare('SELECT scf_id FROM scf_controls_v5 WHERE scf_id = ?')
        .get(cleanScfId) as { scf_id: string } | undefined;
      if (!ctrl) {
        throw new Error(`SCF control ${cleanScfId} not found in authoritative SCF 2026.3 catalog`);
      }
    }

    if (cleanAoId) {
      const ao = this.db
        .prepare('SELECT ao_id, scf_id FROM scf_assessment_objectives WHERE ao_id = ?')
        .get(cleanAoId) as { ao_id: string; scf_id: string } | undefined;
      if (!ao) {
        throw new Error(`Assessment Objective ${aoId} not found in authoritative SCF 2026.3 catalog`);
      }
      if (cleanScfId && ao.scf_id !== cleanScfId) {
        throw new Error(`Assessment Objective ${cleanAoId} does not belong to SCF control ${cleanScfId}`);
      }
    }
    return cleanAoId;
  }

  listBindings(
    workspaceId: string,
    filters: { spectraModule?: string; scfId?: string; aoId?: string } = {},
  ): Array<Record<string, unknown>> {
    const conditions: string[] = ['b.workspace_id = ?'];
    const bindings: unknown[] = [workspaceId];

    if (filters.spectraModule) {
      conditions.push('b.spectra_module = ?');
      bindings.push(filters.spectraModule);
    }
    if (filters.scfId) {
      conditions.push('b.scf_id = ?');
      bindings.push(filters.scfId);
    }
    if (filters.aoId) {
      conditions.push('b.ao_id = ?');
      bindings.push(filters.aoId);
    }

    const rows = this.db
      .prepare(
        `SELECT b.*, c.control_name, c.domain_id
         FROM spectra_ao_bindings b
         LEFT JOIN scf_controls_v5 c ON c.scf_id = b.scf_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY b.created_at DESC`,
      )
      .all(...bindings) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      spectraModule: r.spectra_module,
      spectraEntityType: r.spectra_entity_type,
      spectraEntityId: r.spectra_entity_id,
      scfId: r.scf_id,
      controlName: r.control_name || '',
      domainId: r.domain_id || '',
      aoId: r.ao_id || '',
      createdBy: r.created_by,
      createdAt: r.created_at,
    }));
  }

  createBinding(
    workspaceId: string,
    input: {
      spectraModule: 'blue' | 'red' | 'purple';
      spectraEntityType: string;
      spectraEntityId: string;
      scfId: string;
      aoId?: string;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const resolvedAoId = this.assertValidScfAndAo(input.scfId, input.aoId);

    const id = `sbnd_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO spectra_ao_bindings (
          id, workspace_id, spectra_module, spectra_entity_type, spectra_entity_id,
          scf_id, ao_id, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        input.spectraModule,
        input.spectraEntityType,
        input.spectraEntityId,
        input.scfId,
        resolvedAoId ?? '',
        user.id,
        now,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'spectra.ao_binding_created',
      entityType: 'spectra_ao_binding',
      entityId: id,
      details: { workspaceId, ...input },
    });

    return this.listBindings(workspaceId).find((b) => b.id === id)!;
  }

  deleteBinding(workspaceId: string, id: string, user: AuthUser): { deleted: boolean } {
    const res = this.db
      .prepare('DELETE FROM spectra_ao_bindings WHERE id = ? AND workspace_id = ?')
      .run(id, workspaceId);
    if (res.changes > 0) {
      this.audit.log({
        actorUserId: user.id,
        action: 'spectra.ao_binding_deleted',
        entityType: 'spectra_ao_binding',
        entityId: id,
        details: { workspaceId },
      });
    }
    return { deleted: res.changes > 0 };
  }

  listAtRiskAos(workspaceId: string): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare(
        `SELECT wa.*, ao.ao_statement, c.control_name, c.domain_id
         FROM workspace_ao_assessments wa
         LEFT JOIN scf_assessment_objectives ao ON ao.ao_id = wa.ao_id
         LEFT JOIN scf_controls_v5 c ON c.scf_id = wa.scf_id
         WHERE wa.workspace_id = ? AND wa.operational_flag != 'normal'
         ORDER BY wa.updated_at DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      aoId: r.ao_id,
      scfId: r.scf_id,
      controlName: r.control_name || '',
      domainId: r.domain_id || '',
      aoStatement: r.ao_statement || '',
      status: r.status,
      operationalFlag: r.operational_flag,
      findingsNotes: r.findings_notes || '',
      updatedAt: r.updated_at,
    }));
  }

  /**
   * Ensure a bridge row exists in v4 `scf_controls` so `evidence_claims.control_internal_id`
   * foreign key is always satisfied cleanly for any v5 SCF 2026.3 control.
   */
  private ensureV4ControlBridge(scfId: string): string {
    const v5Ctrl = this.db
      .prepare('SELECT domain_name, control_name, control_description, control_question, relative_weighting, legacy_scf_id, pptdf_applicability FROM scf_controls_v5 WHERE scf_id = ?')
      .get(scfId) as Record<string, unknown> | undefined;
    if (!v5Ctrl) {
      throw new Error(`SCF control ${scfId} not found in authoritative SCF 2026.3 catalog`);
    }

    const existing = this.db
      .prepare('SELECT internal_id FROM scf_controls WHERE control_id = ? LIMIT 1')
      .get(scfId) as { internal_id: string } | undefined;
    if (existing) return existing.internal_id;

    let fv = this.db.prepare('SELECT id FROM framework_versions LIMIT 1').get() as { id: string } | undefined;
    if (!fv) {
      const fvId = 'fv_scf_2026_3_bridge';
      this.db
        .prepare(
          `INSERT INTO framework_versions (
            id, framework_code, provider, release_tag, artifact_name, artifact_sha256,
            licence_label, is_synthetic, is_active, imported_at
          ) VALUES (?, 'SCF', 'Secure Controls Framework Council, LLC', '2026.3', 'secure-controls-framework-scf-2026-3.xlsx', '5a89bf2d3c106a9a87d4b6e3d62dd3e147d0e960d4c07473045a10aa8a7df697', 'CC BY-ND 4.0', 0, 1, ?)`,
        )
        .run(fvId, new Date().toISOString());
      fv = { id: fvId };
    }

    const internalId = `scfb_${scfId.replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
    const existingByInternal = this.db
      .prepare('SELECT internal_id FROM scf_controls WHERE internal_id = ?')
      .get(internalId) as { internal_id: string } | undefined;
    if (existingByInternal) return existingByInternal.internal_id;

    this.db
      .prepare(
        `INSERT INTO scf_controls (
          internal_id, framework_version_id, control_id, legacy_id, domain,
          name, description, assessment_question, weight, pptdf_json, mappings_json,
          row_locator, review_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 'scf-2026-3-bridge', 'aligned')`,
      )
      .run(
        internalId,
        fv.id,
        scfId,
        v5Ctrl.legacy_scf_id ? String(v5Ctrl.legacy_scf_id) : null,
        v5Ctrl.domain_name ? String(v5Ctrl.domain_name) : 'SCF 2026.3',
        v5Ctrl.control_name ? String(v5Ctrl.control_name) : scfId,
        v5Ctrl.control_description ? String(v5Ctrl.control_description) : `SCF 2026.3 control ${scfId}`,
        v5Ctrl.control_question ? String(v5Ctrl.control_question) : '',
        Number(v5Ctrl.relative_weighting ?? 5),
        JSON.stringify({ applicability: v5Ctrl.pptdf_applicability ? String(v5Ctrl.pptdf_applicability) : 'PPTDF' }),
      );

    return internalId;
  }

  /**
   * Closed-loop SPECTRA degradation / recovery handler.
   * STRICT RULE: NEVER silently overwrites `workspace_ao_assessments.status` (human-attested rating).
   * Only updates `operational_flag` (`at_risk` / `degraded`), appends timestamped note,
   * records bitemporal evidence, and surfaces a governed candidate claim (`human_decision='pending'`).
   */
  handleSpectraGapEvent(event: SpectraGapEventInput): {
    matchedBindingsCount: number;
    flaggedAos: Array<{ workspaceId: string; aoId: string; scfId: string; operationalFlag: string; preservedStatus: string }>;
    evidenceVersionId: string | null;
    createdClaims: Array<{ claimId: string; decisionId: string; scfId: string; label: string; humanDecision: string }>;
    candidateClaims?: Array<{ claimId: string; decisionId: string; scfId: string; label: string; humanDecision: string }>;
    candidateClaim?: { claimId: string; decisionId: string; scfId: string; label: string; humanDecision: string } | null;
    candidateClaimId?: string | null;
    remediationId: string | null;
  } {
    // Validate any explicitly provided scfId / aoId against authoritative SCF 2026.3 catalog BEFORE any DB writes
    this.assertValidScfAndAo(event.scfId, event.aoId);

    const conditions: string[] = [];
    const bindings: unknown[] = [];

    if (event.workspaceId) {
      conditions.push('workspace_id = ?');
      bindings.push(event.workspaceId);
    }

    const matchClauses: string[] = [];
    if (event.spectraEntityId) {
      if (event.spectraModule === 'purple' || event.eventKind === 'retest_passed') {
        matchClauses.push('(spectra_entity_id = ?)');
        bindings.push(event.spectraEntityId);
      } else {
        matchClauses.push('(spectra_module = ? AND spectra_entity_id = ?)');
        bindings.push(event.spectraModule, event.spectraEntityId);
      }
    }
    if (event.scfId) {
      matchClauses.push('(scf_id = ?)');
      bindings.push(event.scfId);
    }

    if (matchClauses.length === 0) {
      return { matchedBindingsCount: 0, flaggedAos: [], evidenceVersionId: null, createdClaims: [], remediationId: null };
    }
    conditions.push(`(${matchClauses.join(' OR ')})`);

    const matchedBindings = this.db
      .prepare(`SELECT * FROM spectra_ao_bindings WHERE ${conditions.join(' AND ')}`)
      .all(...bindings) as Array<Record<string, unknown>>;

    // Even if no explicit binding row exists, if workspaceId + scfId were provided directly (e.g. integration / trigger-event),
    // treat that as a direct target (already validated against scf_controls_v5 above)
    const targets: Array<{ workspaceId: string; scfId: string; aoId: string }> = matchedBindings.map((b) => ({
      workspaceId: String(b.workspace_id),
      scfId: String(b.scf_id),
      aoId: String(b.ao_id || ''),
    }));

    if (targets.length === 0 && event.workspaceId && event.scfId) {
      targets.push({ workspaceId: event.workspaceId, scfId: event.scfId, aoId: event.aoId || '' });
    }

    if (targets.length === 0) {
      return { matchedBindingsCount: 0, flaggedAos: [], evidenceVersionId: null, createdClaims: [], remediationId: null };
    }

    // Defense-in-depth: ensure all resolved targets reference authoritative SCF 2026.3 controls/AOs before writing evidence or claims
    for (const target of targets) {
      this.assertValidScfAndAo(target.scfId, target.aoId || undefined);
    }

    const now = new Date().toISOString();
    const isRecovery = event.eventKind === 'retest_passed';
    const targetFlag = isRecovery
      ? 'normal'
      : event.severity === 'critical' || event.eventKind === 'degraded'
        ? 'degraded'
        : 'at_risk';

    // Create bitemporal evidence revision for this operational telemetry event
    const evRev = this.evidence.createRevision(
      {
        sourceModule: event.spectraModule,
        sourceEntityType: event.spectraEntityType,
        sourceEntityId: event.spectraEntityId,
        scopeId: targets[0]!.workspaceId,
        title: `SPECTRA ${event.spectraModule.toUpperCase()} Closed-Loop Event (${event.eventKind})`,
        summary: event.summary,
        content: {
          spectraModule: event.spectraModule,
          spectraEntityType: event.spectraEntityType,
          spectraEntityId: event.spectraEntityId,
          eventKind: event.eventKind,
          severity: event.severity || 'high',
          summary: event.summary,
          details: event.details ?? {},
          observedAt: now,
        },
        sourceLocator: `/spectra/${event.spectraModule}/${event.spectraEntityType}/${event.spectraEntityId}`,
        collector: `spectra-binding:${event.spectraModule}`,
        observedAt: now,
        permittedRoles: [
          'administrator',
          'ciso',
          'grc_manager',
          'grc_analyst',
          'control_owner',
          'vciso_practitioner',
          'blue_analyst',
          'red_operator',
          'purple_lead',
          '3pao_lead_assessor',
          '3pao_assessor',
          '3pao_qc_reviewer',
          'auditor_readonly',
        ],
      },
      event.actorUserId ?? null,
    );

    const flaggedAos: Array<{ workspaceId: string; aoId: string; scfId: string; operationalFlag: string; preservedStatus: string }> = [];
    const seenAoKeys = new Set<string>();
    const uniqueWorkspaceScfs = new Map<string, { workspaceId: string; scfId: string }>();

    for (const target of targets) {
      uniqueWorkspaceScfs.set(`${target.workspaceId}:${target.scfId}`, {
        workspaceId: target.workspaceId,
        scfId: target.scfId,
      });

      const canonicalTargetAo = target.aoId ? this.resolveCanonicalAoId(target.aoId) : undefined;
      const aoRows = target.aoId
        ? (this.db
            .prepare(
              `SELECT ao_id, scf_id, status, findings_notes
               FROM workspace_ao_assessments
               WHERE workspace_id = ? AND (ao_id = ? OR ao_id = ? OR scf_id = ?)`,
            )
            .all(target.workspaceId, target.aoId, canonicalTargetAo ?? target.aoId, target.scfId) as Array<Record<string, unknown>>)
        : (this.db
            .prepare('SELECT ao_id, scf_id, status, findings_notes FROM workspace_ao_assessments WHERE workspace_id = ? AND scf_id = ?')
            .all(target.workspaceId, target.scfId) as Array<Record<string, unknown>>);

      for (const ao of aoRows) {
        const key = `${target.workspaceId}:${ao.ao_id}`;
        if (seenAoKeys.has(key)) continue;
        seenAoKeys.add(key);

        const prevNotes = String(ao.findings_notes || '');
        const stampNote = `[SPECTRA ${event.spectraModule.toUpperCase()} ${now}] (${event.eventKind}) ${event.summary}`;
        const updatedNotes = prevNotes ? `${prevNotes}\n${stampNote}` : stampNote;

        if (!isRecovery) {
          // STRICTLY ONLY update operational_flag and findings_notes; NEVER overwrite `status`!
          this.db
            .prepare(
              `UPDATE workspace_ao_assessments
               SET operational_flag = ?, findings_notes = ?, updated_at = ?
               WHERE workspace_id = ? AND ao_id = ?`,
            )
            .run(targetFlag, updatedNotes, now, target.workspaceId, String(ao.ao_id));
        } else {
          // On retest_passed, recover operational_flag to 'normal' without silently overwriting human-attested status
          this.db
            .prepare(
              `UPDATE workspace_ao_assessments
               SET operational_flag = 'normal', findings_notes = ?, updated_at = ?
               WHERE workspace_id = ? AND ao_id = ?`,
            )
            .run(updatedNotes, now, target.workspaceId, String(ao.ao_id));
        }

        // Link bitemporal evidence revision to the AO
        this.db
          .prepare(
            `INSERT INTO ao_evidence_links (id, workspace_id, ao_id, evidence_version_id, linked_by, linked_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(workspace_id, ao_id, evidence_version_id) DO NOTHING`,
          )
          .run(`aoev_${crypto.randomUUID()}`, target.workspaceId, String(ao.ao_id), evRev.versionId, event.actorUserId ?? null, now);

        flaggedAos.push({
          workspaceId: target.workspaceId,
          aoId: String(ao.ao_id),
          scfId: String(ao.scf_id),
          operationalFlag: isRecovery ? 'recovery_pending_review' : targetFlag,
          preservedStatus: String(ao.status),
        });
      }
    }

    // Surface governed candidate claim in `evidence_claims` + `evidence_decisions` (human_decision = 'pending')
    const createdClaims: Array<{ claimId: string; decisionId: string; scfId: string; label: string; humanDecision: string }> = [];
    const claimLabel = isRecovery ? 'SATISFIED' : 'CONFLICTING_EVIDENCE';

    for (const { workspaceId, scfId } of uniqueWorkspaceScfs.values()) {
      const bridgeInternalId = this.ensureV4ControlBridge(scfId);
      const claimId = `clm_${crypto.randomUUID()}`;
      const decisionId = `dec_${crypto.randomUUID()}`;
      const idempotencyKey = `spectra_${event.spectraModule}_${event.spectraEntityId}_${scfId}_${crypto.randomBytes(4).toString('hex')}`;
      const manifestObj = {
        controlInternalId: bridgeInternalId,
        scfId,
        scopeId: workspaceId,
        validAt: now,
        knownAt: now,
        label: claimLabel,
        pinnedEvidence: [
          { versionId: evRev.versionId, contentHash: evRev.contentHash, sourceLocator: evRev.sourceLocator },
        ],
      };
      const manifestHash = computeContentHash(manifestObj);

      this.db
        .prepare(
          `INSERT INTO evidence_claims (
            id, control_internal_id, scope_id, valid_at, known_at, label, rationale,
            relied_evidence_json, contrary_evidence_json, assumptions_json,
            manifest_hash, model_revision, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 'spectra-closed-loop-v5', ?, ?)`,
        )
        .run(
          claimId,
          bridgeInternalId,
          workspaceId,
          now,
          now,
          claimLabel,
          `SPECTRA ${event.spectraModule.toUpperCase()} closed-loop candidate claim: ${event.summary}`,
          isRecovery ? JSON.stringify([evRev.versionId]) : '[]',
          isRecovery ? '[]' : JSON.stringify([evRev.versionId]),
          manifestHash,
          event.actorUserId ?? null,
          now,
        );

      this.db
        .prepare(
          `INSERT INTO evidence_decisions (
            id, claim_id, idempotency_key, gate_passed, gate_reasons_json,
            human_decision, pinned_manifest_json, created_at
          ) VALUES (?, ?, ?, 1, '[]', 'pending', ?, ?)`,
        )
        .run(decisionId, claimId, idempotencyKey, JSON.stringify(manifestObj), now);

      createdClaims.push({
        claimId,
        decisionId,
        scfId,
        label: claimLabel,
        humanDecision: 'pending',
      });
    }

    // Open linked purple_remediations if campaign + correlation context exists
    let remediationId: string | null = null;
    if (!isRecovery && event.campaignId && event.correlationId) {
      const existingRem = this.db
        .prepare('SELECT id FROM purple_remediations WHERE campaign_id = ? AND correlation_id = ? LIMIT 1')
        .get(event.campaignId, event.correlationId) as { id: string } | undefined;
      if (existingRem) {
        remediationId = existingRem.id;
      } else {
        remediationId = `rem_${crypto.randomUUID()}`;
        this.db
          .prepare(
            `INSERT INTO purple_remediations (
              id, campaign_id, correlation_id, finding_id, title, description, owner_name, status, history_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'SPECTRAPurple Lead', 'open', ?, ?, ?)`,
          )
          .run(
            remediationId,
            event.campaignId,
            event.correlationId,
            event.findingId ?? null,
            `Closed-Loop Remediation: ${event.summary.slice(0, 120)}`,
            `Auto-opened from SPECTRA ${event.spectraModule} gap event affecting ${flaggedAos.length} SCF AO(s).`,
            JSON.stringify([{ at: now, actor: 'spectra-closed-loop', to: 'open', note: event.summary }]),
            now,
            now,
          );
      }
    }

    this.audit.log({
      actorUserId: event.actorUserId ?? null,
      action: 'spectra.closed_loop_event_processed',
      entityType: event.spectraEntityType,
      entityId: event.spectraEntityId,
      details: {
        spectraModule: event.spectraModule,
        eventKind: event.eventKind,
        matchedBindingsCount: matchedBindings.length,
        flaggedAosCount: flaggedAos.length,
        claimsCreated: createdClaims.length,
        remediationId,
        evidenceVersionId: evRev.versionId,
      },
    });

    return {
      matchedBindingsCount: matchedBindings.length,
      flaggedAos,
      evidenceVersionId: evRev.versionId,
      createdClaims,
      candidateClaims: createdClaims,
      candidateClaim: createdClaims[0] ?? null,
      candidateClaimId: createdClaims[0]?.claimId ?? null,
      remediationId,
    };
  }
}
