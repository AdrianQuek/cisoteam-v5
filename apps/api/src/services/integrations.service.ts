import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { SpectraBindingService } from './spectra-binding.service.js';

export const SUPPORTED_INTEGRATION_PROVIDERS = [
  'aws_security_hub',
  'aws_config',
  'azure_defender',
  'gcp_scc',
  'okta',
  'github',
  'jira',
] as const;

export type IntegrationProvider = (typeof SUPPORTED_INTEGRATION_PROVIDERS)[number];

export interface NormalizedIntegrationEvent {
  eventType: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  normalizedScfId: string;
  normalizedAoId: string;
  summary: string;
  isFailure: boolean;
  externalId: string;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function asRecord(val: unknown, fallback: Record<string, unknown> = {}): Record<string, unknown> {
  return isPlainObject(val) ? val : fallback;
}

function normalizeSeverity(raw: unknown): 'low' | 'medium' | 'high' | 'critical' {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'critical' || s === 'crit' || s === 'highest' || s === 'p0' || s === 'p1') return 'critical';
  if (s === 'high' || s === 'error' || s === 'warn' || s === 'warning' || s === 'p2') return 'high';
  if (s === 'low' || s === 'info' || s === 'informational' || s === 'lowest' || s === 'p4') return 'low';
  return 'medium';
}

function extractExplicitScfId(text: string): string | null {
  const m = text.match(/\b([A-Z]{3}-\d{2}(?:\.\d+)?)\b/);
  return m ? m[1]! : null;
}

function mapKeywordsToScfId(text: string, fallback: string): string {
  const explicit = extractExplicitScfId(text);
  if (explicit) return explicit;
  const lower = text.toLowerCase();
  if (/(iam|mfa|sso|privilege|credential|password|okta|auth|identity|root|access)/.test(lower)) return 'IAC-01';
  if (/(kms|encrypt|tls|ssl|cert|secret|key\b|crypto)/.test(lower)) return 'CRY-01';
  if (/(s3|bucket|storage|dlp|pii|data|classification|blob)/.test(lower)) return 'DCH-01';
  if (/(cloudtrail|log|siem|audit|monitor|alert|telemetry|detect)/.test(lower)) return 'MON-01';
  if (/(cve|vuln|dependabot|patch|outdated|package|scanner)/.test(lower)) return 'VPM-01';
  if (/(firewall|security group|vpc|port|ingress|egress|network|nsg)/.test(lower)) return 'NET-01';
  if (/(config|drift|baseline|hardening|cis|benchmark|ruleset|branch)/.test(lower)) return 'CFG-01';
  if (/(incident|breach|ransomware|malware|compromise|edr|defender)/.test(lower)) return 'IRO-01';
  if (/(change|pr|pull request|deploy|pipeline|jira|ticket)/.test(lower)) return 'CHG-01';
  if (/(cloud|aws|azure|gcp|kubernetes|container)/.test(lower)) return 'CLD-01';
  return fallback;
}

export class IntegrationsService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private spectraBinding?: SpectraBindingService,
  ) {}

  private resolveValidScfAndAo(candidateScfId: string, candidateAoId?: string): { scfId: string; aoId: string } {
    const exists = this.db
      .prepare('SELECT scf_id FROM scf_controls_v5 WHERE scf_id = ?')
      .get(candidateScfId) as { scf_id: string } | undefined;

    let scfId = exists?.scf_id;
    if (!scfId) {
      const domainPrefix = candidateScfId.split('-')[0] || 'MON';
      const byDomain = this.db
        .prepare('SELECT scf_id FROM scf_controls_v5 WHERE domain_id = ? ORDER BY scf_id ASC LIMIT 1')
        .get(domainPrefix) as { scf_id: string } | undefined;
      scfId = byDomain?.scf_id;
    }
    if (!scfId) {
      const anyCtrl = this.db
        .prepare('SELECT scf_id FROM scf_controls_v5 ORDER BY scf_id ASC LIMIT 1')
        .get() as { scf_id: string } | undefined;
      scfId = anyCtrl?.scf_id ?? candidateScfId;
    }

    let aoId = '';
    if (candidateAoId) {
      const aoRow = this.db
        .prepare('SELECT ao_id FROM scf_assessment_objectives WHERE ao_id = ?')
        .get(candidateAoId) as { ao_id: string } | undefined;
      if (aoRow) aoId = aoRow.ao_id;
    }
    if (!aoId && scfId) {
      const firstAo = this.db
        .prepare('SELECT ao_id FROM scf_assessment_objectives WHERE scf_id = ? ORDER BY ao_id ASC LIMIT 1')
        .get(scfId) as { ao_id: string } | undefined;
      if (firstAo) aoId = firstAo.ao_id;
    }

    return { scfId, aoId };
  }

  /**
   * Provider-specific webhook / REST payload normalizers for all 6 cloud & external providers.
   */
  normalizePayload(provider: IntegrationProvider, raw: Record<string, unknown>): NormalizedIntegrationEvent {
    if (!isPlainObject(raw)) {
      throw new Error('Invalid webhook payload: expected a JSON object');
    }

    const explicitScf = typeof raw.scfId === 'string' && raw.scfId.trim() ? raw.scfId.trim() : undefined;
    const explicitAo = typeof raw.aoId === 'string' && raw.aoId.trim() ? raw.aoId.trim() : undefined;

    let eventType = `${provider}.finding`;
    let severity: 'low' | 'medium' | 'high' | 'critical' = 'medium';
    let candidateScf = explicitScf || 'MON-01';
    let summary = '';
    let isFailure = true;
    let externalId = `ext_${crypto.randomBytes(6).toString('hex')}`;

    switch (provider) {
      case 'aws_security_hub': {
        if (raw.detail !== undefined && !isPlainObject(raw.detail)) {
          throw new Error('Invalid AWS Security Hub webhook payload: detail must be a JSON object');
        }
        const detail = isPlainObject(raw.detail) ? raw.detail : raw;
        const rawFindings = detail.findings ?? detail.Findings ?? raw.Findings;
        if (rawFindings !== undefined) {
          if (!Array.isArray(rawFindings)) {
            throw new Error('Invalid AWS Security Hub webhook payload: Findings must be an array');
          }
          if (rawFindings.some((item) => !isPlainObject(item))) {
            throw new Error('Invalid AWS Security Hub webhook payload: Findings entries must be JSON objects');
          }
        }
        const f = Array.isArray(rawFindings) && rawFindings.length > 0
          ? (rawFindings[0] as Record<string, unknown>)
          : detail;
        const sevObj = asRecord(f.Severity);
        const compObj = asRecord(f.Compliance);
        const complianceStatus = String(compObj.Status || f.complianceStatus || 'FAILED').toUpperCase();
        severity = normalizeSeverity(sevObj.Label ?? f.severity ?? 'HIGH');
        const title = String(f.Title ?? f.title ?? 'AWS Security Hub Finding');
        const desc = String(f.Description ?? f.description ?? '');
        const controlId = String(compObj.SecurityControlId ?? f.GeneratorId ?? '');
        eventType = `aws_security_hub.${complianceStatus.toLowerCase()}`;
        summary = `${title}${controlId ? ` [${controlId}]` : ''}${desc ? ` — ${desc.slice(0, 140)}` : ''}`;
        candidateScf = explicitScf || mapKeywordsToScfId(`${title} ${controlId} ${desc}`, 'CLD-01');
        isFailure = complianceStatus !== 'PASSED' && complianceStatus !== 'NOT_AVAILABLE';
        externalId = String(f.Id ?? f.id ?? externalId);
        break;
      }

      case 'aws_config': {
        if (raw.detail !== undefined && !isPlainObject(raw.detail)) {
          throw new Error('Invalid AWS Config webhook payload: detail must be a JSON object');
        }
        const detail = isPlainObject(raw.detail) ? raw.detail : raw;
        if (detail.newEvaluationResult !== undefined && !isPlainObject(detail.newEvaluationResult)) {
          throw new Error('Invalid AWS Config webhook payload: newEvaluationResult must be a JSON object');
        }
        const evalResult = isPlainObject(detail.newEvaluationResult) ? detail.newEvaluationResult : detail;
        const ruleName = String(detail.configRuleName ?? raw.configRuleName ?? 'aws-config-rule');
        const complianceType = String(evalResult.complianceType ?? detail.complianceType ?? 'NON_COMPLIANT').toUpperCase();
        const resourceType = String(detail.resourceType ?? evalResult.resourceType ?? 'AWS::Resource');
        eventType = `aws_config.${complianceType.toLowerCase()}`;
        severity = complianceType === 'NON_COMPLIANT' ? normalizeSeverity(raw.severity ?? 'high') : 'low';
        summary = `AWS Config rule ${ruleName} evaluated ${resourceType} as ${complianceType}`;
        candidateScf = explicitScf || mapKeywordsToScfId(`${ruleName} ${resourceType}`, 'CFG-01');
        isFailure = complianceType === 'NON_COMPLIANT';
        externalId = String(detail.resourceId ?? ruleName);
        break;
      }

      case 'azure_defender': {
        if (raw.properties !== undefined && !isPlainObject(raw.properties)) {
          throw new Error('Invalid Azure Defender webhook payload: properties must be a JSON object');
        }
        const props = isPlainObject(raw.properties) ? raw.properties : raw;
        const statusObj = asRecord(props.status);
        const statusCode = String(statusObj.code ?? props.status ?? 'Unhealthy');
        const displayName = String(props.alertDisplayName ?? props.displayName ?? raw.name ?? 'Azure Defender Alert');
        const desc = String(props.description ?? '');
        const tactics = Array.isArray(props.tactics)
          ? props.tactics.filter((t) => t !== null && t !== undefined).map(String).join(' ')
          : String(props.tactics ?? '');
        severity = normalizeSeverity(props.severity ?? raw.severity ?? 'high');
        eventType = `azure_defender.${statusCode.toLowerCase()}`;
        summary = `${displayName} (${statusCode})${desc ? ` — ${desc.slice(0, 140)}` : ''}`;
        candidateScf = explicitScf || mapKeywordsToScfId(`${displayName} ${tactics} ${desc}`, 'CLD-01');
        isFailure = !/^(healthy|resolved|dismissed)$/i.test(statusCode);
        externalId = String(raw.id ?? props.systemAlertId ?? externalId);
        break;
      }

      case 'gcp_scc': {
        if (raw.finding !== undefined && !isPlainObject(raw.finding)) {
          throw new Error('Invalid GCP SCC webhook payload: finding must be a JSON object');
        }
        if (raw.resource !== undefined && !isPlainObject(raw.resource)) {
          throw new Error('Invalid GCP SCC webhook payload: resource must be a JSON object');
        }
        const finding = isPlainObject(raw.finding) ? raw.finding : raw;
        const resource = asRecord(raw.resource);
        const category = String(finding.category ?? raw.category ?? 'GCP_SCC_FINDING');
        const state = String(finding.state ?? 'ACTIVE').toUpperCase();
        const resourceName = String(resource.name ?? finding.resourceName ?? 'gcp-resource');
        severity = normalizeSeverity(finding.severity ?? raw.severity ?? 'high');
        eventType = `gcp_scc.${category.toLowerCase()}`;
        summary = `GCP SCC ${category} on ${resourceName} (${state})`;
        candidateScf = explicitScf || mapKeywordsToScfId(`${category} ${String(finding.description ?? '')} ${resourceName}`, 'CLD-01');
        isFailure = state !== 'INACTIVE';
        externalId = String(finding.name ?? externalId);
        break;
      }

      case 'okta': {
        if (raw.events !== undefined) {
          if (!Array.isArray(raw.events)) {
            throw new Error('Invalid Okta webhook payload: events must be an array');
          }
          if (raw.events.some((item) => !isPlainObject(item))) {
            throw new Error('Invalid Okta webhook payload: events entries must be JSON objects');
          }
        }
        const oktaEvent = Array.isArray(raw.events) && raw.events.length > 0
          ? (raw.events[0] as Record<string, unknown>)
          : raw;
        const evType = String(oktaEvent.eventType ?? 'user.session.anomaly');
        const outcome = asRecord(oktaEvent.outcome);
        const outcomeResult = String(outcome.result ?? 'FAILURE').toUpperCase();
        const displayMessage = String(oktaEvent.displayMessage ?? evType);
        severity = normalizeSeverity(oktaEvent.severity ?? (outcomeResult === 'FAILURE' ? 'high' : 'low'));
        eventType = `okta.${evType}`;
        summary = `Okta ${displayMessage} (${outcomeResult})`;
        candidateScf = explicitScf || mapKeywordsToScfId(`${evType} ${displayMessage}`, 'IAC-01');
        isFailure = outcomeResult === 'FAILURE' || outcomeResult === 'DENY' || /policy\.bypass|mfa\.factor\.deactivate|privilege/i.test(evType);
        externalId = String(oktaEvent.uuid ?? externalId);
        break;
      }

      case 'github': {
        if (raw.alert !== undefined && !isPlainObject(raw.alert)) {
          throw new Error('Invalid GitHub webhook payload: alert must be a JSON object');
        }
        if (raw.repository !== undefined && !isPlainObject(raw.repository)) {
          throw new Error('Invalid GitHub webhook payload: repository must be a JSON object');
        }
        const alert = isPlainObject(raw.alert) ? raw.alert : raw;
        const advisory = asRecord(alert.security_advisory);
        const rule = asRecord(alert.rule);
        const repo = asRecord(raw.repository);
        const action = String(raw.action ?? 'created');
        const repoName = String(repo.full_name ?? raw.repo ?? 'org/repo');
        const alertSummary = String(advisory.summary ?? rule.description ?? raw.ruleset_name ?? 'GitHub Security Event');
        severity = normalizeSeverity(advisory.severity ?? rule.security_severity_level ?? raw.severity ?? 'high');
        eventType = `github.${action}`;
        summary = `GitHub [${repoName}] ${alertSummary} (${action})`;
        candidateScf = explicitScf || mapKeywordsToScfId(`${alertSummary} ${action}`, 'VPM-01');
        isFailure = !/^(fixed|dismissed|resolved|closed)$/i.test(action);
        externalId = String(alert.number ?? raw.delivery_id ?? externalId);
        break;
      }

      case 'jira': {
        if (raw.issue !== undefined && !isPlainObject(raw.issue)) {
          throw new Error('Invalid Jira webhook payload: issue must be a JSON object');
        }
        const issue = isPlainObject(raw.issue) ? raw.issue : raw;
        if (issue.fields !== undefined && !isPlainObject(issue.fields)) {
          throw new Error('Invalid Jira webhook payload: issue.fields must be a JSON object');
        }
        const fields = isPlainObject(issue.fields) ? issue.fields : issue;
        const priority = asRecord(fields.priority);
        const statusObj = asRecord(fields.status);
        const key = String(issue.key ?? raw.issueKey ?? 'SEC-1');
        const issueSummary = String(fields.summary ?? raw.summary ?? 'Jira Security Issue');
        const statusName = String(statusObj.name ?? 'Open');
        const labels = Array.isArray(fields.labels)
          ? fields.labels.filter((l) => l !== null && l !== undefined).map(String).join(' ')
          : '';
        severity = normalizeSeverity(priority.name ?? raw.severity ?? 'medium');
        eventType = String(raw.webhookEvent ?? 'jira.issue_updated');
        summary = `Jira ${key}: ${issueSummary} [${statusName}]`;
        candidateScf = explicitScf || mapKeywordsToScfId(`${issueSummary} ${labels}`, 'CHG-01');
        isFailure = !/^(done|closed|resolved)$/i.test(statusName);
        externalId = key;
        break;
      }
    }

    const resolved = this.resolveValidScfAndAo(candidateScf, explicitAo);
    return {
      eventType,
      severity,
      normalizedScfId: resolved.scfId,
      normalizedAoId: resolved.aoId,
      summary,
      isFailure,
      externalId,
    };
  }

  listIntegrations(workspaceId: string): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare(
        `SELECT i.*,
                (SELECT COUNT(*) FROM integration_events e WHERE e.integration_id = i.id) AS event_count
         FROM integrations i
         WHERE i.workspace_id = ?
         ORDER BY i.created_at DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      provider: r.provider,
      name: r.name,
      status: r.status,
      config: JSON.parse(String(r.config_json || '{}')),
      lastSyncAt: r.last_sync_at ?? null,
      eventCount: Number(r.event_count ?? 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  getIntegration(workspaceId: string, id: string): Record<string, unknown> {
    const found = this.listIntegrations(workspaceId).find((i) => i.id === id);
    if (!found) throw new Error(`Integration ${id} not found in workspace`);
    return found;
  }

  createIntegration(
    workspaceId: string,
    input: {
      provider: IntegrationProvider;
      name: string;
      status?: 'configured' | 'active' | 'paused' | 'error';
      config?: Record<string, unknown>;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    if (!SUPPORTED_INTEGRATION_PROVIDERS.includes(input.provider)) {
      throw new Error(`Unsupported integration provider: ${input.provider}`);
    }
    const id = `int_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO integrations (
          id, workspace_id, provider, name, status, config_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        input.provider,
        input.name.trim(),
        input.status ?? 'active',
        JSON.stringify(input.config ?? {}),
        now,
        now,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'integrations.created',
      entityType: 'integration',
      entityId: id,
      details: { workspaceId, provider: input.provider, name: input.name },
    });

    return this.getIntegration(workspaceId, id);
  }

  updateIntegration(
    workspaceId: string,
    id: string,
    input: {
      name?: string;
      status?: 'configured' | 'active' | 'paused' | 'error';
      config?: Record<string, unknown>;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const existing = this.getIntegration(workspaceId, id);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE integrations
         SET name = ?, status = ?, config_json = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
      )
      .run(
        input.name !== undefined ? input.name.trim() : String(existing.name),
        input.status ?? String(existing.status),
        input.config !== undefined ? JSON.stringify(input.config) : JSON.stringify(existing.config),
        now,
        id,
        workspaceId,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'integrations.updated',
      entityType: 'integration',
      entityId: id,
      details: { workspaceId, status: input.status },
    });

    return this.getIntegration(workspaceId, id);
  }

  deleteIntegration(workspaceId: string, id: string, user: AuthUser): { deleted: boolean } {
    const res = this.db
      .prepare('DELETE FROM integrations WHERE id = ? AND workspace_id = ?')
      .run(id, workspaceId);
    if (res.changes > 0) {
      this.audit.log({
        actorUserId: user.id,
        action: 'integrations.deleted',
        entityType: 'integration',
        entityId: id,
        details: { workspaceId },
      });
    }
    return { deleted: res.changes > 0 };
  }

  ingestWebhook(
    workspaceId: string,
    integrationId: string,
    payload: Record<string, unknown>,
    user?: AuthUser,
    options?: { triggerSpectraOnHighFailure?: boolean },
  ): Record<string, unknown> {
    const integration = this.getIntegration(workspaceId, integrationId);
    const provider = integration.provider as IntegrationProvider;
    const normalized = this.normalizePayload(provider, payload);
    const eventId = `iev_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO integration_events (
          id, integration_id, workspace_id, provider, event_type, severity,
          normalized_scf_id, normalized_ao_id, status, payload_json, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'normalized', ?, ?)`,
      )
      .run(
        eventId,
        integrationId,
        workspaceId,
        provider,
        normalized.eventType,
        normalized.severity,
        normalized.normalizedScfId,
        normalized.normalizedAoId,
        JSON.stringify({ summary: normalized.summary, externalId: normalized.externalId, raw: payload }),
        now,
      );

    this.db
      .prepare("UPDATE integrations SET last_sync_at = ?, status = 'active', updated_at = ? WHERE id = ? AND workspace_id = ?")
      .run(now, now, integrationId, workspaceId);

    let spectraResult: Record<string, unknown> | null = null;
    const shouldTrigger = options?.triggerSpectraOnHighFailure !== false;
    if (
      shouldTrigger &&
      this.spectraBinding &&
      normalized.isFailure &&
      (normalized.severity === 'critical' || normalized.severity === 'high')
    ) {
      spectraResult = this.spectraBinding.handleSpectraGapEvent({
        workspaceId,
        spectraModule: 'blue',
        spectraEntityType: `integration:${provider}`,
        spectraEntityId: integrationId,
        eventKind: normalized.severity === 'critical' ? 'degraded' : 'gap',
        severity: normalized.severity,
        scfId: normalized.normalizedScfId,
        aoId: normalized.normalizedAoId || undefined,
        summary: normalized.summary,
        details: { provider, eventId, externalId: normalized.externalId },
        actorUserId: user?.id ?? null,
      });
    }

    this.audit.log({
      actorUserId: user?.id ?? null,
      action: 'integrations.event_ingested',
      entityType: 'integration_event',
      entityId: eventId,
      details: {
        workspaceId,
        integrationId,
        provider,
        severity: normalized.severity,
        normalizedScfId: normalized.normalizedScfId,
        normalizedAoId: normalized.normalizedAoId,
      },
    });

    return {
      id: eventId,
      integrationId,
      workspaceId,
      provider,
      eventType: normalized.eventType,
      severity: normalized.severity,
      normalizedScfId: normalized.normalizedScfId,
      normalizedAoId: normalized.normalizedAoId,
      summary: normalized.summary,
      isFailure: normalized.isFailure,
      status: 'normalized',
      receivedAt: now,
      spectraClosedLoop: spectraResult,
    };
  }

  simulateFeed(
    workspaceId: string,
    integrationId: string,
    count = 3,
    user?: AuthUser,
  ): Record<string, unknown> {
    const integration = this.getIntegration(workspaceId, integrationId);
    const provider = integration.provider as IntegrationProvider;
    const clampedCount = Math.min(10, Math.max(1, Math.floor(count)));

    const templates: Record<IntegrationProvider, Array<Record<string, unknown>>> = {
      aws_security_hub: [
        {
          Findings: [
            {
              Id: `arn:aws:securityhub:us-east-1:123456789012:finding/${crypto.randomBytes(4).toString('hex')}`,
              Title: 'IAM root user hardware MFA should be enabled',
              Description: 'Root account lacks hardware MFA token enforcement.',
              Severity: { Label: 'CRITICAL' },
              Compliance: { Status: 'FAILED', SecurityControlId: 'IAM.6' },
            },
          ],
        },
        {
          Findings: [
            {
              Id: `arn:aws:securityhub:us-east-1:123456789012:finding/${crypto.randomBytes(4).toString('hex')}`,
              Title: 'S3 bucket public read access prohibited',
              Description: 'S3 bucket policy allows unauthenticated read access.',
              Severity: { Label: 'HIGH' },
              Compliance: { Status: 'FAILED', SecurityControlId: 'S3.2' },
            },
          ],
        },
        {
          Findings: [
            {
              Id: `arn:aws:securityhub:us-east-1:123456789012:finding/${crypto.randomBytes(4).toString('hex')}`,
              Title: 'CloudTrail multi-region logging enabled',
              Description: 'Multi-region CloudTrail verified active.',
              Severity: { Label: 'INFORMATIONAL' },
              Compliance: { Status: 'PASSED', SecurityControlId: 'CloudTrail.1' },
            },
          ],
        },
      ],
      aws_config: [
        {
          configRuleName: 'encrypted-volumes-kms',
          resourceType: 'AWS::EC2::Volume',
          resourceId: `vol-${crypto.randomBytes(4).toString('hex')}`,
          newEvaluationResult: { complianceType: 'NON_COMPLIANT' },
          severity: 'high',
        },
        {
          configRuleName: 'cloudtrail-log-file-validation-enabled',
          resourceType: 'AWS::CloudTrail::Trail',
          resourceId: 'trail-prod-audit',
          newEvaluationResult: { complianceType: 'COMPLIANT' },
          severity: 'low',
        },
      ],
      azure_defender: [
        {
          id: `azdef_${crypto.randomBytes(4).toString('hex')}`,
          properties: {
            alertDisplayName: 'Unrestricted NSG inbound SSH port 22 detected',
            description: 'Virtual machine network security group exposes port 22 to 0.0.0.0/0.',
            severity: 'High',
            status: { code: 'Unhealthy' },
            tactics: ['InitialAccess'],
          },
        },
        {
          id: `azdef_${crypto.randomBytes(4).toString('hex')}`,
          properties: {
            alertDisplayName: 'Key Vault soft-delete and purge protection enabled',
            description: 'Cryptographic key vault baseline healthy.',
            severity: 'Low',
            status: { code: 'Healthy' },
          },
        },
      ],
      gcp_scc: [
        {
          finding: {
            name: `organizations/1001/sources/2002/findings/${crypto.randomBytes(4).toString('hex')}`,
            category: 'PUBLIC_BUCKET_ACL',
            severity: 'HIGH',
            state: 'ACTIVE',
            description: 'Cloud Storage bucket grants allUsers read permission.',
          },
          resource: { name: '//storage.googleapis.com/prod-analytics-export' },
        },
        {
          finding: {
            name: `organizations/1001/sources/2002/findings/${crypto.randomBytes(4).toString('hex')}`,
            category: 'MFA_NOT_ENFORCED',
            severity: 'CRITICAL',
            state: 'ACTIVE',
            description: 'Super admin IAM account without MFA.',
          },
          resource: { name: '//iam.googleapis.com/projects/prod/serviceAccounts/admin' },
        },
      ],
      okta: [
        {
          uuid: crypto.randomUUID(),
          eventType: 'user.mfa.factor.deactivate',
          displayMessage: 'Admin deactivated MFA factor for privileged identity',
          severity: 'WARN',
          outcome: { result: 'SUCCESS' },
        },
        {
          uuid: crypto.randomUUID(),
          eventType: 'user.authentication.sso',
          displayMessage: 'Repeated failed SSO authentication attempts from anomalous ASN',
          severity: 'HIGH',
          outcome: { result: 'FAILURE' },
        },
      ],
      github: [
        {
          action: 'created',
          repository: { full_name: 'spectra-sec/core-api' },
          alert: {
            number: 412,
            security_advisory: {
              summary: 'Critical dependency vulnerability CVE-2026-1042 in transitive TLS parser',
              severity: 'critical',
            },
          },
        },
        {
          action: 'edited',
          repository: { full_name: 'spectra-sec/core-api' },
          ruleset_name: 'main-branch-protection-ruleset',
          severity: 'medium',
        },
      ],
      jira: [
        {
          webhookEvent: 'jira:issue_created',
          issue: {
            key: `SEC-${Math.floor(100 + Math.random() * 900)}`,
            fields: {
              summary: 'Emergency change management exception for production firewall rule',
              priority: { name: 'High' },
              status: { name: 'In Progress' },
              labels: ['security', 'change-control', 'CHG-01'],
            },
          },
        },
        {
          webhookEvent: 'jira:issue_updated',
          issue: {
            key: `SEC-${Math.floor(100 + Math.random() * 900)}`,
            fields: {
              summary: 'Vulnerability patch rollout verified across production nodes',
              priority: { name: 'Medium' },
              status: { name: 'Done' },
              labels: ['vulnerability', 'VPM-01'],
            },
          },
        },
      ],
    };

    const pool = templates[provider];
    const events: Array<Record<string, unknown>> = [];
    for (let i = 0; i < clampedCount; i += 1) {
      const sample = pool[i % pool.length]!;
      events.push(this.ingestWebhook(workspaceId, integrationId, sample, user));
    }

    return {
      workspaceId,
      integrationId,
      provider,
      simulatedCount: events.length,
      events,
    };
  }

  listEvents(
    workspaceId: string,
    filters: { integrationId?: string; provider?: string; severity?: string; scfId?: string; limit?: number } = {},
  ): Record<string, unknown> {
    const conditions: string[] = ['workspace_id = ?'];
    const bindings: unknown[] = [workspaceId];

    if (filters.integrationId) {
      conditions.push('integration_id = ?');
      bindings.push(filters.integrationId);
    }
    if (filters.provider) {
      conditions.push('provider = ?');
      bindings.push(filters.provider);
    }
    if (filters.severity) {
      conditions.push('severity = ?');
      bindings.push(filters.severity);
    }
    if (filters.scfId) {
      conditions.push('normalized_scf_id = ?');
      bindings.push(filters.scfId);
    }

    const limit = Math.min(200, Math.max(1, filters.limit ?? 50));
    const rows = this.db
      .prepare(
        `SELECT * FROM integration_events
         WHERE ${conditions.join(' AND ')}
         ORDER BY received_at DESC
         LIMIT ?`,
      )
      .all(...bindings, limit) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      total: rows.length,
      items: rows.map((r) => ({
        id: r.id,
        integrationId: r.integration_id,
        workspaceId: r.workspace_id,
        provider: r.provider,
        eventType: r.event_type,
        severity: r.severity,
        normalizedScfId: r.normalized_scf_id,
        normalizedAoId: r.normalized_ao_id,
        status: r.status,
        payload: JSON.parse(String(r.payload_json || '{}')),
        receivedAt: r.received_at,
      })),
    };
  }
}
