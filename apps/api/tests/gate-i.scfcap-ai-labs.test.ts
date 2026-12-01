import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createApp, type AppContext } from '../src/app.js';
import { seedDatabase } from '../src/db/seed.js';
import { OSCAL_DOCUMENT_TYPES } from '../src/services/oscal.service.js';

const WORKBOOK_PATH = path.resolve(
  import.meta.dirname,
  '../../../data/catalogs/secure-controls-framework-scf-2026-3.xlsx',
);

describe('Gate I · SCF-CAP 3PAO Certification, 3-Tier Keyless AI, 6 SCF Connect Labs & Reports/Atlas', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let cisoToken: string;
  let assessorToken: string;
  let qcToken: string;
  let auditorToken: string;
  let restrictedToken: string;
  let vendorToken: string;

  async function login(email: string): Promise<string> {
    const res = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email, password: 'CISOTeam2026!' });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cisoteam-v5-gate-i-'));
    const config = loadConfig({
      dataDir: tmpDir,
      databasePath: path.join(tmpDir, 'cisoteam-v5-gate-i.db'),
      evidenceDir: path.join(tmpDir, 'evidence'),
      omlxBaseUrl: 'http://127.0.0.1:19999/v1',
      demoMode: true,
    });
    ctx = createApp(config);
    await seedDatabase(ctx.db, config);
    await ctx.services.scfImporter.importFromFile(WORKBOOK_PATH);

    cisoToken = await login('ciso@spectra.local');
    assessorToken = await login('assessor@cyber3pao.local');
    qcToken = await login('qc@cyber3pao.local');
    auditorToken = await login('auditor@spectra.local');
    restrictedToken = await login('restricted@spectra.local');
    vendorToken = await login('vendor@acme-cloud.local');
  }, 60_000);

  afterAll(() => {
    ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // ==========================================================================
  // 1. SCF-CAP 3PAO CERTIFICATION LIFECYCLE & SoD QC GATE
  // ==========================================================================
  it('SCF-CAP: 1PD SHA-256 sign -> 3PAO EIT/Clarification/Back-Brief -> SoD blocks assessor 403 -> QC approves -> 3-yr cert -> 180-day clock suspends', async () => {
    // Phase 1: 1PD readiness + cryptographic SHA-256 attestation
    const readinessRes = await request(ctx.app)
      .get('/api/scf-cap/1pd/readiness')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(readinessRes.status).toBe(200);
    expect(readinessRes.body.workspaceId).toBe('ws_spectra_osa');

    const attestRes = await request(ctx.app)
      .post('/api/scf-cap/1pd/attest')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        track: 'SCF CORE Fundamentals',
        attestorName: 'Chief Information Security Officer',
        statement: 'We attest readiness for SCF-CAP conformity assessment.',
      });
    expect(attestRes.status).toBe(201);
    expect(attestRes.body.signatureSha256).toMatch(/^[a-f0-9]{64}$/);
    const onePdId = attestRes.body.id as string;

    // Phase 2: Initiate 3PAO assessment linking ws_spectra_osa -> ws_3pao_cyber
    const createRes = await request(ctx.app)
      .post('/api/scf-cap/assessments')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        onePdId,
        track: 'SCF CORE Fundamentals',
        threePaoWorkspaceId: 'ws_3pao_cyber',
      });
    expect(createRes.status).toBe(201);
    const assessmentId = createRes.body.id as string;

    // 3PAO Assessor views Assessor Portal dashboard
    const dashRes = await request(ctx.app)
      .get('/api/assessor-portal/dashboard')
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber');
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.assessmentId).toBe(assessmentId);
    expect(dashRes.body.aoQueue.length).toBeGreaterThan(0);

    // 3PAO Assessor records EIT workpaper
    const eitRes = await request(ctx.app)
      .post(`/api/assessor-portal/assessments/${assessmentId}/eit`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({
        aoId: 'GOV-01_A01',
        method: 'examine',
        result: 'met',
        notes: 'Verified signed governance policy charter.',
      });
    expect(eitRes.status).toBe(201);
    expect(eitRes.body.status).toBe('met');

    // 3PAO Assessor issues Clarification Request & logs Back-Brief
    const clrRes = await request(ctx.app)
      .post(`/api/assessor-portal/assessments/${assessmentId}/clarifications`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ aoId: 'GOV-01_A01', question: 'Please provide board approval date.' });
    expect(clrRes.status).toBe(201);
    const clarificationId = clrRes.body.id as string;

    const bbRes = await request(ctx.app)
      .post(`/api/assessor-portal/assessments/${assessmentId}/back-briefs`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ cadence: 'daily', summary: 'Day 1 EIT review complete; 1 clarification issued.' });
    expect(bbRes.status).toBe(201);

    // OSA CISO resolves Clarification Request
    const resolveRes = await request(ctx.app)
      .post(`/api/scf-cap/assessments/${assessmentId}/clarifications/${clarificationId}/resolve`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ response: 'Board approved on 2026-01-15 (minutes uploaded to evidence vault).' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.status).toBe('resolved');

    // ENFORCED SoD QC GATE: 3pao_assessor MUST be blocked (403) on BOTH aliases
    const sodBlocked1 = await request(ctx.app)
      .post(`/api/assessor-portal/assessments/${assessmentId}/qc-approve`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ decision: 'approved', notes: 'Self-approving attempt' });
    expect(sodBlocked1.status).toBe(403);

    const sodBlocked2 = await request(ctx.app)
      .post(`/api/scf-cap/assessments/${assessmentId}/qc-approve`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ qcNotes: 'Self-approving attempt via alias' });
    expect(sodBlocked2.status).toBe(403);

    // Independent 3pao_qc_reviewer approves QC and issues 3-Year SCF Certified™ Certificate
    const qcRes = await request(ctx.app)
      .post(`/api/assessor-portal/assessments/${assessmentId}/qc-approve`)
      .set('Authorization', `Bearer ${qcToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({
        decision: 'approved',
        notes: 'Independent QC review passed with 100% workpaper verification.',
        issueCertificate: true,
      });
    expect(qcRes.status).toBe(200);
    expect(qcRes.body.qcApproved).toBe(true);
    expect(qcRes.body.certificate).toBeDefined();
    expect(qcRes.body.certificate.designation).toContain('SCF Certified');
    expect(qcRes.body.certificate.validityYears).toBe(3);

    const issuedMs = new Date(qcRes.body.certificate.issuedAt).getTime();
    const expiresMs = new Date(qcRes.body.certificate.expiresAt).getTime();
    const diffDays = Math.round((expiresMs - issuedMs) / 86_400_000);
    expect(diffDays).toBe(1095);

    // Surveillance & 180-Day Remediation Clock
    const openedAt = '2026-06-01T00:00:00.000Z';
    const defRes = await request(ctx.app)
      .post('/api/scf-cap/surveillance/deficiencies')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        scfId: 'MON-01',
        description: 'Annual 1PD detected SIEM log retention gap on staging cluster.',
        openedAt,
      });
    expect(defRes.status).toBe(201);
    const dueMs = new Date(defRes.body.remediationDue).getTime();
    expect(Math.round((dueMs - new Date(openedAt).getTime()) / 86_400_000)).toBe(180);

    // Clock check BEFORE 180 days -> still active
    const clockBefore = await request(ctx.app)
      .post('/api/scf-cap/surveillance/evaluate-clock')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ asOfDate: '2026-09-01T00:00:00.000Z' });
    expect(clockBefore.status).toBe(200);
    expect(clockBefore.body.certificateStatus).toBe('active');
    expect(clockBefore.body.suspended).toBe(false);

    // Clock check AFTER 180 days -> transitions to suspended!
    const clockAfter = await request(ctx.app)
      .post('/api/scf-cap/surveillance/evaluate-clock')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ asOfDate: '2026-12-15T00:00:00.000Z' });
    expect(clockAfter.status).toBe(200);
    expect(clockAfter.body.certificateStatus).toBe('suspended');
    expect(clockAfter.body.suspended).toBe(true);
    expect(clockAfter.body.expiredDeficiencies).toBeGreaterThanOrEqual(1);
  });

  // ==========================================================================
  // 2. 3-TIER KEYLESS AI ENGINE & GLOBAL FTS5 SEARCH (ZERO GEMINI_API_KEY)
  // ==========================================================================
  it('Keyless AI: works with GEMINI_API_KEY unset AND poisoned; SSE stream, RBAC retrieval, Google OAuth contract & FTS5 search', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    try {
      // Test with unset GEMINI_API_KEY
      delete process.env.GEMINI_API_KEY;
      const statusUnset = await request(ctx.app)
        .get('/api/ai/status')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa');
      expect(statusUnset.status).toBe(200);
      expect(statusUnset.body.apiKeyRequired).toBe(false);
      expect(statusUnset.body.zeroKeyMode).toBe(true);
      expect(statusUnset.body.tiers.tier3ScfEngine.active).toBe(true);
      expect(statusUnset.body.tiers.tier3ScfEngine.controlsCount).toBe(1591);

      // Test with poisoned GEMINI_API_KEY
      process.env.GEMINI_API_KEY = 'dummy-poison';
      const statusPoisoned = await request(ctx.app)
        .get('/api/ai/status')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa');
      expect(statusPoisoned.status).toBe(200);
      expect(statusPoisoned.body.apiKeyRequired).toBe(false);

      // Google OAuth/ADC keyless status contract
      const gStatus = await request(ctx.app)
        .get('/api/ai/google-auth/status')
        .set('Authorization', `Bearer ${cisoToken}`);
      expect(gStatus.status).toBe(200);
      expect(gStatus.body.apiKeyRequired).toBe(false);

      // RBAC-filtered retrieval for CISO vs restricted_viewer
      const cisoRet = await request(ctx.app)
        .post('/api/ai/retrieve')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send({ query: 'cryptographic key management and access control' });
      expect(cisoRet.status).toBe(200);
      expect(cisoRet.body.citations.length).toBeGreaterThan(0);
      expect(cisoRet.body.contextText.length).toBeGreaterThan(20);

      const restrictedRet = await request(ctx.app)
        .post('/api/ai/retrieve')
        .set('Authorization', `Bearer ${restrictedToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send({ query: 'restricted_iam privileged credentials' });
      expect(restrictedRet.status).toBe(200);
      expect(JSON.stringify(restrictedRet.body)).not.toContain('restricted_iam');

      // Tier 3 Chat & SSE Streaming
      const chatRes = await request(ctx.app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send({ message: 'Which SCF controls cover multi-factor authentication and encryption?' });
      expect(chatRes.status).toBe(200);
      expect(chatRes.body.tier).toBe('tier3_scf_engine');
      expect(chatRes.body.citations.length).toBeGreaterThan(0);
      expect(chatRes.body.content).toContain('Degraded Grounded Retrieval Mode');

      const streamRes = await request(ctx.app)
        .post('/api/ai/chat/stream')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send({ message: 'Summarize cryptographic controls in SCF 2026.3' });
      expect(streamRes.status).toBe(200);
      expect(streamRes.headers['content-type']).toContain('text/event-stream');
      expect(streamRes.text).toContain('"type":"token"');
      expect(streamRes.text).toContain('"type":"citations"');
      expect(streamRes.text).toContain('"type":"done"');

      // vendor_user strictly blocked (403)
      const vendorChat = await request(ctx.app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${vendorToken}`)
        .send({ message: 'Show internal controls' });
      expect(vendorChat.status).toBe(403);

      const vendorSearch = await request(ctx.app)
        .get('/api/search/global?q=cryptographic')
        .set('Authorization', `Bearer ${vendorToken}`);
      expect(vendorSearch.status).toBe(403);

      // Global FTS5 search + special-character injection safety
      const searchRes = await request(ctx.app)
        .get('/api/search/global?q=cryptographic')
        .set('Authorization', `Bearer ${cisoToken}`);
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.controls.length).toBeGreaterThan(0);
      expect(searchRes.body.results.length).toBeGreaterThan(0);
      expect(searchRes.body.items.length).toBe(searchRes.body.results.length);

      const nastySearch = await request(ctx.app)
        .get(`/api/search/global?q=${encodeURIComponent('"IAC-01" OR (NOT *) ^:\u0000')}`)
        .set('Authorization', `Bearer ${cisoToken}`);
      expect(nastySearch.status).toBe(200);
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  // ==========================================================================
  // 3. ALL 6 SCF CONNECT LABS & NIST OSCAL 1.1.2 BIDIRECTIONAL HUB
  // ==========================================================================
  it('All 6 SCF Connect Labs: SCF/CMMC Policy Mappers, CMMC Triage Buddy, CMMC L1 (58 AOs), AuditGremlin SPRS (-203..+110), OSCAL 1.1.2 (all 7 doc types)', async () => {
    const samplePolicy = [
      '# Access Control & Multi-Factor Authentication Policy',
      'All privileged and remote users must authenticate using phishing-resistant multi-factor authentication (MFA) prior to accessing organizational systems.',
      '# Cryptographic Protection Standard',
      'Controlled Unclassified Information (CUI) and sensitive data at rest and in transit must be protected using FIPS 140-3 validated cryptographic modules.',
      '# Incident Response & Continuous Monitoring',
      'Security logs must be centrally collected, correlated in real time, and retained for 365 days with an incident response plan tested annually.',
    ].join('\n\n');

    // Lab 1: SCF Policy Mapper + Promote
    const scfMapRes = await request(ctx.app)
      .post('/api/labs/scf-policy-mapper/analyze')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ title: 'Enterprise Security Policy', content: samplePolicy });
    expect(scfMapRes.status).toBe(200);
    expect(scfMapRes.body.mappings.length).toBeGreaterThan(0);
    expect(scfMapRes.body.domainHeatmap.length).toBeGreaterThan(0);

    const promoteRes = await request(ctx.app)
      .post('/api/labs/scf-policy-mapper/promote')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ runId: scfMapRes.body.runId });
    expect(promoteRes.status).toBe(201);
    expect(promoteRes.body.promoted).toBe(true);
    expect(promoteRes.body.policyId).toMatch(/^wpol_/);

    // Lab 2: CMMC Policy Mapper
    const cmmcMapRes = await request(ctx.app)
      .post('/api/labs/cmmc-policy-mapper/analyze')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ title: 'CUI Security Policy', content: samplePolicy, level: 'both' });
    expect(cmmcMapRes.status).toBe(200);
    expect(cmmcMapRes.body.mappings.length).toBeGreaterThan(0);
    expect(cmmcMapRes.body.practices.length).toBeGreaterThan(0);

    // Lab 3: CMMC Triage Buddy (CUI + DFARS -> L2 C3PAO + workspace scope provisioning)
    const triageRes = await request(ctx.app)
      .post('/api/labs/cmmc-triage/evaluate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        hasDodContracts: true,
        handlesFci: true,
        handlesCui: true,
        dfarsClauses: ['252.204-7012', '252.204-7019', '252.204-7021'],
        usesCloudForCui: true,
        fedrampModerateEquivalent: true,
        subcontractorFlowdown: true,
        provisionWorkspaceScope: true,
      });
    expect(triageRes.status).toBe(200);
    expect(triageRes.body.recommendedLevel).toBe('L2 C3PAO');
    expect(triageRes.body.workspaceScopeProvisioned).toBe(true);
    expect(triageRes.body.provisionedControls).toBeGreaterThanOrEqual(110);

    // Lab 4: CMMC Level 1 Assessment Tool (EXACT 58 AOs + affirmation)
    const cmmcL1Res = await request(ctx.app)
      .get('/api/labs/cmmc-l1/objectives')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(cmmcL1Res.status).toBe(200);
    expect(cmmcL1Res.body.total).toBe(58);
    expect(cmmcL1Res.body.items.length).toBe(58);

    const affirmRes = await request(ctx.app)
      .post('/api/labs/cmmc-l1/affirmation')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ seniorOfficial: 'Jane Doe, CISO', allMet: true });
    expect(affirmRes.status).toBe(201);
    expect(affirmRes.body.allMet).toBe(true);
    expect(affirmRes.body.reportMarkdown).toContain('CMMC 2.0 Level 1');

    // Lab 5: AuditGremlin — EXACT DoD SPRS Score Math (-203..+110), SSP, 180-Day POA&M
    const sprsUnmet = await request(ctx.app)
      .post('/api/labs/audit-gremlin/sprs')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ mode: 'all_unmet' });
    expect(sprsUnmet.status).toBe(200);
    expect(sprsUnmet.body.totalPractices).toBe(110);
    expect(sprsUnmet.body.sprsScore).toBe(-203);

    const sprsMet = await request(ctx.app)
      .post('/api/labs/audit-gremlin/sprs')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ mode: 'all_met' });
    expect(sprsMet.status).toBe(200);
    expect(sprsMet.body.sprsScore).toBe(110);

    // Partial deduction check: all met except 3.5.3 (partial = -3) & 3.13.11 (partial = -3) => 110 - 6 = 104
    const allMetStatuses: Record<string, 'met' | 'partial'> = {};
    for (const item of sprsMet.body.breakdown as Array<{ practiceId: string }>) {
      allMetStatuses[item.practiceId] = 'met';
    }
    allMetStatuses['3.5.3'] = 'partial';
    allMetStatuses['3.13.11'] = 'partial';
    const sprsPartial = await request(ctx.app)
      .post('/api/labs/audit-gremlin/sprs')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ mode: 'workspace_current', practiceStatuses: allMetStatuses });
    expect(sprsPartial.status).toBe(200);
    expect(sprsPartial.body.sprsScore).toBe(104);

    const sspRes = await request(ctx.app)
      .post('/api/labs/audit-gremlin/ssp')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ systemName: 'SPECTRA CUI Enclave', cmmcLevel: 'L2 C3PAO' });
    expect(sspRes.status).toBe(201);
    expect(sspRes.body.controls.length).toBe(110);

    const poamRes = await request(ctx.app)
      .post('/api/labs/audit-gremlin/poam')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        practiceId: '3.13.11',
        scfId: 'CRY-01',
        weakness: 'Non-FIPS cipher suite enabled on legacy API gateway',
        remediationPlan: 'Enable FIPS 140-3 mode and rotate TLS certificates',
      });
    expect(poamRes.status).toBe(201);
    expect(poamRes.body.closeoutWindowDays).toBe(180);

    // Lab 6: NIST OSCAL 1.1.2 Export & Import Round-Trip for ALL 7 Document Types
    for (const docType of OSCAL_DOCUMENT_TYPES) {
      const expRes = await request(ctx.app)
        .get(`/api/labs/oscal/export?type=${docType}`)
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa');
      expect(expRes.status).toBe(200);
      expect(expRes.body[docType]).toBeDefined();
      expect(expRes.body[docType].uuid.length).toBe(36);
      expect(expRes.body[docType].metadata['oscal-version']).toBe('1.1.2');

      if (docType === 'system-security-plan') {
        expect(expRes.body[docType]['system-implementation']).toBeDefined();
        expect(expRes.body[docType]['control-implementation']).toBeDefined();
      }

      const impRes = await request(ctx.app)
        .post('/api/labs/oscal/import')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send({ document: expRes.body });
      expect(impRes.status).toBe(201);
      expect(impRes.body.valid).toBe(true);
      expect(impRes.body.imported).toBe(true);
      expect(impRes.body.documentType).toBe(docType);
    }

    // Malformed OSCAL rejected with HTTP 400 + diagnostics array
    const badOscal = await request(ctx.app)
      .post('/api/labs/oscal/import')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ document: { catalog: { uuid: 'bad', metadata: { 'oscal-version': '0.9.0' } } } });
    expect(badOscal.status).toBe(400);
    expect(Array.isArray(badOscal.body.diagnostics)).toBe(true);
    expect(badOscal.body.diagnostics.length).toBeGreaterThan(0);
  });

  // ==========================================================================
  // 4. EXECUTIVE REPORTS, 6-FORMAT EVIDENCE BINDER & 1,591-NODE CONTROL ATLAS
  // ==========================================================================
  it('Reports & Atlas: Executive/Statistical reports, 6-format Evidence Binder (ZIP/XLSX/CSV/JSON/MD/HTML), 1,591-node Atlas & Neighborhood', async () => {
    // Executive report accessible by both CISO and auditor_readonly
    const execRes = await request(ctx.app)
      .get('/api/reports/executive')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(execRes.status).toBe(200);
    expect(execRes.body.workspaceId).toBe('ws_spectra_osa');
    expect(execRes.body.domainMaturity.length).toBe(34);
    expect(execRes.body.catalogCounts.controls).toBe(1591);
    expect(execRes.body.catalogCounts.domains).toBe(34);

    // Statistical report builder
    const statRes = await request(ctx.app)
      .post('/api/reports/statistical')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ includeDomains: true, includeFrameworks: true, includeMateriality: true });
    expect(statRes.status).toBe(200);
    expect(statRes.body.domains.length).toBe(34);
    expect(statRes.body.materiality.thresholds.pretaxIncome5Pct).toBeGreaterThan(0);

    // Auditor Evidence Binder — all 6 formats verified for byte validity
    const zipRes = await request(ctx.app)
      .get('/api/reports/evidence-binder?format=zip')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(zipRes.status).toBe(200);
    const zipBuf = zipRes.body as Buffer;
    expect(zipBuf.subarray(0, 2).toString('utf8')).toBe('PK');
    const parsedZip = await JSZip.loadAsync(zipBuf);
    expect(parsedZip.file('manifest.json')).not.toBeNull();
    expect(parsedZip.file('executive-summary.md')).not.toBeNull();

    const xlsxRes = await request(ctx.app)
      .get('/api/reports/evidence-binder?format=xlsx')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsxRes.status).toBe(200);
    const xlsxBuf = xlsxRes.body as Buffer;
    expect(xlsxBuf.subarray(0, 2).toString('utf8')).toBe('PK');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
    expect(wb.worksheets.length).toBeGreaterThanOrEqual(4);

    for (const fmt of ['csv', 'json', 'md', 'html'] as const) {
      const res = await request(ctx.app)
        .get(`/api/reports/evidence-binder?format=${fmt}`)
        .set('Authorization', `Bearer ${auditorToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa');
      expect(res.status).toBe(200);
      if (fmt === 'html') expect(res.text).toContain('<html');
      if (fmt === 'md') expect(res.text).toContain('# CISOTeam v5.0 Auditor Evidence Binder');
      if (fmt === 'csv') expect(res.text).toContain('scf_id,domain_id');
      if (fmt === 'json') expect(res.body.manifest.workspaceId).toBe('ws_spectra_osa');
    }

    // 1,591-Node Control Atlas (parameterless defaults to maxNodes=2500 -> 2,005 catalog nodes)
    const atlasRes = await request(ctx.app)
      .get('/api/graph/atlas')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(atlasRes.status).toBe(200);
    expect(atlasRes.body.nodes.length).toBeGreaterThanOrEqual(1591);
    expect(atlasRes.body.totalPermittedNodes).toBe(2005);

    // Neighborhood accepts BOTH prefixed (ctrl:GOV-01) and unprefixed (GOV-01)
    const nbPrefixed = await request(ctx.app)
      .get('/api/graph/neighborhood?nodeId=ctrl:GOV-01')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(nbPrefixed.status).toBe(200);
    expect(nbPrefixed.body.node.entityId).toBe('GOV-01');
    expect(nbPrefixed.body.edges.length).toBeGreaterThan(0);

    const nbUnprefixed = await request(ctx.app)
      .get('/api/graph/neighborhood?nodeId=GOV-01')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(nbUnprefixed.status).toBe(200);
    expect(nbUnprefixed.body.node.entityId).toBe('GOV-01');
    expect(nbUnprefixed.body.edges.length).toBeGreaterThan(0);
  });

  // ==========================================================================
  // 5. CHALLENGER REGRESSION: AI RBAC, SURVEILLANCE CLOCK GUARD, DOCX & BM25
  // ==========================================================================
  it('Regression: vendor_user blocked (403) on all AI endpoints, auditor_readonly blocked (403) on evaluate-clock, and 2-paragraph .docx maps IRO-* & VPM-* controls', async () => {
    // 1. vendor_user MUST receive HTTP 403 across all 5 previously exposed /api/ai/* endpoints
    const vendorStatus = await request(ctx.app)
      .get('/api/ai/status')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vendorStatus.status).toBe(403);

    const vendorProviderStatus = await request(ctx.app)
      .get('/api/ai/provider-status')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vendorProviderStatus.status).toBe(403);

    const vendorProbe = await request(ctx.app)
      .post('/api/ai/probe')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vendorProbe.status).toBe(403);

    const vendorOffline = await request(ctx.app)
      .post('/api/ai/offline-mode')
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({ enabled: true });
    expect(vendorOffline.status).toBe(403);

    const vendorAgents = await request(ctx.app)
      .get('/api/ai/agents')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vendorAgents.status).toBe(403);

    // Non-privileged internal roles also cannot mutate global offlineDemoMode
    const auditorOffline = await request(ctx.app)
      .post('/api/ai/offline-mode')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ enabled: true });
    expect(auditorOffline.status).toBe(403);

    const restrictedOffline = await request(ctx.app)
      .post('/api/ai/offline-mode')
      .set('Authorization', `Bearer ${restrictedToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ enabled: true });
    expect(restrictedOffline.status).toBe(403);

    // 2. auditor_readonly MUST receive HTTP 403 on POST /api/scf-cap/surveillance/evaluate-clock
    const auditorClock = await request(ctx.app)
      .post('/api/scf-cap/surveillance/evaluate-clock')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ asOfDate: '2099-01-01T00:00:00.000Z' });
    expect(auditorClock.status).toBe(403);

    // 3. Base64 2-paragraph .docx upload (Incident Response + Vulnerability/Patch Management)
    const para1 =
      '1. Incident response procedures shall ensure security incidents are detected, triaged, contained, and reported within statutory timelines.';
    const para2 =
      '2. Vulnerability scanning and patch management must remediate critical security vulnerabilities on internet-facing systems within 15 days.';
    const docXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      `<w:p><w:r><w:t>${para1}</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>${para2}</w:t></w:r></w:p>` +
      '</w:body></w:document>';
    const docxZip = new JSZip();
    docxZip.file('word/document.xml', docXml);
    const docxBase64 = (await docxZip.generateAsync({ type: 'nodebuffer' })).toString('base64');

    const docxRes = await request(ctx.app)
      .post('/api/labs/scf-policy-mapper/analyze')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ title: 'DOCX Policy', docxBase64 });
    expect(docxRes.status).toBe(200);
    expect(docxRes.body.clauseCount).toBeGreaterThanOrEqual(2);
    expect(docxRes.body.mappings.length).toBeGreaterThanOrEqual(2);
    expect(docxRes.body.domainHeatmap.length).toBeGreaterThanOrEqual(1);
    expect(docxRes.body.uniqueControlsMatched).toBeGreaterThanOrEqual(2);

    const matchedIds = (docxRes.body.mappings as Array<{ scfId: string; confidence: number }>).map((m) => m.scfId);
    expect(matchedIds.some((id) => id.startsWith('IRO-'))).toBe(true);
    expect(matchedIds.some((id) => id.startsWith('VPM-'))).toBe(true);
    for (const m of docxRes.body.mappings as Array<{ confidence: number }>) {
      expect(m.confidence).toBeGreaterThan(0.2);
    }

    // Same 2 paragraphs as plain text also map cleanly
    const plainRes = await request(ctx.app)
      .post('/api/labs/scf-policy-mapper/analyze')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ title: 'Plain Policy', content: `${para1}\n\n${para2}` });
    expect(plainRes.status).toBe(200);
    expect(plainRes.body.clauseCount).toBe(2);
    expect(plainRes.body.mappings.length).toBeGreaterThanOrEqual(2);
    const plainIds = (plainRes.body.mappings as Array<{ scfId: string }>).map((m) => m.scfId);
    expect(plainIds.some((id) => id.startsWith('IRO-'))).toBe(true);
    expect(plainIds.some((id) => id.startsWith('VPM-'))).toBe(true);
  });
});
