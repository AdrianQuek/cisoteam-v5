import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import {
  EXPECTED_COUNTS,
  assertValidDocxArchive,
  assertValidOscalRoot,
  assertValidZipArchive,
  binaryParser,
  createE2EContext,
  enforceZeroApiKeyEnv,
  ingestScf2026Workbook,
  loginAs,
  parseSseEvents,
  resolveFocalDocumentFdi,
  type E2EContext,
} from './helpers.js';

describe('Tier 4 — Real-World Multi-Persona Enterprise Application Workloads', () => {
  let env: E2EContext;
  let cisoToken: string;
  let practitionerToken: string;
  let vendorToken: string;
  let assessorToken: string;
  let qcToken: string;
  let blueToken: string;
  let redToken: string;
  let purpleToken: string;
  let auditorToken: string;

  beforeAll(async () => {
    env = await createE2EContext('tier4');
    cisoToken = (await loginAs(env.ctx.app, 'ciso@spectra.local')).token;
    practitionerToken = (await loginAs(env.ctx.app, 'practitioner@spectra.local')).token;
    vendorToken = (await loginAs(env.ctx.app, 'vendor@acme-cloud.local')).token;
    assessorToken = (await loginAs(env.ctx.app, 'assessor@cyber3pao.local')).token;
    qcToken = (await loginAs(env.ctx.app, 'qc@cyber3pao.local')).token;
    blueToken = (await loginAs(env.ctx.app, 'blue@spectra.local')).token;
    redToken = (await loginAs(env.ctx.app, 'red@spectra.local')).token;
    purpleToken = (await loginAs(env.ctx.app, 'purple@spectra.local')).token;
    auditorToken = (await loginAs(env.ctx.app, 'auditor@spectra.local')).token;

    await ingestScf2026Workbook(env.ctx.app, cisoToken);
  });

  afterAll(() => {
    env?.cleanup();
  });

  it('Scenario 1 — Multi-Framework Regulated Enterprise Onboarding (SCRMS -> Policy Studio -> ERL/AO -> Auditor ZIP Binder)', async () => {
    const soc2Fdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /TSC|SOC 2/i, /AICPA/i);
    const isoFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /27001.*2022/i, /27001/i);
    const hipaaFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /HIPAA.*Security/i, /HIPAA/i);
    const euAiFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /EU AI Act/i, /AI Act/i);

    // 1. SCRMS Step 1 — Organization & Obligation Profile
    const profRes = await request(env.ctx.app)
      .put('/api/scrms/profile')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        industry: 'Healthcare & Autonomous AI',
        geographies: ['US', 'EU'],
        blsSizeTier: 'enterprise',
        financialMetrics: {
          preTaxIncome: 120_000_000,
          totalAssets: 950_000_000,
          totalEquity: 480_000_000,
          totalRevenue: 620_000_000,
        },
        riskAppetite: 'Conservative',
        targetMaturity: 4,
        focalDocumentIds: [soc2Fdi, isoFdi, hipaaFdi, euAiFdi],
        coreBundles: ['SCF CORE Fundamentals'],
      });
    expect([200, 201]).toContain(profRes.status);

    // 2. SCRMS Step 2 — MCR Calculation
    const mcrRes = await request(env.ctx.app)
      .get('/api/scrms/mcr')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(mcrRes.status).toBe(200);
    expect((mcrRes.body.items ?? mcrRes.body.controls ?? []).length).toBeGreaterThan(100);

    // 3. SCRMS Step 3 — 5-Factor DSR Scoring
    const dsrRes = await request(env.ctx.app)
      .get('/api/scrms/dsr')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(dsrRes.status).toBe(200);
    const dsrs = (dsrRes.body.items ?? dsrRes.body.recommendations ?? []) as Array<{
      scfId?: string;
      scf_id?: string;
    }>;
    expect(dsrs.length).toBeGreaterThanOrEqual(8);

    // 4. SCRMS Step 4 — Accept 5 DSRs, Reject 2 DSRs (Risk Acceptance), Apply 1 Compensating Control, Lock MSR
    for (let i = 0; i < 5; i++) {
      const id = (dsrs[i].scfId ?? dsrs[i].scf_id) as string;
      const r = await request(env.ctx.app)
        .post('/api/scrms/msr/decisions')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send({
          scfId: id,
          decision: 'accept',
          pptdf: { people: true, process: true, technology: true, data: true, facility: true },
        });
      expect([200, 201]).toContain(r.status);
    }

    for (let i = 5; i < 7; i++) {
      const id = (dsrs[i].scfId ?? dsrs[i].scf_id) as string;
      const r = await request(env.ctx.app)
        .post('/api/scrms/msr/decisions')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send({
          scfId: id,
          decision: 'reject',
          justification: `Formal CISO risk acceptance for DSR candidate ${id}.`,
        });
      expect([200, 201]).toContain(r.status);
      expect(r.body.riskAcceptanceId ?? r.body.riskAcceptance).toBeTruthy();
    }

    const compId = (dsrs[7].scfId ?? dsrs[7].scf_id) as string;
    const compRes = await request(env.ctx.app)
      .post('/api/scrms/msr/decisions')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        scfId: compId,
        decision: 'compensating',
        compensatingControlSlot: 1,
        justification: 'Applying pre-mapped SCF compensating control #1.',
      });
    expect([200, 201]).toContain(compRes.status);

    const lockRes = await request(env.ctx.app)
      .post('/api/scrms/msr/lock')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ snapshotName: 'Enterprise Regulated Onboarding MSR v1' });
    expect([200, 201]).toContain(lockRes.status);

    // 5. Define SDP & Bulk-Adopt DSP + CSOP Policies -> verify .md and .docx export
    const sdpRes = await request(env.ctx.app)
      .post('/api/assessments/sdps')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ key: 'log_retention_days', value: '365 days', scfId: 'MON-01' });
    expect([200, 201]).toContain(sdpRes.status);

    const bundlesRes = await request(env.ctx.app)
      .get('/api/policies/bundles')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(bundlesRes.status).toBe(200);
    const bundles = (bundlesRes.body.items ?? bundlesRes.body.bundles ?? []) as Array<{ id: string }>;
    const dspCsopBundle = bundles[1] ?? bundles[0];

    const adoptRes = await request(env.ctx.app)
      .post('/api/policies/bulk-adopt')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ bundleId: dspCsopBundle.id });
    expect([200, 201]).toContain(adoptRes.status);
    const adopted = (adoptRes.body.items ?? adoptRes.body.policies ?? []) as Array<{ id: string }>;
    const policyId = adopted[0].id;

    const overrideRes = await request(env.ctx.app)
      .post(`/api/policies/${policyId}/override`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        contentMarkdown: '# Enterprise Logging Standard\nAudit logs are retained for {{sdp.log_retention_days}}.',
        rationale: 'Aligned to regulatory retention requirement.',
      });
    expect([200, 201]).toContain(overrideRes.status);

    const mdRes = await request(env.ctx.app)
      .get(`/api/policies/${policyId}/export?format=md`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(mdRes.status).toBe(200);
    expect(mdRes.text).toContain('365 days');

    const docxRes = await request(env.ctx.app)
      .get(`/api/policies/${policyId}/export?format=docx`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .buffer(true)
      .parse(binaryParser);
    expect(docxRes.status).toBe(200);
    const docxXml = await assertValidDocxArchive(docxRes.body as Buffer, 'Scenario 1 Policy DOCX');
    expect(docxXml).toContain('365 days');

    // 6. Link Bitemporal SHA-256 Evidence to Scoped AO & Export Auditor Evidence Binder ZIP
    const aoList = await request(env.ctx.app)
      .get('/api/audits/aos?limit=5')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(aoList.status).toBe(200);
    const firstAo = (aoList.body.items ?? [])[0] as { aoId?: string; ao_id?: string; id?: string };
    const aoId = (firstAo.aoId ?? firstAo.ao_id ?? firstAo.id) as string;

    const assessRes = await request(env.ctx.app)
      .post(`/api/audits/aos/${encodeURIComponent(aoId)}/assess`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        status: 'satisfied',
        method: 'examine',
        notes: 'Onboarding bitemporal evidence linked.',
        evidenceContent: { scenario: 1, aoId, retentionDays: 365 },
      });
    expect([200, 201]).toContain(assessRes.status);

    // 7. External Read-Only Auditor (9th persona) downloads Executive Report & Evidence Binder ZIP, and is blocked (403) on mutations
    const auditorExecRes = await request(env.ctx.app)
      .get('/api/reports/executive')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(auditorExecRes.status).toBe(200);

    const zipRes = await request(env.ctx.app)
      .get('/api/reports/evidence-binder?format=zip')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .buffer(true)
      .parse(binaryParser);
    expect(zipRes.status).toBe(200);
    await assertValidZipArchive(zipRes.body as Buffer, 'Scenario 1 Auditor Evidence Binder ZIP');

    const auditorMutateSdp = await request(env.ctx.app)
      .post('/api/assessments/sdps')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ key: 'unauthorized_auditor_sdp', value: 'blocked', scfId: 'MON-01' });
    expect(auditorMutateSdp.status).toBe(403);

    const auditorMutateScrms = await request(env.ctx.app)
      .put('/api/scrms/profile')
      .set('Authorization', `Bearer ${auditorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ industry: 'Tampered', riskAppetite: 'Aggressive' });
    expect(auditorMutateScrms.status).toBe(403);
  });

  it('Scenario 2 — Defense Industrial Base (DIB) CMMC Level 2 Contractor (Triage -> Mapper -> L1 -> AuditGremlin SPRS -> OSCAL 1.1.2)', async () => {
    // 1. CMMC Triage Buddy -> L2 C3PAO + 1-click workspace scope
    const triage = await request(env.ctx.app)
      .post('/api/labs/cmmc-triage/evaluate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        hasDodContracts: true,
        handlesFci: true,
        handlesCui: true,
        dfarsClauses: ['252.204-7012', '252.204-7021'],
        usesCloudForCui: true,
        fedrampModerateEquivalent: true,
        subcontractorFlowdown: true,
        provisionWorkspaceScope: true,
      });
    expect(triage.status).toBe(200);
    expect(String(triage.body.recommendedLevel ?? triage.body.cmmcLevel)).toMatch(/L2/i);

    // 2. CMMC Policy Mapper
    const cmmcMap = await request(env.ctx.app)
      .post('/api/labs/cmmc-policy-mapper/analyze')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        title: 'DIB Access & Audit Policy',
        content:
          'Limit information system access to authorized users. Employ FIPS-validated cryptography when protecting the confidentiality of CUI. Create and retain system audit logs.',
      });
    expect(cmmcMap.status).toBe(200);
    expect((cmmcMap.body.mappings ?? cmmcMap.body.practices ?? []).length).toBeGreaterThan(0);

    // 3. CMMC Level 1 Tool (58 AOs) + Annual Affirmation
    const l1Res = await request(env.ctx.app)
      .get('/api/labs/cmmc-l1/objectives')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(l1Res.status).toBe(200);
    expect(l1Res.body.total ?? l1Res.body.items?.length).toBe(EXPECTED_COUNTS.cmmcL1Aos);

    const affirmRes = await request(env.ctx.app)
      .post('/api/labs/cmmc-l1/affirmation')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ seniorOfficial: 'Elena Tan (CISO)', allMet: true });
    expect([200, 201]).toContain(affirmRes.status);

    // 4. AuditGremlin SPRS (-203..+110), SSP, and 180-Day POA&M
    const sprsRes = await request(env.ctx.app)
      .post('/api/labs/audit-gremlin/sprs')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ mode: 'workspace_current' });
    expect(sprsRes.status).toBe(200);
    expect(sprsRes.body.sprsScore).toBeGreaterThanOrEqual(-203);
    expect(sprsRes.body.sprsScore).toBeLessThanOrEqual(110);

    const sspBuildRes = await request(env.ctx.app)
      .post('/api/labs/audit-gremlin/ssp')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ systemName: 'SPECTRA CUI Enclave', cmmcLevel: 'L2 C3PAO' });
    expect([200, 201]).toContain(sspBuildRes.status);
    expect(
      Boolean(sspBuildRes.body.ssp ?? sspBuildRes.body.sections ?? sspBuildRes.body.controls ?? sspBuildRes.body.id),
      'AuditGremlin SSP builder must return generated SSP content',
    ).toBe(true);

    const poamRes = await request(env.ctx.app)
      .post('/api/labs/audit-gremlin/poam')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        practiceId: 'AC.L2-3.1.1',
        scfId: 'IAC-01',
        weakness: 'Pending hardware MFA token rollout for enclave jump host.',
        remediationPlan: 'Deploy FIDO2 keys within 180 days.',
      });
    expect([200, 201]).toContain(poamRes.status);
    expect(JSON.stringify(poamRes.body), 'AuditGremlin POA&M must track 180-day closeout window').toMatch(
      /180|dueDate|closeout|deadline/i,
    );

    // 5. NIST OSCAL 1.1.2 SSP & POA&M Round-Trip Export/Import
    for (const docType of ['system-security-plan', 'plan-of-action-and-milestones'] as const) {
      const exported = await request(env.ctx.app)
        .get(`/api/labs/oscal/export?type=${docType}`)
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa');
      expect(exported.status).toBe(200);
      assertValidOscalRoot(exported.body, docType);

      const imported = await request(env.ctx.app)
        .post('/api/labs/oscal/import')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send({ document: exported.body });
      expect([200, 201]).toContain(imported.status);
      expect(
        Boolean(imported.body.valid ?? imported.body.imported ?? imported.body.id),
        `OSCAL ${docType} import round-trip must confirm valid/imported status`,
      ).toBe(true);
    }
  });

  it('Scenario 3 — Cyber AB 3PAO SCF-CAP Certification & 3-Year Surveillance Lifecycle (1PD -> 3PAAC -> SoD QC -> Cert -> 180-Day Clock)', async () => {
    // 1. Phase 1: OSA signs 1PD
    const onePd = await request(env.ctx.app)
      .post('/api/scf-cap/1pd/attest')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        track: 'SCF CORE Fundamentals',
        attestorName: 'Elena Tan (CISO)',
        statement: 'Full readiness verified for Phase 2 3PAAC.',
      });
    expect([200, 201]).toContain(onePd.status);
    const onePdId = (onePd.body.id ?? onePd.body.attestation?.id) as string;
    expect(
      onePd.body.signatureSha256 ?? onePd.body.snapshotHash ?? onePd.body.signature,
      'Phase 1 1PD attestation snapshot must include cryptographic hash/signature',
    ).toBeTruthy();

    // 2. Phase 2: 3PAO Assessment created
    const capRes = await request(env.ctx.app)
      .post('/api/scf-cap/assessments')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ onePdId, track: 'SCF CORE Fundamentals', threePaoWorkspaceId: 'ws_3pao_cyber' });
    expect([200, 201]).toContain(capRes.status);
    const assessmentId = (capRes.body.id ?? capRes.body.assessment?.id) as string;

    // 3. 3PAO Assessor executes EIT, issues Clarification Request, logs Back-Brief
    const eitRes = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(assessmentId)}/eit`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ aoId: 'GOV-01.1', method: 'interview', result: 'met', notes: 'Interviewed CISO.' });
    expect([200, 201]).toContain(eitRes.status);

    const clarRes = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(assessmentId)}/clarifications`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ aoId: 'IAC-01.1', question: 'Provide latest IdP MFA policy screenshot.' });
    expect([200, 201]).toContain(clarRes.status);
    const clarificationId = (clarRes.body.id ?? clarRes.body.clarification?.id) as string;

    const bbRes = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(assessmentId)}/back-briefs`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ cadence: 'daily', summary: 'Day 1 EIT complete; 1 clarification open.' });
    expect([200, 201]).toContain(bbRes.status);

    // 4. OSA resolves clarification
    const resolveClar = await request(env.ctx.app)
      .post(`/api/scf-cap/assessments/${encodeURIComponent(assessmentId)}/clarifications/${encodeURIComponent(clarificationId)}/resolve`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ response: 'Attached signed IdP MFA enforcement snapshot.' });
    expect([200, 201]).toContain(resolveClar.status);

    // 5. Assessor blocked (403) on QC; Independent QC Reviewer approves & issues 3-Year Certificate
    const blockedQc = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(assessmentId)}/qc-approve`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ decision: 'approved', notes: 'Self-QC attempt' });
    expect(blockedQc.status).toBe(403);

    const qcApprove = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(assessmentId)}/qc-approve`)
      .set('Authorization', `Bearer ${qcToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ decision: 'approved', notes: 'Independent QC complete.', issueCertificate: true });
    expect([200, 201]).toContain(qcApprove.status);
    expect(qcApprove.body.certificate ?? qcApprove.body.certificateId).toBeTruthy();

    const cert = (qcApprove.body.certificate ?? qcApprove.body) as Record<string, unknown>;
    expect(JSON.stringify(cert), 'Issued certificate must carry SCF Certified designation').toMatch(
      /SCF Certified/i,
    );
    if (typeof cert.validityYears === 'number') {
      expect(cert.validityYears).toBe(3);
    } else {
      const issuedMs = Date.parse(String(cert.issuedAt ?? cert.validFrom ?? ''));
      const expiresMs = Date.parse(String(cert.expiresAt ?? cert.validUntil ?? ''));
      expect(
        Number.isFinite(issuedMs) && Number.isFinite(expiresMs),
        'Issued certificate must include valid issuedAt and expiresAt timestamps',
      ).toBe(true);
      const diffDays = (expiresMs - issuedMs) / (1000 * 60 * 60 * 24);
      expect(diffDays, 'Certificate validity must span ~3 years').toBeGreaterThanOrEqual(1090);
      expect(diffDays, 'Certificate validity must span ~3 years').toBeLessThanOrEqual(1100);
    }

    // 6. Post-certification annual 1PD deficiency triggers 180-day countdown
    const defRes = await request(env.ctx.app)
      .post('/api/scf-cap/surveillance/deficiencies')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ scfId: 'MON-01', description: 'Annual 1PD log retention drift.' });
    expect([200, 201]).toContain(defRes.status);
    expect(
      JSON.stringify(defRes.body),
      'Surveillance deficiency must return explicit 180-day remediation countdown or due date',
    ).toMatch(/180|remediationDue|dueDate|deadline|daysRemaining/i);
  });

  it('Scenario 4 — Multi-Client vCISO Practitioner Operations (Multi-Tenant Switch, Clone, Benchmark, Executive Pack)', async () => {
    // 1. Practitioner lists assigned workspaces (ws_spectra_osa & ws_client_finserv)
    const wsList = await request(env.ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${practitionerToken}`);
    expect(wsList.status).toBe(200);
    const ids = (wsList.body.items as Array<{ id: string }>).map((w) => w.id);
    expect(ids).toEqual(expect.arrayContaining(['ws_spectra_osa', 'ws_client_finserv']));

    // 2. Practitioner remains isolated from unauthorized vendor & 3PAO workspaces
    const blockedVendor = await request(env.ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_vendor_acme');
    expect(blockedVendor.status).toBe(403);

    // 3. Clone scope template from ws_spectra_osa to ws_client_finserv, configure client scope & benchmark posture
    const cloneRes = await request(env.ctx.app)
      .post('/api/workspaces/ws_client_finserv/clone-scope')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv')
      .send({ sourceWorkspaceId: 'ws_spectra_osa' });
    expect([200, 201]).toContain(cloneRes.status);

    const clientProf = await request(env.ctx.app)
      .put('/api/scrms/profile')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv')
      .send({
        industry: 'Financial Services',
        geographies: ['US', 'UK'],
        blsSizeTier: 'enterprise',
        riskAppetite: 'Conservative',
        targetMaturity: 4,
        coreBundles: ['SCF CORE Fundamentals'],
      });
    expect([200, 201]).toContain(clientProf.status);

    const osaExec = await request(env.ctx.app)
      .get('/api/reports/executive')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(osaExec.status).toBe(200);

    const clientExec = await request(env.ctx.app)
      .get('/api/reports/executive')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv');
    expect(clientExec.status).toBe(200);

    const clientExecSerialized = JSON.stringify(clientExec.body);
    expect(
      clientExec.body.workspaceId === 'ws_client_finserv' ||
        clientExecSerialized.includes('ws_client_finserv') ||
        clientExecSerialized.includes('Financial Services'),
      'Client executive report must contain workspace-scoped data for ws_client_finserv',
    ).toBe(true);
    expect(clientExec.body.workspaceId).not.toBe('ws_spectra_osa');
    expect(
      JSON.stringify(clientExec.body),
      'Cross-client benchmark reports must remain tenant-isolated between ws_client_finserv and ws_spectra_osa',
    ).not.toBe(JSON.stringify(osaExec.body));
  });

  it('Scenario 5 — Third-Party Cloud Vendor TPRM Onboarding (104-Control SCF CORE Fundamentals + Isolation + Rollup)', async () => {
    // 1. OSA registers Tier-1 Vendor & assigns SCF CORE Fundamentals (104 controls)
    const vendorRes = await request(env.ctx.app)
      .post('/api/tprm/vendors')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        name: 'Acme Cloud Services Enterprise',
        criticalityTier: 'Tier 1 Critical',
        dataClassification: 'Confidential',
        workspaceId: 'ws_vendor_acme',
        fourthPartyDependencies: ['Tier-0 Datacenter Corp'],
      });
    expect([200, 201]).toContain(vendorRes.status);
    const vendorId = (vendorRes.body.id ?? vendorRes.body.vendor?.id) as string;

    const assignRes = await request(env.ctx.app)
      .post('/api/tprm/assessments')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ vendorId, template: 'SCF CORE Fundamentals' });
    expect([200, 201]).toContain(assignRes.status);
    const assessmentId = (assignRes.body.id ?? assignRes.body.assessment?.id) as string;
    const count = assignRes.body.controlCount ?? assignRes.body.controls?.length;
    expect(count, 'TPRM SCF CORE Fundamentals assignment must return 104 controls').toBe(
      EXPECTED_COUNTS.coreFundamentals,
    );

    // 2. Vendor verifies strict isolation from OSA internal routes (403)
    const osaDenied = await request(env.ctx.app)
      .get('/api/grc/scf/catalog/controls')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(osaDenied.status).toBe(403);

    // 3. Vendor completes questionnaire & uploads ERL evidence in /vendor-portal
    const submitRes = await request(env.ctx.app)
      .post(`/api/vendor-portal/assessments/${encodeURIComponent(assessmentId)}/responses`)
      .set('Authorization', `Bearer ${vendorToken}`)
      .set('X-Workspace-Id', 'ws_vendor_acme')
      .send({
        responses: [
          { scfId: 'GOV-01', status: 'implemented', narrative: 'Annual charter signed.' },
          { scfId: 'CRY-01', status: 'implemented', narrative: 'TLS 1.3 and AES-256 enforced.' },
        ],
        evidenceArtifacts: [
          { erlId: 'E-GOV-01', title: 'Acme Security Charter 2026', content: 'Signed charter text' },
        ],
        submitAttestation: true,
      });
    expect([200, 201]).toContain(submitRes.status);

    // 4. OSA verifies TPRM cross-framework rollup reflects submitted vendor & SOC 2 / ISO 27001 / CMMC
    const rollupRes = await request(env.ctx.app)
      .get('/api/tprm/rollup')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(rollupRes.status).toBe(200);
    const rollupSerialized = JSON.stringify(rollupRes.body);
    expect(rollupSerialized, 'TPRM rollup must include SOC 2 / ISO 27001 / CMMC cross-framework rollup').toMatch(
      /SOC\s*2|ISO\s*27001|CMMC/i,
    );
    expect(
      rollupSerialized.includes('Acme Cloud Services Enterprise') ||
        rollupSerialized.includes(vendorId) ||
        (typeof rollupRes.body.assessedVendors === 'number' && rollupRes.body.assessedVendors > 0) ||
        (Array.isArray(rollupRes.body.vendors) && rollupRes.body.vendors.length > 0),
      'TPRM rollup must reflect the submitted vendor assessment',
    ).toBe(true);
  });

  it('Scenario 6 — Continuous Purple Team & Keyless CISOBot Operational Loop (SPECTRA Binding -> Cloud Feed -> SSE AI -> 1,591-Node Atlas)', async () => {
    enforceZeroApiKeyEnv();

    // 1. Human-attest AAT-01.1 as satisfied first, then Purple binds Red scenario to SCF AO AAT-01.1
    const humanAttest = await request(env.ctx.app)
      .post('/api/audits/aos/AAT-01.1/assess')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        status: 'satisfied',
        method: 'test',
        notes: 'Baseline human attestation prior to continuous Purple loop.',
        evidenceContent: { scenario: 6, attestedBy: 'ciso@spectra.local' },
      });
    expect([200, 201]).toContain(humanAttest.status);

    const bindRes = await request(env.ctx.app)
      .post('/api/spectra/bindings')
      .set('Authorization', `Bearer ${purpleToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        sourceModule: 'red',
        sourceEntityId: 'scn_uav_conflict',
        scfId: 'AAT-01',
        aoId: 'AAT-01.1',
        bindingType: 'test',
      });
    expect([200, 201]).toContain(bindRes.status);

    // 2. Synthetic cloud telemetry & Red gap degrade AO AAT-01.1 without overwriting human attestation
    const simFeed = await request(env.ctx.app)
      .post('/api/integrations/simulate-feed')
      .set('Authorization', `Bearer ${blueToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ providers: ['aws_security_hub', 'github'] });
    expect([200, 201]).toContain(simFeed.status);

    const redGap = await request(env.ctx.app)
      .post('/api/spectra/bindings/events')
      .set('Authorization', `Bearer ${redToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        sourceModule: 'red',
        sourceEntityId: 'scn_uav_conflict',
        outcome: 'gap_detected',
        summary: 'UAV planner override missed by baseline detection.',
      });
    expect([200, 201]).toContain(redGap.status);

    const degradedAoRes = await request(env.ctx.app)
      .get('/api/audits/aos?scfId=AAT-01&limit=10')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(degradedAoRes.status).toBe(200);
    const degradedItems = (degradedAoRes.body.items ?? []) as Array<Record<string, unknown>>;
    const degradedTarget = degradedItems.find(
      (item) => (item.aoId ?? item.ao_id ?? item.scfAoId ?? item.id) === 'AAT-01.1',
    );
    expect(degradedTarget, 'AAT-01.1 must be returned after Red gap').toBeTruthy();
    expect(
      String(degradedTarget!.operationalStatus ?? degradedTarget!.assuranceStatus ?? degradedTarget!.status ?? ''),
      'AAT-01.1 operational status must degrade to at_risk/degraded after Red gap',
    ).toMatch(/at_risk|degraded/i);
    expect(
      String(
        degradedTarget!.humanAttestedStatus ??
          degradedTarget!.attestedStatus ??
          degradedTarget!.assessmentStatus ??
          '',
      ),
      'AAT-01.1 human-attested rating must remain satisfied',
    ).toMatch(/^satisfied$/i);

    // 3. Purple validates remediation & AO operational state recovers
    const purpleValidated = await request(env.ctx.app)
      .post('/api/spectra/bindings/events')
      .set('Authorization', `Bearer ${purpleToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        sourceModule: 'purple',
        sourceEntityId: 'scn_uav_conflict',
        outcome: 'remediation_verified',
        summary: 'Detection rule v2 verified TP=1 FN=0.',
      });
    expect([200, 201]).toContain(purpleValidated.status);

    const recoveredAoRes = await request(env.ctx.app)
      .get('/api/audits/aos?scfId=AAT-01&limit=10')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(recoveredAoRes.status).toBe(200);
    const recoveredItems = (recoveredAoRes.body.items ?? []) as Array<Record<string, unknown>>;
    const recoveredTarget = recoveredItems.find(
      (item) => (item.aoId ?? item.ao_id ?? item.scfAoId ?? item.id) === 'AAT-01.1',
    );
    expect(recoveredTarget, 'AAT-01.1 must be returned after Purple validation').toBeTruthy();
    const recoveredStatus = String(
      recoveredTarget!.operationalStatus ?? recoveredTarget!.assuranceStatus ?? recoveredTarget!.status ?? '',
    );
    expect(
      !/at_risk|degraded/i.test(recoveredStatus) || /validated|satisfied|remediated|healthy/i.test(recoveredStatus),
      'AAT-01.1 operational status must recover after Purple remediation verification',
    ).toBe(true);

    // 4. CISO queries keyless CISOBot over SSE (zero GEMINI_API_KEY)
    const sseRes = await request(env.ctx.app)
      .post('/api/ai/chat/stream')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ message: 'Summarize AAT-01 status, recent SPECTRA findings, and cite SCF controls.' });
    expect(sseRes.status).toBe(200);
    expect(String(sseRes.headers['content-type'])).toContain('text/event-stream');
    const events = parseSseEvents(sseRes.text);
    expect(events.length).toBeGreaterThan(0);
    const sseSerialized = JSON.stringify(events);
    expect(sseSerialized.length, 'SSE stream must contain substantive response text').toBeGreaterThan(40);
    expect(sseSerialized, 'SSE stream must include SCF citation AAT-01').toMatch(/AAT-01/i);

    // 5. Explore 1,591-Node Control Atlas & Global FTS5 Search
    const atlasRes = await request(env.ctx.app)
      .get('/api/graph/atlas')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(atlasRes.status).toBe(200);
    expect((atlasRes.body.nodes ?? []).length).toBeGreaterThanOrEqual(EXPECTED_COUNTS.controls);

    const searchRes = await request(env.ctx.app)
      .get('/api/search/global?q=AAT-01')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(searchRes.status).toBe(200);
    expect((searchRes.body.results ?? searchRes.body.items ?? []).length).toBeGreaterThan(0);
  });
});
