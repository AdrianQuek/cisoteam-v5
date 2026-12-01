import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import {
  EXPECTED_COUNTS,
  assertValidDocxArchive,
  assertValidOscalRoot,
  binaryParser,
  createE2EContext,
  enforceZeroApiKeyEnv,
  ingestScf2026Workbook,
  loginAs,
  resolveFocalDocumentFdi,
  type E2EContext,
} from './helpers.js';

describe('Tier 3 — Cross-Feature Pairwise Combinations', () => {
  let env: E2EContext;
  let cisoToken: string;
  let vendorToken: string;
  let redToken: string;
  let purpleToken: string;
  let restrictedToken: string;

  beforeAll(async () => {
    env = await createE2EContext('tier3');
    cisoToken = (await loginAs(env.ctx.app, 'ciso@spectra.local')).token;
    vendorToken = (await loginAs(env.ctx.app, 'vendor@acme-cloud.local')).token;
    redToken = (await loginAs(env.ctx.app, 'red@spectra.local')).token;
    purpleToken = (await loginAs(env.ctx.app, 'purple@spectra.local')).token;
    restrictedToken = (await loginAs(env.ctx.app, 'restricted@spectra.local')).token;

    await ingestScf2026Workbook(env.ctx.app, cisoToken);
  });

  afterAll(() => {
    env?.cleanup();
  });

  it('Combination 1: SCRMS MSR Lock -> Scoped ERL/AO Auto-Generation -> Policy Studio SDP Interpolation (.md & .docx)', async () => {
    const soc2Fdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /TSC|SOC 2/i, /AICPA/i);
    const isoFdi = await resolveFocalDocumentFdi(env.ctx.app, cisoToken, /27001.*2022/i, /27001/i);

    // 1. Configure SCRMS profile & lock MSR
    const profileRes = await request(env.ctx.app)
      .put('/api/scrms/profile')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        industry: 'Technology & Autonomous AI',
        geographies: ['US', 'EU'],
        blsSizeTier: 'large',
        riskAppetite: 'Moderate',
        targetMaturity: 3,
        focalDocumentIds: [soc2Fdi, isoFdi],
        coreBundles: ['SCF CORE Fundamentals'],
      });
    expect([200, 201]).toContain(profileRes.status);

    const lockRes = await request(env.ctx.app)
      .post('/api/scrms/msr/lock')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ snapshotName: 'Tier3 Pairwise MSR Snapshot' });
    expect([200, 201]).toContain(lockRes.status);

    // 2. Verify ERLs & AOs are auto-scoped from the locked MSR
    const erlRes = await request(env.ctx.app)
      .get('/api/erl')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(erlRes.status).toBe(200);
    const erlItems = (erlRes.body.items ?? []) as Array<Record<string, unknown>>;
    const erlTotal = typeof erlRes.body.total === 'number' ? erlRes.body.total : erlItems.length;
    expect(erlItems.length).toBeGreaterThan(0);
    expect(erlTotal).toBeGreaterThan(0);
    expect(erlTotal, 'Auto-generated ERLs must be scoped to locked MSR (< 422 catalog total)').toBeLessThan(
      EXPECTED_COUNTS.erls,
    );

    const aoRes = await request(env.ctx.app)
      .get('/api/audits/aos?limit=25')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(aoRes.status).toBe(200);
    const aoItems = (aoRes.body.items ?? []) as Array<Record<string, unknown>>;
    const aoTotal = typeof aoRes.body.total === 'number' ? aoRes.body.total : aoItems.length;
    expect(aoItems.length).toBeGreaterThan(0);
    expect(aoTotal).toBeGreaterThan(0);
    expect(aoTotal, 'Auto-generated AOs must be scoped to locked MSR (< 6,446 catalog total)').toBeLessThan(
      EXPECTED_COUNTS.assessmentObjectives,
    );

    // 3. Create SDP variable and verify Policy Studio interpolates it in both .md and .docx exports
    const sdpRes = await request(env.ctx.app)
      .post('/api/assessments/sdps')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        key: 'session_timeout_minutes',
        value: '15 minutes',
        scfId: 'IAC-01',
      });
    expect([200, 201]).toContain(sdpRes.status);

    const bundlesRes = await request(env.ctx.app)
      .get('/api/policies/bundles')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(bundlesRes.status).toBe(200);
    const bundles = (bundlesRes.body.items ?? bundlesRes.body.bundles ?? []) as Array<{ id: string }>;
    expect(bundles.length).toBeGreaterThan(0);

    const adoptRes = await request(env.ctx.app)
      .post('/api/policies/bulk-adopt')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ bundleId: bundles[0].id });
    expect([200, 201]).toContain(adoptRes.status);
    const adopted = (adoptRes.body.items ?? adoptRes.body.policies ?? []) as Array<{ id: string }>;
    const policyId = adopted[0].id;

    const overrideRes = await request(env.ctx.app)
      .post(`/api/policies/${policyId}/override`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        contentMarkdown: '# Session Standard\nIdle sessions terminate after {{sdp.session_timeout_minutes}}.',
        rationale: 'Pairwise SDP interpolation check.',
      });
    expect([200, 201]).toContain(overrideRes.status);

    const mdExport = await request(env.ctx.app)
      .get(`/api/policies/${policyId}/export?format=md`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(mdExport.status).toBe(200);
    expect(mdExport.text).toContain('15 minutes');
    expect(mdExport.text).not.toContain('{{sdp.session_timeout_minutes}}');

    const docxExport = await request(env.ctx.app)
      .get(`/api/policies/${policyId}/export?format=docx`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .buffer(true)
      .parse(binaryParser);
    expect(docxExport.status).toBe(200);
    const docxXml = await assertValidDocxArchive(docxExport.body as Buffer, 'Interpolated Policy DOCX');
    expect(docxXml).toContain('15 minutes');
  });

  it('Combination 2: Reciprocal AO Satisfaction -> Multi-Framework STRM Readiness Rollup', async () => {
    const beforeReport = await request(env.ctx.app)
      .get('/api/reports/executive')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(beforeReport.status).toBe(200);

    // Fetch a scoped AO that participates in multi-framework mappings
    const aoList = await request(env.ctx.app)
      .get('/api/audits/aos?scfId=GOV-01&limit=10')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(aoList.status).toBe(200);
    const items = (aoList.body.items ?? []) as Array<{ aoId?: string; ao_id?: string; id?: string }>;
    expect(items.length).toBeGreaterThan(0);
    const aoId = (items[0].aoId ?? items[0].ao_id ?? items[0].id) as string;

    const assessRes = await request(env.ctx.app)
      .post(`/api/audits/aos/${encodeURIComponent(aoId)}/assess`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        status: 'satisfied',
        method: 'examine',
        notes: 'Satisfied once to propagate across Reciprocal AOs and STRM frameworks.',
        evidenceContent: { artifact: 'governance-charter-2026', approvedBy: 'Board' },
      });
    expect([200, 201]).toContain(assessRes.status);

    const afterReport = await request(env.ctx.app)
      .get('/api/reports/executive')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(afterReport.status).toBe(200);

    const extractReadinessMetrics = (body: Record<string, unknown>) => {
      const readinessObj = body.readiness as Record<string, unknown> | undefined;
      const summaryObj = body.summary as Record<string, unknown> | undefined;
      const frameworks = (
        Array.isArray(body.frameworks)
          ? body.frameworks
          : Array.isArray(readinessObj?.frameworks)
            ? readinessObj.frameworks
            : []
      ) as Array<Record<string, unknown>>;

      const readinessSum = frameworks.reduce((acc, fw) => {
        const pct = Number(fw.readinessPercent ?? fw.readinessPct ?? fw.readiness ?? fw.score ?? 0);
        return acc + (Number.isFinite(pct) ? pct : 0);
      }, 0);

      const satisfiedAos = Number(
        body.satisfiedAos ?? summaryObj?.satisfiedAos ?? readinessObj?.satisfiedAos ?? 0,
      );

      return { frameworks, readinessSum, satisfiedAos };
    };

    const beforeMetrics = extractReadinessMetrics(beforeReport.body as Record<string, unknown>);
    const afterMetrics = extractReadinessMetrics(afterReport.body as Record<string, unknown>);
    expect(afterMetrics.frameworks.length, 'Executive report must list STRM-mapped frameworks').toBeGreaterThan(0);
    expect(
      JSON.stringify(afterReport.body),
      'Executive report must change after satisfying a Reciprocal/STRM-mapped AO',
    ).not.toBe(JSON.stringify(beforeReport.body));
    expect(
      afterMetrics.readinessSum > beforeMetrics.readinessSum ||
        afterMetrics.satisfiedAos > beforeMetrics.satisfiedAos ||
        (Array.isArray(assessRes.body.reciprocalAosUpdated) && assessRes.body.reciprocalAosUpdated.length > 0) ||
        (Array.isArray(assessRes.body.updatedFrameworks) && assessRes.body.updatedFrameworks.length > 0),
      'Satisfying an AO must increase downstream STRM framework readiness or satisfied AO count',
    ).toBe(true);
  });

  it('Combination 3: SPECTRARed Gap -> AO at_risk Degradation + Candidate Claim (Preserving Human Attestation)', async () => {
    // 1. Human-attest AO AAT-01.1 as satisfied first
    const humanAttest = await request(env.ctx.app)
      .post('/api/audits/aos/AAT-01.1/assess')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        status: 'satisfied',
        method: 'test',
        notes: 'Prior quarterly human attestation.',
        evidenceContent: { attestedBy: 'ciso@spectra.local', quarter: '2026-Q3' },
      });
    expect([200, 201]).toContain(humanAttest.status);

    // 2. Bind SPECTRARed scenario scn_uav_conflict -> AAT-01 / AAT-01.1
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

    // 3. Trigger Red detection gap event
    const gapRes = await request(env.ctx.app)
      .post('/api/spectra/bindings/events')
      .set('Authorization', `Bearer ${redToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        sourceModule: 'red',
        sourceEntityId: 'scn_uav_conflict',
        outcome: 'gap_detected',
        summary: 'Adversarial geofence override was not detected by baseline rule.',
      });
    expect([200, 201]).toContain(gapRes.status);
    expect(
      Boolean(
        gapRes.body.candidateClaim ??
          gapRes.body.candidateClaimId ??
          gapRes.body.remediation ??
          gapRes.body.remediationId ??
          (Array.isArray(gapRes.body.candidateClaims) && gapRes.body.candidateClaims.length > 0),
      ),
      'Red detection gap must surface a governed candidate claim or remediation record',
    ).toBe(true);

    // 4. Verify specific AO AAT-01.1 is flagged at_risk/degraded AND prior human-attested rating is NOT silently overwritten
    const aoCheck = await request(env.ctx.app)
      .get('/api/audits/aos?scfId=AAT-01&limit=10')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(aoCheck.status).toBe(200);
    const aoItems = (aoCheck.body.items ?? []) as Array<Record<string, unknown>>;
    const targetAo = aoItems.find(
      (item) => (item.aoId ?? item.ao_id ?? item.scfAoId ?? item.id) === 'AAT-01.1',
    );
    expect(targetAo, 'Target AO AAT-01.1 must be present in /api/audits/aos?scfId=AAT-01').toBeTruthy();
    const opStatus = String(
      targetAo!.operationalStatus ?? targetAo!.assuranceStatus ?? targetAo!.status ?? '',
    );
    const humanStatus = String(
      targetAo!.humanAttestedStatus ?? targetAo!.attestedStatus ?? targetAo!.assessmentStatus ?? '',
    );
    expect(opStatus, 'AAT-01.1 operational/assurance status must degrade to at_risk/degraded').toMatch(
      /at_risk|degraded/i,
    );
    expect(humanStatus, 'AAT-01.1 human-attested rating must remain satisfied (no silent overwrite)').toMatch(
      /^satisfied$/i,
    );
  });

  it('Combination 4: TPRM Vendor Portal Completion (SCF CORE Fundamentals) -> OSA Cross-Framework Rollup', async () => {
    const createVendor = await request(env.ctx.app)
      .post('/api/tprm/vendors')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        name: 'Acme Cloud Services Pairwise',
        criticalityTier: 'Tier 1 Critical',
        dataClassification: 'Restricted',
        workspaceId: 'ws_vendor_acme',
      });
    expect([200, 201]).toContain(createVendor.status);
    const vendorId = (createVendor.body.id ?? createVendor.body.vendor?.id) as string;

    const assign = await request(env.ctx.app)
      .post('/api/tprm/assessments')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ vendorId, template: 'SCF CORE Fundamentals' });
    expect([200, 201]).toContain(assign.status);
    const assessmentId = (assign.body.id ?? assign.body.assessment?.id) as string;
    const count = assign.body.controlCount ?? assign.body.controls?.length;
    expect(count, 'TPRM SCF CORE Fundamentals assignment must return 104 controls').toBe(
      EXPECTED_COUNTS.coreFundamentals,
    );

    // Vendor responds in /vendor-portal
    const vendorSubmit = await request(env.ctx.app)
      .post(`/api/vendor-portal/assessments/${encodeURIComponent(assessmentId)}/responses`)
      .set('Authorization', `Bearer ${vendorToken}`)
      .set('X-Workspace-Id', 'ws_vendor_acme')
      .send({
        responses: [
          { scfId: 'GOV-01', status: 'implemented', narrative: 'Board-approved security policy.' },
          { scfId: 'IAC-01', status: 'not_implemented', narrative: 'MFA rollout pending for legacy portal.' },
        ],
        submitAttestation: true,
      });
    expect([200, 201]).toContain(vendorSubmit.status);

    // OSA rollup reflects updated vendor posture & cross-framework TPRM mapping (SOC 2 / ISO 27001 / CMMC)
    const rollup = await request(env.ctx.app)
      .get('/api/tprm/rollup')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(rollup.status).toBe(200);
    const rollupSerialized = JSON.stringify(rollup.body);
    expect(rollupSerialized, 'TPRM rollup must include cross-framework mappings (SOC 2 / ISO 27001 / CMMC)').toMatch(
      /SOC\s*2|ISO\s*27001|CMMC/i,
    );
    expect(
      rollupSerialized.includes('Acme Cloud Services Pairwise') ||
        rollupSerialized.includes(vendorId) ||
        (typeof rollup.body.assessedVendors === 'number' && rollup.body.assessedVendors > 0) ||
        (Array.isArray(rollup.body.vendors) && rollup.body.vendors.length > 0),
      'TPRM rollup must reflect the submitted vendor assessment',
    ).toBe(true);
  });

  it('Combination 5: CMMC Triage Buddy -> 1-Click Scope -> AuditGremlin SPRS -> OSCAL 1.1.2 SSP Export/Import Round-Trip', async () => {
    const triage = await request(env.ctx.app)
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
        provisionWorkspaceScope: true,
      });
    expect(triage.status).toBe(200);
    expect(String(triage.body.recommendedLevel ?? triage.body.cmmcLevel)).toMatch(/L2/i);
    expect(
      triage.body.workspaceScopeProvisioned === true ||
        (typeof triage.body.provisionedControls === 'number' && triage.body.provisionedControls > 0) ||
        (Array.isArray(triage.body.provisionedControlIds) && triage.body.provisionedControlIds.length > 0),
      'CMMC Triage Buddy with provisionWorkspaceScope=true must confirm workspace scope provisioning',
    ).toBe(true);

    const sprs = await request(env.ctx.app)
      .post('/api/labs/audit-gremlin/sprs')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ mode: 'workspace_current' });
    expect(sprs.status).toBe(200);
    expect(sprs.body.sprsScore).toBeGreaterThanOrEqual(-203);
    expect(sprs.body.sprsScore).toBeLessThanOrEqual(110);

    // Export OSCAL 1.1.2 SSP and re-import it cleanly
    const sspExport = await request(env.ctx.app)
      .get('/api/labs/oscal/export?type=system-security-plan')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(sspExport.status).toBe(200);
    const sspRoot = assertValidOscalRoot(sspExport.body, 'system-security-plan');
    expect(
      Boolean(sspRoot['control-implementation'] ?? sspRoot['system-implementation']),
      'Exported OSCAL SSP must include provisioned control/system implementation data',
    ).toBe(true);

    const sspImport = await request(env.ctx.app)
      .post('/api/labs/oscal/import')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ document: sspExport.body });
    expect([200, 201]).toContain(sspImport.status);
    expect(
      Boolean(sspImport.body.valid ?? sspImport.body.imported ?? sspImport.body.id),
      'OSCAL SSP import must explicitly confirm valid/imported status',
    ).toBe(true);
  });

  it('Combination 6: Cloud Integration Finding -> Keyless CISOBot RBAC-Cited Query (Zero GEMINI_API_KEY)', async () => {
    enforceZeroApiKeyEnv();

    const uniqueMarker = 'E2E-CLOUD-MARKER-S3-KMS-991';
    const ingestRes = await request(env.ctx.app)
      .post('/api/integrations/aws-security-hub/ingest')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        findings: [
          {
            Id: uniqueMarker,
            Title: `Unencrypted S3 bucket detected (${uniqueMarker})`,
            Severity: { Label: 'CRITICAL' },
            Resources: [{ Id: 'arn:aws:s3:::spectra-cui-bucket' }],
          },
        ],
      });
    expect([200, 201]).toContain(ingestRes.status);

    // Authorized CISO retrieves grounded citations from keyless Tier 3 engine
    const retrieveCiso = await request(env.ctx.app)
      .post('/api/ai/retrieve')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ query: uniqueMarker });
    expect(retrieveCiso.status).toBe(200);
    const retrieveSerialized = JSON.stringify(retrieveCiso.body);
    expect(
      retrieveSerialized.includes(uniqueMarker) || retrieveSerialized.includes('spectra-cui-bucket'),
      `Keyless /api/ai/retrieve must surface ingested cloud finding (${uniqueMarker})`,
    ).toBe(true);

    const chatCiso = await request(env.ctx.app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ message: `Analyze cloud finding ${uniqueMarker} and cite relevant SCF controls.` });
    expect(chatCiso.status).toBe(200);
    expect(Array.isArray(chatCiso.body.citations)).toBe(true);
    expect(chatCiso.body.citations.length).toBeGreaterThan(0);
    const chatSerialized = JSON.stringify(chatCiso.body);
    expect(
      chatSerialized.includes(uniqueMarker) || chatSerialized.includes('spectra-cui-bucket'),
      `Keyless /api/ai/chat must reference ingested cloud finding (${uniqueMarker})`,
    ).toBe(true);

    // Restricted viewer must NOT receive restricted evidence/finding leakage
    const retrieveRestricted = await request(env.ctx.app)
      .post('/api/ai/retrieve')
      .set('Authorization', `Bearer ${restrictedToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ query: 'MFA break-glass exceptions restricted_iam' });
    expect([200, 403]).toContain(retrieveRestricted.status);
    if (retrieveRestricted.status === 200) {
      expect(JSON.stringify(retrieveRestricted.body)).not.toContain('restricted_iam');
    }
  });
});
