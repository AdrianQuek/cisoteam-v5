import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AppConfig } from '../config.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import type { BlueService } from './blue.service.js';
import type { GraphService } from './graph.service.js';
import type { SpectraBindingHook } from './spectra-binding.service.js';
import { REGISTERED_FIXTURES, runRegisteredFixture } from '../runner/sil-simulator.js';

const ENGAGEMENT_TRANSITIONS: Record<string, string[]> = {
  draft: ['scope_review'],
  scope_review: ['approved', 'draft'],
  approved: ['ready', 'draft'],
  ready: ['running', 'aborted'],
  running: ['paused', 'completed', 'aborted'],
  paused: ['running', 'aborted'],
  completed: ['reviewed'],
  aborted: ['reviewed'],
  reviewed: ['closed'],
  closed: [],
};

export function hashParameters(params: Record<string, unknown>): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(params, Object.keys(params).sort()))
    .digest('hex');
}

export class RedService {
  private runningCount = 0;

  constructor(
    private db: Db,
    private config: AppConfig,
    private audit: AuditService,
    private evidence: EvidenceService,
    private blue: BlueService,
    private graph: GraphService,
    private spectraBindingHook?: SpectraBindingHook
  ) {}

  setSpectraBindingHook(hook: SpectraBindingHook): void {
    this.spectraBindingHook = hook;
  }

  getDashboard(): Record<string, unknown> {
    const engagements = this.db.prepare('SELECT * FROM red_engagements ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
    const scenarios = this.db.prepare('SELECT * FROM red_scenarios').all() as Array<Record<string, unknown>>;
    const runs = this.db.prepare('SELECT * FROM red_test_runs ORDER BY started_at DESC LIMIT 20').all() as Array<Record<string, unknown>>;
    const findings = this.db.prepare('SELECT * FROM red_findings ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    const policyDecisions = this.db.prepare('SELECT * FROM red_policy_decisions ORDER BY created_at DESC LIMIT 20').all() as Array<Record<string, unknown>>;

    return {
      engagementsCount: engagements.length,
      scenariosCount: scenarios.length,
      runsTotal: runs.length,
      deniedRunsCount: policyDecisions.filter((p) => p.decision === 'deny').length,
      findingsCount: findings.length,
      registeredFixtures: Object.entries(REGISTERED_FIXTURES).map(([id, info]) => ({ id, ...info })),
      recentRuns: runs.slice(0, 8),
      recentFindings: findings.slice(0, 8),
    };
  }

  listEngagements(): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT * FROM red_engagements ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      allowedTargets: JSON.parse(String(r.allowed_targets_json || '[]')),
      excludedTargets: JSON.parse(String(r.excluded_targets_json || '[]')),
      safetyConstraints: JSON.parse(String(r.safety_constraints_json || '[]')),
      phaseRecords: JSON.parse(String(r.phase_records_json || '{}')),
    }));
  }

  createEngagement(
    user: AuthUser,
    input: {
      code: string;
      title: string;
      purpose: string;
      sponsor: string;
      assetOwner: string;
      allowedTargets: string[];
      excludedTargets?: string[];
      rulesOfEngagement: string;
      approvedEnvironment?: string;
      safetyConstraints?: string[];
    }
  ): Record<string, unknown> {
    const id = `eng_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO red_engagements (id, code, title, purpose, sponsor, asset_owner, status, scope_revision, allowed_targets_json, excluded_targets_json, rules_of_engagement, approved_environment, safety_constraints_json, operator_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.code,
        input.title,
        input.purpose,
        input.sponsor,
        input.assetOwner,
        JSON.stringify(input.allowedTargets),
        JSON.stringify(input.excludedTargets ?? []),
        input.rulesOfEngagement,
        input.approvedEnvironment || 'isolated_sil',
        JSON.stringify(input.safetyConstraints ?? ['no_live_rf', 'no_physical_actuation', 'isolated_sil_only']),
        user.id,
        now,
        now
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'red.engagement_created',
      entityType: 'red_engagement',
      entityId: id,
      details: { code: input.code },
    });

    return this.db.prepare('SELECT * FROM red_engagements WHERE id = ?').get(id) as Record<string, unknown>;
  }

  transitionEngagement(user: AuthUser, engagementId: string, nextStatus: string): Record<string, unknown> {
    const row = this.db.prepare('SELECT * FROM red_engagements WHERE id = ?').get(engagementId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new Error('Engagement not found');
    const current = String(row.status);
    const allowed = ENGAGEMENT_TRANSITIONS[current] ?? [];
    if (!allowed.includes(nextStatus)) {
      throw new Error(`Invalid engagement transition: ${current} -> ${nextStatus}`);
    }
    if (nextStatus === 'approved' && !user.permissions.includes('red:test_approve')) {
      throw new Error('Permission red:test_approve required to approve engagement');
    }

    const terminalOutcome =
      nextStatus === 'completed' || nextStatus === 'aborted'
        ? nextStatus
        : row.terminal_outcome
          ? String(row.terminal_outcome)
          : null;

    this.db
      .prepare(
        'UPDATE red_engagements SET status = ?, terminal_outcome = ?, approver_user_id = COALESCE(?, approver_user_id), updated_at = ? WHERE id = ?'
      )
      .run(nextStatus, terminalOutcome, nextStatus === 'approved' ? user.id : null, new Date().toISOString(), engagementId);

    this.audit.log({
      actorUserId: user.id,
      action: 'red.engagement_transitioned',
      entityType: 'red_engagement',
      entityId: engagementId,
      details: { from: current, to: nextStatus, terminalOutcome },
    });

    return this.db.prepare('SELECT * FROM red_engagements WHERE id = ?').get(engagementId) as Record<string, unknown>;
  }

  listScenarios(): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT * FROM red_scenarios ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      parameters: JSON.parse(String(r.parameters_json || '{}')),
      expectedObservables: JSON.parse(String(r.expected_observables_json || '[]')),
      safetyConstraints: JSON.parse(String(r.safety_constraints_json || '[]')),
      isProhibited: Number(r.is_prohibited) === 1,
    }));
  }

  createScenario(
    user: AuthUser,
    input: {
      code: string;
      engagementId: string;
      name: string;
      hypothesis: string;
      attackPlane: string;
      techniqueId: string;
      targetAssetId?: string | null;
      fixtureId: string;
      fixtureVersion?: string;
      executionMode?: 'fixture_replay' | 'isolated_sil';
      parameters?: Record<string, unknown>;
      expectedObservables?: string[];
      controlInternalId?: string | null;
      isProhibited?: boolean;
    }
  ): Record<string, unknown> {
    const id = `scn_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO red_scenarios (id, code, engagement_id, name, hypothesis, attack_plane, technique_id, target_asset_id, fixture_id, fixture_version, execution_mode, parameters_json, expected_observables_json, control_internal_id, is_prohibited, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.code,
        input.engagementId,
        input.name,
        input.hypothesis,
        input.attackPlane,
        input.techniqueId,
        input.targetAssetId ?? null,
        input.fixtureId,
        input.fixtureVersion || '1.0.0',
        input.executionMode || 'fixture_replay',
        JSON.stringify(input.parameters ?? {}),
        JSON.stringify(input.expectedObservables ?? []),
        input.controlInternalId ?? null,
        input.isProhibited ? 1 : 0,
        now
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'red.scenario_created',
      entityType: 'red_scenario',
      entityId: id,
      details: { code: input.code, fixtureId: input.fixtureId, isProhibited: Boolean(input.isProhibited) },
    });

    return this.db.prepare('SELECT * FROM red_scenarios WHERE id = ?').get(id) as Record<string, unknown>;
  }

  /**
   * Section 8.5: Bind approval to exact fixture, scope revision, parameters hash, environment and expiry.
   */
  approveScenario(
    user: AuthUser,
    scenarioId: string,
    options?: { expiresInMinutes?: number }
  ): Record<string, unknown> {
    if (!user.permissions.includes('red:test_approve')) {
      throw new Error('Permission red:test_approve required');
    }
    const scenario = this.db.prepare('SELECT * FROM red_scenarios WHERE id = ?').get(scenarioId) as
      | Record<string, unknown>
      | undefined;
    if (!scenario) throw new Error('Scenario not found');
    const engagement = this.db
      .prepare('SELECT * FROM red_engagements WHERE id = ?')
      .get(String(scenario.engagement_id)) as Record<string, unknown>;

    if (Number(scenario.is_prohibited) === 1 || !REGISTERED_FIXTURES[String(scenario.fixture_id)]) {
      throw new Error('Policy blocks approval of prohibited or unregistered fixture');
    }

    const id = `apr_${crypto.randomUUID()}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (options?.expiresInMinutes ?? 60) * 60 * 1000).toISOString();
    const params = JSON.parse(String(scenario.parameters_json || '{}')) as Record<string, unknown>;
    const isDemoSelfApproval =
      this.config.demoMode && String(engagement.operator_user_id) === user.id ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO red_approvals (id, engagement_id, scenario_id, scope_revision, fixture_id, fixture_version, parameters_hash, environment, approver_user_id, is_demo_self_approval, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        engagement.id,
        scenarioId,
        engagement.scope_revision,
        scenario.fixture_id,
        scenario.fixture_version,
        hashParameters(params),
        engagement.approved_environment,
        user.id,
        isDemoSelfApproval,
        expiresAt,
        now.toISOString()
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'red.scenario_approved',
      entityType: 'red_approval',
      entityId: id,
      details: {
        scenarioId,
        fixtureId: scenario.fixture_id,
        expiresAt,
        isDemoSelfApproval: isDemoSelfApproval === 1,
      },
    });

    return this.db.prepare('SELECT * FROM red_approvals WHERE id = ?').get(id) as Record<string, unknown>;
  }

  /**
   * Section 8.5: Independent Deterministic Policy Engine & Execution Gate (Default-Deny).
   */
  executeScenario(
    user: AuthUser,
    input: {
      scenarioId: string;
      approvalId?: string | null;
      seed?: number;
      telemetrySourceId?: string | null;
      idempotencyKey?: string;
    }
  ): {
    allowed: boolean;
    policyDecisionId: string;
    reasons: string[];
    run?: Record<string, unknown>;
    finding?: Record<string, unknown>;
  } {
    if (!user.permissions.includes('red:test_execute')) {
      throw new Error('Permission red:test_execute required');
    }

    if (input.idempotencyKey) {
      const existing = this.db
        .prepare('SELECT * FROM red_test_runs WHERE idempotency_key = ?')
        .get(input.idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        return {
          allowed: existing.status !== 'denied',
          policyDecisionId: String(existing.policy_decision_id),
          reasons: ['Idempotent replay of existing test run'],
          run: existing,
        };
      }
    }

    const scenario = this.db.prepare('SELECT * FROM red_scenarios WHERE id = ?').get(input.scenarioId) as
      | Record<string, unknown>
      | undefined;
    if (!scenario) throw new Error('Scenario not found');

    const engagement = this.db
      .prepare('SELECT * FROM red_engagements WHERE id = ?')
      .get(String(scenario.engagement_id)) as Record<string, unknown>;

    const reasons: string[] = [];

    // 1. Prohibited / unregistered fixture check
    if (Number(scenario.is_prohibited) === 1) {
      reasons.push('Scenario is marked prohibited (e.g., live RF, physical actuation, or unauthorised scanning)');
    }
    if (!REGISTERED_FIXTURES[String(scenario.fixture_id)]) {
      reasons.push(`Fixture "${scenario.fixture_id}" is not in the registered defensive fixture registry`);
    }

    // 2. Target allowlist & exclusion check
    const allowedTargets = JSON.parse(String(engagement.allowed_targets_json || '[]')) as string[];
    const excludedTargets = JSON.parse(String(engagement.excluded_targets_json || '[]')) as string[];
    const targetId = scenario.target_asset_id ? String(scenario.target_asset_id) : null;
    if (targetId && excludedTargets.includes(targetId)) {
      reasons.push(`Target asset ${targetId} is explicitly excluded from engagement scope`);
    }
    if (targetId && allowedTargets.length > 0 && !allowedTargets.includes(targetId)) {
      reasons.push(`Target asset ${targetId} is not in the engagement target allowlist`);
    }

    // 3. Engagement status check
    if (!['approved', 'ready', 'running'].includes(String(engagement.status))) {
      reasons.push(`Engagement status "${engagement.status}" does not permit test execution`);
    }

    // 4. Approval binding, expiry & revocation check
    const approval = input.approvalId
      ? (this.db.prepare('SELECT * FROM red_approvals WHERE id = ?').get(input.approvalId) as
          | Record<string, unknown>
          | undefined)
      : (this.db
          .prepare('SELECT * FROM red_approvals WHERE scenario_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1')
          .get(input.scenarioId) as Record<string, unknown> | undefined);

    if (!approval) {
      reasons.push('No valid human approval found for this scenario');
    } else {
      if (approval.revoked_at) reasons.push('Approval has been revoked');
      if (new Date(String(approval.expires_at)).getTime() <= Date.now()) reasons.push('Approval has expired');
      if (Number(approval.scope_revision) !== Number(engagement.scope_revision)) {
        reasons.push('Scope revision changed after approval; re-approval required');
      }
      if (String(approval.fixture_id) !== String(scenario.fixture_id) || String(approval.fixture_version) !== String(scenario.fixture_version)) {
        reasons.push('Fixture ID or version does not match approval');
      }
      const params = JSON.parse(String(scenario.parameters_json || '{}')) as Record<string, unknown>;
      if (String(approval.parameters_hash) !== hashParameters(params)) {
        reasons.push('Scenario parameters changed after approval');
      }
    }

    // 5. Resource quota check
    if (this.runningCount >= this.config.redMaxConcurrentRuns) {
      reasons.push(`Concurrency quota exceeded (max=${this.config.redMaxConcurrentRuns})`);
    }

    const allowed = reasons.length === 0;
    const policyDecisionId = `pol_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO red_policy_decisions (id, scenario_id, approval_id, decision, reasons_json, requested_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(policyDecisionId, input.scenarioId, approval ? String(approval.id) : null, allowed ? 'allow' : 'deny', JSON.stringify(reasons), user.id, now);

    this.audit.log({
      actorUserId: user.id,
      action: allowed ? 'red.policy_gate_allowed' : 'red.policy_gate_denied',
      entityType: 'red_policy_decision',
      entityId: policyDecisionId,
      outcome: allowed ? 'success' : 'denied',
      details: { scenarioId: input.scenarioId, reasons },
    });

    if (!allowed) {
      const deniedRunId = `run_${crypto.randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO red_test_runs (id, idempotency_key, engagement_id, scenario_id, approval_id, policy_decision_id, execution_mode, status, adapter_version, input_digest, seed, started_at, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'denied', 'policy-gate', 'denied', ?, ?, ?)`
        )
        .run(
          deniedRunId,
          input.idempotencyKey ?? null,
          engagement.id,
          scenario.id,
          approval ? String(approval.id) : null,
          policyDecisionId,
          String(scenario.execution_mode),
          input.seed ?? 42,
          now,
          now
        );
      return { allowed: false, policyDecisionId, reasons };
    }

    // Execute inside isolated deterministic runner
    this.runningCount += 1;
    try {
      const runId = `run_${crypto.randomUUID()}`;
      const params = JSON.parse(String(scenario.parameters_json || '{}')) as Record<string, unknown>;
      const simOut = runRegisteredFixture({
        fixtureId: String(scenario.fixture_id),
        fixtureVersion: String(scenario.fixture_version),
        executionMode: String(scenario.execution_mode) === 'isolated_sil' ? 'isolated_sil' : 'fixture_replay',
        seed: input.seed ?? 42,
        parameters: params,
      });
      const finishedAt = new Date().toISOString();

      const evRev = this.evidence.createRevision(
        {
          sourceModule: 'red',
          sourceEntityType: 'red_test_run',
          sourceEntityId: runId,
          title: `SPECTRARed ${simOut.executionMode}: ${scenario.code} (${scenario.fixture_id})`,
          summary: `Executed registered fixture ${scenario.fixture_id} (seed=${simOut.seed}); produced ${simOut.telemetryEvents.length} telemetry events and ${simOut.safetyInvariants.length} safety invariant checks.`,
          content: {
            runId,
            scenarioId: scenario.id,
            scenarioCode: scenario.code,
            fixtureId: simOut.fixtureId,
            executionMode: simOut.executionMode,
            adapterVersion: simOut.adapterVersion,
            inputDigest: simOut.inputDigest,
            seed: simOut.seed,
            safetyInvariants: simOut.safetyInvariants,
            replayFrames: simOut.replayFrames,
          },
          sourceLocator: `/redteam/test-runs#${runId}`,
          collector: simOut.adapterVersion,
          observedAt: finishedAt,
        },
        user.id
      );

      this.db
        .prepare(
          `INSERT INTO red_test_runs (id, idempotency_key, engagement_id, scenario_id, approval_id, policy_decision_id, execution_mode, status, adapter_version, input_digest, seed, manifest_json, telemetry_summary_json, invariant_observations_json, evidence_version_id, started_at, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          runId,
          input.idempotencyKey ?? null,
          engagement.id,
          scenario.id,
          String(approval!.id),
          policyDecisionId,
          simOut.executionMode,
          simOut.adapterVersion,
          simOut.inputDigest,
          simOut.seed,
          JSON.stringify({ replayFrames: simOut.replayFrames }),
          JSON.stringify({ eventCount: simOut.telemetryEvents.length }),
          JSON.stringify(simOut.safetyInvariants),
          evRev.versionId,
          now,
          finishedAt
        );

      // Push generated synthetic telemetry into SPECTRABlue telemetry stream
      const sourceId =
        input.telemetrySourceId ||
        ((this.db.prepare('SELECT id FROM telemetry_sources LIMIT 1').get() as { id: string } | undefined)?.id ?? null);

      if (sourceId) {
        this.blue.ingestSyntheticEvents(user, {
          sourceId,
          assetId: scenario.target_asset_id ? String(scenario.target_asset_id) : null,
          runId,
          events: simOut.telemetryEvents,
        });
      }

      // Record an adversarial observation finding linked to the run & evidence
      const findingId = `fnd_${crypto.randomUUID()}`;
      const findingCode = `RED-FND-${Date.now().toString().slice(-5)}`;
      this.db
        .prepare(
          `INSERT INTO red_findings (id, code, engagement_id, scenario_id, run_id, asset_id, control_internal_id, title, observed_outcome, severity, confidence, suggested_mitigation, evidence_version_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'high', 'high', ?, ?, ?)`
        )
        .run(
          findingId,
          findingCode,
          engagement.id,
          scenario.id,
          runId,
          scenario.target_asset_id ?? null,
          scenario.control_internal_id ?? null,
          `Simulated observation for ${scenario.name}`,
          `Fixture ${scenario.fixture_id} generated adversarial telemetry (${simOut.telemetryEvents[0]?.eventType}) in ${simOut.executionMode}. Verify SPECTRABlue detection coverage.`,
          'Ensure SPECTRABlue detection rule covers this observable and validate via SPECTRAPurple retest.',
          evRev.versionId,
          finishedAt
        );

      this.graph.upsertNode({
        entityType: 'Finding',
        entityId: findingId,
        label: `${findingCode} — ${scenario.name}`,
        domain: 'SPECTRARed',
        module: 'red',
        metadata: { executionMode: simOut.executionMode, fixtureId: scenario.fixture_id },
        validFrom: finishedAt,
      });

      if (this.spectraBindingHook) {
        try {
          this.spectraBindingHook({
            spectraModule: 'red',
            spectraEntityType: 'red_scenario',
            spectraEntityId: String(scenario.id),
            eventKind: 'finding_detected',
            severity: 'high',
            summary: `SPECTRARed scenario ${String(scenario.name)} generated adversarial finding ${findingCode}`,
            details: { runId, findingId, findingCode, fixtureId: scenario.fixture_id, executionMode: simOut.executionMode },
            findingId,
            actorUserId: user.id,
          });
        } catch {
          // Non-fatal: never break Red scenario execution
        }
      }

      return {
        allowed: true,
        policyDecisionId,
        reasons: ['All independent policy gate checks passed'],
        run: this.db.prepare('SELECT * FROM red_test_runs WHERE id = ?').get(runId) as Record<string, unknown>,
        finding: this.db.prepare('SELECT * FROM red_findings WHERE id = ?').get(findingId) as Record<string, unknown>,
      };
    } finally {
      this.runningCount = Math.max(0, this.runningCount - 1);
    }
  }

  listRuns(): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare(
        `SELECT r.*, s.code as scenario_code, s.name as scenario_name, s.fixture_id
         FROM red_test_runs r JOIN red_scenarios s ON s.id = r.scenario_id
         ORDER BY r.started_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      manifest: JSON.parse(String(r.manifest_json || '{}')),
      invariantObservations: JSON.parse(String(r.invariant_observations_json || '[]')),
    }));
  }

  listFindings(): Array<Record<string, unknown>> {
    return this.db.prepare('SELECT * FROM red_findings ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  }

  listPolicyDecisions(): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT * FROM red_policy_decisions ORDER BY created_at DESC LIMIT 50').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...r, reasons: JSON.parse(String(r.reasons_json || '[]')) }));
  }
}
