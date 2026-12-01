import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import type { GraphService } from './graph.service.js';
import type { SpectraBindingHook } from './spectra-binding.service.js';

export interface DetectionRuleLogic {
  eventType?: string;
  field?: string;
  operator: 'equals' | 'contains' | 'gt' | 'regex';
  value: string | number;
}

export function evaluateRuleCondition(
  event: { eventType: string; payload: Record<string, unknown> },
  logic: DetectionRuleLogic
): boolean {
  if (logic.eventType && event.eventType !== logic.eventType) {
    return false;
  }
  if (!logic.field) return true;
  const rawVal = event.payload[logic.field];
  if (rawVal === undefined || rawVal === null) return false;

  switch (logic.operator) {
    case 'equals':
      return String(rawVal) === String(logic.value);
    case 'contains':
      return String(rawVal).toLowerCase().includes(String(logic.value).toLowerCase());
    case 'gt':
      return Number(rawVal) > Number(logic.value);
    case 'regex':
      return new RegExp(String(logic.value), 'i').test(String(rawVal));
    default:
      return false;
  }
}

export class BlueService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private evidence: EvidenceService,
    private graph: GraphService,
    private spectraBindingHook?: SpectraBindingHook
  ) {}

  setSpectraBindingHook(hook: SpectraBindingHook): void {
    this.spectraBindingHook = hook;
  }

  getDashboard(): Record<string, unknown> {
    const rules = this.db.prepare('SELECT * FROM detection_rules').all() as Array<Record<string, unknown>>;
    const alerts = this.db.prepare('SELECT * FROM security_alerts').all() as Array<Record<string, unknown>>;
    const evals = this.db.prepare('SELECT * FROM detection_evaluations ORDER BY evaluated_at DESC LIMIT 20').all() as Array<Record<string, unknown>>;
    const sources = this.db.prepare('SELECT * FROM telemetry_sources').all() as Array<Record<string, unknown>>;

    const totals = evals.reduce<{ tp: number; fp: number; tn: number; fn: number }>(
      (acc, e) => ({
        tp: acc.tp + Number(e.tp || 0),
        fp: acc.fp + Number(e.fp || 0),
        tn: acc.tn + Number(e.tn || 0),
        fn: acc.fn + Number(e.fn || 0),
      }),
      { tp: 0, fp: 0, tn: 0, fn: 0 }
    );
    const fpr = totals.fp + totals.tn > 0 ? Number((totals.fp / (totals.fp + totals.tn)).toFixed(4)) : null;
    const passRate = totals.tp + totals.fn > 0 ? Number(((totals.tp / (totals.tp + totals.fn)) * 100).toFixed(1)) : null;

    return {
      activeRules: rules.filter((r) => r.status === 'enabled').length,
      totalRules: rules.length,
      telemetrySources: sources.length,
      alertsTotal: alerts.length,
      triageBacklog: alerts.filter((a) => a.triage_state === 'new' || a.triage_state === 'triaging').length,
      detectionTestPassRatePct: passRate,
      falsePositiveRate: fpr,
      metricsNote: 'Metrics derived strictly from labelled synthetic detection evaluations; MTTD/MTTR omitted unless operational timestamps exist.',
      recentEvaluations: evals.slice(0, 8),
    };
  }

  listTelemetrySources(): Array<Record<string, unknown>> {
    return this.db.prepare('SELECT * FROM telemetry_sources ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  }

  ingestSyntheticEvents(
    user: AuthUser,
    input: {
      sourceId: string;
      assetId?: string | null;
      runId?: string | null;
      events: Array<{
        eventType: string;
        severity?: string;
        trialLabel: 'positive' | 'negative' | 'unknown';
        payload: Record<string, unknown>;
        occurredAt?: string;
      }>;
    }
  ): { ingestedCount: number; eventIds: string[] } {
    const now = new Date().toISOString();
    const ids: string[] = [];
    const tx = this.db.transaction(() => {
      for (const ev of input.events) {
        const id = `tev_${crypto.randomUUID()}`;
        ids.push(id);
        this.db
          .prepare(
            `INSERT INTO telemetry_events (id, source_id, asset_id, run_id, trial_label, event_type, severity, payload_json, occurred_at, ingested_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            input.sourceId,
            input.assetId ?? null,
            input.runId ?? null,
            ev.trialLabel,
            ev.eventType,
            ev.severity || 'medium',
            JSON.stringify(ev.payload),
            ev.occurredAt || now,
            now
          );
      }
      this.db.prepare('UPDATE telemetry_sources SET last_ingested_at = ? WHERE id = ?').run(now, input.sourceId);
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'blue.telemetry_ingested',
      entityType: 'telemetry_source',
      entityId: input.sourceId,
      details: { count: ids.length, runId: input.runId ?? null },
    });
    return { ingestedCount: ids.length, eventIds: ids };
  }

  listDetectionRules(): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT * FROM detection_rules ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      logic: JSON.parse(String(r.logic_json || '{}')),
      expectedObservables: JSON.parse(String(r.expected_observables_json || '[]')),
    }));
  }

  createDetectionRule(
    user: AuthUser,
    input: {
      code: string;
      name: string;
      description: string;
      techniqueId: string;
      assetId?: string | null;
      logic: DetectionRuleLogic;
      expectedObservables?: string[];
    }
  ): Record<string, unknown> {
    const id = `dr_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const logicJson = JSON.stringify(input.logic);

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO detection_rules (id, code, name, description, author, current_version, status, executable, technique_id, asset_id, logic_json, expected_observables_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, 'enabled', 1, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.code,
          input.name,
          input.description,
          user.displayName,
          input.techniqueId,
          input.assetId ?? null,
          logicJson,
          JSON.stringify(input.expectedObservables ?? []),
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO detection_rule_versions (id, rule_id, version, logic_json, change_note, created_by, created_at)
           VALUES (?, ?, 1, ?, 'Initial version', ?, ?)`
        )
        .run(`drv_${crypto.randomUUID()}`, id, logicJson, user.id, now);
    });
    tx();

    this.graph.upsertNode({
      entityType: 'DetectionRule',
      entityId: id,
      label: `${input.code} — ${input.name}`,
      domain: 'SPECTRABlue',
      module: 'blue',
      metadata: { techniqueId: input.techniqueId, version: 1 },
      validFrom: now,
    });

    this.audit.log({
      actorUserId: user.id,
      action: 'blue.detection_rule_created',
      entityType: 'detection_rule',
      entityId: id,
      details: { code: input.code, techniqueId: input.techniqueId },
    });

    return this.db.prepare('SELECT * FROM detection_rules WHERE id = ?').get(id) as Record<string, unknown>;
  }

  updateDetectionRuleLogic(
    user: AuthUser,
    ruleId: string,
    logic: DetectionRuleLogic,
    changeNote: string
  ): Record<string, unknown> {
    const existing = this.db.prepare('SELECT * FROM detection_rules WHERE id = ?').get(ruleId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new Error('Detection rule not found');
    const nextVersion = Number(existing.current_version) + 1;
    const now = new Date().toISOString();
    const logicJson = JSON.stringify(logic);

    const tx = this.db.transaction(() => {
      this.db
        .prepare('UPDATE detection_rules SET current_version = ?, logic_json = ?, updated_at = ? WHERE id = ?')
        .run(nextVersion, logicJson, now, ruleId);
      this.db
        .prepare(
          `INSERT INTO detection_rule_versions (id, rule_id, version, logic_json, change_note, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(`drv_${crypto.randomUUID()}`, ruleId, nextVersion, logicJson, changeNote, user.id, now);
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'blue.detection_rule_updated',
      entityType: 'detection_rule',
      entityId: ruleId,
      details: { version: nextVersion, changeNote },
    });

    return this.db.prepare('SELECT * FROM detection_rules WHERE id = ?').get(ruleId) as Record<string, unknown>;
  }

  /**
   * Section 7.4: Local detection evaluation engine against synthetic event streams.
   * Records matches/non-matches, TP/FP/TN/FN, evidence revision, and generates alerts for matches.
   */
  evaluateDetection(
    user: AuthUser,
    input: { ruleId: string; runId?: string | null; sourceId?: string | null; datasetName?: string }
  ): Record<string, unknown> {
    const rule = this.db.prepare('SELECT * FROM detection_rules WHERE id = ?').get(input.ruleId) as
      | Record<string, unknown>
      | undefined;
    if (!rule) throw new Error('Detection rule not found');
    const logic = JSON.parse(String(rule.logic_json)) as DetectionRuleLogic;

    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (input.runId) {
      conditions.push('run_id = ?');
      bindings.push(input.runId);
    }
    if (input.sourceId) {
      conditions.push('source_id = ?');
      bindings.push(input.sourceId);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const events = this.db
      .prepare(`SELECT * FROM telemetry_events ${where} ORDER BY occurred_at ASC`)
      .all(...bindings) as Array<Record<string, unknown>>;

    let matchedCount = 0;
    let tp = 0;
    let fp = 0;
    let tn = 0;
    let fn = 0;
    let inconclusive = 0;
    const matchedEventIds: string[] = [];

    for (const ev of events) {
      const payload = JSON.parse(String(ev.payload_json || '{}')) as Record<string, unknown>;
      const matched = evaluateRuleCondition({ eventType: String(ev.event_type), payload }, logic);
      const label = String(ev.trial_label);
      if (matched) {
        matchedCount += 1;
        matchedEventIds.push(String(ev.id));
        if (label === 'positive') tp += 1;
        else if (label === 'negative') fp += 1;
        else inconclusive += 1;
      } else {
        if (label === 'positive') fn += 1;
        else if (label === 'negative') tn += 1;
        else inconclusive += 1;
      }
    }

    const evalId = `deval_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const evRev = this.evidence.createRevision(
      {
        sourceModule: 'blue',
        sourceEntityType: 'detection_evaluation',
        sourceEntityId: evalId,
        title: `Blue Detection Evaluation: ${rule.code} v${rule.current_version}`,
        summary: `Evaluated ${events.length} events: matched=${matchedCount}, TP=${tp}, FP=${fp}, TN=${tn}, FN=${fn}`,
        content: {
          evaluationId: evalId,
          ruleId: rule.id,
          ruleCode: rule.code,
          ruleVersion: rule.current_version,
          runId: input.runId ?? null,
          totalEvents: events.length,
          matchedCount,
          tp,
          fp,
          tn,
          fn,
          inconclusive,
          matchedEventIds,
        },
        sourceLocator: `/blue/detections/${rule.id}#eval=${evalId}`,
        collector: 'spectrablue-evaluator',
        observedAt: now,
      },
      user.id
    );

    this.db
      .prepare(
        `INSERT INTO detection_evaluations (id, rule_id, rule_version, dataset_name, run_id, total_events, matched_count, tp, fp, tn, fn, inconclusive, evidence_version_id, evaluated_by, evaluated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        evalId,
        rule.id,
        rule.current_version,
        input.datasetName || (input.runId ? `run:${input.runId}` : 'synthetic-stream'),
        input.runId ?? null,
        events.length,
        matchedCount,
        tp,
        fp,
        tn,
        fn,
        inconclusive,
        evRev.versionId,
        user.id,
        now
      );

    this.db.prepare('UPDATE detection_rules SET last_tested_at = ? WHERE id = ?').run(now, rule.id);

    let generatedAlertId: string | null = null;
    if (matchedCount > 0) {
      generatedAlertId = `alt_${crypto.randomUUID()}`;
      const alertCode = `ALT-${Date.now().toString().slice(-6)}`;
      this.db
        .prepare(
          `INSERT INTO security_alerts (id, code, rule_id, evaluation_id, asset_id, severity, title, triage_state, evidence_version_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'high', ?, 'new', ?, ?, ?)`
        )
        .run(
          generatedAlertId,
          alertCode,
          rule.id,
          evalId,
          rule.asset_id ?? null,
          `Detection triggered: ${rule.name} (${matchedCount} match${matchedCount > 1 ? 'es' : ''})`,
          evRev.versionId,
          now,
          now
        );
    }

    this.audit.log({
      actorUserId: user.id,
      action: 'blue.detection_evaluated',
      entityType: 'detection_evaluation',
      entityId: evalId,
      details: { ruleCode: rule.code, matchedCount, tp, fp, tn, fn, generatedAlertId },
    });

    if (this.spectraBindingHook && (fn > 0 || matchedCount > 0)) {
      try {
        this.spectraBindingHook({
          spectraModule: 'blue',
          spectraEntityType: 'detection_rule',
          spectraEntityId: String(rule.id),
          eventKind: fn > 0 ? 'gap' : 'alert_escalated',
          severity: fn > 0 ? 'high' : 'medium',
          summary:
            fn > 0
              ? `SPECTRABlue detection rule ${String(rule.code)} missed ${fn} expected event(s) (baseline failure)`
              : `SPECTRABlue detection rule ${String(rule.code)} triggered ${matchedCount} alert match(es)`,
          details: { evaluationId: evalId, ruleCode: rule.code, matchedCount, tp, fp, tn, fn, generatedAlertId },
          actorUserId: user.id,
        });
      } catch {
        // Non-fatal: never break Blue detection evaluation
      }
    }

    return {
      evaluationId: evalId,
      ruleId: rule.id,
      ruleVersion: Number(rule.current_version),
      totalEvents: events.length,
      matchedCount,
      tp,
      fp,
      tn,
      fn,
      inconclusive,
      evidenceVersionId: evRev.versionId,
      generatedAlertId,
    };
  }

  listAlerts(): Array<Record<string, unknown>> {
    return this.db
      .prepare(
        `SELECT a.*, r.code as rule_code, r.name as rule_name
         FROM security_alerts a
         LEFT JOIN detection_rules r ON r.id = a.rule_id
         ORDER BY a.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
  }

  triageAlert(
    user: AuthUser,
    alertId: string,
    input: { triageState: string; falsePositive?: boolean; analystNotes?: string }
  ): Record<string, unknown> {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE security_alerts SET triage_state = ?, false_positive = ?, analyst_notes = ?, updated_at = ? WHERE id = ?')
      .run(input.triageState, input.falsePositive ? 1 : 0, input.analystNotes ?? '', now, alertId);
    this.audit.log({
      actorUserId: user.id,
      action: 'blue.alert_triaged',
      entityType: 'security_alert',
      entityId: alertId,
      details: input,
    });
    return this.db.prepare('SELECT * FROM security_alerts WHERE id = ?').get(alertId) as Record<string, unknown>;
  }

  /**
   * Section 6.3 & 7.5: Explicit workflow to promote a SPECTRABlue alert into a canonical GRC Incident.
   * Idempotent per alert (prevents duplicate official incidents).
   */
  promoteAlertToIncident(user: AuthUser, alertId: string): Record<string, unknown> {
    const alert = this.db.prepare('SELECT * FROM security_alerts WHERE id = ?').get(alertId) as
      | Record<string, unknown>
      | undefined;
    if (!alert) throw new Error('Alert not found');
    if (alert.promoted_incident_id) {
      return this.db
        .prepare('SELECT * FROM incidents WHERE id = ?')
        .get(String(alert.promoted_incident_id)) as Record<string, unknown>;
    }

    const incId = `inc_${crypto.randomUUID()}`;
    const incCode = `INC-${Date.now().toString().slice(-5)}`;
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO incidents (id, code, title, severity, status, asset_id, assignee, promoted_from_alert_id, timeline_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'triaging', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          incId,
          incCode,
          String(alert.title),
          String(alert.severity),
          alert.asset_id ?? null,
          user.displayName,
          alertId,
          JSON.stringify([{ at: now, actor: user.displayName, note: `Promoted from SPECTRABlue alert ${alert.code}` }]),
          now,
          now
        );
      this.db
        .prepare("UPDATE security_alerts SET triage_state = 'escalated', promoted_incident_id = ?, updated_at = ? WHERE id = ?")
        .run(incId, now, alertId);
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'blue.alert_promoted_to_incident',
      entityType: 'incident',
      entityId: incId,
      details: { alertId, incCode },
    });

    if (this.spectraBindingHook) {
      try {
        this.spectraBindingHook({
          spectraModule: 'blue',
          spectraEntityType: alert.rule_id ? 'detection_rule' : 'security_alert',
          spectraEntityId: String(alert.rule_id || alertId),
          eventKind: 'alert_escalated',
          severity: 'critical',
          summary: `SPECTRABlue alert ${String(alert.code)} promoted to incident ${incCode}: ${String(alert.title)}`,
          details: { alertId, incId, incCode },
          actorUserId: user.id,
        });
      } catch {
        // Non-fatal: never break alert promotion
      }
    }

    return this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(incId) as Record<string, unknown>;
  }

  listThreatHunts(): Array<Record<string, unknown>> {
    return this.db.prepare('SELECT * FROM threat_hunts ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
  }
}
