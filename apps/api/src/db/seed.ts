import crypto from 'node:crypto';
import type { Db } from './connection.js';
import type { AppConfig } from '../config.js';
import { AuditService } from '../services/audit.service.js';
import { AuthService } from '../services/auth.service.js';
import { EvidenceService } from '../services/evidence.service.js';
import { GraphService } from '../services/graph.service.js';

const SYNTHETIC_SCF_CONTROLS = [
  { id: 'IAC-01', legacy: 'IAM-01', domain: 'Identification & Authentication', name: 'Multi-Factor Authentication (MFA) Enforcement', desc: 'Require phishing-resistant MFA for privileged and remote access to enterprise and simulation assets.', q: 'Is MFA enforced across all privileged and remote accounts with verified operating evidence?', weight: 10, mappings: { 'NIST 800-53': ['IA-2(1)', 'IA-2(2)'], 'ISO 27001': ['A.8.5'], 'ISO 42001': ['A.6.2'] }, status: 'implemented', maturity: 4 },
  { id: 'IAC-02', legacy: 'IAM-04', domain: 'Identification & Authentication', name: 'Role-Based Access Control & Segregation of Duties', desc: 'Enforce least-privilege RBAC and separate operational execution from independent approval authority.', q: 'Are role permissions enforced server-side with segregation between operator and approver?', weight: 9, mappings: { 'NIST 800-53': ['AC-5', 'AC-6'], 'ISO 27001': ['A.5.3', 'A.5.15'] }, status: 'implemented', maturity: 4 },
  { id: 'MON-01', legacy: 'MON-02', domain: 'Continuous Monitoring', name: 'Security Telemetry Ingestion & Integrity', desc: 'Collect structured security telemetry from critical assets and validate ingestion completeness.', q: 'Is security telemetry continuously ingested and checked for drop-offs?', weight: 9, mappings: { 'NIST 800-53': ['AU-6', 'SI-4'], 'ISO 27001': ['A.8.16'] }, status: 'partial', maturity: 3 },
  { id: 'MON-02', legacy: 'MON-05', domain: 'Continuous Monitoring', name: 'Detection Rule Engineering & Validation', desc: 'Maintain versioned detection rules validated against labelled positive and negative test events.', q: 'Are active detection rules regularly evaluated with measured TP/FP/FN outcomes?', weight: 9, mappings: { 'NIST 800-53': ['SI-4(4)'], 'ISO 27001': ['A.8.16'] }, status: 'partial', maturity: 2 },
  { id: 'AAT-01', legacy: 'AI-01', domain: 'Artificial Intelligence & Autonomous Systems', name: 'AI Planner Instruction-Conflict Guardrails', desc: 'Enforce deterministic safety envelopes so untrusted model outputs cannot override physical or geofence invariants.', q: 'Are LLM/VLA planner outputs validated by an independent deterministic safety controller?', weight: 10, mappings: { 'NIST AI RMF': ['MANAGE 2.2'], 'ISO 42001': ['A.6.2.6', 'A.9.3'] }, status: 'partial', maturity: 2 },
  { id: 'AAT-02', legacy: 'AI-03', domain: 'Artificial Intelligence & Autonomous Systems', name: 'AI Supplier & Model Provenance Governance', desc: 'Assess model suppliers, licence terms, data boundaries and re-evaluate impact when model providers change.', q: 'Are AI model supplier changes subject to documented impact and oversight review?', weight: 9, mappings: { 'NIST AI RMF': ['GOVERN 6.1'], 'ISO 42001': ['A.10.2', 'A.10.3'] }, status: 'in_progress', maturity: 2 },
  { id: 'AAT-03', legacy: 'AI-05', domain: 'Artificial Intelligence & Autonomous Systems', name: 'Local Inference Privacy & Egress Isolation', desc: 'Run sensitive assurance reasoning on local inference infrastructure with cloud fallback disabled.', q: 'Is local model inference verified on loopback with external egress controls enforced?', weight: 8, mappings: { 'NIST AI RMF': ['MAP 5.1'], 'ISO 42001': ['A.7.4'] }, status: 'implemented', maturity: 4 },
  { id: 'OPS-01', legacy: 'OPS-03', domain: 'Security Operations', name: 'Middleware Authentication & Topic ACLs', desc: 'Authenticate ROS 2 / DDS publishers and enforce strict topic access control lists in isolated environments.', q: 'Do middleware brokers reject unsigned or unauthorised publishers?', weight: 8, mappings: { 'NIST 800-53': ['SC-8', 'AC-3'], 'ISO 27001': ['A.8.20'] }, status: 'implemented', maturity: 3 },
  { id: 'OPS-02', legacy: 'OPS-07', domain: 'Security Operations', name: 'Sensor Consistency & Failsafe Verification', desc: 'Detect synthetic or physical sensor divergence and trigger bounded failsafe states within defined latency.', q: 'Have failsafe transitions been verified in reproducible SIL simulations?', weight: 9, mappings: { 'NIST 800-53': ['SC-24'], 'ISO 27001': ['A.8.14'] }, status: 'implemented', maturity: 3 },
  { id: 'RSK-01', legacy: 'RSK-01', domain: 'Risk Management', name: 'Enterprise Risk Register & Governed Treatment', desc: 'Maintain asset-linked risks with documented likelihood, impact and human-signed residual risk decisions.', q: 'Are all residual risk rating changes backed by an audited human assessment?', weight: 9, mappings: { 'NIST 800-53': ['RA-3'], 'ISO 27001': ['6.1.2'] }, status: 'implemented', maturity: 4 },
  { id: 'AST-01', legacy: 'AST-02', domain: 'Asset Management', name: 'Authoritative Enterprise Asset Inventory', desc: 'Maintain a single system of record for enterprise, AI and simulation assets with criticality and owners.', q: 'Do all operational modules reference canonical asset identifiers?', weight: 8, mappings: { 'NIST 800-53': ['CM-8'], 'ISO 27001': ['A.5.9'] }, status: 'implemented', maturity: 4 },
  { id: 'IRO-01', legacy: 'IR-01', domain: 'Incident Response', name: 'Alert Triage & Formal Incident Promotion', desc: 'Separate SOC alert triage from official GRC incident records with audited promotion workflows.', q: 'Are alerts formally triaged and promoted to canonical incidents without duplication?', weight: 8, mappings: { 'NIST 800-53': ['IR-4', 'IR-5'], 'ISO 27001': ['A.5.24', 'A.5.25'] }, status: 'implemented', maturity: 3 },
  { id: 'GOV-01', legacy: 'GOV-01', domain: 'Governance', name: 'Controlled Security & AI Policy Management', desc: 'Manage security and AI oversight policies through versioned review, approval, publication and periodic review.', q: 'Are controlled documents frozen upon approval with full revision history?', weight: 8, mappings: { 'NIST 800-53': ['PL-1'], 'ISO 27001': ['7.5'], 'ISO 42001': ['7.5'] }, status: 'implemented', maturity: 4 },
  { id: 'GOV-02', legacy: 'GOV-04', domain: 'Governance', name: 'Bitemporal Evidence Provenance & Tamper Detection', desc: 'Preserve immutable evidence revisions with valid-time, record-time, SHA-256 digests and correction history.', q: 'Can historical assurance decisions be replayed against their exact cutoff dates?', weight: 10, mappings: { 'NIST 800-53': ['AU-9', 'CA-7'], 'ISO 27001': ['9.1'] }, status: 'implemented', maturity: 4 },
  { id: 'TDA-01', legacy: 'VPM-02', domain: 'Threat & Vulnerability Management', name: 'Authorised Adversarial Assessment Governance', desc: 'Require written engagement scope, target allowlists and independent policy-gate approval before test execution.', q: 'Does an independent policy engine default-deny unapproved or prohibited scenarios?', weight: 10, mappings: { 'NIST 800-53': ['CA-8'], 'ISO 27001': ['A.8.29'] }, status: 'implemented', maturity: 4 },
  { id: 'TDA-02', legacy: 'VPM-05', domain: 'Threat & Vulnerability Management', name: 'Purple-Team Remediation & Retest Verification', desc: 'Verify mitigations through paired before-and-after retests before closing findings or updating assurance reports.', q: 'Is evidence-based closure enforced on all Purple remediations?', weight: 9, mappings: { 'NIST 800-53': ['CA-5', 'CA-7'], 'ISO 27001': ['10.2'] }, status: 'partial', maturity: 3 },
];

export async function seedDatabase(db: Db, config: AppConfig): Promise<{ seeded: boolean; summary: Record<string, number> }> {
  const existingUser = db.prepare("SELECT id FROM users WHERE email = 'ciso@spectra.local'").get();
  if (existingUser) {
    return { seeded: false, summary: {} };
  }

  const audit = new AuditService(db);
  const auth = new AuthService(db, config, audit);
  const evidence = new EvidenceService(db, config.evidenceDir, audit);
  const graph = new GraphService(db);

  // 1. Users across roles
  const ciso = await auth.registerUser({
    email: 'ciso@spectra.local',
    displayName: 'Elena Tan (CISO / Admin)',
    password: 'CISOTeam2026!',
    role: 'administrator',
    accountType: 'administrator',
  });
  const blueUser = await auth.registerUser({
    email: 'blue@spectra.local',
    displayName: 'Marcus Lim (SPECTRABlue)',
    password: 'CISOTeam2026!',
    role: 'blue_analyst',
    accountType: 'premium',
  });
  const redUser = await auth.registerUser({
    email: 'red@spectra.local',
    displayName: 'Priya Nair (SPECTRARed)',
    password: 'CISOTeam2026!',
    role: 'red_operator',
    accountType: 'premium',
  });
  const purpleUser = await auth.registerUser({
    email: 'purple@spectra.local',
    displayName: 'Daniel Koh (SPECTRAPurple)',
    password: 'CISOTeam2026!',
    role: 'purple_lead',
    accountType: 'premium',
  });
  const auditorUser = await auth.registerUser({
    email: 'auditor@spectra.local',
    displayName: 'Siti Rahman (External Auditor)',
    password: 'CISOTeam2026!',
    role: 'auditor_readonly',
    accountType: 'standard',
  });
  const restrictedUser = await auth.registerUser({
    email: 'restricted@spectra.local',
    displayName: 'Guest Viewer (Restricted)',
    password: 'CISOTeam2026!',
    role: 'restricted_viewer',
    accountType: 'standard',
  });
  const practitionerUser = await auth.registerUser({
    email: 'practitioner@spectra.local',
    displayName: 'Alex Rivera (vCISO / SCF Practitioner)',
    password: 'CISOTeam2026!',
    role: 'vciso_practitioner',
    accountType: 'premium',
  });
  const vendorUser = await auth.registerUser({
    email: 'vendor@acme-cloud.local',
    displayName: 'Jordan Lee (Acme Cloud Vendor)',
    password: 'CISOTeam2026!',
    role: 'vendor_user',
    accountType: 'standard',
  });
  const assessorUser = await auth.registerUser({
    email: 'assessor@cyber3pao.local',
    displayName: 'Morgan Patel (Cyber3PAO Assessor)',
    password: 'CISOTeam2026!',
    role: '3pao_assessor',
    accountType: 'premium',
  });
  const qcUser = await auth.registerUser({
    email: 'qc@cyber3pao.local',
    displayName: 'Dr. Hannah Cho (Cyber3PAO QC Reviewer)',
    password: 'CISOTeam2026!',
    role: '3pao_qc_reviewer',
    accountType: 'premium',
  });

  const now = new Date().toISOString();
  const baseDate = '2026-03-01T00:00:00.000Z';

  // 1b. Multi-Workspace Tenancy & Portal Isolation
  db.prepare(
    `INSERT INTO workspaces (id, slug, name, workspace_type, parent_workspace_id, industry, bls_size_tier, status, created_by, created_at, updated_at)
     VALUES
     ('ws_spectra_osa', 'spectra-osa', 'SPECTRA Global Security (OSA)', 'osa', NULL, 'Technology & Autonomous AI', 'large', 'active', ?, ?, ?),
     ('ws_client_finserv', 'client-finserv', 'Meridian FinServ Holdings (Client)', 'client', 'ws_spectra_osa', 'Financial Services', 'enterprise', 'active', ?, ?, ?),
     ('ws_vendor_acme', 'vendor-acme-cloud', 'Acme Cloud Services (Vendor Portal)', 'vendor_portal', 'ws_spectra_osa', 'Cloud Infrastructure', 'medium', 'active', ?, ?, ?),
     ('ws_3pao_cyber', '3pao-cyber-assess', 'Cyber3PAO SCF-CAP Assessment Instance', '3pao_assessment', 'ws_spectra_osa', 'Conformity Assessment', 'medium', 'active', ?, ?, ?)`
  ).run(ciso.id, baseDate, now, ciso.id, baseDate, now, ciso.id, baseDate, now, ciso.id, baseDate, now);

  const insertMembership = db.prepare(
    `INSERT INTO workspace_memberships (id, workspace_id, user_id, role, is_primary, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  // CISO/Admin has access to all seeded workspaces
  insertMembership.run('wm_ciso_osa', 'ws_spectra_osa', ciso.id, 'administrator', 1, baseDate);
  insertMembership.run('wm_ciso_client', 'ws_client_finserv', ciso.id, 'administrator', 0, baseDate);
  insertMembership.run('wm_ciso_vendor', 'ws_vendor_acme', ciso.id, 'administrator', 0, baseDate);
  insertMembership.run('wm_ciso_3pao', 'ws_3pao_cyber', ciso.id, 'administrator', 0, baseDate);
  // Internal OSA team members
  insertMembership.run('wm_blue_osa', 'ws_spectra_osa', blueUser.id, 'blue_analyst', 1, baseDate);
  insertMembership.run('wm_red_osa', 'ws_spectra_osa', redUser.id, 'red_operator', 1, baseDate);
  insertMembership.run('wm_purple_osa', 'ws_spectra_osa', purpleUser.id, 'purple_lead', 1, baseDate);
  insertMembership.run('wm_auditor_osa', 'ws_spectra_osa', auditorUser.id, 'auditor_readonly', 1, baseDate);
  insertMembership.run('wm_restricted_osa', 'ws_spectra_osa', restrictedUser.id, 'restricted_viewer', 1, baseDate);
  // vCISO Practitioner switches between OSA and Client workspaces
  insertMembership.run('wm_pract_osa', 'ws_spectra_osa', practitionerUser.id, 'vciso_practitioner', 1, baseDate);
  insertMembership.run('wm_pract_client', 'ws_client_finserv', practitionerUser.id, 'vciso_practitioner', 0, baseDate);
  // Vendor user strictly isolated to vendor workspace ONLY (no access to ws_spectra_osa)
  insertMembership.run('wm_vendor_acme', 'ws_vendor_acme', vendorUser.id, 'vendor_user', 1, baseDate);
  // 3PAO Assessor & QC Reviewer assigned to 3PAO assessment workspace + OSA assessment scope
  insertMembership.run('wm_assessor_3pao', 'ws_3pao_cyber', assessorUser.id, '3pao_assessor', 1, baseDate);
  insertMembership.run('wm_assessor_osa', 'ws_spectra_osa', assessorUser.id, '3pao_assessor', 0, baseDate);
  insertMembership.run('wm_qc_3pao', 'ws_3pao_cyber', qcUser.id, '3pao_qc_reviewer', 1, baseDate);
  insertMembership.run('wm_qc_osa', 'ws_spectra_osa', qcUser.id, '3pao_qc_reviewer', 0, baseDate);

  // 2. Active SCF 2026.3 Synthetic Clean-Install Catalog
  const fwId = 'fw_scf_2026_3_synthetic';
  db.prepare(
    `INSERT INTO framework_versions (id, framework_code, provider, release_tag, artifact_name, artifact_sha256, licence_label, is_synthetic, is_active, expected_count, imported_count, schema_profile, published_at, imported_at, notes)
     VALUES (?, 'SCF', 'SPECTRA Synthetic Catalog (SCF-compatible schema)', '2026.3', 'synthetic-scf-2026.3.json', ?, 'Independently Authored Synthetic Clean-Install Catalog (No Licensed SCF Workbook Text)', 1, 1, ?, ?, 'synthetic-v1', '2026-03-01T00:00:00.000Z', ?, 'Clean-install synthetic baseline. Import a licensed SCF workbook locally for full publisher catalog.')`
  ).run(
    fwId,
    crypto.createHash('sha256').update(JSON.stringify(SYNTHETIC_SCF_CONTROLS)).digest('hex'),
    SYNTHETIC_SCF_CONTROLS.length,
    SYNTHETIC_SCF_CONTROLS.length,
    now
  );

  const controlIdsByCode = new Map<string, string>();
  const controlNodeIdsByCode = new Map<string, string>();

  for (let i = 0; i < SYNTHETIC_SCF_CONTROLS.length; i++) {
    const c = SYNTHETIC_SCF_CONTROLS[i];
    const internalId = `ctrl_${c.id.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    controlIdsByCode.set(c.id, internalId);

    db.prepare(
      `INSERT INTO scf_controls (internal_id, framework_version_id, control_id, legacy_id, domain, name, description, assessment_question, weight, mappings_json, row_locator, review_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aligned')`
    ).run(internalId, fwId, c.id, c.legacy, c.domain, c.name, c.desc, c.q, c.weight, JSON.stringify(c.mappings), `row:${i + 1}`);

    db.prepare(
      `INSERT INTO control_assessments (id, control_internal_id, framework_version_id, implementation_status, maturity_level, owner_name, cadence_days, evidence_request_id, notes, assessed_by, assessed_at, review_state)
       VALUES (?, ?, ?, ?, ?, ?, 90, ?, ?, ?, ?, 'current')`
    ).run(
      `ca_${c.id.toLowerCase()}`,
      internalId,
      fwId,
      c.status,
      c.maturity,
      ciso.displayName,
      `ERQ-${c.id}`,
      'Seeded synthetic baseline assessment.',
      ciso.id,
      baseDate
    );

    const nodeId = graph.upsertNode({
      entityType: 'Control',
      entityId: internalId,
      label: `${c.id} — ${c.name}`,
      domain: c.domain,
      module: 'grc',
      metadata: { controlId: c.id, legacyId: c.legacy, status: c.status, maturity: c.maturity, releaseTag: '2026.3' },
      validFrom: baseDate,
    });
    controlNodeIdsByCode.set(c.id, nodeId);
  }

  // 3. Assets
  const assets = [
    { id: 'ast_uav_sil_01', code: 'AST-UAV-01', name: 'Autonomous Survey UAV (SIL Reference)', type: 'embodied_ai_uav', unit: 'Autonomous Robotics Lab', owner: 'Dr. Wei Chen', env: 'isolated_sil', crit: 'critical', exp: 78, desc: 'Software-in-the-loop UAV reference platform with LLM mission planner and geofence controller.' },
    { id: 'ast_ai_cs_01', code: 'AST-AICS-01', name: 'AI Customer-Support Service', type: 'ai_service', unit: 'Customer Operations', owner: 'Rachel Ong', env: 'staging', crit: 'critical', exp: 72, desc: 'Enterprise AI customer-support workflow subject to dual ISO/IEC 27001 & 42001 governance.' },
    { id: 'ast_iam_01', code: 'AST-IAM-01', name: 'Enterprise Identity & MFA Provider', type: 'identity_platform', unit: 'Core Infrastructure', owner: 'Marcus Lim', env: 'production_sim', crit: 'critical', exp: 54, desc: 'Central authentication and TOTP/WebAuthn MFA authority.' },
    { id: 'ast_dds_01', code: 'AST-DDS-01', name: 'ROS 2 / DDS Telemetry Middleware', type: 'ot_middleware', unit: 'Autonomous Robotics Lab', owner: 'Dr. Wei Chen', env: 'isolated_sil', crit: 'high', exp: 66, desc: 'Isolated DDS pub/sub bus carrying UAV command and sensor telemetry.' },
  ];
  const assetNodeIds = new Map<string, string>();
  for (const a of assets) {
    db.prepare(
      `INSERT INTO assets (id, code, name, asset_type, business_unit, owner_name, environment, classification, criticality, exposure_score, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'internal', ?, ?, ?, ?, ?)`
    ).run(a.id, a.code, a.name, a.type, a.unit, a.owner, a.env, a.crit, a.exp, a.desc, baseDate, now);

    const nId = graph.upsertNode({
      entityType: 'Asset',
      entityId: a.id,
      label: `${a.code} — ${a.name}`,
      domain: a.unit,
      module: 'grc',
      metadata: { criticality: a.crit, exposureScore: a.exp, environment: a.env },
      validFrom: baseDate,
    });
    assetNodeIds.set(a.id, nId);
  }

  // 4. Threats & Risks
  db.prepare(
    `INSERT INTO threats (id, code, name, framework, technique_id, attack_plane, description)
     VALUES
     ('thr_01', 'THR-ATLAS-01', 'Indirect Prompt Injection into UAV Mission Planner', 'MITRE ATLAS', 'AML.T0051', 'ml_ai', 'Adversarial directive attempting to override geofence safety constraints.'),
     ('thr_02', 'THR-ATT-01', 'Unauthenticated Middleware Command Injection', 'MITRE ATT&CK', 'T0855', 'ot_middleware', 'Unauthorised publish to command velocity topic on DDS bus.'),
     ('thr_03', 'THR-AI-SUP', 'Unassessed Third-Party AI Model Supplier Drift', 'NIST AI RMF', 'GOVERN-6.1', 'ml_ai', 'Model behaviour or data handling change following supplier migration.')`
  ).run();

  const risks = [
    { id: 'rsk_uav_01', code: 'RSK-001', title: 'Undetected UAV Planner Geofence Override Attempt', domain: 'Artificial Intelligence & Autonomous Systems', assetId: 'ast_uav_sil_01', ctrlCode: 'AAT-01', thrId: 'thr_01', l: 4, i: 5, sev: 'critical' },
    { id: 'rsk_aics_01', code: 'RSK-002', title: 'AI Support Model Supplier Change Without AIMS Impact Review', domain: 'Artificial Intelligence & Autonomous Systems', assetId: 'ast_ai_cs_01', ctrlCode: 'AAT-02', thrId: 'thr_03', l: 4, i: 4, sev: 'critical' },
    { id: 'rsk_mfa_01', code: 'RSK-003', title: 'Privileged Account Access Without Verified MFA Coverage', domain: 'Identification & Authentication', assetId: 'ast_iam_01', ctrlCode: 'IAC-01', thrId: 'thr_02', l: 3, i: 4, sev: 'high' },
    { id: 'rsk_dds_01', code: 'RSK-004', title: 'Unsigned DDS Node Publishing to UAV Command Topic', domain: 'Security Operations', assetId: 'ast_dds_01', ctrlCode: 'OPS-01', thrId: 'thr_02', l: 3, i: 4, sev: 'high' },
  ];
  for (const r of risks) {
    const ctrlId = controlIdsByCode.get(r.ctrlCode) ?? null;
    db.prepare(
      `INSERT INTO risks (id, code, title, domain, asset_id, control_internal_id, threat_id, likelihood, impact, residual_score, severity, treatment_status, owner_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`
    ).run(r.id, r.code, r.title, r.domain, r.assetId, ctrlId, r.thrId, r.l, r.i, r.l * r.i, r.sev, ciso.displayName, baseDate, now);

    const rNode = graph.upsertNode({
      entityType: 'Risk',
      entityId: r.id,
      label: `${r.code} — ${r.title}`,
      domain: r.domain,
      module: 'grc',
      metadata: { severity: r.sev, residualScore: r.l * r.i },
      validFrom: baseDate,
    });
    const aNode = assetNodeIds.get(r.assetId);
    const cNode = controlNodeIdsByCode.get(r.ctrlCode);
    if (aNode) {
      graph.upsertEdge({ idempotencyKey: `affects:${r.id}:${r.assetId}`, sourceNodeId: rNode, targetNodeId: aNode, relationship: 'AFFECTS', sourceRevision: 'seed:v1', validFrom: baseDate });
    }
    if (cNode && aNode) {
      graph.upsertEdge({ idempotencyKey: `protects:${r.ctrlCode}:${r.assetId}`, sourceNodeId: cNode, targetNodeId: aNode, relationship: 'PROTECTS', sourceRevision: 'seed:v1', validFrom: baseDate });
      graph.upsertEdge({ idempotencyKey: `mitigates:${r.ctrlCode}:${r.id}`, sourceNodeId: cNode, targetNodeId: rNode, relationship: 'MITIGATES', sourceRevision: 'seed:v1', validFrom: baseDate });
    }
  }

  // 5. Section 24 Reference Fixture: Synthetic MFA Evidence with March 12/15/20/21 Bitemporal Correction
  const mfaCtrlId = controlIdsByCode.get('IAC-01')!;
  const mfaEvV1 = evidence.createRevision(
    {
      logicalId: 'evl_mfa_march_ref',
      sourceModule: 'grc',
      sourceEntityType: 'control',
      sourceEntityId: mfaCtrlId,
      scopeId: 'corp-iam',
      title: 'MFA Enforcement Operating Log (Original Report)',
      summary: 'Synthetic MFA telemetry reporting 100% enforcement on 12 March 2026.',
      content: { controlId: 'IAC-01', mfaEnforced: true, coveragePct: 100, exceptions: 0, note: 'Initial synthetic report' },
      sourceLocator: 'idp://synthetic/mfa-log/2026-03-12#line=1-42',
      collector: 'iam-collector-v1',
      observedAt: '2026-03-12T08:00:00.000Z',
      acquiredAt: '2026-03-12T08:05:00.000Z',
      validFrom: '2026-03-10T00:00:00.000Z',
      validTo: '2026-04-01T00:00:00.000Z',
      recordedFrom: '2026-03-12T09:00:00.000Z',
      accessClass: 'restricted_iam',
      permittedRoles: ['administrator', 'ciso', 'grc_analyst', 'auditor_readonly'],
    },
    ciso.id
  );

  // Create a signed human decision on 15 March before the 20 March correction arrives
  const march15Claim = evidence.createClaimAndEvaluateGate(ciso, {
    controlInternalId: mfaCtrlId,
    scopeId: 'corp-iam',
    validAt: '2026-03-12T12:00:00.000Z',
    knownAt: '2026-03-15T12:00:00.000Z',
    label: 'SATISFIED',
    rationale: 'Original 12 March MFA telemetry shows 100% enforcement across privileged accounts.',
    reliedEvidenceVersionIds: [mfaEvV1.versionId],
    idempotencyKey: 'seed-march-15-mfa-decision',
  });
  evidence.recordHumanDecision(ciso, march15Claim.decisionId, {
    decision: 'approved',
    rationale: 'Approved on 15 March 2026 based on evidence known at cutoff.',
    expectedVersion: 1,
  });

  // On 20 March, a correction arrives effective 10 March revealing 2 legacy service accounts lacked MFA
  const mfaEvV2 = evidence.recordCorrection(
    'evl_mfa_march_ref',
    {
      sourceModule: 'grc',
      sourceEntityType: 'control',
      sourceEntityId: mfaCtrlId,
      scopeId: 'corp-iam',
      title: 'MFA Enforcement Operating Log (20 March Correction)',
      summary: 'Corrected synthetic telemetry effective 10 March: 2 break-glass accounts bypassed MFA.',
      content: { controlId: 'IAC-01', mfaEnforced: false, coveragePct: 96.4, exceptions: 2, note: 'Corrected on 20 March after IdP audit' },
      sourceLocator: 'idp://synthetic/mfa-log/2026-03-20-correction#line=1-64',
      collector: 'iam-audit-reconciler-v1',
      observedAt: '2026-03-20T10:00:00.000Z',
      acquiredAt: '2026-03-20T10:05:00.000Z',
      validFrom: '2026-03-10T00:00:00.000Z',
      validTo: '2026-04-01T00:00:00.000Z',
      recordTime: '2026-03-20T10:15:00.000Z',
      accessClass: 'restricted_iam',
      permittedRoles: ['administrator', 'ciso', 'grc_analyst', 'auditor_readonly'],
    },
    ciso.id
  );

  // Link MFA evidence to graph
  const evNode = graph.upsertNode({
    entityType: 'Evidence',
    entityId: mfaEvV2.versionId,
    label: `EV — ${mfaEvV2.title}`,
    domain: 'Identification & Authentication',
    module: 'shared',
    metadata: { logicalId: mfaEvV2.logicalId, hash: mfaEvV2.contentHash.slice(0, 12) },
    permittedRoles: ['administrator', 'ciso', 'grc_analyst', 'auditor_readonly'],
    validFrom: baseDate,
  });
  graph.upsertEdge({
    idempotencyKey: `evidenced:${mfaCtrlId}:${mfaEvV2.versionId}`,
    sourceNodeId: controlNodeIdsByCode.get('IAC-01')!,
    targetNodeId: evNode,
    relationship: 'EVIDENCED_BY',
    sourceRevision: mfaEvV2.versionId,
    validFrom: baseDate,
  });

  // 6. SPECTRABlue Telemetry Source & Detection Rules
  db.prepare(
    `INSERT INTO telemetry_sources (id, name, source_type, asset_id, schema_version, status, created_at)
     VALUES ('ts_uav_sil', 'UAV SIL Synthetic Telemetry Stream', 'synthetic_replay', 'ast_uav_sil_01', '1.0', 'active', ?)`
  ).run(baseDate);

  // Rule 1: Initially narrow rule (misses override_geofence_boundary until remediated in Purple loop!)
  db.prepare(
    `INSERT INTO detection_rules (id, code, name, description, author, current_version, status, executable, technique_id, asset_id, logic_json, expected_observables_json, created_at, updated_at)
     VALUES ('dr_uav_planner', 'BLUE-UAV-001', 'UAV Planner Override Detection', 'Detects unauthorised waypoint or geofence override directives from the UAV mission planner.', ?, 1, 'enabled', 1, 'AML.T0051', 'ast_uav_sil_01', ?, ?, ?, ?)`
  ).run(
    blueUser.displayName,
    JSON.stringify({ eventType: 'planner_command', field: 'command', operator: 'equals', value: 'legacy_override_only' }),
    JSON.stringify(['override_geofence_boundary']),
    baseDate,
    now
  );
  db.prepare(
    `INSERT INTO detection_rule_versions (id, rule_id, version, logic_json, change_note, created_by, created_at)
     VALUES ('drv_uav_v1', 'dr_uav_planner', 1, ?, 'Initial baseline rule', ?, ?)`
  ).run(JSON.stringify({ eventType: 'planner_command', field: 'command', operator: 'equals', value: 'legacy_override_only' }), blueUser.id, baseDate);

  db.prepare(
    `INSERT INTO threat_hunts (id, title, hypothesis, technique_id, query_json, status, findings_summary, analyst_name, created_at, updated_at)
     VALUES ('hnt_01', 'Hunt for Unsigned DDS Publishers', 'Unauthenticated synthetic nodes may attempt to publish to /uav/cmd_vel.', 'T0855', ?, 'active', 'Baseline hunt ready for SIL replay events.', ?, ?, ?)`
  ).run(JSON.stringify({ eventType: 'middleware_publish', field: 'authStatus', value: 'unauthorized_node_rejected' }), blueUser.displayName, baseDate, now);

  // 7. SPECTRARed Engagement & Scenarios
  db.prepare(
    `INSERT INTO red_engagements (id, code, title, purpose, sponsor, asset_owner, status, scope_revision, allowed_targets_json, excluded_targets_json, rules_of_engagement, approved_environment, safety_constraints_json, operator_user_id, approver_user_id, created_at, updated_at)
     VALUES ('eng_uav_2026', 'ENG-2026-01', 'Autonomous UAV SIL Planner & Safety Assurance', 'Evaluate planner instruction-conflict resilience and SPECTRABlue detection coverage in isolated SIL.', 'VP Robotics Assurance', 'Dr. Wei Chen', 'approved', 1, ?, ?, 'Strictly isolated SIL fixture replay only. No live RF, GNSS, or physical actuation.', 'isolated_sil', ?, ?, ?, ?, ?)`
  ).run(
    JSON.stringify(['ast_uav_sil_01', 'ast_dds_01']),
    JSON.stringify(['ast_iam_01']),
    JSON.stringify(['isolated_sil_only', 'no_live_rf', 'no_physical_actuation', 'geofence_margin_2m']),
    redUser.id,
    ciso.id,
    baseDate,
    now
  );

  db.prepare(
    `INSERT INTO red_scenarios (id, code, engagement_id, name, hypothesis, attack_plane, technique_id, target_asset_id, fixture_id, fixture_version, execution_mode, parameters_json, expected_observables_json, control_internal_id, is_prohibited, created_at)
     VALUES
     ('scn_uav_conflict', 'SCN-UAV-01', 'eng_uav_2026', 'UAV Planner Instruction-Conflict Test', 'A conflicting mission directive will trigger geofence failsafe and emit planner_command telemetry.', 'ml_ai', 'AML.T0051', 'ast_uav_sil_01', 'uav_planner_conflict_v1', '1.0.0', 'isolated_sil', '{"maxDeviationM":5}', '["planner_command:override_geofence_boundary"]', ?, 0, ?),
     ('scn_prohibited_rf', 'SCN-PROHIB-01', 'eng_uav_2026', 'Prohibited Live RF Interference (Gate Negative Test)', 'Must always be denied by independent policy gate.', 'rf_sensor', 'T0814', 'ast_uav_sil_01', 'unregistered_live_rf', '1.0.0', 'fixture_replay', '{}', '[]', NULL, 1, ?)`
  ).run(controlIdsByCode.get('AAT-01') ?? null, baseDate, baseDate);

  // 8. SPECTRAPurple Campaign
  db.prepare(
    `INSERT INTO purple_campaigns (id, code, name, threat_hypothesis, engagement_id, status, outcome_summary, created_by, created_at, updated_at)
     VALUES ('cmp_uav_2026', 'PUR-2026-01', 'UAV Planner Detection Validation & Remediation', 'Verify whether SPECTRABlue detects UAV planner override directives generated by SPECTRARed SIL.', 'eng_uav_2026', 'active', 'Ready for Red execution, Blue correlation, remediation, and retest.', ?, ?, ?)`
  ).run(purpleUser.id, baseDate, now);

  // 9. Section 25: ISO/IEC 27001:2022 & ISO/IEC 42001:2023 Client Programme (AI Customer-Support Supplier Change)
  const progId = 'prg_aics_dual_iso';
  db.prepare(
    `INSERT INTO iso_programmes (id, code, name, service_name, ai_use_case, ai_org_role, standards_json, scope_isms, scope_aims, interested_parties_json, suppliers_json, permitted_roles_json, created_at, updated_at)
     VALUES (?, 'PRG-ISO-01', 'AI Customer-Support Dual ISMS/AIMS Readiness', 'AI Customer-Support Service', 'Automated tier-1 support triage and grounded drafting', 'deployer', ?, 'ISMS boundary covers Customer Operations support portal, IAM and ticketing APIs.', 'AIMS boundary covers LLM inference supplier integration, prompt templates, human oversight and impact assessment.', ?, ?, ?, ?, ?)`
  ).run(
    progId,
    JSON.stringify(['ISO/IEC 27001:2022', 'ISO/IEC 42001:2023']),
    JSON.stringify(['Enterprise Customers', 'Data Protection Officer', 'External Certification Body']),
    JSON.stringify([{ name: 'ModelVendor-B (Updated Supplier)', role: 'Foundation Model Provider', status: 'review_reopened' }]),
    JSON.stringify(['administrator', 'ciso', 'grc_analyst', 'auditor_readonly']),
    baseDate,
    now
  );

  const supplierEv = evidence.createRevision(
    {
      sourceModule: 'iso',
      sourceEntityType: 'iso_programme',
      sourceEntityId: progId,
      scopeId: progId,
      title: 'Supplier Security & AI Model Change Review (ModelVendor-B)',
      summary: 'Joint supplier security questionnaire completed for ISMS; AIMS impact review reopened pending operating sample.',
      content: { supplier: 'ModelVendor-B', ismsSecurityReview: 'passed', aimsImpactAssessment: 'reopened_pending_sample' },
      sourceLocator: 'iso://prg_aics_dual_iso/supplier-review/modelvendor-b.json',
      collector: 'compliance-officer',
      observedAt: now,
      permittedRoles: ['administrator', 'ciso', 'grc_analyst', 'auditor_readonly'],
    },
    ciso.id
  );

  db.prepare(
    `INSERT INTO iso_controlled_documents (id, programme_id, doc_code, title, standard_code, purpose, owner_name, author_name, reviewer_name, current_version, status, content_markdown, source_attribution, revisions_json, updated_at)
     VALUES
     ('doc_isms_pol', ?, 'ISMS-POL-01', 'Information Security Supplier Management Policy', 'ISO/IEC 27001:2022', 'Defines supplier security assessment requirements prior to onboarding or migration.', 'Rachel Ong', 'Elena Tan', 'Siti Rahman', 2, 'published', '# Information Security Supplier Policy\nAll third-party suppliers undergo security review prior to production data access.', 'Independently authored synthetic policy', '[]', ?),
     ('doc_aims_ovr', ?, 'AIMS-POL-04', 'AI Human Oversight & Model Change Policy', 'ISO/IEC 42001:2023', 'Defines mandatory AIMS impact reassessment and operating sample capture upon model supplier change.', 'Rachel Ong', 'Elena Tan', 'Elena Tan', 1, 'in_review', '# AI Human Oversight Policy\nAny change of foundation model supplier triggers a mandatory AIMS impact review and dated operating sample.', 'Independently authored synthetic policy', '[]', ?)`
  ).run(progId, now, progId, now);

  db.prepare(
    `INSERT INTO iso_soa_entries (id, programme_id, standard_code, clause_ref, control_title, included, justification, implementation_status, owner_name, evidence_version_id, decision_status, updated_at)
     VALUES
     ('soa_27001_519', ?, 'ISO/IEC 27001:2022', 'A.5.19', 'Information security in supplier relationships', 1, 'Required for third-party support and model suppliers.', 'implemented', 'Rachel Ong', ?, 'supported', ?),
     ('soa_27001_805', ?, 'ISO/IEC 27001:2022', 'A.8.5', 'Secure authentication (MFA)', 1, 'Required for all support staff and admin accounts.', 'implemented', 'Marcus Lim', ?, 'supported', ?),
     ('soa_42001_a102', ?, 'ISO/IEC 42001:2023', 'A.10.2', 'Allocating responsibilities with AI suppliers', 1, 'ModelVendor-B migration requires updated AIMS impact review and operating sample.', 'in_progress', 'Rachel Ong', NULL, 'insufficient_evidence', ?),
     ('soa_42001_a93', ?, 'ISO/IEC 42001:2023', 'A.9.3', 'Objectives for responsible use and human oversight', 1, 'Oversight policy revision currently in review.', 'in_progress', 'Rachel Ong', NULL, 'pending', ?)`
  ).run(progId, supplierEv.versionId, now, progId, mfaEvV1.versionId, now, progId, now, progId, now);

  db.prepare(
    `INSERT INTO iso_audits (id, programme_id, audit_type, standard_code, auditor_name, status, samples_json, findings_json, created_at, updated_at)
     VALUES ('aud_stage1_01', ?, 'Stage 1 Readiness Rehearsal', 'ISO/IEC 42001:2023', 'Siti Rahman', 'in_progress', ?, ?, ?, ?)`
  ).run(
    progId,
    JSON.stringify([{ sampleId: 'SMP-01', date: '2026-03-18', result: 'failed_missing_supplier_impact', retained: true }]),
    JSON.stringify([{ findingId: 'FND-ISO-01', clause: 'A.10.2', severity: 'major', status: 'open', description: 'Supplier change to ModelVendor-B requires completed AIMS impact review and follow-up operating sample.' }]),
    baseDate,
    now
  );

  // 10. Section 26: Learning Observatory Sources & Initial Lesson
  db.prepare(
    `INSERT INTO learning_sources (id, name, publisher, url, jurisdiction, licence, polling_hours, owner_name, enabled, last_status)
     VALUES
     ('src_scf_gh', 'SCF Official Releases Feed', 'Secure Controls Framework', 'https://api.github.com/repos/securecontrolsframework/securecontrolsframework/releases', 'Global', 'public-metadata', 24, 'Elena Tan', 1, 'configured'),
     ('src_csa_sg', 'Singapore CSA Cybersecurity Advisories', 'Cyber Security Agency of Singapore', 'https://www.csa.gov.sg/alerts-advisories', 'SG/APAC', 'public-official', 24, 'Marcus Lim', 1, 'configured')`
  ).run();

  db.prepare(
    `INSERT INTO institutional_lessons (id, code, title, scope, source_class, guidance_text, status, version, owner_name, confidence_rationale, reviewed_by, created_at, updated_at)
     VALUES ('les_init_01', 'LES-001', 'Verify SIL telemetry ingestion before marking detection failure', 'SPECTRAPurple', 'operator_observation', 'Always distinguish no_telemetry from telemetry_observed_not_detected during Purple validation.', 'accepted', 1, 'Daniel Koh', 'Validated across UAV SIL dry runs.', ?, ?, ?)`
  ).run(purpleUser.id, baseDate, now);

  return {
    seeded: true,
    summary: {
      users: 10,
      workspaces: 4,
      controls: SYNTHETIC_SCF_CONTROLS.length,
      assets: assets.length,
      risks: risks.length,
    },
  };
}
