import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';

const MS_PER_DAY = 86_400_000;
const CERT_VALIDITY_DAYS = 1095; // Exact 3 years
const REMEDIATION_WINDOW_DAYS = 180;

export interface ReadinessSummary {
  workspaceId: string;
  readinessPercent: number;
  aoTotal: number;
  aoMet: number;
  erlTotal: number;
  erlComplete: number;
  openDeficiencies: number;
  msrControlCount: number;
  readyFor1pd: boolean;
}

export class ScfCapService {
  constructor(
    private db: Db,
    private audit: AuditService,
  ) {}

  private sha256(payload: unknown): string {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private getAssessmentRow(assessmentId: string): Record<string, unknown> {
    const row = this.db
      .prepare('SELECT * FROM scf_cap_assessments WHERE id = ?')
      .get(assessmentId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`SCF-CAP assessment not found: ${assessmentId}`);
    }
    return row;
  }

  private assertWorkspaceAccess(assessment: Record<string, unknown>, workspaceId: string): void {
    const osaWs = String(assessment.workspace_id);
    const paoWs = assessment.assessment_workspace_id ? String(assessment.assessment_workspace_id) : null;
    if (workspaceId !== osaWs && workspaceId !== paoWs) {
      throw new Error('Permission denied: workspace is not linked to this SCF-CAP assessment');
    }
  }

  getReadiness(workspaceId: string): ReadinessSummary {
    const msrRow = this.db
      .prepare('SELECT COUNT(*) AS c FROM workspace_msr_controls WHERE workspace_id = ?')
      .get(workspaceId) as { c: number };
    const aoStats = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'met' THEN 1 ELSE 0 END) AS met,
                SUM(CASE WHEN status IN ('not_met', 'at_risk') THEN 1 ELSE 0 END) AS open_def
         FROM workspace_ao_assessments
         WHERE workspace_id = ?`,
      )
      .get(workspaceId) as { total: number; met: number | null; open_def: number | null };
    const erlStats = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status IN ('collected', 'verified', 'complete') THEN 1 ELSE 0 END) AS complete
         FROM workspace_erls
         WHERE workspace_id = ?`,
      )
      .get(workspaceId) as { total: number; complete: number | null };

    const aoTotal = Number(aoStats?.total ?? 0);
    const aoMet = Number(aoStats?.met ?? 0);
    const erlTotal = Number(erlStats?.total ?? 0);
    const erlComplete = Number(erlStats?.complete ?? 0);
    const openDeficiencies = Number(aoStats?.open_def ?? 0);
    const msrControlCount = Number(msrRow?.c ?? 0);

    const aoPct = aoTotal > 0 ? (aoMet / aoTotal) * 100 : msrControlCount > 0 ? 100 : 0;
    const erlPct = erlTotal > 0 ? (erlComplete / erlTotal) * 100 : 100;
    const readinessPercent = Number(((aoPct * 0.7 + erlPct * 0.3)).toFixed(1));

    return {
      workspaceId,
      readinessPercent,
      aoTotal,
      aoMet,
      erlTotal,
      erlComplete,
      openDeficiencies,
      msrControlCount,
      readyFor1pd: openDeficiencies === 0,
    };
  }

  attest1pd(
    workspaceId: string,
    input: {
      assessmentId?: string;
      track?: string;
      attestorName?: string;
      statement?: string;
      targetFrameworks?: string[];
    },
    actor: AuthUser,
  ) {
    const now = new Date().toISOString();
    const track = input.track || 'SCF CORE Fundamentals';
    const attestorName = input.attestorName || actor.displayName || actor.email;
    const statement =
      input.statement ||
      `First Party Declaration (1PD) attesting organizational conformity readiness for ${track}.`;
    const readiness = this.getReadiness(workspaceId);

    let capAssessmentId = input.assessmentId;
    if (capAssessmentId) {
      const existing = this.getAssessmentRow(capAssessmentId);
      this.assertWorkspaceAccess(existing, workspaceId);
    } else {
      capAssessmentId = `cap_${crypto.randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO scf_cap_assessments (
             id, workspace_id, assessment_workspace_id, title, certification_track, phase,
             target_frameworks_json, created_by, created_at, updated_at
           ) VALUES (?, ?, 'ws_3pao_cyber', ?, ?, 'phase_1_1pd', ?, ?, ?, ?)`,
        )
        .run(
          capAssessmentId,
          workspaceId,
          `${track} — SCF-CAP Assessment`,
          track,
          JSON.stringify(input.targetFrameworks ?? []),
          actor.id,
          now,
          now,
        );
    }

    const id = `1pd_${crypto.randomUUID()}`;
    const snapshotPayload = {
      id,
      capAssessmentId,
      workspaceId,
      track,
      attestorName,
      statement,
      readiness,
      attestedBy: actor.id,
      attestedAt: now,
    };
    const snapshotHash = this.sha256(snapshotPayload);
    const signatureHash = this.sha256({
      snapshotHash,
      actorId: actor.id,
      actorEmail: actor.email,
      attestedAt: now,
      algorithm: 'SHA-256-1PD-ATTESTATION',
    });

    this.db
      .prepare(
        `INSERT INTO scf_cap_1pd_attestations (
           id, cap_assessment_id, workspace_id, readiness_percent, ao_total, ao_met,
           erl_total, erl_complete, open_deficiencies, snapshot_hash, signature_hash,
           attested_by, attested_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        capAssessmentId,
        workspaceId,
        readiness.readinessPercent,
        readiness.aoTotal,
        readiness.aoMet,
        readiness.erlTotal,
        readiness.erlComplete,
        readiness.openDeficiencies,
        snapshotHash,
        signatureHash,
        actor.id,
        now,
      );

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.1pd_attested',
      entityType: 'scf_cap_1pd_attestation',
      entityId: id,
      details: { workspaceId, capAssessmentId, track, snapshotHash, signatureHash },
    });

    const attestation = {
      id,
      capAssessmentId,
      workspaceId,
      track,
      attestorName,
      statement,
      readinessPercent: readiness.readinessPercent,
      aoTotal: readiness.aoTotal,
      aoMet: readiness.aoMet,
      erlTotal: readiness.erlTotal,
      erlComplete: readiness.erlComplete,
      openDeficiencies: readiness.openDeficiencies,
      snapshotHash,
      signatureSha256: signatureHash,
      signature: signatureHash,
      attestedBy: actor.email,
      signedAt: now,
      attestedAt: now,
    };

    return {
      id,
      capAssessmentId,
      attestation,
      readiness,
      snapshotHash,
      signatureSha256: signatureHash,
      signature: signatureHash,
    };
  }

  list1pdAttestations(workspaceId: string) {
    const rows = this.db
      .prepare(
        `SELECT * FROM scf_cap_1pd_attestations
         WHERE workspace_id = ?
         ORDER BY attested_at DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => ({
        id: String(r.id),
        capAssessmentId: String(r.cap_assessment_id),
        workspaceId: String(r.workspace_id),
        readinessPercent: Number(r.readiness_percent),
        aoTotal: Number(r.ao_total),
        aoMet: Number(r.ao_met),
        erlTotal: Number(r.erl_total),
        erlComplete: Number(r.erl_complete),
        openDeficiencies: Number(r.open_deficiencies),
        snapshotHash: String(r.snapshot_hash),
        signatureSha256: String(r.signature_hash),
        attestedBy: String(r.attested_by),
        attestedAt: String(r.attested_at),
      })),
    };
  }

  createAssessment(
    workspaceId: string,
    input: {
      onePdId?: string;
      track?: string;
      title?: string;
      threePaoWorkspaceId?: string;
      targetFrameworks?: string[];
      leadAssessorId?: string;
    },
    actor: AuthUser,
  ) {
    const now = new Date().toISOString();
    const track = input.track || 'SCF CORE Fundamentals';
    const threePaoWorkspaceId = input.threePaoWorkspaceId || 'ws_3pao_cyber';

    // Validate 3PAO workspace exists if specified
    const paoWs = this.db
      .prepare('SELECT id FROM workspaces WHERE id = ?')
      .get(threePaoWorkspaceId) as { id: string } | undefined;
    const linkedPaoWsId = paoWs ? paoWs.id : null;

    // If onePdId is provided, update its linked assessment to phase_2_3paac
    if (input.onePdId) {
      const att = this.db
        .prepare('SELECT cap_assessment_id, workspace_id FROM scf_cap_1pd_attestations WHERE id = ?')
        .get(input.onePdId) as { cap_assessment_id: string; workspace_id: string } | undefined;
      if (att && att.workspace_id === workspaceId) {
        this.db
          .prepare(
            `UPDATE scf_cap_assessments
             SET assessment_workspace_id = ?,
                 certification_track = ?,
                 title = ?,
                 phase = 'phase_2_3paac',
                 target_frameworks_json = ?,
                 lead_assessor_id = COALESCE(?, lead_assessor_id),
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            linkedPaoWsId,
            track,
            input.title || `${track} — 3PAO Assessment`,
            JSON.stringify(input.targetFrameworks ?? []),
            input.leadAssessorId ?? null,
            now,
            att.cap_assessment_id,
          );

        this.audit.log({
          actorUserId: actor.id,
          action: 'scf_cap.assessment_initiated',
          entityType: 'scf_cap_assessment',
          entityId: att.cap_assessment_id,
          details: { osaWorkspaceId: workspaceId, threePaoWorkspaceId: linkedPaoWsId, track, onePdId: input.onePdId },
        });

        const assessment = this.formatAssessment(this.getAssessmentRow(att.cap_assessment_id), input.onePdId);
        return { id: assessment.id, assessment };
      }
    }

    const id = `cap_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO scf_cap_assessments (
           id, workspace_id, assessment_workspace_id, title, certification_track, phase,
           target_frameworks_json, lead_assessor_id, created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'phase_2_3paac', ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        linkedPaoWsId,
        input.title || `${track} — 3PAO Assessment`,
        track,
        JSON.stringify(input.targetFrameworks ?? []),
        input.leadAssessorId ?? null,
        actor.id,
        now,
        now,
      );

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.assessment_created',
      entityType: 'scf_cap_assessment',
      entityId: id,
      details: { osaWorkspaceId: workspaceId, threePaoWorkspaceId: linkedPaoWsId, track },
    });

    const assessment = this.formatAssessment(this.getAssessmentRow(id), input.onePdId);
    return { id, assessment };
  }

  private formatAssessment(row: Record<string, unknown>, onePdId?: string) {
    return {
      id: String(row.id),
      onePdId: onePdId ?? null,
      osaWorkspaceId: String(row.workspace_id),
      workspaceId: String(row.workspace_id),
      threePaoWorkspaceId: row.assessment_workspace_id ? String(row.assessment_workspace_id) : null,
      title: String(row.title),
      track: String(row.certification_track),
      certificationTrack: String(row.certification_track),
      phase: String(row.phase),
      status: String(row.phase),
      targetFrameworks: JSON.parse(String(row.target_frameworks_json || '[]')) as string[],
      leadAssessorId: row.lead_assessor_id ? String(row.lead_assessor_id) : null,
      qcReviewerId: row.qc_reviewer_id ? String(row.qc_reviewer_id) : null,
      createdBy: row.created_by ? String(row.created_by) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listAssessments(workspaceId: string) {
    const rows = this.db
      .prepare(
        `SELECT * FROM scf_cap_assessments
         WHERE workspace_id = ? OR assessment_workspace_id = ?
         ORDER BY updated_at DESC`,
      )
      .all(workspaceId, workspaceId) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => this.formatAssessment(r)),
    };
  }

  getAssessmentDetail(workspaceId: string, assessmentId: string) {
    const row = this.getAssessmentRow(assessmentId);
    this.assertWorkspaceAccess(row, workspaceId);

    const attestations = this.db
      .prepare('SELECT * FROM scf_cap_1pd_attestations WHERE cap_assessment_id = ? ORDER BY attested_at DESC')
      .all(assessmentId) as Array<Record<string, unknown>>;
    const workpapers = this.db
      .prepare('SELECT * FROM scf_cap_ao_workpapers WHERE cap_assessment_id = ? ORDER BY updated_at DESC')
      .all(assessmentId) as Array<Record<string, unknown>>;
    const clarifications = this.db
      .prepare('SELECT * FROM scf_cap_clarifications WHERE cap_assessment_id = ? ORDER BY created_at DESC')
      .all(assessmentId) as Array<Record<string, unknown>>;
    const backBriefs = this.db
      .prepare('SELECT * FROM scf_cap_backbriefs WHERE cap_assessment_id = ? ORDER BY logged_at DESC')
      .all(assessmentId) as Array<Record<string, unknown>>;
    const qcReviews = this.db
      .prepare('SELECT * FROM scf_cap_qc_reviews WHERE cap_assessment_id = ? ORDER BY reviewed_at DESC')
      .all(assessmentId) as Array<Record<string, unknown>>;
    const certificates = this.db
      .prepare('SELECT * FROM scf_cap_certificates WHERE cap_assessment_id = ? ORDER BY issued_at DESC')
      .all(assessmentId) as Array<Record<string, unknown>>;

    return {
      assessment: this.formatAssessment(row),
      attestations,
      workpapers,
      clarifications,
      backBriefs,
      qcReviews,
      certificates,
      qcApproved: qcReviews.some((q) => String(q.decision) === 'approved'),
    };
  }

  getAssessorPortalDashboard(workspaceId: string, assessmentId?: string) {
    let assessment: Record<string, unknown> | undefined;
    if (assessmentId) {
      assessment = this.getAssessmentRow(assessmentId);
      this.assertWorkspaceAccess(assessment, workspaceId);
    } else {
      assessment = this.db
        .prepare(
          `SELECT * FROM scf_cap_assessments
           WHERE assessment_workspace_id = ? OR workspace_id = ?
           ORDER BY updated_at DESC LIMIT 1`,
        )
        .get(workspaceId, workspaceId) as Record<string, unknown> | undefined;
    }

    if (!assessment) {
      return {
        assessmentId: null,
        assessment: null,
        aoQueue: [],
        clarifications: [],
        backBriefs: [],
        certificates: [],
        qcApproved: false,
      };
    }

    const capId = String(assessment.id);
    const osaWsId = String(assessment.workspace_id);

    // Load workpapers already recorded for this assessment
    const wpRows = this.db
      .prepare('SELECT * FROM scf_cap_ao_workpapers WHERE cap_assessment_id = ?')
      .all(capId) as Array<Record<string, unknown>>;
    const wpMap = new Map(wpRows.map((w) => [String(w.ao_id), w]));

    // Build AO queue from workspace MSR controls (or fallback to SCF CORE Fundamentals sample)
    let aoRows = this.db
      .prepare(
        `SELECT a.ao_id, a.scf_id, a.ao_statement, a.asset_type, a.scr_cap_ar
         FROM workspace_msr_controls m
         JOIN scf_assessment_objectives a ON a.scf_id = m.scf_id
         WHERE m.workspace_id = ?
         ORDER BY a.ao_id ASC
         LIMIT 100`,
      )
      .all(osaWsId) as Array<Record<string, unknown>>;

    if (aoRows.length === 0) {
      aoRows = this.db
        .prepare(
          `SELECT a.ao_id, a.scf_id, a.ao_statement, a.asset_type, a.scr_cap_ar
           FROM scf_controls_v5 c
           JOIN scf_assessment_objectives a ON a.scf_id = c.scf_id
           WHERE c.core_fundamentals = 1
           ORDER BY a.ao_id ASC
           LIMIT 50`,
        )
        .all() as Array<Record<string, unknown>>;
    }

    const aoQueue = aoRows.map((a) => {
      const aoId = String(a.ao_id);
      const wp = wpMap.get(aoId);
      const notes = wp
        ? [wp.examine_notes, wp.interview_notes, wp.test_notes].filter(Boolean).join(' | ')
        : '';
      const rawDet = wp ? String(wp.determination) : 'pending';
      const status = rawDet === 'not_tested' ? 'pending' : rawDet;
      return {
        id: wp ? String(wp.id) : aoId,
        scfId: String(a.scf_id),
        aoId,
        aoStatement: String(a.ao_statement),
        eitMethod: String(a.asset_type || 'Examine'),
        rigor: String(a.scr_cap_ar || '1'),
        status,
        assessorNotes: notes,
      };
    });

    // Also include any workpaper AOs not already in aoQueue
    const seenAos = new Set(aoQueue.map((item) => item.aoId));
    for (const wp of wpRows) {
      const aoId = String(wp.ao_id);
      if (!seenAos.has(aoId)) {
        aoQueue.unshift({
          id: String(wp.id),
          scfId: String(wp.scf_id),
          aoId,
          aoStatement: `Assessment Objective ${aoId}`,
          eitMethod: wp.test_notes ? 'Test' : wp.interview_notes ? 'Interview' : 'Examine',
          rigor: '2',
          status: String(wp.determination),
          assessorNotes: [wp.examine_notes, wp.interview_notes, wp.test_notes].filter(Boolean).join(' | '),
        });
      }
    }

    const clarifications = (
      this.db
        .prepare('SELECT * FROM scf_cap_clarifications WHERE cap_assessment_id = ? ORDER BY created_at DESC')
        .all(capId) as Array<Record<string, unknown>>
    ).map((c) => ({
      id: String(c.id),
      assessmentId: capId,
      aoId: String(c.ao_id),
      question: String(c.question),
      response: String(c.response || ''),
      status: String(c.status),
      createdAt: String(c.created_at),
      updatedAt: String(c.updated_at),
    }));

    const backBriefs = (
      this.db
        .prepare(
          `SELECT b.*, u.email AS author_email, u.display_name AS author_name
           FROM scf_cap_backbriefs b
           LEFT JOIN users u ON u.id = b.logged_by
           WHERE b.cap_assessment_id = ?
           ORDER BY b.logged_at DESC`,
        )
        .all(capId) as Array<Record<string, unknown>>
    ).map((b) => ({
      id: String(b.id),
      assessmentId: capId,
      cadence: String(b.cadence),
      summary: String(b.summary),
      findingsCount: Number(b.findings_count ?? 0),
      author: String(b.author_name || b.author_email || b.logged_by),
      createdAt: String(b.logged_at),
    }));

    const qcReviews = this.db
      .prepare(
        `SELECT q.*, u.email AS reviewer_email
         FROM scf_cap_qc_reviews q
         LEFT JOIN users u ON u.id = q.qc_reviewer_user_id
         WHERE q.cap_assessment_id = ?
         ORDER BY q.reviewed_at DESC`,
      )
      .all(capId) as Array<Record<string, unknown>>;
    const qcApproved = qcReviews.some((q) => String(q.decision) === 'approved');
    const qcReviewerEmail = qcReviews[0]?.reviewer_email ? String(qcReviews[0].reviewer_email) : '';

    const certificates = (
      this.db
        .prepare('SELECT * FROM scf_cap_certificates WHERE cap_assessment_id = ? ORDER BY issued_at DESC')
        .all(capId) as Array<Record<string, unknown>>
    ).map((cert) => ({
      id: String(cert.id),
      certificateNumber: String(cert.certificate_number),
      designation: 'SCF Certified™',
      track: String(cert.certification_track),
      validityYears: 3,
      issuedAt: String(cert.issued_at),
      expiresAt: String(cert.expires_at),
      status: String(cert.status),
      qcReviewer: qcReviewerEmail,
      verificationHash: String(cert.verification_hash),
    }));

    return {
      assessmentId: capId,
      assessment: this.formatAssessment(assessment),
      aoQueue,
      clarifications,
      backBriefs,
      certificates,
      qcApproved,
    };
  }

  recordEitWorkpaper(
    workspaceId: string,
    assessmentId: string,
    input: {
      aoId: string;
      scfId?: string;
      method?: 'examine' | 'interview' | 'test';
      result?: string;
      status?: string;
      notes?: string;
      assessorNotes?: string;
    },
    actor: AuthUser,
  ) {
    const assessment = this.getAssessmentRow(assessmentId);
    this.assertWorkspaceAccess(assessment, workspaceId);

    const aoRow = this.db
      .prepare('SELECT ao_id, scf_id, asset_type FROM scf_assessment_objectives WHERE ao_id = ?')
      .get(input.aoId) as { ao_id: string; scf_id: string; asset_type: string } | undefined;

    const scfId = input.scfId || aoRow?.scf_id || input.aoId.split('_')[0] || input.aoId.split('.')[0] || 'GOV-01';
    const rawMethod = (input.method || aoRow?.asset_type || 'examine').toLowerCase();
    const method: 'examine' | 'interview' | 'test' = rawMethod.includes('test')
      ? 'test'
      : rawMethod.includes('interview')
        ? 'interview'
        : 'examine';
    const determination = input.result || input.status || 'met';
    const notesText = input.notes ?? input.assessorNotes ?? '';
    const now = new Date().toISOString();

    const existing = this.db
      .prepare('SELECT * FROM scf_cap_ao_workpapers WHERE cap_assessment_id = ? AND ao_id = ?')
      .get(assessmentId, input.aoId) as Record<string, unknown> | undefined;

    const examineNotes = method === 'examine' ? notesText : String(existing?.examine_notes ?? '');
    const interviewNotes = method === 'interview' ? notesText : String(existing?.interview_notes ?? '');
    const testNotes = method === 'test' ? notesText : String(existing?.test_notes ?? '');

    let id: string;
    if (existing) {
      id = String(existing.id);
      this.db
        .prepare(
          `UPDATE scf_cap_ao_workpapers
           SET scf_id = ?, examine_notes = ?, interview_notes = ?, test_notes = ?,
               determination = ?, assessor_user_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(scfId, examineNotes, interviewNotes, testNotes, determination, actor.id, now, id);
    } else {
      id = `wp_${crypto.randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO scf_cap_ao_workpapers (
             id, cap_assessment_id, ao_id, scf_id, examine_notes, interview_notes, test_notes,
             determination, assessor_user_id, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, assessmentId, input.aoId, scfId, examineNotes, interviewNotes, testNotes, determination, actor.id, now);
    }

    this.db
      .prepare(`UPDATE scf_cap_assessments SET phase = 'phase_2_3paac', updated_at = ? WHERE id = ? AND phase = 'phase_1_1pd'`)
      .run(now, assessmentId);

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.eit_recorded',
      entityType: 'scf_cap_ao_workpaper',
      entityId: id,
      details: { assessmentId, aoId: input.aoId, method, determination },
    });

    return {
      id,
      assessmentId,
      aoId: input.aoId,
      scfId,
      method,
      result: determination,
      status: determination,
      notes: notesText,
      assessorUserId: actor.id,
      evaluatedAt: now,
    };
  }

  createClarification(
    workspaceId: string,
    assessmentId: string,
    input: { aoId?: string; question: string },
    actor: AuthUser,
  ) {
    const assessment = this.getAssessmentRow(assessmentId);
    this.assertWorkspaceAccess(assessment, workspaceId);

    const id = `clr_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO scf_cap_clarifications (
           id, cap_assessment_id, ao_id, question, response, status, raised_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, '', 'open', ?, ?, ?)`,
      )
      .run(id, assessmentId, input.aoId || '', input.question, actor.id, now, now);

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.clarification_created',
      entityType: 'scf_cap_clarification',
      entityId: id,
      details: { assessmentId, aoId: input.aoId || '' },
    });

    const clarification = {
      id,
      assessmentId,
      aoId: input.aoId || '',
      question: input.question,
      response: '',
      status: 'open',
      raisedBy: actor.email,
      createdAt: now,
    };
    return { id, clarification };
  }

  resolveClarification(
    workspaceId: string,
    clarificationId: string,
    responseText: string,
    actor: AuthUser,
    assessmentId?: string,
  ) {
    const row = this.db
      .prepare('SELECT * FROM scf_cap_clarifications WHERE id = ?')
      .get(clarificationId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`Clarification not found: ${clarificationId}`);
    }
    const capId = String(row.cap_assessment_id);
    if (assessmentId && capId !== assessmentId) {
      throw new Error(`Clarification ${clarificationId} does not belong to assessment ${assessmentId}`);
    }
    const assessment = this.getAssessmentRow(capId);
    this.assertWorkspaceAccess(assessment, workspaceId);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE scf_cap_clarifications
         SET response = ?, status = 'resolved', resolved_by = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(responseText, actor.id, now, clarificationId);

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.clarification_resolved',
      entityType: 'scf_cap_clarification',
      entityId: clarificationId,
      details: { assessmentId: capId },
    });

    return {
      id: clarificationId,
      assessmentId: capId,
      status: 'resolved',
      response: responseText,
      resolvedBy: actor.email,
      resolvedAt: now,
    };
  }

  logBackBrief(
    workspaceId: string,
    assessmentId: string,
    input: { cadence?: string; summary: string; findingsCount?: number },
    actor: AuthUser,
  ) {
    const assessment = this.getAssessmentRow(assessmentId);
    this.assertWorkspaceAccess(assessment, workspaceId);

    const id = `bb_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const cadence = input.cadence || 'daily';
    const findingsCount = input.findingsCount ?? 0;

    this.db
      .prepare(
        `INSERT INTO scf_cap_backbriefs (
           id, cap_assessment_id, cadence, summary, findings_count, logged_by, logged_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, assessmentId, cadence, input.summary, findingsCount, actor.id, now);

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.backbrief_logged',
      entityType: 'scf_cap_backbrief',
      entityId: id,
      details: { assessmentId, cadence, findingsCount },
    });

    return {
      id,
      assessmentId,
      cadence,
      summary: input.summary,
      findingsCount,
      author: actor.displayName || actor.email,
      createdAt: now,
    };
  }

  /**
   * Enforced Separation of Duties (SoD) QC Gate:
   * - Only `3pao_qc_reviewer` (or `administrator` who did not perform EIT) may approve QC.
   * - `3pao_assessor` and `3pao_lead_assessor` are ALWAYS blocked (HTTP 403).
   * - Any user who recorded EIT workpapers (`scf_cap_ao_workpapers.assessor_user_id`) on this assessment is ALWAYS blocked (HTTP 403).
   */
  approveQc(
    workspaceId: string,
    assessmentId: string,
    input: {
      decision?: 'approved' | 'rejected' | 'revisions_required';
      notes?: string;
      qcNotes?: string;
      issueCertificate?: boolean;
      track?: string;
    },
    actor: AuthUser,
  ) {
    // 1. Strict role check
    if (actor.role !== '3pao_qc_reviewer' && actor.role !== 'administrator') {
      this.audit.log({
        actorUserId: actor.id,
        action: 'scf_cap.qc_sod_blocked',
        entityType: 'scf_cap_assessment',
        entityId: assessmentId,
        outcome: 'denied',
        details: { reason: 'role_not_qc_reviewer', role: actor.role },
      });
      throw new Error(
        `Permission denied: separation of duties prohibits role '${actor.role}' from QC sign-off (independent 3pao_qc_reviewer required)`,
      );
    }

    const assessment = this.getAssessmentRow(assessmentId);
    this.assertWorkspaceAccess(assessment, workspaceId);

    // 2. Strict SoD workpaper check — block any user who performed EIT on this assessment
    const performedEit = this.db
      .prepare('SELECT 1 AS hit FROM scf_cap_ao_workpapers WHERE cap_assessment_id = ? AND assessor_user_id = ? LIMIT 1')
      .get(assessmentId, actor.id) as { hit: number } | undefined;

    if (performedEit) {
      this.audit.log({
        actorUserId: actor.id,
        action: 'scf_cap.qc_sod_blocked',
        entityType: 'scf_cap_assessment',
        entityId: assessmentId,
        outcome: 'denied',
        details: { reason: 'assessor_performed_eit', userId: actor.id },
      });
      throw new Error(
        'Permission denied: separation of duties violation — user who performed EIT testing on this assessment cannot perform QC review',
      );
    }

    const decision = input.decision || 'approved';
    const notes = input.notes ?? input.qcNotes ?? '';
    const now = new Date().toISOString();
    const id = `qc_${crypto.randomUUID()}`;

    this.db
      .prepare(
        `INSERT INTO scf_cap_qc_reviews (
           id, cap_assessment_id, qc_reviewer_user_id, decision, notes, reviewed_at
         ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, assessmentId, actor.id, decision, notes, now);

    this.db
      .prepare(
        `UPDATE scf_cap_assessments
         SET qc_reviewer_id = ?, phase = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(actor.id, decision === 'approved' ? 'qc_review' : 'phase_2_3paac', now, assessmentId);

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.qc_reviewed',
      entityType: 'scf_cap_qc_review',
      entityId: id,
      details: { assessmentId, decision },
    });

    let certResult: ReturnType<ScfCapService['issueCertificate']> | null = null;
    if (decision === 'approved' && input.issueCertificate) {
      certResult = this.issueCertificate(
        workspaceId,
        { assessmentId, track: input.track },
        actor,
      );
    }

    return {
      id,
      assessmentId,
      qcApproved: decision === 'approved',
      decision,
      notes,
      qcReviewer: actor.email,
      reviewedAt: now,
      ...(certResult
        ? {
            certificateId: certResult.certificateId,
            certificate: certResult.certificate,
          }
        : {}),
    };
  }

  issueCertificate(
    workspaceId: string,
    input: { assessmentId: string; track?: string; issuedBy3pao?: string },
    actor: AuthUser,
  ) {
    if (actor.role !== '3pao_qc_reviewer' && actor.role !== '3pao_lead_assessor' && actor.role !== 'administrator') {
      throw new Error(`Permission denied: role '${actor.role}' cannot issue SCF-CAP certificates`);
    }

    const assessment = this.getAssessmentRow(input.assessmentId);
    this.assertWorkspaceAccess(assessment, workspaceId);

    const qcApproved = this.db
      .prepare(
        `SELECT q.*, u.email AS reviewer_email
         FROM scf_cap_qc_reviews q
         LEFT JOIN users u ON u.id = q.qc_reviewer_user_id
         WHERE q.cap_assessment_id = ? AND q.decision = 'approved'
         ORDER BY q.reviewed_at DESC LIMIT 1`,
      )
      .get(input.assessmentId) as Record<string, unknown> | undefined;

    if (!qcApproved) {
      throw new Error('Permission denied: independent 3PAO QC approval is required before issuing a certificate');
    }

    const osaWsId = String(assessment.workspace_id);
    const osaWs = this.db
      .prepare('SELECT name FROM workspaces WHERE id = ?')
      .get(osaWsId) as { name: string } | undefined;

    const nowDate = new Date();
    const issuedAt = nowDate.toISOString();
    const expiresAt = new Date(nowDate.getTime() + CERT_VALIDITY_DAYS * MS_PER_DAY).toISOString();
    const id = `cert_${crypto.randomUUID()}`;
    const certificateNumber = `SCF-CAP-${nowDate.getUTCFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const track = input.track || String(assessment.certification_track || 'SCF CORE Fundamentals');
    const issuedTo = osaWs?.name || osaWsId;
    const issuedBy3pao = input.issuedBy3pao || 'Cyber3PAO Accredited Assessor';

    const verificationHash = this.sha256({
      id,
      certificateNumber,
      assessmentId: input.assessmentId,
      osaWsId,
      track,
      issuedTo,
      issuedBy3pao,
      issuedAt,
      expiresAt,
      qcReviewId: qcApproved.id,
      designation: 'SCF Certified™',
    });

    this.db
      .prepare(
        `INSERT INTO scf_cap_certificates (
           id, cap_assessment_id, workspace_id, certificate_number, certification_track,
           issued_to, issued_by_3pao, issued_at, expires_at, status, verification_hash
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
      )
      .run(
        id,
        input.assessmentId,
        osaWsId,
        certificateNumber,
        track,
        issuedTo,
        issuedBy3pao,
        issuedAt,
        expiresAt,
        verificationHash,
      );

    // Schedule 3 annual 1PD surveillance check-ins
    for (let yr = 1; yr <= 3; yr += 1) {
      const due = new Date(nowDate.getTime() + yr * 365 * MS_PER_DAY).toISOString();
      this.db
        .prepare(
          `INSERT INTO scf_cap_surveillance (
             id, certificate_id, year_number, due_date, status, notes, updated_at
           ) VALUES (?, ?, ?, ?, 'scheduled', '', ?)`,
        )
        .run(`surv_${crypto.randomUUID()}`, id, yr, due, issuedAt);
    }

    this.db
      .prepare(`UPDATE scf_cap_assessments SET phase = 'certified', updated_at = ? WHERE id = ?`)
      .run(issuedAt, input.assessmentId);

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.certificate_issued',
      entityType: 'scf_cap_certificate',
      entityId: id,
      details: { assessmentId: input.assessmentId, certificateNumber, track, expiresAt, verificationHash },
    });

    const certificate = {
      id,
      certificateNumber,
      assessmentId: input.assessmentId,
      workspaceId: osaWsId,
      designation: 'SCF Certified™',
      track,
      issuedTo,
      issuedBy3pao,
      validityYears: 3,
      validityDays: CERT_VALIDITY_DAYS,
      issuedAt,
      validFrom: issuedAt,
      expiresAt,
      validUntil: expiresAt,
      status: 'active',
      qcReviewer: String(qcApproved.reviewer_email || actor.email),
      verificationHash,
    };

    return {
      id,
      certificateId: id,
      certificate,
    };
  }

  getSurveillance(workspaceId: string) {
    const certs = this.db
      .prepare(
        `SELECT * FROM scf_cap_certificates
         WHERE workspace_id = ?
         ORDER BY issued_at DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const certIds = certs.map((c) => String(c.id));
    let survRows: Array<Record<string, unknown>> = [];
    if (certIds.length > 0) {
      const placeholders = certIds.map(() => '?').join(', ');
      survRows = this.db
        .prepare(`SELECT * FROM scf_cap_surveillance WHERE certificate_id IN (${placeholders}) ORDER BY due_date ASC`)
        .all(...certIds) as Array<Record<string, unknown>>;
    }

    const nowMs = Date.now();
    const deficiencies = survRows
      .filter((s) => Boolean(s.deficiency_detected_at))
      .map((s) => {
        let meta: Record<string, unknown> = {};
        try {
          meta = JSON.parse(String(s.notes || '{}'));
        } catch {
          meta = { description: String(s.notes || '') };
        }
        const dueIso = String(s.remediation_deadline || s.due_date);
        const daysRemaining = Math.ceil((new Date(dueIso).getTime() - nowMs) / MS_PER_DAY);
        return {
          id: String(s.id),
          certificateId: String(s.certificate_id),
          scfId: String(meta.scfId || ''),
          description: String(meta.description || s.notes || ''),
          openedAt: String(s.deficiency_detected_at),
          remediationDue: dueIso,
          dueDate: dueIso,
          daysRemaining,
          status: String(s.status),
        };
      });

    const nextScheduled = survRows.find((s) => String(s.status) === 'scheduled');
    const annual1pdDueAt = nextScheduled ? String(nextScheduled.due_date) : null;
    const daysToAnnual1pd = annual1pdDueAt
      ? Math.max(0, Math.ceil((new Date(annual1pdDueAt).getTime() - nowMs) / MS_PER_DAY))
      : null;

    const openDef = deficiencies.find((d) => d.status === 'deficiency_open' || d.status === 'open');
    const activeRemediationClockDays = openDef ? Math.max(0, openDef.daysRemaining) : null;

    return {
      workspaceId,
      certificates: certs.map((c) => ({
        id: String(c.id),
        certificateNumber: String(c.certificate_number),
        designation: 'SCF Certified™',
        track: String(c.certification_track),
        issuedTo: String(c.issued_to),
        issuedAt: String(c.issued_at),
        expiresAt: String(c.expires_at),
        status: String(c.status),
        verificationHash: String(c.verification_hash),
      })),
      surveillanceSchedule: survRows.map((s) => ({
        id: String(s.id),
        certificateId: String(s.certificate_id),
        yearNumber: Number(s.year_number),
        dueDate: String(s.due_date),
        status: String(s.status),
        deficiencyDetectedAt: s.deficiency_detected_at ? String(s.deficiency_detected_at) : null,
        remediationDeadline: s.remediation_deadline ? String(s.remediation_deadline) : null,
      })),
      deficiencies,
      annual1pdDueAt,
      daysToAnnual1pd,
      activeRemediationClockDays,
    };
  }

  logSurveillanceDeficiency(
    workspaceId: string,
    input: {
      scfId: string;
      description: string;
      openedAt?: string;
      certificateId?: string;
      yearNumber?: number;
    },
    actor: AuthUser,
  ) {
    let cert: Record<string, unknown> | undefined;
    if (input.certificateId) {
      cert = this.db
        .prepare('SELECT * FROM scf_cap_certificates WHERE id = ? AND workspace_id = ?')
        .get(input.certificateId, workspaceId) as Record<string, unknown> | undefined;
    } else {
      cert = this.db
        .prepare('SELECT * FROM scf_cap_certificates WHERE workspace_id = ? ORDER BY issued_at DESC LIMIT 1')
        .get(workspaceId) as Record<string, unknown> | undefined;
    }

    if (!cert) {
      const nowIso = new Date().toISOString();
      const capId = `cap_${crypto.randomUUID()}`;
      const certId = `cert_${crypto.randomUUID()}`;
      const certNum = `SCF-CERT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const expiresAt = new Date(Date.now() + CERT_VALIDITY_DAYS * MS_PER_DAY).toISOString();
      this.db
        .prepare(
          `INSERT INTO scf_cap_assessments (
             id, workspace_id, title, certification_track, phase, created_by, created_at, updated_at
           ) VALUES (?, ?, 'Baseline Certified Program', 'SCF CORE Fundamentals', 'certified', ?, ?, ?)`,
        )
        .run(capId, workspaceId, actor.id, nowIso, nowIso);
      this.db
        .prepare(
          `INSERT INTO scf_cap_certificates (
             id, cap_assessment_id, workspace_id, certificate_number, certification_track,
             issued_to, issued_by_3pao, issued_at, expires_at, status, verification_hash
           ) VALUES (?, ?, ?, ?, 'SCF CORE Fundamentals', ?, 'Cyber3PAO Accredited Assessor', ?, ?, 'active', ?)`,
        )
        .run(certId, capId, workspaceId, certNum, workspaceId, nowIso, expiresAt, this.sha256({ certId, workspaceId, nowIso }));
      cert = this.db.prepare('SELECT * FROM scf_cap_certificates WHERE id = ?').get(certId) as Record<string, unknown>;
    }

    const openedDate = input.openedAt ? new Date(input.openedAt) : new Date();
    if (Number.isNaN(openedDate.getTime())) {
      throw new Error('Invalid openedAt ISO timestamp');
    }
    const openedAt = openedDate.toISOString();
    const dueDateObj = new Date(openedDate.getTime() + REMEDIATION_WINDOW_DAYS * MS_PER_DAY);
    const remediationDue = dueDateObj.toISOString();
    const daysRemaining = Math.ceil((dueDateObj.getTime() - Date.now()) / MS_PER_DAY);
    const now = new Date().toISOString();
    const id = `def_${crypto.randomUUID()}`;
    const yearNumber = input.yearNumber && input.yearNumber >= 1 && input.yearNumber <= 3 ? input.yearNumber : 1;

    this.db
      .prepare(
        `INSERT INTO scf_cap_surveillance (
           id, certificate_id, year_number, due_date, status,
           deficiency_detected_at, remediation_deadline, notes, updated_at
         ) VALUES (?, ?, ?, ?, 'deficiency_open', ?, ?, ?, ?)`,
      )
      .run(
        id,
        String(cert.id),
        yearNumber,
        remediationDue,
        openedAt,
        remediationDue,
        JSON.stringify({ scfId: input.scfId, description: input.description, openedAt, remediationDue }),
        now,
      );

    this.db
      .prepare(`UPDATE scf_cap_assessments SET phase = 'remediation_180d', updated_at = ? WHERE id = ?`)
      .run(now, String(cert.cap_assessment_id));

    this.audit.log({
      actorUserId: actor.id,
      action: 'scf_cap.surveillance_deficiency_logged',
      entityType: 'scf_cap_surveillance',
      entityId: id,
      details: { certificateId: cert.id, scfId: input.scfId, openedAt, remediationDue },
    });

    return {
      id,
      certificateId: String(cert.id),
      scfId: input.scfId,
      description: input.description,
      openedAt,
      remediationDue,
      dueDate: remediationDue,
      daysRemaining,
      remediationWindowDays: REMEDIATION_WINDOW_DAYS,
      status: 'open',
    };
  }

  evaluateSurveillanceClock(workspaceId: string, asOfDate?: string, actor?: AuthUser) {
    const refDate = asOfDate ? new Date(asOfDate) : new Date();
    if (Number.isNaN(refDate.getTime())) {
      throw new Error('Invalid asOfDate ISO timestamp');
    }
    const asOfIso = refDate.toISOString();
    const nowMs = refDate.getTime();

    const certs = this.db
      .prepare('SELECT * FROM scf_cap_certificates WHERE workspace_id = ? ORDER BY issued_at DESC')
      .all(workspaceId) as Array<Record<string, unknown>>;

    if (certs.length === 0) {
      return {
        asOf: asOfIso,
        certificateStatus: 'none' as const,
        suspended: false,
        expiredDeficiencies: 0,
        openDeficiencies: 0,
        certificates: [],
      };
    }

    let expiredDeficiencies = 0;
    let openDeficiencies = 0;
    const suspendedCertIds = new Set<string>();

    for (const cert of certs) {
      const certId = String(cert.id);
      const defs = this.db
        .prepare(
          `SELECT * FROM scf_cap_surveillance
           WHERE certificate_id = ? AND status = 'deficiency_open'`,
        )
        .all(certId) as Array<Record<string, unknown>>;

      for (const def of defs) {
        openDeficiencies += 1;
        const deadlineIso = String(def.remediation_deadline || def.due_date);
        const deadlineMs = new Date(deadlineIso).getTime();
        if (deadlineMs < nowMs) {
          expiredDeficiencies += 1;
          suspendedCertIds.add(certId);
          this.db
            .prepare(`UPDATE scf_cap_surveillance SET status = 'expired_suspended', updated_at = ? WHERE id = ?`)
            .run(asOfIso, String(def.id));
        }
      }

      if (suspendedCertIds.has(certId)) {
        this.db
          .prepare(`UPDATE scf_cap_certificates SET status = 'suspended' WHERE id = ?`)
          .run(certId);
        this.db
          .prepare(`UPDATE scf_cap_assessments SET phase = 'suspended', updated_at = ? WHERE id = ?`)
          .run(asOfIso, String(cert.cap_assessment_id));
        if (actor) {
          this.audit.log({
            actorUserId: actor.id,
            action: 'scf_cap.certificate_suspended_180d_expired',
            entityType: 'scf_cap_certificate',
            entityId: certId,
            details: { asOf: asOfIso, expiredDeficiencies },
          });
        }
      }
    }

    const updatedCerts = this.db
      .prepare('SELECT id, certificate_number, status, expires_at FROM scf_cap_certificates WHERE workspace_id = ? ORDER BY issued_at DESC')
      .all(workspaceId) as Array<Record<string, unknown>>;

    const anySuspended = updatedCerts.some((c) => String(c.status) === 'suspended');
    const certificateStatus = anySuspended
      ? ('suspended' as const)
      : updatedCerts.some((c) => String(c.status) === 'active')
        ? ('active' as const)
        : ('none' as const);

    return {
      asOf: asOfIso,
      certificateStatus,
      suspended: anySuspended,
      expiredDeficiencies,
      openDeficiencies,
      certificates: updatedCerts.map((c) => ({
        id: String(c.id),
        certificateNumber: String(c.certificate_number),
        status: String(c.status),
        expiresAt: String(c.expires_at),
      })),
    };
  }
}
