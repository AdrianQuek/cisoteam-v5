import crypto from 'node:crypto';
import type { DetectionValidationOutcome } from '@cisoteam/shared';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import type { SpectraBindingHook } from './spectra-binding.service.js';

const REMEDIATION_TRANSITIONS: Record<string, string[]> = {
  open: ['assigned', 'in_progress'],
  assigned: ['in_progress'],
  in_progress: ['ready_for_retest'],
  ready_for_retest: ['verified', 'in_progress'],
  verified: ['closed', 'in_progress'],
  closed: ['in_progress'], // audited reopen
};

export class PurpleService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private evidence: EvidenceService,
    private spectraBindingHook?: SpectraBindingHook
  ) {}

  setSpectraBindingHook(hook: SpectraBindingHook): void {
    this.spectraBindingHook = hook;
  }

  getDashboard(): Record<string, unknown> {
    const campaigns = this.db.prepare('SELECT * FROM purple_campaigns ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
    const correlations = this.db.prepare('SELECT * FROM purple_correlations ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    const remediations = this.db.prepare('SELECT * FROM purple_remediations ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
    const retests = this.db.prepare('SELECT * FROM purple_retests ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    const reports = this.db.prepare('SELECT * FROM purple_assurance_reports ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;

    const detectedCount = correlations.filter((c) =>
      ['detection_triggered', 'detection_verified', 'response_verified'].includes(String(c.validation_outcome))
    ).length;
    const testedCoveragePct =
      correlations.length > 0 ? Number(((detectedCount / correlations.length) * 100).toFixed(1)) : null;

    const passedRetests = retests.filter((r) =>
      ['detection_triggered', 'detection_verified', 'response_verified'].includes(String(r.after_outcome))
    ).length;
    const retestPassRatePct = retests.length > 0 ? Number(((passedRetests / retests.length) * 100).toFixed(1)) : null;

    return {
      campaignsCount: campaigns.length,
      correlationsCount: correlations.length,
      gapsIdentified: correlations.filter((c) => Number(c.gap_identified) === 1).length,
      testedDetectionCoveragePct: testedCoveragePct,
      retestPassRatePct,
      remediationsOpen: remediations.filter((r) => r.status !== 'closed').length,
      remediationsVerified: remediations.filter((r) => r.status === 'verified' || r.status === 'closed').length,
      reportsCount: reports.length,
      campaigns,
      correlations,
      remediations,
      retests,
    };
  }

  createCampaign(
    user: AuthUser,
    input: { code: string; name: string; threatHypothesis: string; engagementId: string }
  ): Record<string, unknown> {
    const id = `cmp_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO purple_campaigns (id, code, name, threat_hypothesis, engagement_id, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      )
      .run(id, input.code, input.name, input.threatHypothesis, input.engagementId, user.id, now, now);

    this.audit.log({
      actorUserId: user.id,
      action: 'purple.campaign_created',
      entityType: 'purple_campaign',
      entityId: id,
      details: { code: input.code },
    });

    return this.db.prepare('SELECT * FROM purple_campaigns WHERE id = ?').get(id) as Record<string, unknown>;
  }

  /**
   * Section 9.4: Correlate an authorised Red test run with a Blue detection evaluation.
   * Distinguishes no_telemetry vs telemetry_observed_not_detected vs detection_verified.
   */
  correlateRedBlue(
    user: AuthUser,
    input: {
      campaignId: string;
      scenarioId: string;
      redRunId: string;
      blueRuleId?: string | null;
      blueEvaluationId?: string | null;
      notes?: string;
    }
  ): Record<string, unknown> {
    const eventsCount = Number(
      (this.db.prepare('SELECT COUNT(*) as c FROM telemetry_events WHERE run_id = ?').get(input.redRunId) as { c: number }).c
    );

    let outcome: DetectionValidationOutcome = 'not_tested';
    let blueRuleVersion: number | null = null;

    if (eventsCount === 0) {
      outcome = 'no_telemetry';
    } else if (!input.blueEvaluationId) {
      outcome = 'telemetry_observed_not_detected';
    } else {
      const ev = this.db
        .prepare('SELECT * FROM detection_evaluations WHERE id = ?')
        .get(input.blueEvaluationId) as Record<string, unknown> | undefined;
      if (!ev) {
        outcome = 'inconclusive';
      } else {
        blueRuleVersion = Number(ev.rule_version);
        if (Number(ev.tp) > 0 && Number(ev.fn) === 0) {
          outcome = 'detection_verified';
        } else if (Number(ev.matched_count) > 0) {
          outcome = 'detection_triggered';
        } else {
          outcome = 'telemetry_observed_not_detected';
        }
      }
    }

    const gapIdentified = outcome === 'telemetry_observed_not_detected' || outcome === 'no_telemetry' ? 1 : 0;
    const id = `cor_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO purple_correlations (id, campaign_id, scenario_id, red_run_id, blue_rule_id, blue_rule_version, blue_evaluation_id, validation_outcome, gap_identified, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.campaignId,
        input.scenarioId,
        input.redRunId,
        input.blueRuleId ?? null,
        blueRuleVersion,
        input.blueEvaluationId ?? null,
        outcome,
        gapIdentified,
        input.notes || '',
        now
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'purple.red_blue_correlated',
      entityType: 'purple_correlation',
      entityId: id,
      details: { redRunId: input.redRunId, blueEvaluationId: input.blueEvaluationId, outcome, gapIdentified: gapIdentified === 1 },
    });

    if (this.spectraBindingHook && gapIdentified === 1) {
      try {
        this.spectraBindingHook({
          spectraModule: 'purple',
          spectraEntityType: 'purple_campaign',
          spectraEntityId: input.campaignId,
          eventKind: 'gap',
          severity: 'high',
          summary: `SPECTRAPurple correlation gap (${outcome}) in campaign ${input.campaignId}`,
          details: { correlationId: id, scenarioId: input.scenarioId, redRunId: input.redRunId, blueRuleId: input.blueRuleId ?? null, outcome },
          campaignId: input.campaignId,
          correlationId: id,
          actorUserId: user.id,
        });
        if (input.scenarioId) {
          this.spectraBindingHook({
            spectraModule: 'red',
            spectraEntityType: 'red_scenario',
            spectraEntityId: input.scenarioId,
            eventKind: 'gap',
            severity: 'high',
            summary: `SPECTRAPurple identified detection gap (${outcome}) for scenario ${input.scenarioId}`,
            details: { correlationId: id, campaignId: input.campaignId, outcome },
            campaignId: input.campaignId,
            correlationId: id,
            actorUserId: user.id,
          });
        }
      } catch {
        // Non-fatal: never break Purple correlation
      }
    }

    return this.db.prepare('SELECT * FROM purple_correlations WHERE id = ?').get(id) as Record<string, unknown>;
  }

  createRemediation(
    user: AuthUser,
    input: {
      campaignId: string;
      correlationId: string;
      findingId?: string | null;
      title: string;
      description: string;
      ownerName: string;
    }
  ): Record<string, unknown> {
    const id = `rem_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const history = [{ at: now, actor: user.displayName, to: 'open', note: 'Remediation created from Purple detection gap' }];
    this.db
      .prepare(
        `INSERT INTO purple_remediations (id, campaign_id, correlation_id, finding_id, title, description, owner_name, status, history_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`
      )
      .run(id, input.campaignId, input.correlationId, input.findingId ?? null, input.title, input.description, input.ownerName, JSON.stringify(history), now, now);

    this.audit.log({
      actorUserId: user.id,
      action: 'purple.remediation_created',
      entityType: 'purple_remediation',
      entityId: id,
      details: { title: input.title },
    });

    return this.db.prepare('SELECT * FROM purple_remediations WHERE id = ?').get(id) as Record<string, unknown>;
  }

  /**
   * Section 9.6: Enforces Open -> Assigned -> In Progress -> Ready for Retest -> Verified -> Closed.
   * Rejects transition to 'verified' or 'closed' unless a passing retest exists!
   */
  transitionRemediation(
    user: AuthUser,
    remediationId: string,
    input: { nextStatus: string; remediationChange?: string; note?: string }
  ): Record<string, unknown> {
    const row = this.db.prepare('SELECT * FROM purple_remediations WHERE id = ?').get(remediationId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new Error('Remediation not found');
    const current = String(row.status);
    const allowed = REMEDIATION_TRANSITIONS[current] ?? [];
    if (!allowed.includes(input.nextStatus)) {
      throw new Error(`Invalid remediation transition: ${current} -> ${input.nextStatus}`);
    }

    if (input.nextStatus === 'verified' || input.nextStatus === 'closed') {
      if (!user.permissions.includes('purple:remediation_review')) {
        throw new Error('Permission purple:remediation_review required to verify or close remediation');
      }
      const passingRetest = this.db
        .prepare(
          `SELECT id FROM purple_retests
           WHERE remediation_id = ? AND after_outcome IN ('detection_triggered','detection_verified','response_verified')`
        )
        .get(remediationId);
      if (!passingRetest) {
        throw new Error('Evidence-based closure enforced: cannot verify/close remediation without a passing retest');
      }
    }

    const now = new Date().toISOString();
    const history = JSON.parse(String(row.history_json || '[]')) as Array<Record<string, unknown>>;
    history.push({ at: now, actor: user.displayName, from: current, to: input.nextStatus, note: input.note ?? '' });

    this.db
      .prepare(
        'UPDATE purple_remediations SET status = ?, remediation_change = COALESCE(?, remediation_change), history_json = ?, updated_at = ? WHERE id = ?'
      )
      .run(input.nextStatus, input.remediationChange ?? null, JSON.stringify(history), now, remediationId);

    this.audit.log({
      actorUserId: user.id,
      action: 'purple.remediation_transitioned',
      entityType: 'purple_remediation',
      entityId: remediationId,
      details: { from: current, to: input.nextStatus },
    });

    return this.db.prepare('SELECT * FROM purple_remediations WHERE id = ?').get(remediationId) as Record<string, unknown>;
  }

  recordRetest(
    user: AuthUser,
    input: {
      remediationId: string;
      retestRunId: string;
      retestEvaluationId: string;
      improvementCategory?: string;
    }
  ): Record<string, unknown> {
    const rem = this.db.prepare('SELECT * FROM purple_remediations WHERE id = ?').get(input.remediationId) as
      | Record<string, unknown>
      | undefined;
    if (!rem) throw new Error('Remediation not found');

    const origCor = this.db
      .prepare('SELECT * FROM purple_correlations WHERE id = ?')
      .get(String(rem.correlation_id)) as Record<string, unknown>;

    const evalRow = this.db
      .prepare('SELECT * FROM detection_evaluations WHERE id = ?')
      .get(input.retestEvaluationId) as Record<string, unknown> | undefined;

    let afterOutcome: DetectionValidationOutcome = 'inconclusive';
    if (evalRow) {
      if (Number(evalRow.tp) > 0 && Number(evalRow.fn) === 0) afterOutcome = 'detection_verified';
      else if (Number(evalRow.matched_count) > 0) afterOutcome = 'detection_triggered';
      else afterOutcome = 'telemetry_observed_not_detected';
    }

    const id = `ret_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const evRev = this.evidence.createRevision(
      {
        sourceModule: 'purple',
        sourceEntityType: 'purple_retest',
        sourceEntityId: id,
        title: `SPECTRAPurple Before/After Retest: ${rem.title}`,
        summary: `Before=${origCor.validation_outcome} -> After=${afterOutcome} (category=${input.improvementCategory || 'detection'}).`,
        content: {
          retestId: id,
          remediationId: input.remediationId,
          originalCorrelationId: origCor.id,
          retestRunId: input.retestRunId,
          retestEvaluationId: input.retestEvaluationId,
          beforeOutcome: origCor.validation_outcome,
          afterOutcome,
          improvementCategory: input.improvementCategory || 'detection',
        },
        sourceLocator: `/purple/retests#${id}`,
        collector: 'spectrapurple-validator',
        observedAt: now,
      },
      user.id
    );

    const passed = ['detection_triggered', 'detection_verified', 'response_verified'].includes(afterOutcome);

    this.db
      .prepare(
        `INSERT INTO purple_retests (id, remediation_id, original_correlation_id, retest_run_id, retest_evaluation_id, before_outcome, after_outcome, improvement_category, reviewer_user_id, reviewer_decision, evidence_version_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.remediationId,
        origCor.id,
        input.retestRunId,
        input.retestEvaluationId,
        origCor.validation_outcome,
        afterOutcome,
        input.improvementCategory || 'detection',
        user.id,
        passed ? 'verified_improved' : 'returned_in_progress',
        evRev.versionId,
        now
      );

    if (!passed) {
      this.db
        .prepare("UPDATE purple_remediations SET status = 'in_progress', updated_at = ? WHERE id = ?")
        .run(now, input.remediationId);
    }

    this.audit.log({
      actorUserId: user.id,
      action: 'purple.retest_recorded',
      entityType: 'purple_retest',
      entityId: id,
      details: { beforeOutcome: origCor.validation_outcome, afterOutcome, passed },
    });

    if (this.spectraBindingHook) {
      try {
        this.spectraBindingHook({
          spectraModule: 'purple',
          spectraEntityType: 'purple_campaign',
          spectraEntityId: String(rem.campaign_id),
          eventKind: passed ? 'retest_passed' : 'gap',
          severity: passed ? 'low' : 'high',
          summary: passed
            ? `SPECTRAPurple retest passed (${afterOutcome}) for remediation ${input.remediationId}`
            : `SPECTRAPurple retest failed (${afterOutcome}) for remediation ${input.remediationId}`,
          details: { retestId: id, remediationId: input.remediationId, beforeOutcome: origCor.validation_outcome, afterOutcome, passed },
          campaignId: String(rem.campaign_id),
          correlationId: String(rem.correlation_id),
          actorUserId: user.id,
        });
      } catch {
        // Non-fatal: never break Purple retest
      }
    }

    return this.db.prepare('SELECT * FROM purple_retests WHERE id = ?').get(id) as Record<string, unknown>;
  }

  generateAssuranceReport(user: AuthUser, campaignId: string): Record<string, unknown> {
    if (!user.permissions.includes('reports:publish') && !user.permissions.includes('purple:campaign_manage')) {
      throw new Error('Permission required to publish assurance report');
    }
    const campaign = this.db.prepare('SELECT * FROM purple_campaigns WHERE id = ?').get(campaignId) as
      | Record<string, unknown>
      | undefined;
    if (!campaign) throw new Error('Campaign not found');

    const correlations = this.db
      .prepare('SELECT * FROM purple_correlations WHERE campaign_id = ?')
      .all(campaignId) as Array<Record<string, unknown>>;
    const remediations = this.db
      .prepare('SELECT * FROM purple_remediations WHERE campaign_id = ?')
      .all(campaignId) as Array<Record<string, unknown>>;
    const retests = this.db
      .prepare(
        `SELECT rt.* FROM purple_retests rt
         JOIN purple_remediations rm ON rm.id = rt.remediation_id
         WHERE rm.campaign_id = ?`
      )
      .all(campaignId) as Array<Record<string, unknown>>;

    const prevCount = Number(
      (this.db.prepare('SELECT COUNT(*) as c FROM purple_assurance_reports WHERE campaign_id = ?').get(campaignId) as { c: number }).c
    );
    const version = prevCount + 1;
    const reportId = `par_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const metrics = {
      correlationsTotal: correlations.length,
      gapsFound: correlations.filter((c) => Number(c.gap_identified) === 1).length,
      remediationsTotal: remediations.length,
      retestsTotal: retests.length,
      retestsPassed: retests.filter((r) => ['detection_verified', 'detection_triggered', 'response_verified'].includes(String(r.after_outcome))).length,
      note: 'Improved detection is recorded separately from governed GRC residual risk reduction (human decision required).',
    };

    const summaryMarkdown = [
      `# SPECTRAPurple Assurance Report v${version} — ${campaign.name}`,
      `**Campaign Code:** ${campaign.code} | **Generated:** ${now}`,
      `**Threat Hypothesis:** ${campaign.threat_hypothesis}`,
      '',
      '## Key Assurance Metrics',
      `- Correlations Evaluated: ${metrics.correlationsTotal}`,
      `- Detection Gaps Identified: ${metrics.gapsFound}`,
      `- Remediations Tracked: ${metrics.remediationsTotal}`,
      `- Retests Passed: ${metrics.retestsPassed} / ${metrics.retestsTotal}`,
      '',
      '## Governance Notice',
      'Simulated test results and detection improvements are linked as evidence. Any change to official GRC residual risk ratings requires a separate governed human assessment decision.',
    ].join('\n');

    const evRev = this.evidence.createRevision(
      {
        sourceModule: 'purple',
        sourceEntityType: 'purple_assurance_report',
        sourceEntityId: reportId,
        title: `Assurance Report v${version}: ${campaign.code}`,
        summary: `Versioned Purple assurance report (${metrics.retestsPassed}/${metrics.retestsTotal} retests passed).`,
        content: { reportId, campaignId, version, metrics, summaryMarkdown },
        sourceLocator: `/purple/reports#${reportId}`,
        collector: 'spectrapurple-reporter',
        observedAt: now,
      },
      user.id
    );

    this.db
      .prepare(
        `INSERT INTO purple_assurance_reports (id, campaign_id, version, title, metrics_json, summary_markdown, evidence_version_id, published_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(reportId, campaignId, version, `Assurance Report v${version} — ${campaign.name}`, JSON.stringify(metrics), summaryMarkdown, evRev.versionId, user.id, now);

    this.audit.log({
      actorUserId: user.id,
      action: 'purple.assurance_report_published',
      entityType: 'purple_assurance_report',
      entityId: reportId,
      details: { campaignId, version },
    });

    return this.db.prepare('SELECT * FROM purple_assurance_reports WHERE id = ?').get(reportId) as Record<string, unknown>;
  }

  listReports(): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT * FROM purple_assurance_reports ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...r, metrics: JSON.parse(String(r.metrics_json || '{}')) }));
  }
}
