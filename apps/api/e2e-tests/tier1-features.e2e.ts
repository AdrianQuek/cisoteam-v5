import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import {
  EXPECTED_COUNTS,
  EXPECTED_SCF_BYTES,
  EXPECTED_SCF_SHA256,
  SEEDED_DEMO_ACCOUNTS,
  V4_REPO_ROOT,
  WORKBOOK_PATH,
  assertValidDocxArchive,
  assertValidOscalRoot,
  assertValidZipArchive,
  binaryParser,
  computeFileSha256,
  createE2EContext,
  enforceZeroApiKeyEnv,
  ingestScf2026Workbook,
  loginAs,
  parseSseEvents,
  resolveFocalDocumentFdi,
  type E2EContext,
} from './helpers.js';

describe('Tier 1 — Feature Coverage (All 18 CISOTeam v5.0 Feature Inventory Items)', () => {
  let env: E2EContext;
  let cisoToken: string;
  let practitionerToken: string;
  let vendorToken: string;
  let assessorToken: string;
  let qcToken: string;
  let blueToken: string;
  let redToken: string;
  let purpleToken: string;
  let importResponse: Record<string, unknown>;

  beforeAll(async () => {
    env = await createE2EContext('tier1');
    cisoToken = (await loginAs(env.ctx.app, 'ciso@spectra.local')).token;
    practitionerToken = (await loginAs(env.ctx.app, 'practitioner@spectra.local')).token;
    vendorToken = (await loginAs(env.ctx.app, 'vendor@acme-cloud.local')).token;
    assessorToken = (await loginAs(env.ctx.app, 'assessor@cyber3pao.local')).token;
    qcToken = (await loginAs(env.ctx.app, 'qc@cyber3pao.local')).token;
    blueToken = (await loginAs(env.ctx.app, 'blue@spectra.local')).token;
    redToken = (await loginAs(env.ctx.app, 'red@spectra.local')).token;
    purpleToken = (await loginAs(env.ctx.app, 'purple@spectra.local')).token;

    importResponse = await ingestScf2026Workbook(env.ctx.app, cisoToken);
  });

  afterAll(() => {
    env?.cleanup();
  });

  it('[M1] Feature #1: cisoteam-v5 health reports CISOTeam v5.0 / 5.0.0 and cisoteam-v4 baseline is untouched', async () => {
    const health = await request(env.ctx.app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.product).toBe('CISOTeam v5.0');
    expect(health.body.version).toBe('5.0.0');

    if (fs.existsSync(path.join(V4_REPO_ROOT, '.git'))) {
      const gitStatus = execSync(`git -C ${V4_REPO_ROOT} status --short`, {
        encoding: 'utf8',
      }).trim();
      expect(gitStatus).toBe('');
    }
  });

  it('[M1] Feature #2: SCF 2026.3 workbook SHA-256 pin (5,378,907 bytes) and HTTP import contract', () => {
    expect(fs.existsSync(WORKBOOK_PATH)).toBe(true);
    const { sha256, bytes } = computeFileSha256(WORKBOOK_PATH);
    expect(sha256).toBe(EXPECTED_SCF_SHA256);
    expect(bytes).toBe(EXPECTED_SCF_BYTES);

    expect(importResponse.workbookSha256).toBe(EXPECTED_SCF_SHA256);
    expect(importResponse.counts).toBeTruthy();
  });

  it('[M1] Feature #3: CC BY-ND 4.0 immutability and Secure Controls Framework Council attribution', async () => {
    const summaryRes = await request(env.ctx.app)
      .get('/api/grc/scf/catalog/summary')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.imported).toBe(true);
    expect(String(summaryRes.body.attribution)).toContain('CC BY-ND 4.0');
    expect(String(summaryRes.body.attribution)).toContain('Secure Controls Framework Council');

    const ctrlDetail = await request(env.ctx.app)
      .get('/api/grc/scf/catalog/controls/GOV-01')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(ctrlDetail.status).toBe(200);
    expect(ctrlDetail.body.control?.scf_id ?? ctrlDetail.body.scf_id).toBe('GOV-01');

    // Catalog must remain immutable (no direct mutation route on scf catalog controls)
    const mutateAttempt = await request(env.ctx.app)
      .put('/api/grc/scf/catalog/controls/GOV-01')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ control_description: 'Unauthorized overwrite' });
    expect([404, 405]).toContain(mutateAttempt.status);
  });

  it('[M1] Feature #4: 12-sheet / 431-column lossless ingestion exact counts, FTS5 search, and <10ms STRM crosswalk queries', async () => {
    const summaryRes = await request(env.ctx.app)
      .get('/api/grc/scf/catalog/summary')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(summaryRes.status).toBe(200);
    const c = summaryRes.body.counts;
    expect(c.controls).toBe(EXPECTED_COUNTS.controls);
    expect(c.domains).toBe(EXPECTED_COUNTS.domains);
    expect(c.focalDocuments).toBe(EXPECTED_COUNTS.focalDocuments);
    expect(c.strmErrata).toBe(EXPECTED_COUNTS.strmErrata);
    expect(c.erls).toBe(EXPECTED_COUNTS.erls);
    expect(c.assessmentObjectives).toBe(EXPECTED_COUNTS.assessmentObjectives);
    expect(c.risks).toBe(EXPECTED_COUNTS.risks);
    expect(c.threats).toBe(EXPECTED_COUNTS.threats);
    expect(c.privacyPrinciples).toBe(EXPECTED_COUNTS.privacyPrinciples);
    expect(c.mergedControls).toBe(EXPECTED_COUNTS.mergedControls);
    expect(c.coreFundamentals).toBe(EXPECTED_COUNTS.coreFundamentals);
    expect(c.cmmcL1Aos).toBe(EXPECTED_COUNTS.cmmcL1Aos);

    // Verify all catalog endpoints return exact authoritative totals
    const [domains, fds, risks, threats, privacy, errata] = await Promise.all([
      request(env.ctx.app).get('/api/grc/scf/domains').set('Authorization', `Bearer ${cisoToken}`),
      request(env.ctx.app).get('/api/grc/scf/focal-documents').set('Authorization', `Bearer ${cisoToken}`),
      request(env.ctx.app).get('/api/grc/scf/risk-catalog').set('Authorization', `Bearer ${cisoToken}`),
      request(env.ctx.app).get('/api/grc/scf/threat-catalog').set('Authorization', `Bearer ${cisoToken}`),
      request(env.ctx.app).get('/api/grc/scf/privacy-principles').set('Authorization', `Bearer ${cisoToken}`),
      request(env.ctx.app).get('/api/grc/scf/strm-errata').set('Authorization', `Bearer ${cisoToken}`),
    ]);
    expect(domains.body.total).toBe(34);
    expect(fds.body.total).toBe(270);
    expect(risks.body.total).toBe(65);
    expect(threats.body.total).toBe(45);
    expect(privacy.body.total).toBe(263);
    expect(errata.body.total).toBe(157);

    // FTS5 search via HTTP
    const searchRes = await request(env.ctx.app)
      .get('/api/grc/scf/catalog/controls?q=encryption&limit=20')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.items.length).toBeGreaterThan(0);

    // <10ms multi-framework STRM union & intersection queries
    const soc2Fdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /TSC|SOC 2/i, /AICPA/i);
    const isoFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /27001.*2022/i, /27001/i);
    const hipaaFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /HIPAA.*Security/i, /HIPAA/i);
    const fdisParam = encodeURIComponent([soc2Fdi, isoFdi, hipaaFdi].join(','));

    // Warm up both union and intersection query paths before timing
    const warmUnion = await request(env.ctx.app)
      .get(`/api/grc/scf/catalog/strm-query?fdis=${fdisParam}&mode=union`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(warmUnion.status).toBe(200);

    const warmInter = await request(env.ctx.app)
      .get(`/api/grc/scf/catalog/strm-query?fdis=${fdisParam}&mode=intersection`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(warmInter.status).toBe(200);

    // Sample both modes 5 times each; enforce <10ms median SLA and <50ms max sanity ceiling
    const sampleCount = 5;
    const unionElapsed: number[] = [];
    let unionTotal = 0;
    for (let i = 0; i < sampleCount; i++) {
      const unionRes = await request(env.ctx.app)
        .get(`/api/grc/scf/catalog/strm-query?fdis=${fdisParam}&mode=union`)
        .set('Authorization', `Bearer ${cisoToken}`);
      expect(unionRes.status).toBe(200);
      expect(unionRes.body.count).toBeGreaterThan(100);
      expect(typeof unionRes.body.elapsedMs).toBe('number');
      unionTotal = unionRes.body.count;
      unionElapsed.push(unionRes.body.elapsedMs);
    }
    unionElapsed.sort((a, b) => a - b);
    expect(unionElapsed[2]).toBeLessThan(10);
    expect(unionElapsed[4]).toBeLessThan(50);

    const interElapsed: number[] = [];
    let interTotal = 0;
    for (let i = 0; i < sampleCount; i++) {
      const interRes = await request(env.ctx.app)
        .get(`/api/grc/scf/catalog/strm-query?fdis=${fdisParam}&mode=intersection`)
        .set('Authorization', `Bearer ${cisoToken}`);
      expect(interRes.status).toBe(200);
      expect(interRes.body.count).toBeGreaterThan(0);
      expect(interRes.body.count).toBeLessThanOrEqual(unionTotal);
      expect(typeof interRes.body.elapsedMs).toBe('number');
      interTotal = interRes.body.count;
      interElapsed.push(interRes.body.elapsedMs);
    }
    expect(unionTotal).toBeGreaterThanOrEqual(interTotal);
    interElapsed.sort((a, b) => a - b);
    expect(interElapsed[2]).toBeLessThan(10);
    expect(interElapsed[4]).toBeLessThan(50);
  });

  it('[M1] Feature #5: Legacy SCF # -> 2026.3 lineage migration preview, apply, and rollback (END-03 -> CHG-04.2)', async () => {
    const legacyControlIds = ['END-03', 'CHG-04.4', 'GOV-01'];

    const previewRes = await request(env.ctx.app)
      .post('/api/grc/scf/lineage/preview')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workspaceId: 'ws_spectra_osa', legacyControlIds });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.resolvedCount).toBe(3);
    const merged = previewRes.body.mappings.find(
      (m: { legacyScfId: string }) => m.legacyScfId === 'END-03',
    );
    expect(merged).toBeTruthy();
    expect(merged.newScfId).toBe('CHG-04.2');
    expect(merged.changeType).toBe('merged');

    const applyRes = await request(env.ctx.app)
      .post('/api/grc/scf/lineage/apply')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workspaceId: 'ws_spectra_osa', legacyControlIds });
    expect(applyRes.status).toBe(200);
    expect(applyRes.body.status).toBe('applied');
    const migrationId = applyRes.body.migrationId as string;
    expect(typeof migrationId).toBe('string');

    const rollbackRes = await request(env.ctx.app)
      .post(`/api/grc/scf/lineage/${migrationId}/rollback`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(rollbackRes.status).toBe(200);
    expect(rollbackRes.body.status).toBe('rolled_back');
  });

  it('[M1] Feature #6: Multi-workspace tenancy (4 workspaces), 10 seeded demo accounts across 4 portals, and X-Workspace-Id switching', async () => {
    // Authenticate every seeded demo account across OSA, Practitioner, Vendor, and 3PAO portals
    for (const acct of SEEDED_DEMO_ACCOUNTS) {
      const session = await loginAs(env.ctx.app, acct.email);
      expect(session.user.role).toBe(acct.role);

      const wsRes = await request(env.ctx.app)
        .get('/api/workspaces')
        .set('Authorization', `Bearer ${session.token}`);
      expect(wsRes.status).toBe(200);
      expect(wsRes.body.activeWorkspaceId).toBe(acct.primaryWorkspaceId);
      expect(Array.isArray(wsRes.body.items)).toBe(true);
      expect(wsRes.body.items.length).toBeGreaterThanOrEqual(1);
    }

    // CISO sees all 4 seeded workspaces
    const cisoWs = await request(env.ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(cisoWs.status).toBe(200);
    const wsIds = (cisoWs.body.items as Array<{ id: string }>).map((w) => w.id);
    expect(wsIds).toEqual(
      expect.arrayContaining([
        'ws_spectra_osa',
        'ws_client_finserv',
        'ws_vendor_acme',
        'ws_3pao_cyber',
      ]),
    );

    // Practitioner switches cleanly between OSA and Client workspaces via X-Workspace-Id
    const switchClient = await request(env.ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv');
    expect(switchClient.status).toBe(200);
    expect(switchClient.body.activeWorkspaceId).toBe('ws_client_finserv');
  });

  it('Feature #7: 4-Step SCRMS (MCR + DSR = MSR) & PPTDF Tailoring workflow', async () => {
    const soc2Fdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /TSC|SOC 2/i, /AICPA/i);
    const isoFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /27001.*2022/i, /27001/i);
    const hipaaFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /HIPAA.*Security/i, /HIPAA/i);
    const euAiFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /EU AI Act/i, /AI Act/i);

    // Step 1: Organization & Obligation Profile
    const profileRes = await request(env.ctx.app)
      .put('/api/scrms/profile')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        industry: 'Technology & Autonomous AI',
        geographies: ['US', 'EU', 'SG'],
        blsSizeTier: 'large',
        financialMetrics: {
          preTaxIncome: 50_000_000,
          totalAssets: 400_000_000,
          totalEquity: 200_000_000,
          totalRevenue: 250_000_000,
        },
        riskAppetite: 'Moderate',
        targetMaturity: 3,
        focalDocumentIds: [soc2Fdi, isoFdi, hipaaFdi, euAiFdi],
        coreBundles: ['SCF CORE Fundamentals'],
      });
    expect([200, 201]).toContain(profileRes.status);

    // Step 2: MCR Calculation via STRM Crosswalks
    const mcrRes = await request(env.ctx.app)
      .get('/api/scrms/mcr')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(mcrRes.status).toBe(200);
    const mcrItems = (mcrRes.body.items ?? mcrRes.body.controls ?? []) as Array<Record<string, unknown>>;
    expect(mcrItems.length).toBeGreaterThan(50);

    // Step 3: 5-Factor Algorithmic DSR Engine [0..100]
    const dsrRes = await request(env.ctx.app)
      .get('/api/scrms/dsr')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(dsrRes.status).toBe(200);
    const dsrItems = (dsrRes.body.items ?? dsrRes.body.recommendations ?? []) as Array<{
      scfId?: string;
      scf_id?: string;
      score?: number;
      totalScore?: number;
    }>;
    expect(dsrItems.length).toBeGreaterThan(5);
    const firstDsr = dsrItems[0];
    const firstScore = firstDsr.score ?? firstDsr.totalScore ?? -1;
    expect(firstScore).toBeGreaterThanOrEqual(0);
    expect(firstScore).toBeLessThanOrEqual(100);

    // Step 4: Accept DSR, Reject DSR (Risk Acceptance), Compensating Control, PPTDF & MSR Lock
    const acceptId = (dsrItems[0].scfId ?? dsrItems[0].scf_id) as string;
    const rejectId = (dsrItems[1].scfId ?? dsrItems[1].scf_id) as string;
    const compId = (dsrItems[2].scfId ?? dsrItems[2].scf_id) as string;

    const acceptRes = await request(env.ctx.app)
      .post('/api/scrms/msr/decisions')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        scfId: acceptId,
        decision: 'accept',
        pptdf: { people: true, process: true, technology: true, data: true, facility: false },
      });
    expect([200, 201]).toContain(acceptRes.status);

    const rejectRes = await request(env.ctx.app)
      .post('/api/scrms/msr/decisions')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        scfId: rejectId,
        decision: 'reject',
        justification: 'Mitigated by isolated VPC architecture; formal CISO risk acceptance.',
      });
    expect([200, 201]).toContain(rejectRes.status);
    expect(rejectRes.body.riskAcceptanceId ?? rejectRes.body.riskAcceptance).toBeTruthy();

    const compRes = await request(env.ctx.app)
      .post('/api/scrms/msr/decisions')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        scfId: compId,
        decision: 'compensating',
        compensatingControlSlot: 1,
        justification: 'Applying pre-mapped SCF Compensating Control #1.',
      });
    expect([200, 201]).toContain(compRes.status);

    const lockRes = await request(env.ctx.app)
      .post('/api/scrms/msr/lock')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ snapshotName: 'FY2026 Q4 Baseline MSR' });
    expect([200, 201]).toContain(lockRes.status);
    expect(lockRes.body.snapshotId ?? lockRes.body.id ?? lockRes.body.locked).toBeTruthy();
  });

  it('Feature #8: Gap Assessment, SCR-CMM (L0–L5) Maturity & Centralized SDPs', async () => {
    const sdpRes = await request(env.ctx.app)
      .post('/api/assessments/sdps')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        key: 'password_length',
        value: '16 characters',
        scfId: 'IAC-01',
        description: 'Minimum enterprise privileged password length',
      });
    expect([200, 201]).toContain(sdpRes.status);

    const listSdps = await request(env.ctx.app)
      .get('/api/assessments/sdps')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(listSdps.status).toBe(200);
    expect(JSON.stringify(listSdps.body)).toContain('password_length');

    const matRes = await request(env.ctx.app)
      .post('/api/assessments/maturity')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        scfId: 'GOV-01',
        peopleLevel: 3,
        processLevel: 4,
        technologyLevel: 3,
        targetLevel: 4,
        notes: 'Aligned to verbatim SCF AC1..AH1 maturity definitions.',
      });
    expect([200, 201]).toContain(matRes.status);

    const matList = await request(env.ctx.app)
      .get('/api/assessments/maturity')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(matList.status).toBe(200);
    expect(JSON.stringify(matList.body)).toContain('GOV-01');
  });

  it('Feature #9: SPECTRA Closed-Loop Binding (Red/Blue/Purple <-> SCF # & SCF AO #)', async () => {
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

    const gapRes = await request(env.ctx.app)
      .post('/api/spectra/bindings/events')
      .set('Authorization', `Bearer ${redToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        sourceModule: 'red',
        sourceEntityId: 'scn_uav_conflict',
        outcome: 'gap_detected',
        summary: 'UAV planner geofence override bypassed baseline detection rule.',
      });
    expect([200, 201]).toContain(gapRes.status);

    const listBindings = await request(env.ctx.app)
      .get('/api/spectra/bindings')
      .set('Authorization', `Bearer ${blueToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(listBindings.status).toBe(200);
    expect(JSON.stringify(listBindings.body)).toContain('AAT-01');
  });

  it('Feature #10: Cloud & External Integrations (AWS, Azure, GCP, Okta, GitHub, Jira + Synthetic Live-Feed)', async () => {
    const providersRes = await request(env.ctx.app)
      .get('/api/integrations')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(providersRes.status).toBe(200);

    const awsRes = await request(env.ctx.app)
      .post('/api/integrations/aws-security-hub/ingest')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        findings: [
          {
            Id: 'aws-sh-e2e-001',
            Title: 'S3 Bucket Public Read Access Enabled',
            Severity: { Label: 'HIGH' },
            Resources: [{ Id: 'arn:aws:s3:::spectra-telemetry-staging' }],
          },
        ],
      });
    expect([200, 201]).toContain(awsRes.status);

    const simRes = await request(env.ctx.app)
      .post('/api/integrations/simulate-feed')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ providers: ['aws_security_hub', 'azure_defender', 'gcp_scc', 'okta', 'github', 'jira'] });
    expect([200, 201]).toContain(simRes.status);
  });

  it('Feature #11: Policy, Standard & Procedure Studio (5 bundles, bulk-adopt, override, SDP interpolation, .docx/.md/.html export & import)', async () => {
    const bundlesRes = await request(env.ctx.app)
      .get('/api/policies/bundles')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(bundlesRes.status).toBe(200);
    const bundles = (bundlesRes.body.items ?? bundlesRes.body.bundles ?? []) as Array<{ id: string }>;
    expect(bundles.length).toBeGreaterThanOrEqual(5);

    const bulkRes = await request(env.ctx.app)
      .post('/api/policies/bulk-adopt')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ bundleId: bundles[0].id });
    expect([200, 201]).toContain(bulkRes.status);
    const adopted = (bulkRes.body.items ?? bulkRes.body.policies ?? []) as Array<{ id: string }>;
    expect(adopted.length).toBeGreaterThan(0);
    const policyId = adopted[0].id;

    // Override with SDP variable interpolation
    const overrideRes = await request(env.ctx.app)
      .post(`/api/policies/${policyId}/override`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        contentMarkdown:
          '# Tailored Enterprise Policy\nOrganization {{org_name}} enforces minimum password length of {{sdp.password_length}}.',
        rationale: 'Tailored to enterprise SDP baseline.',
      });
    expect([200, 201]).toContain(overrideRes.status);

    const approveRes = await request(env.ctx.app)
      .post(`/api/policies/${policyId}/approve`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ note: 'CISO approval for production release.' });
    expect([200, 201]).toContain(approveRes.status);

    // Export .md, .html, and byte-valid .docx (PK ZIP magic header)
    const mdRes = await request(env.ctx.app)
      .get(`/api/policies/${policyId}/export?format=md`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(mdRes.status).toBe(200);
    expect(mdRes.text).toContain('16 characters');

    const htmlRes = await request(env.ctx.app)
      .get(`/api/policies/${policyId}/export?format=html`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.text).toMatch(/<html|<body|<h1/i);

    const docxRes = await request(env.ctx.app)
      .get(`/api/policies/${policyId}/export?format=docx`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .buffer(true)
      .parse(binaryParser);
    expect(docxRes.status).toBe(200);
    const docxXml = await assertValidDocxArchive(docxRes.body as Buffer, 'Policy Studio .docx export');
    expect(docxXml).toContain('16 characters');

    // Import customer Markdown policy
    const importRes = await request(env.ctx.app)
      .post('/api/policies/import')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        title: 'Imported Cryptographic Standard',
        format: 'md',
        content: '# Cryptographic Standard\nAll data at rest must use AES-256-GCM.',
        scfId: 'CRY-01',
      });
    expect([200, 201]).toContain(importRes.status);
  });

  it('Feature #12: ERL & Assessment Objective (EIT) Audit Workbench with Bitemporal SHA-256 Evidence & Reciprocal Rollup', async () => {
    const erlRes = await request(env.ctx.app)
      .get('/api/erl')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(erlRes.status).toBe(200);
    const erlItems = (erlRes.body.items ?? []) as Array<Record<string, unknown>>;
    expect(erlItems.length).toBeGreaterThan(0);

    const aoRes = await request(env.ctx.app)
      .get('/api/audits/aos?limit=25')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(aoRes.status).toBe(200);
    const aoItems = (aoRes.body.items ?? []) as Array<{ aoId?: string; ao_id?: string; id?: string }>;
    expect(aoItems.length).toBeGreaterThan(0);

    const targetAoId = (aoItems[0].aoId ?? aoItems[0].ao_id ?? aoItems[0].id) as string;
    const assessRes = await request(env.ctx.app)
      .post(`/api/audits/aos/${encodeURIComponent(targetAoId)}/assess`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        status: 'satisfied',
        method: 'examine',
        notes: 'Verified via bitemporal SHA-256 evidence artifact.',
        evidenceContent: { verified: true, collector: 'e2e-tier1', aoId: targetAoId },
      });
    expect([200, 201]).toContain(assessRes.status);
    expect(assessRes.body.evidenceSha256 ?? assessRes.body.sha256 ?? assessRes.body.reciprocalUpdated).toBeDefined();
  });

  it('Feature #13: TPRM & SCRM (Vendor Registry, SCF CORE Fundamentals 104 controls, /vendor-portal, Cross-Framework Rollup)', async () => {
    const createVendor = await request(env.ctx.app)
      .post('/api/tprm/vendors')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        name: 'Acme Cloud Services',
        criticalityTier: 'Tier 1 Critical',
        dataClassification: 'Confidential',
        workspaceId: 'ws_vendor_acme',
        fourthPartyDependencies: ['Global Hyperscaler East'],
      });
    expect([200, 201]).toContain(createVendor.status);
    const vendorId = (createVendor.body.id ?? createVendor.body.vendor?.id) as string;

    const assignRes = await request(env.ctx.app)
      .post('/api/tprm/assessments')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        vendorId,
        template: 'SCF CORE Fundamentals',
        dueDate: '2026-12-31',
      });
    expect([200, 201]).toContain(assignRes.status);
    const assessmentId = (assignRes.body.id ?? assignRes.body.assessment?.id) as string;
    const controlCount = assignRes.body.controlCount ?? assignRes.body.controls?.length;
    expect(controlCount, 'TPRM SCF CORE Fundamentals assignment must return 104 controls').toBe(
      EXPECTED_COUNTS.coreFundamentals,
    );

    // Vendor portal questionnaire access & submission
    const portalList = await request(env.ctx.app)
      .get('/api/vendor-portal/assessments')
      .set('Authorization', `Bearer ${vendorToken}`)
      .set('X-Workspace-Id', 'ws_vendor_acme');
    expect(portalList.status).toBe(200);

    const submitResp = await request(env.ctx.app)
      .post(`/api/vendor-portal/assessments/${encodeURIComponent(assessmentId)}/responses`)
      .set('Authorization', `Bearer ${vendorToken}`)
      .set('X-Workspace-Id', 'ws_vendor_acme')
      .send({
        responses: [{ scfId: 'GOV-01', status: 'implemented', narrative: 'Documented security charter published.' }],
        submitAttestation: true,
      });
    expect([200, 201]).toContain(submitResp.status);

    // OSA TPRM cross-framework compliance rollup
    const rollupRes = await request(env.ctx.app)
      .get('/api/tprm/rollup')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(rollupRes.status).toBe(200);
  });

  it('Feature #14: SCF-CAP 3PAO Certification Lifecycle (1PD -> 3PAAC -> QC SoD -> 3-Yr Cert -> 180-Day Clock)', async () => {
    // Phase 1: 1PD cryptographic attestation
    const onePdRes = await request(env.ctx.app)
      .post('/api/scf-cap/1pd/attest')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        track: 'SCF CORE Fundamentals',
        attestorName: 'Elena Tan (CISO)',
        statement: 'First Party Declaration of conformity for SCF 2026.3 CORE Fundamentals.',
      });
    expect([200, 201]).toContain(onePdRes.status);
    const onePdId = (onePdRes.body.id ?? onePdRes.body.attestation?.id) as string;
    expect(onePdRes.body.signatureSha256 ?? onePdRes.body.snapshotHash).toBeTruthy();

    // Phase 2: 3PAO Assessment creation & EIT workpaper
    const assessCreate = await request(env.ctx.app)
      .post('/api/scf-cap/assessments')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        onePdId,
        track: 'SCF CORE Fundamentals',
        threePaoWorkspaceId: 'ws_3pao_cyber',
      });
    expect([200, 201]).toContain(assessCreate.status);
    const capAssessmentId = (assessCreate.body.id ?? assessCreate.body.assessment?.id) as string;

    const eitRes = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(capAssessmentId)}/eit`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({
        aoId: 'GOV-01.1',
        method: 'examine',
        result: 'met',
        notes: 'Examined published governance charter and board minutes.',
      });
    expect([200, 201]).toContain(eitRes.status);

    // Independent 3PAO QC Reviewer approves & issues 3-Year SCF Certified™ Certificate
    const qcRes = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(capAssessmentId)}/qc-approve`)
      .set('Authorization', `Bearer ${qcToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({
        decision: 'approved',
        notes: 'Independent QC review complete; workpapers verified.',
        issueCertificate: true,
      });
    expect([200, 201]).toContain(qcRes.status);
    expect(qcRes.body.certificate ?? qcRes.body.certificateId).toBeTruthy();

    // Annual 1PD Surveillance check
    const survRes = await request(env.ctx.app)
      .get('/api/scf-cap/surveillance')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(survRes.status).toBe(200);
  });

  it('Feature #15: All 6 SCF Connect Labs (SCF Policy Mapper, CMMC Policy Mapper, CMMC Triage, CMMC L1, AuditGremlin SPRS, NIST OSCAL 1.1.2 7 doc types)', async () => {
    // 1. SCF Policy Mapper
    const scfMap = await request(env.ctx.app)
      .post('/api/labs/scf-policy-mapper/analyze')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        title: 'Access Control Policy',
        content:
          'All privileged users must authenticate using phishing-resistant multi-factor authentication and follow least-privilege role-based access control.',
      });
    expect(scfMap.status).toBe(200);
    expect((scfMap.body.mappings ?? scfMap.body.clauses ?? []).length).toBeGreaterThan(0);

    // 2. CMMC Policy Mapper
    const cmmcMap = await request(env.ctx.app)
      .post('/api/labs/cmmc-policy-mapper/analyze')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        title: 'CUI Media Protection Policy',
        content:
          'Limit system access to authorized users, encrypt CUI in transit with FIPS-validated cryptography, and sanitize media before disposal.',
      });
    expect(cmmcMap.status).toBe(200);
    expect((cmmcMap.body.mappings ?? cmmcMap.body.practices ?? []).length).toBeGreaterThan(0);

    // 3. CMMC Triage Buddy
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
      });
    expect(triage.status).toBe(200);
    expect(String(triage.body.recommendedLevel ?? triage.body.cmmcLevel)).toMatch(/L2/i);

    // 4. CMMC Level 1 Assessment Tool (58 L1 AOs)
    const cmmcL1 = await request(env.ctx.app)
      .get('/api/labs/cmmc-l1/objectives')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(cmmcL1.status).toBe(200);
    const l1Count = cmmcL1.body.total ?? cmmcL1.body.items?.length;
    expect(l1Count).toBe(EXPECTED_COUNTS.cmmcL1Aos);

    // 5. AuditGremlin SPRS Score Calculator (-203 to +110)
    const sprsRes = await request(env.ctx.app)
      .post('/api/labs/audit-gremlin/sprs')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ practiceStatuses: {} });
    expect(sprsRes.status).toBe(200);
    expect(typeof sprsRes.body.sprsScore).toBe('number');
    expect(sprsRes.body.sprsScore).toBeGreaterThanOrEqual(-203);
    expect(sprsRes.body.sprsScore).toBeLessThanOrEqual(110);

    // 6. NIST OSCAL 1.1.2 Bidirectional Hub — verify all 7 document types
    const oscalTypes = [
      { type: 'catalog', rootKey: 'catalog' },
      { type: 'profile', rootKey: 'profile' },
      { type: 'component-definition', rootKey: 'component-definition' },
      { type: 'system-security-plan', rootKey: 'system-security-plan' },
      { type: 'assessment-plan', rootKey: 'assessment-plan' },
      { type: 'assessment-results', rootKey: 'assessment-results' },
      { type: 'plan-of-action-and-milestones', rootKey: 'plan-of-action-and-milestones' },
    ] as const;

    for (const doc of oscalTypes) {
      const expRes = await request(env.ctx.app)
        .get(`/api/labs/oscal/export?type=${encodeURIComponent(doc.type)}`)
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa');
      expect(expRes.status, `OSCAL export failed for ${doc.type}`).toBe(200);
      assertValidOscalRoot(expRes.body, doc.rootKey);
    }
  });

  it('Feature #16: Executive Reports, Auditor Evidence Binder (ZIP/XLSX/CSV/JSON/MD/HTML), 1,591-Node Atlas & Global FTS5 Search', async () => {
    const execRes = await request(env.ctx.app)
      .get('/api/reports/executive')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(execRes.status).toBe(200);

    const statRes = await request(env.ctx.app)
      .post('/api/reports/statistical')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ includeDomains: true, includeFrameworks: true, includeMateriality: true });
    expect(statRes.status).toBe(200);

    // Auditor Evidence Binder in ZIP format (PK magic bytes) + JSON/CSV/MD/HTML/XLSX
    const zipBinder = await request(env.ctx.app)
      .get('/api/reports/evidence-binder?format=zip')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .buffer(true)
      .parse(binaryParser);
    expect(zipBinder.status).toBe(200);
    await assertValidZipArchive(zipBinder.body as Buffer, 'Auditor Evidence Binder ZIP');

    const xlsxBinder = await request(env.ctx.app)
      .get('/api/reports/evidence-binder?format=xlsx')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .buffer(true)
      .parse(binaryParser);
    expect(xlsxBinder.status).toBe(200);
    await assertValidZipArchive(xlsxBinder.body as Buffer, 'Auditor Evidence Binder XLSX', [
      '[Content_Types].xml',
    ]);

    for (const fmt of ['json', 'csv', 'md', 'html'] as const) {
      const r = await request(env.ctx.app)
        .get(`/api/reports/evidence-binder?format=${fmt}`)
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa');
      expect(r.status, `Evidence binder format=${fmt} failed`).toBe(200);
      const rawContent = fmt === 'json' ? JSON.stringify(r.body ?? {}) : (r.text ?? '');
      expect(rawContent.length, `Evidence binder format=${fmt} returned empty body`).toBeGreaterThan(10);
      if (fmt === 'json') {
        expect(typeof r.body === 'object' && r.body !== null, 'Evidence binder JSON must be a valid object').toBe(true);
      } else if (fmt === 'html') {
        expect(r.text, 'Evidence binder HTML must contain HTML markup').toMatch(/<html|<body|<h1|<table/i);
      }
    }

    // 1,591-Node Control Atlas + Neighborhood + Global FTS5 Search
    const atlasRes = await request(env.ctx.app)
      .get('/api/graph/atlas')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(atlasRes.status).toBe(200);
    expect((atlasRes.body.nodes ?? []).length).toBeGreaterThanOrEqual(EXPECTED_COUNTS.controls);

    const neighborRes = await request(env.ctx.app)
      .get('/api/graph/neighborhood?nodeId=GOV-01')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(neighborRes.status).toBe(200);

    const globalSearch = await request(env.ctx.app)
      .get('/api/search/global?q=cryptographic')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(globalSearch.status).toBe(200);
    expect((globalSearch.body.results ?? globalSearch.body.items ?? []).length).toBeGreaterThan(0);
  });

  it('Feature #17: 3-Tier Keyless AI (NO GEMINI_API_KEY) — Status, Chat, SSE Streaming, RBAC Retrieve, Google Auth Contract', async () => {
    enforceZeroApiKeyEnv();

    const statusRes = await request(env.ctx.app)
      .get('/api/ai/status')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.apiKeyRequired).toBe(false);
    expect(statusRes.body.tiers ?? statusRes.body.activeTier).toBeTruthy();

    const chatRes = await request(env.ctx.app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ message: 'Which SCF controls cover multi-factor authentication and encryption?' });
    expect(chatRes.status).toBe(200);
    expect(typeof chatRes.body.content).toBe('string');
    expect(chatRes.body.content.length).toBeGreaterThan(20);
    expect(Array.isArray(chatRes.body.citations)).toBe(true);
    expect(chatRes.body.citations.length).toBeGreaterThan(0);

    // SSE Streaming endpoint
    const streamRes = await request(env.ctx.app)
      .post('/api/ai/chat/stream')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ message: 'Summarize governance control GOV-01.' });
    expect(streamRes.status).toBe(200);
    expect(String(streamRes.headers['content-type'])).toContain('text/event-stream');
    const events = parseSseEvents(streamRes.text);
    expect(events.length).toBeGreaterThan(0);

    // Tier 2 RBAC Retrieval for Browser-Native Chrome window.LanguageModel
    const retrieveRes = await request(env.ctx.app)
      .post('/api/ai/retrieve')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ query: 'MFA authentication IAC-01' });
    expect(retrieveRes.status).toBe(200);
    expect((retrieveRes.body.citations ?? retrieveRes.body.chunks ?? []).length).toBeGreaterThan(0);

    // Tier 1 Sanctioned Keyless Google OAuth / ADC status contract
    const googleStatus = await request(env.ctx.app)
      .get('/api/ai/google-auth/status')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(googleStatus.status).toBe(200);
  });

  it('[M1] Feature #18: Inherited CISOTeam v4 preservation (GRC, Bitemporal Evidence, SPECTRABlue/Red/Purple, Dual ISO 27001/42001, RSI-0..9, Audit Chain)', async () => {
    // 1. GRC controls
    const grcControls = await request(env.ctx.app)
      .get('/api/grc/controls')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(grcControls.status).toBe(200);
    expect(grcControls.body.total).toBeGreaterThanOrEqual(16);

    // 2. Bitemporal Evidence (March 15 vs March 21 correction view)
    const known15 = await request(env.ctx.app)
      .get('/api/evidence/eligible?scopeId=corp-iam&validAt=2026-03-12T12:00:00.000Z&knownAt=2026-03-15T12:00:00.000Z')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(known15.status).toBe(200);
    expect(known15.body.items[0].content.mfaEnforced).toBe(true);

    const known21 = await request(env.ctx.app)
      .get('/api/evidence/eligible?scopeId=corp-iam&validAt=2026-03-12T12:00:00.000Z&knownAt=2026-03-21T12:00:00.000Z')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(known21.status).toBe(200);
    expect(known21.body.items[0].content.mfaEnforced).toBe(false);

    // 3. SPECTRARed -> SPECTRABlue -> SPECTRAPurple
    const approve = await request(env.ctx.app)
      .post('/api/red/scenarios/scn_uav_conflict/approve')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ expiresInMinutes: 60 });
    expect(approve.status).toBe(201);

    const redRun = await request(env.ctx.app)
      .post('/api/red/execute')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        scenarioId: 'scn_uav_conflict',
        approvalId: approve.body.id,
        seed: 42,
        telemetrySourceId: 'ts_uav_sil',
      });
    expect(redRun.status).toBe(201);

    const blueEval = await request(env.ctx.app)
      .post('/api/blue/detections/evaluate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ ruleId: 'dr_uav_planner', runId: redRun.body.run.id });
    expect(blueEval.status).toBe(201);

    const purpleCor = await request(env.ctx.app)
      .post('/api/purple/correlate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        campaignId: 'cmp_uav_2026',
        scenarioId: 'scn_uav_conflict',
        redRunId: redRun.body.run.id,
        blueRuleId: 'dr_uav_planner',
        blueEvaluationId: blueEval.body.evaluationId,
      });
    expect(purpleCor.status).toBe(201);

    // 4. Dual ISO 27001 / 42001 programme
    const isoProg = await request(env.ctx.app)
      .get('/api/iso/programmes/prg_aics_dual_iso')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(isoProg.status).toBe(200);
    expect(isoProg.body.readinessSummary.ismsSupported).toBe(2);

    // 5. Continuous Learning RSI-0..9
    const fbRes = await request(env.ctx.app)
      .post('/api/learning/feedback')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        targetEntityType: 'control',
        targetEntityId: 'ctrl_aat_01',
        targetVersion: '2026.3',
        category: 'stale_guidance',
        rationale: 'E2E Tier 1 preservation check for RSI-0..9 learning pipeline.',
      });
    expect(fbRes.status).toBe(201);

    // 6. Hash-chained tamper-evident audit log
    const auditLog = await request(env.ctx.app)
      .get('/api/admin/audit-log')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(auditLog.status).toBe(200);
    expect(auditLog.body.chain.valid).toBe(true);
  });
});
