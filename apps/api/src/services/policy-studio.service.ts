import crypto from 'node:crypto';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import JSZip from 'jszip';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { ScrmsService } from './scrms.service.js';

interface CleanRoomBundleSeed {
  code: string;
  name: string;
  description: string;
  version: string;
  licenseNotice: string;
  templates: Array<{
    templateCode: string;
    title: string;
    docType: 'policy' | 'standard' | 'procedure' | 'guideline';
    scfDomain: string;
    mappedScfIds: string[];
    contentMarkdown: string;
  }>;
}

const CLEAN_ROOM_LICENSE =
  'Clean-room original CISOTeam v5.0 open template — authored independently for customizable organizational use (CC0 / MIT compatible; no proprietary third-party text).';

const CLEAN_ROOM_BUNDLES: CleanRoomBundleSeed[] = [
  {
    code: 'DSP',
    name: 'Digital Security Program (DSP)',
    description:
      'Modular clean-room Digital Security Program covering Cybersecurity Policies, Standards, Control Objectives, and Guidelines mapped to SCF 2026.3 domains.',
    version: '5.0.0',
    licenseNotice: CLEAN_ROOM_LICENSE,
    templates: [
      {
        templateCode: 'DSP-GOV-01',
        title: 'Cybersecurity & Data Protection Governance Policy',
        docType: 'policy',
        scfDomain: 'GOV',
        mappedScfIds: ['GOV-01', 'GOV-02', 'GOV-03'],
        contentMarkdown: `# Cybersecurity & Data Protection Governance Policy

## 1. Purpose
This policy establishes the enterprise cybersecurity and privacy governance program for **{{org_name}}** aligned with the Secure Controls Framework (SCF 2026.3).

## 2. Policy Statements
- **{{org_name}}** maintains a formally chartered cybersecurity governance committee chaired by the Chief Information Security Officer (CISO).
- Security policies, standards, and control objectives are reviewed on a **{{sdp.review_cadence}}** schedule.
- All exceptions and discretionary risk acceptances require documented compensating controls or CISO sign-off.

## 3. Control Objectives
- Maintain clear accountability across People, Process, Technology, Data, and Facility (PPTDF) dimensions.
- Preserve immutable, tamper-evident audit trails and bitemporal evidence provenance for all assurance claims.`,
      },
      {
        templateCode: 'DSP-IAC-01',
        title: 'Identification, Authentication & Access Control Standard',
        docType: 'standard',
        scfDomain: 'IAC',
        mappedScfIds: ['IAC-01', 'IAC-02', 'IAC-06', 'IAC-15'],
        contentMarkdown: `# Identification, Authentication & Access Control Standard

## 1. Scope
Applies to all workforce identities, privileged administrators, service accounts, and third-party subcontractors accessing **{{org_name}}** information systems.

## 2. Mandatory Technical Requirements
- Minimum password/passphrase length: **{{sdp.password_length}}**.
- Multi-Factor Authentication (MFA): **{{sdp.mfa_policy}}**.
- Role-Based Access Control (RBAC) enforces least privilege and strict Segregation of Duties (SoD).
- Privileged access reviews are executed on a **{{sdp.review_cadence}}** cycle.`,
      },
      {
        templateCode: 'DSP-MON-01',
        title: 'Continuous Monitoring & Security Telemetry Standard',
        docType: 'standard',
        scfDomain: 'MON',
        mappedScfIds: ['MON-01', 'MON-02', 'MON-03'],
        contentMarkdown: `# Continuous Monitoring & Security Telemetry Standard

## 1. Objective
Ensure **{{org_name}}** continuously collects, correlates, and retains security telemetry across cloud, endpoint, identity, and AI workloads.

## 2. Retention & Alerting Parameters
- Security log retention requirement: **{{sdp.log_retention_days}}**.
- Incident triage and response SLA: **{{sdp.incident_sla_hours}}**.
- Detection engineering rules are validated through closed-loop Purple Team exercises.`,
      },
      {
        templateCode: 'DSP-DCH-01',
        title: 'Data Classification & Handling Guideline',
        docType: 'guideline',
        scfDomain: 'DCH',
        mappedScfIds: ['DCH-01', 'DCH-02', 'CRY-01'],
        contentMarkdown: `# Data Classification & Handling Guideline

## 1. Classification Tiers
**{{org_name}}** classifies all information assets into Public, Internal, Confidential, and Restricted tiers.

## 2. Protection Controls
- Confidential and Restricted data must be encrypted in transit (TLS 1.3+) and at rest (AES-256).
- Data retention and disposal follow **{{sdp.log_retention_days}}** and applicable regulatory mandates.`,
      },
    ],
  },
  {
    code: 'DSP_CSOP',
    name: 'DSP + Cybersecurity Standardized Operating Procedures (CSOP)',
    description:
      'Complete Digital Security Program combined with actionable Cybersecurity Standardized Operating Procedures (CSOP) for day-to-day security operations.',
    version: '5.0.0',
    licenseNotice: CLEAN_ROOM_LICENSE,
    templates: [
      {
        templateCode: 'CSOP-GOV-01',
        title: 'Enterprise Security Program Charter & Governance Policy',
        docType: 'policy',
        scfDomain: 'GOV',
        mappedScfIds: ['GOV-01', 'GOV-02', 'RSK-01'],
        contentMarkdown: `# Enterprise Security Program Charter & Governance Policy

## 1. Charter
**{{org_name}}** operates an integrated Security, Compliance & Resilience Management System (SCRMS) uniting Minimum Compliance Requirements (MCR) and Discretionary Security Requirements (DSR).

## 2. Governance Cadence
- Policy and risk register review cadence: **{{sdp.review_cadence}}**.
- Authentication baseline: minimum **{{sdp.password_length}}** with **{{sdp.mfa_policy}}**.`,
      },
      {
        templateCode: 'CSOP-IAM-SOP-01',
        title: 'SOP: Identity Provisioning, MFA Enforcement & Access Revocation',
        docType: 'procedure',
        scfDomain: 'IAC',
        mappedScfIds: ['IAC-01', 'IAC-02', 'IAC-06', 'IAC-21'],
        contentMarkdown: `# SOP: Identity Provisioning, MFA Enforcement & Access Revocation

## 1. Purpose
Standardized operating procedure for **{{org_name}}** IAM engineers managing user onboarding, privilege elevation, and offboarding.

## 2. Step-by-Step Procedure
1. Verify manager approval ticket and least-privilege role assignment.
2. Enforce minimum credential complexity (**{{sdp.password_length}}**) and enroll user in **{{sdp.mfa_policy}}**.
3. Log provisioning evidence to immutable audit storage retained for **{{sdp.log_retention_days}}**.
4. Revoke access within 4 hours of termination notification.`,
      },
      {
        templateCode: 'CSOP-IRO-SOP-01',
        title: 'SOP: Security Incident Triage, Containment & Escalation',
        docType: 'procedure',
        scfDomain: 'IRO',
        mappedScfIds: ['IRO-01', 'IRO-02', 'IRO-04'],
        contentMarkdown: `# SOP: Security Incident Triage, Containment & Escalation

## 1. Escalation SLA
**{{org_name}}** SOC analysts must triage and escalate confirmed security incidents within **{{sdp.incident_sla_hours}}**.

## 2. Operational Steps
1. Validate alert telemetry in SPECTRABlue and preserve forensic artifacts with SHA-256 digests.
2. Promote validated alerts to canonical GRC Incident records without duplication.
3. Execute containment runbook and schedule SPECTRAPurple retest upon remediation.`,
      },
      {
        templateCode: 'CSOP-VPM-SOP-01',
        title: 'SOP: Vulnerability Scanning & Patch Remediation',
        docType: 'procedure',
        scfDomain: 'VPM',
        mappedScfIds: ['VPM-01', 'VPM-02', 'CHG-01'],
        contentMarkdown: `# SOP: Vulnerability Scanning & Patch Remediation

## 1. Scanning Cadence
**{{org_name}}** executes authenticated vulnerability scans weekly across production infrastructure, containers, and dependencies.

## 2. Remediation & Verification
- Critical vulnerabilities require emergency patching and verification within **{{sdp.incident_sla_hours}}** of triage.
- Review exception waivers on a **{{sdp.review_cadence}}** schedule.`,
      },
      {
        templateCode: 'CSOP-TPM-SOP-01',
        title: 'SOP: Third-Party Vendor Security Onboarding & Annual Review',
        docType: 'procedure',
        scfDomain: 'TPM',
        mappedScfIds: ['TPM-01', 'TPM-02', 'TPM-04'],
        contentMarkdown: `# SOP: Third-Party Vendor Security Onboarding & Annual Review

## 1. Scope
All third-party suppliers and Common Control Providers processing **{{org_name}}** data must complete SCF CORE Fundamentals screening before production integration.

## 2. Procedure
1. Classify vendor criticality tier (Tier 1 Critical / Tier 2 Important / Tier 3 Low) and map 4th-party dependencies.
2. Issue scoped assessment via the isolated Vendor Portal and verify submitted SHA-256 evidence.
3. Track deficiency remediation to closure on a **{{sdp.review_cadence}}** cycle.`,
      },
    ],
  },
  {
    code: 'NIST_800_171_CMMC',
    name: 'NIST SP 800-171 / CMMC Levels 1–2 Dedicated Pack',
    description:
      'Clean-room policy, standard, and SSP documentation pack aligned to NIST SP 800-171 Rev 2/3 and CMMC 2.0 Levels 1–2 for protecting FCI and CUI.',
    version: '5.0.0',
    licenseNotice: CLEAN_ROOM_LICENSE,
    templates: [
      {
        templateCode: 'CMMC-AC-01',
        title: 'CUI Access Control & Boundary Protection Policy (NIST 800-171 3.1 / 3.13)',
        docType: 'policy',
        scfDomain: 'IAC',
        mappedScfIds: ['IAC-01', 'IAC-02', 'NET-01', 'DCH-01'],
        contentMarkdown: `# CUI Access Control & Boundary Protection Policy

## 1. Mandate
**{{org_name}}** enforces NIST SP 800-171 and CMMC 2.0 access controls for all systems storing, processing, or transmitting Federal Contract Information (FCI) and Controlled Unclassified Information (CUI).

## 2. Controls
- Limit system access to authorized users, processes, and devices with **{{sdp.mfa_policy}}**.
- Enforce minimum authenticator length of **{{sdp.password_length}}**.
- Maintain FIPS 140-3 validated cryptography at all CUI enclave boundaries.`,
      },
      {
        templateCode: 'CMMC-AU-01',
        title: 'CUI Audit, Accountability & Media Protection Standard (NIST 800-171 3.3 / 3.8)',
        docType: 'standard',
        scfDomain: 'MON',
        mappedScfIds: ['MON-01', 'MON-02', 'DCH-02'],
        contentMarkdown: `# CUI Audit, Accountability & Media Protection Standard

## 1. Audit Record Retention
**{{org_name}}** retains tamper-evident audit logs covering CUI access, privilege escalation, and administrative actions for **{{sdp.log_retention_days}}**.

## 2. Assessment Cadence
- Internal CMMC readiness self-assessments and SPRS score updates are performed on a **{{sdp.review_cadence}}** cadence.`,
      },
      {
        templateCode: 'CMMC-IR-01',
        title: 'DFARS 252.204-7012 Cyber Incident Reporting Procedure',
        docType: 'procedure',
        scfDomain: 'IRO',
        mappedScfIds: ['IRO-01', 'IRO-04'],
        contentMarkdown: `# DFARS 252.204-7012 Cyber Incident Reporting Procedure

## 1. Rapid Reporting
**{{org_name}}** triages suspected CUI cyber incidents within **{{sdp.incident_sla_hours}}** and submits mandatory DIBNet reports within 72 hours of discovery.

## 2. Forensic Preservation
Preserve affected system images and telemetry for at least 90 days in accordance with DFARS 252.204-7012.`,
      },
    ],
  },
  {
    code: 'NIST_CSF_2_0',
    name: 'NIST CSF 2.0 Dedicated Pack',
    description:
      'Clean-room cybersecurity program documentation organized across all six NIST CSF 2.0 functions: Govern, Identify, Protect, Detect, Respond, and Recover.',
    version: '5.0.0',
    licenseNotice: CLEAN_ROOM_LICENSE,
    templates: [
      {
        templateCode: 'CSF2-GV-ID-01',
        title: 'NIST CSF 2.0 Govern (GV) & Identify (ID) Program Policy',
        docType: 'policy',
        scfDomain: 'GOV',
        mappedScfIds: ['GOV-01', 'RSK-01', 'AST-01', 'TPM-01'],
        contentMarkdown: `# NIST CSF 2.0 Govern (GV) & Identify (ID) Program Policy

## 1. Organizational Context & Risk Strategy
**{{org_name}}** aligns cybersecurity risk appetite, roles, and supply chain oversight with enterprise mission objectives under NIST CSF 2.0 Govern (GV) and Identify (ID).

## 2. Review Cycle
- Asset inventory, risk register, and supply chain posture are reviewed on a **{{sdp.review_cadence}}** cycle.`,
      },
      {
        templateCode: 'CSF2-PR-DE-01',
        title: 'NIST CSF 2.0 Protect (PR) & Detect (DE) Control Standard',
        docType: 'standard',
        scfDomain: 'MON',
        mappedScfIds: ['IAC-01', 'CRY-01', 'MON-01', 'MON-02'],
        contentMarkdown: `# NIST CSF 2.0 Protect (PR) & Detect (DE) Control Standard

## 1. Safeguards & Continuous Detection
**{{org_name}}** implements preventive safeguards (**{{sdp.mfa_policy}}**, minimum **{{sdp.password_length}}**) paired with continuous anomaly detection.

## 2. Telemetry Retention
All detection telemetry and evaluation records are preserved for **{{sdp.log_retention_days}}**.`,
      },
      {
        templateCode: 'CSF2-RS-RC-01',
        title: 'NIST CSF 2.0 Respond (RS) & Recover (RC) Resilience Plan',
        docType: 'procedure',
        scfDomain: 'BCD',
        mappedScfIds: ['IRO-01', 'BCD-01', 'BCD-02'],
        contentMarkdown: `# NIST CSF 2.0 Respond (RS) & Recover (RC) Resilience Plan

## 1. Response & Recovery Objectives
**{{org_name}}** initiates incident containment within **{{sdp.incident_sla_hours}}** and tests immutable backup restoration on a **{{sdp.review_cadence}}** schedule.`,
      },
    ],
  },
  {
    code: 'ISO_27001_42001_DUAL',
    name: 'ISO/IEC 27001:2022 & ISO/IEC 42001:2023 Dual Management System Pack',
    description:
      'Unified ISMS (ISO/IEC 27001:2022) and AIMS (ISO/IEC 42001:2023) clean-room policy and procedure suite integrating Statement of Applicability and AI risk governance.',
    version: '5.0.0',
    licenseNotice: CLEAN_ROOM_LICENSE,
    templates: [
      {
        templateCode: 'ISO-DUAL-01',
        title: 'Integrated ISMS & AIMS Context, Leadership & Policy Statement',
        docType: 'policy',
        scfDomain: 'GOV',
        mappedScfIds: ['GOV-01', 'AAT-01', 'RSK-01'],
        contentMarkdown: `# Integrated ISMS & AIMS Context, Leadership & Policy Statement

## 1. Dual Management System Scope
**{{org_name}}** operates an integrated Information Security Management System (ISO/IEC 27001:2022) and Artificial Intelligence Management System (ISO/IEC 42001:2023).

## 2. Management Review
- Leadership reviews ISMS/AIMS effectiveness, internal audit findings, and Statements of Applicability on a **{{sdp.review_cadence}}** cadence.`,
      },
      {
        templateCode: 'ISO-AIMS-01',
        title: 'AI System Impact Assessment & Human Oversight Standard (ISO 42001 Annex A)',
        docType: 'standard',
        scfDomain: 'AAT',
        mappedScfIds: ['AAT-01', 'AAT-02', 'AAT-03'],
        contentMarkdown: `# AI System Impact Assessment & Human Oversight Standard

## 1. Responsible AI Lifecycle
All AI systems developed or deployed by **{{org_name}}** undergo pre-deployment AI Impact Assessments (AIIA), supplier provenance review, and deterministic human-oversight gating.

## 2. Auditability & Telemetry
AI decision logs and safety evaluations are retained for **{{sdp.log_retention_days}}** and guarded by **{{sdp.mfa_policy}}**.`,
      },
      {
        templateCode: 'ISO-SOA-01',
        title: 'Dual Statement of Applicability & Internal Audit Procedure',
        docType: 'procedure',
        scfDomain: 'CPL',
        mappedScfIds: ['CPL-01', 'GOV-02', 'IRO-01'],
        contentMarkdown: `# Dual Statement of Applicability & Internal Audit Procedure

## 1. Applicability & Evidence Verification
**{{org_name}}** maintains living ISO/IEC 27001 Annex A and ISO/IEC 42001 Annex A Statements of Applicability backed by SHA-256 bitemporal evidence.

## 2. Corrective Action
Nonconformities identified during audits or incidents (SLA: **{{sdp.incident_sla_hours}}**) require root-cause analysis and verified closure.`,
      },
    ],
  },
];

export class PolicyStudioService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private scrms: ScrmsService,
  ) {
    this.ensureSeededBundles();
  }

  ensureSeededBundles(): void {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      for (const bundle of CLEAN_ROOM_BUNDLES) {
        let existing = this.db
          .prepare('SELECT id FROM policy_bundles WHERE code = ?')
          .get(bundle.code) as { id: string } | undefined;

        let bundleId = existing?.id;
        if (!bundleId) {
          bundleId = `pbdl_${bundle.code.toLowerCase()}`;
          this.db
            .prepare(
              `INSERT INTO policy_bundles (id, code, name, description, version, license_notice, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(bundleId, bundle.code, bundle.name, bundle.description, bundle.version, bundle.licenseNotice, now);
        }

        for (const tpl of bundle.templates) {
          const existingTpl = this.db
            .prepare('SELECT id FROM policy_templates WHERE bundle_id = ? AND template_code = ?')
            .get(bundleId, tpl.templateCode);
          if (!existingTpl) {
            this.db
              .prepare(
                `INSERT INTO policy_templates (
                  id, bundle_id, template_code, title, doc_type, scf_domain,
                  mapped_scf_ids_json, content_markdown, template_version, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
              )
              .run(
                `ptpl_${tpl.templateCode.toLowerCase()}`,
                bundleId,
                tpl.templateCode,
                tpl.title,
                tpl.docType,
                tpl.scfDomain,
                JSON.stringify(tpl.mappedScfIds),
                tpl.contentMarkdown,
                now,
              );
          }
        }
      }
    });
    tx();
  }

  interpolateMarkdown(markdown: string, sdpMap: Record<string, string>): string {
    return markdown.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, rawKey: string) => {
      const key = rawKey.trim();
      if (key in sdpMap) return sdpMap[key]!;
      return `{{${key}}}`;
    });
  }

  listBundles(): Array<Record<string, unknown>> {
    this.ensureSeededBundles();
    const bundles = this.db
      .prepare('SELECT * FROM policy_bundles ORDER BY created_at ASC, code ASC')
      .all() as Array<Record<string, unknown>>;
    const templates = this.db
      .prepare('SELECT * FROM policy_templates ORDER BY template_code ASC')
      .all() as Array<Record<string, unknown>>;

    return bundles.map((b) => {
      const bTemplates = templates
        .filter((t) => t.bundle_id === b.id)
        .map((t) => ({
          id: t.id,
          templateCode: t.template_code,
          title: t.title,
          docType: t.doc_type,
          scfDomain: t.scf_domain,
          mappedScfIds: JSON.parse(String(t.mapped_scf_ids_json || '[]')),
          templateVersion: Number(t.template_version),
          updatedAt: t.updated_at,
        }));
      return {
        id: b.id,
        code: b.code,
        name: b.name,
        description: b.description,
        version: b.version,
        licenseNotice: b.license_notice,
        templateCount: bTemplates.length,
        templates: bTemplates,
      };
    });
  }

  private mapWorkspacePolicyRow(row: Record<string, unknown>, sdpMap: Record<string, string>): Record<string, unknown> {
    const rawMd = String(row.content_markdown || '');
    const renderedMd = this.interpolateMarkdown(rawMd, sdpMap);
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      templateId: row.template_id,
      bundleCode: row.bundle_code,
      policyCode: row.policy_code,
      title: row.title,
      docType: row.doc_type,
      mode: row.mode,
      mappedScfIds: JSON.parse(String(row.mapped_scf_ids_json || '[]')),
      contentMarkdown: rawMd,
      renderedMarkdown: renderedMd,
      status: row.status,
      version: Number(row.version),
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    };
  }

  listWorkspacePolicies(workspaceId: string): Array<Record<string, unknown>> {
    const sdpMap = this.scrms.getSdpVariableMap(workspaceId);
    const rows = this.db
      .prepare('SELECT * FROM workspace_policies WHERE workspace_id = ? ORDER BY policy_code ASC')
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapWorkspacePolicyRow(r, sdpMap));
  }

  getWorkspacePolicy(workspaceId: string, policyId: string): Record<string, unknown> {
    const row = this.db
      .prepare('SELECT * FROM workspace_policies WHERE id = ? AND workspace_id = ?')
      .get(policyId, workspaceId) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Workspace policy not found');
    const sdpMap = this.scrms.getSdpVariableMap(workspaceId);
    return this.mapWorkspacePolicyRow(row, sdpMap);
  }

  bulkAdoptBundle(workspaceId: string, bundleCode: string, user: AuthUser): Record<string, unknown> {
    this.ensureSeededBundles();
    const bundle = this.db
      .prepare('SELECT * FROM policy_bundles WHERE code = ?')
      .get(bundleCode) as Record<string, unknown> | undefined;
    if (!bundle) throw new Error(`Policy bundle ${bundleCode} not found`);

    const templates = this.db
      .prepare('SELECT * FROM policy_templates WHERE bundle_id = ? ORDER BY template_code ASC')
      .all(String(bundle.id)) as Array<Record<string, unknown>>;

    const sdpMap = this.scrms.getSdpVariableMap(workspaceId);
    const now = new Date().toISOString();
    let adoptedCount = 0;
    let skippedExisting = 0;

    const tx = this.db.transaction(() => {
      for (const tpl of templates) {
        const existing = this.db
          .prepare('SELECT id, mode FROM workspace_policies WHERE workspace_id = ? AND policy_code = ?')
          .get(workspaceId, String(tpl.template_code)) as { id: string; mode: string } | undefined;

        const rawMd = String(tpl.content_markdown);
        const renderedMd = this.interpolateMarkdown(rawMd, sdpMap);

        if (existing) {
          if (existing.mode === 'adopted') {
            this.db
              .prepare(
                `UPDATE workspace_policies
                 SET content_markdown = ?, rendered_markdown = ?, updated_by = ?, updated_at = ?
                 WHERE id = ?`,
              )
              .run(rawMd, renderedMd, user.id, now, existing.id);
          }
          skippedExisting += 1;
        } else {
          this.db
            .prepare(
              `INSERT INTO workspace_policies (
                id, workspace_id, template_id, bundle_code, policy_code, title, doc_type,
                mode, mapped_scf_ids_json, content_markdown, rendered_markdown,
                status, version, updated_by, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'adopted', ?, ?, ?, 'draft', 1, ?, ?)`,
            )
            .run(
              `wpol_${crypto.randomUUID()}`,
              workspaceId,
              tpl.id,
              bundle.code,
              tpl.template_code,
              tpl.title,
              tpl.doc_type,
              tpl.mapped_scf_ids_json,
              rawMd,
              renderedMd,
              user.id,
              now,
            );
          adoptedCount += 1;
        }
      }
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'policies.bundle_bulk_adopted',
      entityType: 'policy_bundle',
      entityId: String(bundle.code),
      details: { workspaceId, adoptedCount, skippedExisting },
    });

    return {
      workspaceId,
      bundleCode: bundle.code,
      bundleName: bundle.name,
      adoptedCount,
      skippedExisting,
      policies: this.listWorkspacePolicies(workspaceId).filter((p) => p.bundleCode === bundle.code),
    };
  }

  adoptPolicy(workspaceId: string, policyId: string, user: AuthUser): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM workspace_policies WHERE id = ? AND workspace_id = ?')
      .get(policyId, workspaceId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Workspace policy not found');
    if (!existing.template_id) throw new Error('Custom policy has no upstream template to adopt');

    const tpl = this.db
      .prepare('SELECT * FROM policy_templates WHERE id = ?')
      .get(String(existing.template_id)) as Record<string, unknown> | undefined;
    if (!tpl) throw new Error('Upstream policy template not found');

    const sdpMap = this.scrms.getSdpVariableMap(workspaceId);
    const rawMd = String(tpl.content_markdown);
    const renderedMd = this.interpolateMarkdown(rawMd, sdpMap);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE workspace_policies
         SET mode = 'adopted', content_markdown = ?, rendered_markdown = ?,
             status = 'draft', updated_by = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(rawMd, renderedMd, user.id, now, policyId);

    this.audit.log({
      actorUserId: user.id,
      action: 'policies.adopted_upstream',
      entityType: 'workspace_policy',
      entityId: policyId,
      details: { workspaceId, policyCode: existing.policy_code },
    });

    return this.getWorkspacePolicy(workspaceId, policyId);
  }

  overridePolicy(
    workspaceId: string,
    policyId: string,
    input: { title?: string; contentMarkdown: string; mappedScfIds?: string[] },
    user: AuthUser,
  ): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM workspace_policies WHERE id = ? AND workspace_id = ?')
      .get(policyId, workspaceId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Workspace policy not found');

    const sdpMap = this.scrms.getSdpVariableMap(workspaceId);
    const renderedMd = this.interpolateMarkdown(input.contentMarkdown, sdpMap);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE workspace_policies
         SET mode = 'overridden', title = ?, content_markdown = ?, rendered_markdown = ?,
             mapped_scf_ids_json = ?, status = 'draft', updated_by = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.title ?? existing.title,
        input.contentMarkdown,
        renderedMd,
        input.mappedScfIds ? JSON.stringify(input.mappedScfIds) : existing.mapped_scf_ids_json,
        user.id,
        now,
        policyId,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'policies.overridden',
      entityType: 'workspace_policy',
      entityId: policyId,
      details: { workspaceId, policyCode: existing.policy_code },
    });

    return this.getWorkspacePolicy(workspaceId, policyId);
  }

  diffPolicy(workspaceId: string, policyId: string): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM workspace_policies WHERE id = ? AND workspace_id = ?')
      .get(policyId, workspaceId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Workspace policy not found');

    const tpl = existing.template_id
      ? (this.db.prepare('SELECT * FROM policy_templates WHERE id = ?').get(String(existing.template_id)) as
          | Record<string, unknown>
          | undefined)
      : undefined;

    const currentLines = String(existing.content_markdown || '').split(/\r?\n/);
    const upstreamLines = tpl ? String(tpl.content_markdown || '').split(/\r?\n/) : currentLines;

    const currentSet = new Set(currentLines);
    const upstreamSet = new Set(upstreamLines);

    const hunks: Array<{ type: 'unchanged' | 'added_local' | 'removed_from_upstream'; line: string }> = [];
    for (const line of upstreamLines) {
      if (currentSet.has(line)) {
        hunks.push({ type: 'unchanged', line });
      } else {
        hunks.push({ type: 'removed_from_upstream', line });
      }
    }
    for (const line of currentLines) {
      if (!upstreamSet.has(line)) {
        hunks.push({ type: 'added_local', line });
      }
    }

    const hasDifferences = hunks.some((h) => h.type !== 'unchanged');
    return {
      policyId,
      policyCode: existing.policy_code,
      mode: existing.mode,
      hasUpstreamTemplate: Boolean(tpl),
      upstreamVersion: tpl ? Number(tpl.template_version) : null,
      hasDifferences,
      addedLinesCount: hunks.filter((h) => h.type === 'added_local').length,
      removedLinesCount: hunks.filter((h) => h.type === 'removed_from_upstream').length,
      hunks,
    };
  }

  mergePolicy(workspaceId: string, policyId: string, user: AuthUser): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM workspace_policies WHERE id = ? AND workspace_id = ?')
      .get(policyId, workspaceId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Workspace policy not found');
    if (!existing.template_id) throw new Error('No upstream template linked for merge');

    const tpl = this.db
      .prepare('SELECT * FROM policy_templates WHERE id = ?')
      .get(String(existing.template_id)) as Record<string, unknown> | undefined;
    if (!tpl) throw new Error('Upstream template not found');

    const upstreamLines = String(tpl.content_markdown || '').split(/\r?\n/);
    const localLines = String(existing.content_markdown || '').split(/\r?\n/);
    const upstreamSet = new Set(upstreamLines);
    const localAdditions = localLines.filter((l) => l.trim().length > 0 && !upstreamSet.has(l));

    const merged =
      localAdditions.length > 0
        ? `${String(tpl.content_markdown).trim()}\n\n## Organizational Custom Additions\n${localAdditions.join('\n')}`
        : String(tpl.content_markdown);

    const sdpMap = this.scrms.getSdpVariableMap(workspaceId);
    const renderedMd = this.interpolateMarkdown(merged, sdpMap);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE workspace_policies
         SET content_markdown = ?, rendered_markdown = ?, updated_by = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(merged, renderedMd, user.id, now, policyId);

    this.audit.log({
      actorUserId: user.id,
      action: 'policies.merged_upstream',
      entityType: 'workspace_policy',
      entityId: policyId,
      details: { workspaceId, localAdditionsPreserved: localAdditions.length },
    });

    return this.getWorkspacePolicy(workspaceId, policyId);
  }

  approvePolicy(workspaceId: string, policyId: string, user: AuthUser): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM workspace_policies WHERE id = ? AND workspace_id = ?')
      .get(policyId, workspaceId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Workspace policy not found');

    const nextVersion = existing.status === 'approved' ? Number(existing.version) + 1 : Number(existing.version);
    const now = new Date().toISOString();
    const sdpMap = this.scrms.getSdpVariableMap(workspaceId);
    const renderedMd = this.interpolateMarkdown(String(existing.content_markdown || ''), sdpMap);

    this.db
      .prepare(
        `UPDATE workspace_policies
         SET status = 'approved', version = ?, rendered_markdown = ?,
             approved_by = ?, approved_at = ?, updated_by = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(nextVersion, renderedMd, user.id, now, user.id, now, policyId);

    this.audit.log({
      actorUserId: user.id,
      action: 'policies.approved',
      entityType: 'workspace_policy',
      entityId: policyId,
      details: { workspaceId, policyCode: existing.policy_code, version: nextVersion },
    });

    return this.getWorkspacePolicy(workspaceId, policyId);
  }

  async exportPolicy(
    workspaceId: string,
    policyId: string,
    format: 'docx' | 'md' | 'html',
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    const policy = this.getWorkspacePolicy(workspaceId, policyId);
    const safeCode = String(policy.policyCode || 'policy').replace(/[^a-zA-Z0-9_-]/g, '_');
    const rendered = String(policy.renderedMarkdown || '');
    const title = String(policy.title || 'Policy');

    if (format === 'md') {
      const mdOutput = `---\npolicy_code: ${policy.policyCode}\ntitle: ${title}\nstatus: ${policy.status}\nversion: ${policy.version}\n---\n\n${rendered}\n`;
      return {
        buffer: Buffer.from(mdOutput, 'utf8'),
        contentType: 'text/markdown; charset=utf-8',
        filename: `${safeCode}-v${policy.version}.md`,
      };
    }

    if (format === 'html') {
      const escapeHtml = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const bodyHtml = rendered
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (trimmed.startsWith('### ')) return `<h3>${escapeHtml(trimmed.slice(4))}</h3>`;
          if (trimmed.startsWith('## ')) return `<h2>${escapeHtml(trimmed.slice(3))}</h2>`;
          if (trimmed.startsWith('# ')) return `<h1>${escapeHtml(trimmed.slice(2))}</h1>`;
          if (trimmed.startsWith('- ')) return `<li>${escapeHtml(trimmed.slice(2))}</li>`;
          if (!trimmed) return '';
          return `<p>${escapeHtml(trimmed).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}</p>`;
        })
        .join('\n');

      const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} (${escapeHtml(String(policy.policyCode))})</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 820px; margin: 2rem auto; color: #0f172a; line-height: 1.6; }
    .meta { background: #f1f5f9; padding: 0.75rem 1rem; border-radius: 6px; font-size: 0.9rem; margin-bottom: 1.5rem; }
    h1, h2, h3 { color: #0b132b; }
  </style>
</head>
<body>
  <div class="meta">
    <strong>Code:</strong> ${escapeHtml(String(policy.policyCode))} |
    <strong>Version:</strong> v${policy.version} |
    <strong>Status:</strong> ${escapeHtml(String(policy.status))}
  </div>
  ${bodyHtml}
</body>
</html>`;
      return {
        buffer: Buffer.from(html, 'utf8'),
        contentType: 'text/html; charset=utf-8',
        filename: `${safeCode}-v${policy.version}.html`,
      };
    }

    // Real byte-valid .docx generation via `docx` package
    const paragraphs: Paragraph[] = [
      new Paragraph({
        text: `${policy.policyCode} — ${title}`,
        heading: HeadingLevel.TITLE,
      }),
      new Paragraph({
        children: [
          new TextRun({ text: `Version: v${policy.version}   |   Status: ${policy.status}   |   Bundle: ${policy.bundleCode}`, italics: true }),
        ],
      }),
    ];

    for (const line of rendered.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('### ')) {
        paragraphs.push(new Paragraph({ text: trimmed.slice(4), heading: HeadingLevel.HEADING_3 }));
      } else if (trimmed.startsWith('## ')) {
        paragraphs.push(new Paragraph({ text: trimmed.slice(3), heading: HeadingLevel.HEADING_2 }));
      } else if (trimmed.startsWith('# ')) {
        paragraphs.push(new Paragraph({ text: trimmed.slice(2), heading: HeadingLevel.HEADING_1 }));
      } else if (trimmed.startsWith('- ')) {
        paragraphs.push(
          new Paragraph({
            text: trimmed.slice(2).replace(/\*\*/g, ''),
            bullet: { level: 0 },
          }),
        );
      } else {
        paragraphs.push(new Paragraph({ children: [new TextRun(trimmed.replace(/\*\*/g, ''))] }));
      }
    }

    const doc = new Document({
      creator: 'CISOTeam v5.0 Policy Studio',
      title,
      description: `Policy ${policy.policyCode} exported from CISOTeam v5.0`,
      sections: [{ children: paragraphs }],
    });

    const buffer = await Packer.toBuffer(doc);
    return {
      buffer: Buffer.from(buffer),
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      filename: `${safeCode}-v${policy.version}.docx`,
    };
  }

  async importPolicy(
    workspaceId: string,
    input: {
      title: string;
      policyCode?: string;
      docType?: string;
      format: 'md' | 'docx';
      contentText?: string;
      fileBase64?: string;
      mappedScfIds?: string[];
    },
    user: AuthUser,
  ): Promise<Record<string, unknown>> {
    let extractedMarkdown = '';

    if (input.format === 'docx') {
      if (!input.fileBase64) {
        throw new Error('fileBase64 is required for .docx import');
      }
      const rawBuf = Buffer.from(input.fileBase64, 'base64');
      const zip = await JSZip.loadAsync(rawBuf);
      const docXmlFile = zip.file('word/document.xml');
      if (!docXmlFile) {
        throw new Error('Invalid .docx archive: missing word/document.xml');
      }
      const xml = await docXmlFile.async('string');
      const paraMatches = xml.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? [];
      const lines: string[] = [];
      for (const pXml of paraMatches) {
        const textMatches = Array.from(pXml.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((m) => m[1] || '');
        const line = textMatches
          .join('')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
          .trim();
        if (line) lines.push(line);
      }
      extractedMarkdown = lines.join('\n\n');
      if (!extractedMarkdown) {
        throw new Error('Imported .docx contained no extractable text');
      }
    } else {
      extractedMarkdown = (input.contentText || '').trim();
      if (!extractedMarkdown) {
        throw new Error('contentText is required for .md import');
      }
    }

    const sdpMap = this.scrms.getSdpVariableMap(workspaceId);
    const renderedMd = this.interpolateMarkdown(extractedMarkdown, sdpMap);
    const id = `wpol_${crypto.randomUUID()}`;
    const policyCode = (input.policyCode || `CUST-${Date.now().toString().slice(-5)}`).trim();
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO workspace_policies (
          id, workspace_id, template_id, bundle_code, policy_code, title, doc_type,
          mode, mapped_scf_ids_json, content_markdown, rendered_markdown,
          status, version, updated_by, updated_at
        ) VALUES (?, ?, NULL, 'IMPORTED', ?, ?, ?, 'custom', ?, ?, ?, 'draft', 1, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        policyCode,
        input.title.trim(),
        input.docType || 'policy',
        JSON.stringify(input.mappedScfIds ?? []),
        extractedMarkdown,
        renderedMd,
        user.id,
        now,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'policies.imported',
      entityType: 'workspace_policy',
      entityId: id,
      details: { workspaceId, policyCode, format: input.format },
    });

    return this.getWorkspacePolicy(workspaceId, id);
  }
}
