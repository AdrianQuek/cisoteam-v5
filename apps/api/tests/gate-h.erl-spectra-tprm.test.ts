import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../src/config.js';
import { createApp, type AppContext } from '../src/app.js';
import { seedDatabase } from '../src/db/seed.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const WORKBOOK_PATH = path.resolve(
  REPO_ROOT,
  'data/catalogs/secure-controls-framework-scf-2026-3.xlsx',
);

async function loginAs(app: AppContext['app'], email: string, password = 'CISOTeam2026!') {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('Gate H · ERL, EIT Assessment Objectives, SPECTRA Closed-Loop Binding, Cloud Integrations & TPRM/SCRM', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let cisoToken: string;
  let blueToken: string;
  let redToken: string;
  let vendorToken: string;

  let scopedAoId = '';
  let scopedScfId = '';
  let vendorId = '';
  let vendorAssessmentId = '';
  let vendorFirstItemScfId = '';
  let vendorSecondItemScfId = '';

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cisoteam-v5-gate-h-'));
    const config = loadConfig({
      dataDir: tmpDir,
      databasePath: path.join(tmpDir, 'cisoteam-v5-gate-h.db'),
      evidenceDir: path.join(tmpDir, 'evidence'),
      omlxBaseUrl: 'http://127.0.0.1:19999/v1',
      demoMode: true,
    });
    ctx = createApp(config);
    await seedDatabase(ctx.db, config);
    await ctx.services.scfImporter.importFromFile(WORKBOOK_PATH);

    cisoToken = await loginAs(ctx.app, 'ciso@spectra.local');
    blueToken = await loginAs(ctx.app, 'blue@spectra.local');
    redToken = await loginAs(ctx.app, 'red@spectra.local');
    vendorToken = await loginAs(ctx.app, 'vendor@acme-cloud.local');

    // Establish an active MSR using SCF CORE Fundamentals (104 controls) and lock it
    const calcRes = await request(ctx.app)
      .post('/api/scrms/mcr/calculate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ selectedCoreBundles: ['core_fundamentals'] });
    expect(calcRes.status).toBe(200);
    expect(calcRes.body.total).toBe(104);

    // Assign an owner on an in-scope control to test ?owner= filter (verifies DQS=0 fix)
    const firstCoreScfId = String(calcRes.body.items[0].scfId);
    await request(ctx.app)
      .patch(`/api/scrms/msr/${encodeURIComponent(firstCoreScfId)}/pptdf`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ ownerName: 'Alice Governance' });

    const lockRes = await request(ctx.app)
      .post('/api/scrms/msr/lock')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(lockRes.status).toBe(201);
  }, 60_000);

  afterAll(() => {
    ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Auto-generates scoped ERLs & AOs, filters by Rigor/EIT/Inherited/FDI/Owner, links bitemporal SHA-256 evidence, and computes STRM multi-framework readiness', async () => {
    const genErl = await request(ctx.app)
      .post('/api/erl/generate')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(genErl.status).toBe(201);
    expect(genErl.body.totalScopedErls).toBeGreaterThan(20);

    const listErl = await request(ctx.app)
      .get('/api/erl?limit=10')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(listErl.status).toBe(200);
    const firstErlId = String(listErl.body.items[0].erlId);

    const linkErlEv = await request(ctx.app)
      .post(`/api/erl/${encodeURIComponent(firstErlId)}/evidence`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        title: 'Q4 Access Control Evidence Pack',
        summary: 'Signed quarterly IAM review export',
        content: { artifact: firstErlId, reviewedAccounts: 412, exceptions: 0 },
      });
    expect(linkErlEv.status).toBe(201);
    expect(linkErlEv.body.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(linkErlEv.body.integrity.valid).toBe(true);

    // Generate scoped AOs
    const genAo = await request(ctx.app)
      .post('/api/audits/aos/generate')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(genAo.status).toBe(201);
    expect(genAo.body.totalScopedAos).toBeGreaterThan(100);

    // Test filters: Rigor, EIT method, Inherited, Owner (exercises DQS=0 fix!)
    const rigorRes = await request(ctx.app)
      .get('/api/audits/aos?scrCapAr=1&limit=10')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(rigorRes.status).toBe(200);

    const eitRes = await request(ctx.app)
      .get('/api/audits/aos?method=examine&limit=10')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(eitRes.status).toBe(200);

    const ownerRes = await request(ctx.app)
      .get('/api/audits/aos?owner=Alice&limit=10')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.total).toBeGreaterThan(0);

    const inheritedRes = await request(ctx.app)
      .get('/api/audits/aos?inherited=false&limit=10')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(inheritedRes.status).toBe(200);
    expect(inheritedRes.body.items.length).toBeGreaterThan(0);

    const targetAo = ownerRes.body.items[0];
    scopedAoId = String(targetAo.aoId);
    scopedScfId = String(targetAo.scfId);

    // Link bitemporal SHA-256 evidence to AO and mark AO as 'met'
    const aoEvRes = await request(ctx.app)
      .post(`/api/audits/aos/${encodeURIComponent(scopedAoId)}/evidence`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        title: `Audit Workpaper for ${scopedAoId}`,
        summary: 'Examined governance charter and interviewed control owner',
        content: { aoId: scopedAoId, scfId: scopedScfId, result: 'satisfied' },
      });
    expect(aoEvRes.status).toBe(201);
    expect(aoEvRes.body.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(aoEvRes.body.integrity.valid).toBe(true);

    const markMet = await request(ctx.app)
      .patch(`/api/audits/aos/${encodeURIComponent(scopedAoId)}`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ status: 'met', methodExamine: true, methodInterview: true, findingsNotes: 'Human assessor attested met.' });
    expect(markMet.status).toBe(200);
    expect(markMet.body.ao.status).toBe('met');

    // Verify STRM multi-framework readiness rollup reflects the met AO across mapped frameworks
    const readiness = await request(ctx.app)
      .get('/api/audits/aos/readiness')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(readiness.status).toBe(200);
    expect(readiness.body.summary.metAos).toBeGreaterThanOrEqual(1);
    expect(readiness.body.frameworksCount).toBeGreaterThan(10);
  });

  it('2. Binds SPECTRA Blue/Red/Purple entities to SCF AO and verifies gap events degrade AO to at_risk/degraded WITHOUT overwriting human-attested status', async () => {
    // Bind a Red scenario and a Blue detection rule to the human-attested 'met' AO
    const redBind = await request(ctx.app)
      .post('/api/spectra/bindings')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        spectraModule: 'red',
        spectraEntityType: 'red_scenario',
        spectraEntityId: 'scn_gate_h_sim',
        scfId: scopedScfId,
        aoId: scopedAoId,
      });
    expect(redBind.status).toBe(201);

    const blueBind = await request(ctx.app)
      .post('/api/spectra/bindings')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        spectraModule: 'blue',
        spectraEntityType: 'detection_rule',
        spectraEntityId: 'rule_gate_h_sim',
        scfId: scopedScfId,
        aoId: scopedAoId,
      });
    expect(blueBind.status).toBe(201);

    // Trigger Red adversarial gap event
    const redEvent = await request(ctx.app)
      .post('/api/spectra/bindings/trigger-event')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        spectraModule: 'red',
        spectraEntityType: 'red_scenario',
        spectraEntityId: 'scn_gate_h_sim',
        eventKind: 'finding_detected',
        severity: 'high',
        summary: 'SPECTRARed lateral movement simulation bypassed detection baseline.',
      });
    expect(redEvent.status).toBe(201);
    expect(redEvent.body.flaggedAos.length).toBeGreaterThanOrEqual(1);
    expect(redEvent.body.flaggedAos[0].operationalFlag).toBe('at_risk');
    expect(redEvent.body.flaggedAos[0].preservedStatus).toBe('met');
    expect(redEvent.body.createdClaims.length).toBeGreaterThanOrEqual(1);
    expect(redEvent.body.createdClaims[0].humanDecision).toBe('pending');

    // Trigger Blue critical failure -> escalates operationalFlag to 'degraded', still preserving status='met'
    const blueEvent = await request(ctx.app)
      .post('/api/spectra/bindings/trigger-event')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        spectraModule: 'blue',
        spectraEntityType: 'detection_rule',
        spectraEntityId: 'rule_gate_h_sim',
        eventKind: 'degraded',
        severity: 'critical',
        summary: 'SPECTRABlue SIEM pipeline baseline failure detected.',
      });
    expect(blueEvent.status).toBe(201);
    expect(blueEvent.body.flaggedAos[0].operationalFlag).toBe('degraded');
    expect(blueEvent.body.flaggedAos[0].preservedStatus).toBe('met');

    // Verify at-risk AOs endpoint shows the flagged AO with preserved human status
    const atRiskRes = await request(ctx.app)
      .get('/api/spectra/bindings/at-risk')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(atRiskRes.status).toBe(200);
    const found = atRiskRes.body.items.find((a: { aoId: string }) => a.aoId === scopedAoId);
    expect(found).toBeDefined();
    expect(found.status).toBe('met');
    expect(found.operationalFlag).toBe('degraded');
  });

  it('3. Tests all 6 Cloud & External Integration provider normalizers (AWS, Azure, GCP, Okta, GitHub, Jira) & synthetic simulator', async () => {
    const providerPayloads: Array<{ provider: string; name: string; payload: Record<string, unknown> }> = [
      {
        provider: 'aws_security_hub',
        name: 'AWS Prod Security Hub',
        payload: {
          Findings: [
            {
              Id: 'aws-sh-001',
              Title: 'IAM root account MFA missing',
              Severity: { Label: 'CRITICAL' },
              Compliance: { Status: 'FAILED', SecurityControlId: 'IAM.6' },
            },
          ],
        },
      },
      {
        provider: 'azure_defender',
        name: 'Azure Defender Prod',
        payload: {
          id: 'az-def-001',
          properties: {
            alertDisplayName: 'Unrestricted NSG inbound SSH',
            severity: 'High',
            status: { code: 'Unhealthy' },
          },
        },
      },
      {
        provider: 'gcp_scc',
        name: 'GCP Security Command Center',
        payload: {
          finding: { name: 'gcp-001', category: 'PUBLIC_BUCKET_ACL', severity: 'HIGH', state: 'ACTIVE' },
          resource: { name: '//storage.googleapis.com/prod-bucket' },
        },
      },
      {
        provider: 'okta',
        name: 'Okta Workforce Identity',
        payload: {
          uuid: 'okta-001',
          eventType: 'user.mfa.factor.deactivate',
          displayMessage: 'MFA deactivated for privileged admin',
          severity: 'WARN',
          outcome: { result: 'FAILURE' },
        },
      },
      {
        provider: 'github',
        name: 'GitHub Enterprise Security',
        payload: {
          action: 'created',
          repository: { full_name: 'spectra/api' },
          alert: { number: 99, security_advisory: { summary: 'Critical CVE in crypto package', severity: 'critical' } },
        },
      },
      {
        provider: 'jira',
        name: 'Jira SecOps Board',
        payload: {
          webhookEvent: 'jira:issue_created',
          issue: {
            key: 'SEC-501',
            fields: { summary: 'Emergency change exception CHG-01', priority: { name: 'High' }, status: { name: 'Open' } },
          },
        },
      },
    ];

    let awsIntegrationId = '';
    for (const p of providerPayloads) {
      const createRes = await request(ctx.app)
        .post('/api/integrations')
        .set('Authorization', `Bearer ${blueToken}`)
        .send({ provider: p.provider, name: p.name });
      expect(createRes.status).toBe(201);
      if (p.provider === 'aws_security_hub') awsIntegrationId = String(createRes.body.id);

      const whRes = await request(ctx.app)
        .post(`/api/integrations/${createRes.body.id}/webhook`)
        .set('Authorization', `Bearer ${blueToken}`)
        .send(p.payload);
      expect(whRes.status).toBe(201);
      expect(whRes.body.normalizedScfId).toMatch(/^[A-Z]{3}-\d{2}/);
    }

    // Run synthetic live-feed simulator
    const simRes = await request(ctx.app)
      .post(`/api/integrations/${awsIntegrationId}/simulate`)
      .set('Authorization', `Bearer ${blueToken}`)
      .send({ count: 3 });
    expect(simRes.status).toBe(201);
    expect(simRes.body.simulatedCount).toBe(3);

    const eventsRes = await request(ctx.app)
      .get('/api/integrations/events?limit=20')
      .set('Authorization', `Bearer ${blueToken}`);
    expect(eventsRes.status).toBe(200);
    expect(eventsRes.body.total).toBeGreaterThanOrEqual(9);
  });

  it('4. Creates Tier-1 Vendor + 4th-party dependency scoped to SCF CORE Fundamentals (104 authoritative controls), enforces vendor_user 403 on OSA routes, and completes /vendor-portal lifecycle with OSA TPRM rollup', async () => {
    // Verify vendor_user is blocked (403) on ALL OSA internal routes
    const osaRoutes = [
      '/api/tprm/vendors',
      '/api/tprm/rollup',
      '/api/scrms/profile',
      '/api/policies/bundles',
      '/api/erl',
      '/api/audits/aos',
      '/api/spectra/bindings',
      '/api/integrations',
    ];
    for (const route of osaRoutes) {
      const blocked = await request(ctx.app)
        .get(route)
        .set('Authorization', `Bearer ${vendorToken}`);
      expect(blocked.status).toBe(403);
    }

    // Also verify red_operator is blocked from TPRM write
    const redBlocked = await request(ctx.app)
      .post('/api/tprm/vendors')
      .set('Authorization', `Bearer ${redToken}`)
      .send({ name: 'Unauthorized Vendor', contactEmail: 'x@example.com' });
    expect(redBlocked.status).toBe(403);

    // Create Tier-1 Critical Vendor linked to seeded vendor workspace (ws_vendor_acme / vendor@acme-cloud.local)
    const createVendorRes = await request(ctx.app)
      .post('/api/tprm/vendors')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        name: 'Acme Cloud Infrastructure',
        contactEmail: 'vendor@acme-cloud.local',
        vendorWorkspaceId: 'ws_vendor_acme',
        criticalityTier: 'tier_1_critical',
        isCommonControlProvider: true,
        dataClassification: 'restricted',
        scrmTier: 'tier_1_strategic',
        inherentRiskScore: 88,
      });
    expect(createVendorRes.status).toBe(201);
    vendorId = String(createVendorRes.body.id);
    expect(createVendorRes.body.isCommonControlProvider).toBe(true);

    // Add 4th-party upstream dependency
    const depRes = await request(ctx.app)
      .post(`/api/tprm/vendors/${vendorId}/dependencies`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        fourthPartyName: 'Global Tier-1 DataCenter Co',
        serviceType: 'Physical Colocation & Power',
        criticality: 'critical',
      });
    expect(depRes.status).toBe(201);

    // Check SCRM Tier 1-3 control views
    const scrmCtrlRes = await request(ctx.app)
      .get('/api/tprm/scrm-controls?tier=1&limit=25')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(scrmCtrlRes.status).toBe(200);
    expect(scrmCtrlRes.body.counts.tier1Strategic).toBeGreaterThan(0);

    // Create vendor assessment scoped to SCF CORE Fundamentals -> MUST contain exact 104 authoritative controls
    const createAsmRes = await request(ctx.app)
      .post('/api/tprm/assessments')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        vendorId,
        templateCode: 'core_fundamentals',
        title: 'Acme Cloud Annual SCF CORE Fundamentals Assessment',
      });
    expect(createAsmRes.status).toBe(201);
    expect(createAsmRes.body.totalItems).toBe(104);
    vendorAssessmentId = String(createAsmRes.body.id);
    vendorFirstItemScfId = String(createAsmRes.body.items[0].scfId);
    vendorSecondItemScfId = String(createAsmRes.body.items[1].scfId);

    // Log in as vendor@acme-cloud.local in /api/vendor-portal/*
    const vpList = await request(ctx.app)
      .get('/api/vendor-portal/assessments')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vpList.status).toBe(200);
    expect(vpList.body.items.length).toBeGreaterThanOrEqual(1);
    expect(vpList.body.items[0].id).toBe(vendorAssessmentId);

    const vpDetail = await request(ctx.app)
      .get(`/api/vendor-portal/assessments/${vendorAssessmentId}`)
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vpDetail.status).toBe(200);
    expect(vpDetail.body.totalItems).toBe(104);
    expect(vpDetail.body.workspaceId).toBeUndefined(); // OSA internal workspaceId stripped

    // Vendor submits responses (1 met + 1 not_met to trigger automated deficiency finding)
    const ans1 = await request(ctx.app)
      .put(`/api/vendor-portal/assessments/${vendorAssessmentId}/items/${encodeURIComponent(vendorFirstItemScfId)}`)
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({ responseStatus: 'met', responseText: 'Implemented via SOC 2 Type II audited controls.' });
    expect(ans1.status).toBe(200);

    const ans2 = await request(ctx.app)
      .put(`/api/vendor-portal/assessments/${vendorAssessmentId}/items/${encodeURIComponent(vendorSecondItemScfId)}`)
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({ responseStatus: 'not_met', responseText: 'Scheduled for Q2 remediation sprint.' });
    expect(ans2.status).toBe(200);

    // Vendor uploads ERL evidence artifact (verifies vendor_user permittedRoles & SHA-256 integrity)
    const vpEv = await request(ctx.app)
      .post(`/api/vendor-portal/assessments/${vendorAssessmentId}/items/${encodeURIComponent(vendorFirstItemScfId)}/evidence`)
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({
        title: 'Acme Cloud SOC 2 Type II Bridge Letter',
        content: { vendor: 'Acme Cloud', period: '2026', auditorOpinion: 'Unqualified' },
      });
    expect(vpEv.status).toBe(201);
    expect(vpEv.body.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(vpEv.body.integrity.valid).toBe(true);

    // Vendor submits attestation -> auto-generates OSA deficiency finding for not_met item
    const attestRes = await request(ctx.app)
      .post(`/api/vendor-portal/assessments/${vendorAssessmentId}/attest`)
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(attestRes.status).toBe(200);
    expect(attestRes.body.status).toBe('submitted');
    expect(attestRes.body.generatedFindingsCount).toBeGreaterThanOrEqual(1);

    // Verify OSA TPRM findings & cross-framework compliance rollup (SOC 2 / ISO 27001 / CMMC) update
    const findingsRes = await request(ctx.app)
      .get(`/api/tprm/findings?vendorId=${vendorId}`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(findingsRes.status).toBe(200);
    expect(findingsRes.body.items.length).toBeGreaterThanOrEqual(1);

    // Vendor responds to the generated finding in /vendor-portal
    const findingId = String(findingsRes.body.items[0].id);
    const fResp = await request(ctx.app)
      .post(`/api/vendor-portal/findings/${findingId}/respond`)
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({ vendorResponse: 'Remediation ticket ENG-4421 opened; target completion in 21 days.' });
    expect(fResp.status).toBe(200);
    expect(fResp.body.status).toBe('in_remediation');

    // Verify OSA TPRM dashboard & cross-framework rollup
    const rollupRes = await request(ctx.app)
      .get('/api/tprm/rollup')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(rollupRes.status).toBe(200);
    expect(rollupRes.body.summary.totalVendors).toBeGreaterThanOrEqual(1);
    expect(rollupRes.body.summary.fourthPartyDependencies).toBeGreaterThanOrEqual(1);
    expect(rollupRes.body.summary.commonControlProviders).toBeGreaterThanOrEqual(1);
    expect(rollupRes.body.frameworksCount).toBeGreaterThan(10);

    const fwNames = (rollupRes.body.frameworks as Array<{ fdn: string; fdi: string }>).map((f) => `${f.fdi} ${f.fdn}`);
    expect(fwNames.some((n) => /SOC\s*2|TSC/i.test(n))).toBe(true);
    expect(fwNames.some((n) => /ISO.*27001/i.test(n))).toBe(true);
    expect(fwNames.some((n) => /CMMC/i.test(n))).toBe(true);
  });

  it('5. Security regression: blocks cross-workspace evidenceVersionId IDOR on ERL & AO linking, rejects invalid scfId in SPECTRA without DB pollution, and handles null/non-object webhook array entries cleanly', async () => {
    // --- 5a. Cross-workspace evidenceVersionId linking IDOR protection ---
    // Create a fresh evidence revision in ws_spectra_osa
    const osaEvRes = await request(ctx.app)
      .post(`/api/audits/aos/${encodeURIComponent(scopedAoId)}/evidence`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        title: 'OSA Confidential Evidence',
        summary: 'Must not be linkable from another workspace',
        content: { secret: 'osa-only-artifact', aoId: scopedAoId },
      });
    expect(osaEvRes.status).toBe(201);
    const osaEvidenceVersionId = String(osaEvRes.body.evidenceVersionId);

    // Prepare ws_client_finserv with scoped ERLs and AOs
    const ws2Calc = await request(ctx.app)
      .post('/api/scrms/mcr/calculate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv')
      .send({ selectedCoreBundles: ['core_fundamentals'] });
    expect(ws2Calc.status).toBe(200);

    const ws2Lock = await request(ctx.app)
      .post('/api/scrms/msr/lock')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv');
    expect(ws2Lock.status).toBe(201);

    const ws2GenErl = await request(ctx.app)
      .post('/api/erl/generate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv');
    expect(ws2GenErl.status).toBe(201);
    const ws2ErlId = String(ws2GenErl.body.items[0].erlId);

    const ws2GenAo = await request(ctx.app)
      .post('/api/audits/aos/generate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv');
    expect(ws2GenAo.status).toBe(201);

    const ws2ListAo = await request(ctx.app)
      .get('/api/audits/aos?limit=1')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv');
    expect(ws2ListAo.status).toBe(200);
    const ws2AoId = String(ws2ListAo.body.items[0].aoId);

    // Attempt cross-workspace AO evidence link -> MUST be rejected (403) with zero link rows
    const idorAoRes = await request(ctx.app)
      .post(`/api/audits/aos/${encodeURIComponent(ws2AoId)}/evidence`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv')
      .send({ evidenceVersionId: osaEvidenceVersionId });
    expect([403, 404]).toContain(idorAoRes.status);
    expect(idorAoRes.status).toBe(403);

    const aoLinksCount = Number(
      (
        ctx.db
          .prepare('SELECT COUNT(*) AS c FROM ao_evidence_links WHERE workspace_id = ? AND evidence_version_id = ?')
          .get('ws_client_finserv', osaEvidenceVersionId) as { c: number }
      ).c,
    );
    expect(aoLinksCount).toBe(0);

    // Attempt cross-workspace ERL evidence link -> MUST be rejected (403) with zero ERL evidence linked
    const idorErlRes = await request(ctx.app)
      .post(`/api/erl/${encodeURIComponent(ws2ErlId)}/evidence`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv')
      .send({ evidenceVersionId: osaEvidenceVersionId });
    expect([403, 404]).toContain(idorErlRes.status);
    expect(idorErlRes.status).toBe(403);

    const erlRow = ctx.db
      .prepare('SELECT evidence_version_id FROM workspace_erls WHERE workspace_id = ? AND erl_id = ?')
      .get('ws_client_finserv', ws2ErlId) as { evidence_version_id: string | null };
    expect(erlRow.evidence_version_id).toBeNull();

    // Non-existent evidenceVersionId -> 404
    const missingEvRes = await request(ctx.app)
      .post(`/api/audits/aos/${encodeURIComponent(ws2AoId)}/evidence`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv')
      .send({ evidenceVersionId: 'evv_nonexistent_0000' });
    expect(missingEvRes.status).toBe(404);

    // --- 5b. SPECTRA invalid scfId rejected with zero DB pollution ---
    const claimsBefore = Number((ctx.db.prepare('SELECT COUNT(*) AS c FROM evidence_claims').get() as { c: number }).c);
    const decisionsBefore = Number((ctx.db.prepare('SELECT COUNT(*) AS c FROM evidence_decisions').get() as { c: number }).c);
    const bindingsBefore = Number((ctx.db.prepare('SELECT COUNT(*) AS c FROM spectra_ao_bindings').get() as { c: number }).c);

    const invalidBindRes = await request(ctx.app)
      .post('/api/spectra/bindings')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        spectraModule: 'red',
        spectraEntityType: 'red_scenario',
        spectraEntityId: 'scn_invalid_test',
        scfId: 'INVALID-FAKE-999',
      });
    expect([400, 404]).toContain(invalidBindRes.status);

    const invalidTriggerRes = await request(ctx.app)
      .post('/api/spectra/bindings/trigger-event')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        spectraModule: 'blue',
        spectraEntityType: 'detection_rule',
        spectraEntityId: 'rule_invalid_test',
        eventKind: 'gap',
        severity: 'high',
        scfId: 'INVALID-FAKE-999',
        summary: 'Attempt to trigger event for non-existent SCF control',
      });
    expect([400, 404]).toContain(invalidTriggerRes.status);

    const pollutedControls = Number(
      (ctx.db.prepare("SELECT COUNT(*) AS c FROM scf_controls WHERE control_id = 'INVALID-FAKE-999'").get() as { c: number }).c,
    );
    const claimsAfter = Number((ctx.db.prepare('SELECT COUNT(*) AS c FROM evidence_claims').get() as { c: number }).c);
    const decisionsAfter = Number((ctx.db.prepare('SELECT COUNT(*) AS c FROM evidence_decisions').get() as { c: number }).c);
    const bindingsAfter = Number((ctx.db.prepare('SELECT COUNT(*) AS c FROM spectra_ao_bindings').get() as { c: number }).c);

    expect(pollutedControls).toBe(0);
    expect(claimsAfter).toBe(claimsBefore);
    expect(decisionsAfter).toBe(decisionsBefore);
    expect(bindingsAfter).toBe(bindingsBefore);

    // --- 5c. Webhook normalizer rejects null / non-object array entries cleanly (HTTP 400, no TypeError) ---
    const awsIntRes = await request(ctx.app)
      .post('/api/integrations')
      .set('Authorization', `Bearer ${blueToken}`)
      .send({ provider: 'aws_security_hub', name: 'AWS Regression Connector' });
    expect(awsIntRes.status).toBe(201);

    const oktaIntRes = await request(ctx.app)
      .post('/api/integrations')
      .set('Authorization', `Bearer ${blueToken}`)
      .send({ provider: 'okta', name: 'Okta Regression Connector' });
    expect(oktaIntRes.status).toBe(201);

    const awsNullRes = await request(ctx.app)
      .post(`/api/integrations/${awsIntRes.body.id}/webhook`)
      .set('Authorization', `Bearer ${blueToken}`)
      .send({ Findings: [null] });
    expect(awsNullRes.status).toBe(400);
    expect(String(awsNullRes.body.error)).toMatch(/Invalid AWS Security Hub webhook payload/i);
    expect(String(awsNullRes.body.error)).not.toMatch(/Cannot read properties of null/i);

    const awsPrimRes = await request(ctx.app)
      .post(`/api/integrations/${awsIntRes.body.id}/webhook`)
      .set('Authorization', `Bearer ${blueToken}`)
      .send({ Findings: ['not-an-object'] });
    expect(awsPrimRes.status).toBe(400);
    expect(String(awsPrimRes.body.error)).toMatch(/Invalid AWS Security Hub webhook payload/i);

    const oktaNullRes = await request(ctx.app)
      .post(`/api/integrations/${oktaIntRes.body.id}/webhook`)
      .set('Authorization', `Bearer ${blueToken}`)
      .send({ events: [null] });
    expect(oktaNullRes.status).toBe(400);
    expect(String(oktaNullRes.body.error)).toMatch(/Invalid Okta webhook payload/i);
    expect(String(oktaNullRes.body.error)).not.toMatch(/Cannot read properties of null/i);

    const arrayBodyRes = await request(ctx.app)
      .post(`/api/integrations/${awsIntRes.body.id}/webhook`)
      .set('Authorization', `Bearer ${blueToken}`)
      .send([null]);
    expect(arrayBodyRes.status).toBe(400);
    expect(String(arrayBodyRes.body.error)).toMatch(/Invalid webhook payload/i);
  });
});
