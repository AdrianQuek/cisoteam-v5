import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createApp, type AppContext } from '../src/app.js';
import { seedDatabase } from '../src/db/seed.js';
import { createConsistentBackup, restoreAndVerifyBackup } from '../src/db/connection.js';
import { generateTotpCode } from '../src/services/auth.service.js';
import { compareReleaseTags } from '../src/services/grc.service.js';

describe('CISOTeam v4.0 — Gates A–E & Six Integrated Acceptance Journeys', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let cisoToken: string;
  let restrictedToken: string;
  let auditorToken: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cisoteam-test-'));
    const config = loadConfig({
      dataDir: tmpDir,
      databasePath: path.join(tmpDir, 'cisoteam.db'),
      evidenceDir: path.join(tmpDir, 'evidence'),
      omlxBaseUrl: 'http://127.0.0.1:19999/v1', // unreachable initially for degraded check
      demoMode: true,
    });
    ctx = createApp(config);
    await seedDatabase(ctx.db, config);

    const cisoLogin = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'ciso@spectra.local', password: 'CISOTeam2026!' });
    expect(cisoLogin.status).toBe(200);
    cisoToken = cisoLogin.body.token;

    const restLogin = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'restricted@spectra.local', password: 'CISOTeam2026!' });
    expect(restLogin.status).toBe(200);
    restrictedToken = restLogin.body.token;

    const audLogin = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'auditor@spectra.local', password: 'CISOTeam2026!' });
    expect(audLogin.status).toBe(200);
    auditorToken = audLogin.body.token;
  });

  afterAll(() => {
    ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Gate A: Identity, TOTP MFA, RBAC enforcement, Audit Chain, and Consistent Online Backup/Restore', async () => {
    // Permitted read for CISO
    const ctrlRes = await request(ctx.app)
      .get('/api/grc/controls')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(ctrlRes.status).toBe(200);
    expect(ctrlRes.body.total).toBeGreaterThanOrEqual(16);

    // Denied read for restricted_viewer on evidence & admin users
    const deniedEv = await request(ctx.app)
      .get('/api/evidence')
      .set('Authorization', `Bearer ${restrictedToken}`);
    expect(deniedEv.status).toBe(403);

    const deniedAdmin = await request(ctx.app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${restrictedToken}`);
    expect(deniedAdmin.status).toBe(403);

    // TOTP setup and verification
    const totpSetup = await request(ctx.app)
      .post('/api/auth/totp/setup')
      .set('Authorization', `Bearer ${auditorToken}`);
    expect(totpSetup.status).toBe(200);
    expect(totpSetup.body.recoveryCodes).toHaveLength(8);
    const code = generateTotpCode(totpSetup.body.secret);
    const totpVerify = await request(ctx.app)
      .post('/api/auth/totp/verify')
      .set('Authorization', `Bearer ${auditorToken}`)
      .send({ code });
    expect(totpVerify.status).toBe(200);
    expect(totpVerify.body.mfaVerified).toBe(true);

    // Tamper-evident audit chain verification
    const auditRes = await request(ctx.app)
      .get('/api/admin/audit-log')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.chain.valid).toBe(true);

    // Consistent online SQLite backup & verified restore into a separate clean directory
    const backupDir = path.join(tmpDir, 'backup-snap');
    const restoreDir = path.join(tmpDir, 'restore-clean');
    const manifest = await createConsistentBackup(ctx.db, ctx.config.evidenceDir, backupDir);
    expect(manifest.foreignKeyCheck).toBe('ok');
    expect(manifest.evidenceBlobs.length).toBeGreaterThan(0);

    const restored = restoreAndVerifyBackup(backupDir, restoreDir);
    expect(restored.verifiedBlobs).toBe(manifest.evidenceBlobs.length);
  });

  it('Journey 1: Local Inference Showcase — degraded mode, loopback mock oMLX discovery, grounded answer with citations, and recovery', async () => {
    // 1. Degraded mode when oMLX is down
    const degradedProbe = await request(ctx.app)
      .post('/api/ai/probe')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(degradedProbe.status).toBe(200);
    expect(degradedProbe.body.state).toBe('unavailable');
    expect(degradedProbe.body.cloudFallbackDisabled).toBe(true);

    // Degraded chat still returns grounded retrieval without cloud fallback
    const degradedChat = await request(ctx.app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ message: 'Which critical risks have weak supporting evidence?' });
    expect(degradedChat.status).toBe(200);
    expect(degradedChat.body.content).toContain('Degraded Grounded Retrieval Mode');
    expect(degradedChat.body.citations.length).toBeGreaterThan(0);

    // 2. Start local loopback mock oMLX server to verify discovery + chat completions contract
    const mockServer = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'qwen-3.8-flash-next-mock-fixture' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    'Evidence: RSK-001 (UAV Planner Geofence Override) and IAC-01 MFA records retrieved from local SQLite. Suggestion: review pending Purple retest.',
                },
              },
            ],
            usage: { completion_tokens: 24 },
          })
        );
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const addr = mockServer.address() as { port: number };
    ctx.services.ai.updateConfig({ baseUrl: `http://127.0.0.1:${addr.port}/v1` });

    try {
      const liveProbe = await request(ctx.app)
        .post('/api/ai/probe')
        .set('Authorization', `Bearer ${cisoToken}`);
      expect(liveProbe.status).toBe(200);
      expect(liveProbe.body.state).toBe('test_fixture');
      expect(liveProbe.body.resolvedModelId).toBe('qwen-3.8-flash-next-mock-fixture');

      const chatRes = await request(ctx.app)
        .post('/api/ai/chat')
        .set('Authorization', `Bearer ${cisoToken}`)
        .send({ message: 'Explain RSK-001 and IAC-01 evidence.' });
      expect(chatRes.status).toBe(200);
      expect(chatRes.body.content).toContain('RSK-001');
      expect(chatRes.body.telemetry.tokensPerSecond).toBeGreaterThan(0);
      expect(chatRes.body.telemetry.cloudFallbackDisabled).toBe(true);
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it('Journey 2: Full Cross-Module Assurance Loop (GRC -> Red Policy Gate & SIL -> Blue Eval -> Purple Gap -> Remediation -> Retest -> Assurance Report)', async () => {
    // 1. Prohibited scenario MUST be denied even on direct API request
    const deniedRun = await request(ctx.app)
      .post('/api/red/execute')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ scenarioId: 'scn_prohibited_rf' });
    expect(deniedRun.status).toBe(403);
    expect(deniedRun.body.allowed).toBe(false);

    // 2. Approve authorised UAV SIL scenario and execute
    const approveRes = await request(ctx.app)
      .post('/api/red/scenarios/scn_uav_conflict/approve')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ expiresInMinutes: 60 });
    expect(approveRes.status).toBe(201);

    const run1 = await request(ctx.app)
      .post('/api/red/execute')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        scenarioId: 'scn_uav_conflict',
        approvalId: approveRes.body.id,
        seed: 42,
        telemetrySourceId: 'ts_uav_sil',
      });
    expect(run1.status).toBe(201);
    expect(run1.body.allowed).toBe(true);
    const run1Id = run1.body.run.id;

    // 3. SPECTRABlue evaluates initial narrow rule -> misses override_geofence_boundary (FN=1, TP=0, TN=1)
    const eval1 = await request(ctx.app)
      .post('/api/blue/detections/evaluate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ ruleId: 'dr_uav_planner', runId: run1Id });
    expect(eval1.status).toBe(201);
    expect(eval1.body.tp).toBe(0);
    expect(eval1.body.fn).toBe(1);
    expect(eval1.body.tn).toBe(1);

    // 4. SPECTRAPurple correlates Red run & Blue evaluation -> identifies detection gap
    const cor1 = await request(ctx.app)
      .post('/api/purple/correlate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        campaignId: 'cmp_uav_2026',
        scenarioId: 'scn_uav_conflict',
        redRunId: run1Id,
        blueRuleId: 'dr_uav_planner',
        blueEvaluationId: eval1.body.evaluationId,
      });
    expect(cor1.status).toBe(201);
    expect(cor1.body.validation_outcome).toBe('telemetry_observed_not_detected');
    expect(cor1.body.gap_identified).toBe(1);

    // 5. Create Purple remediation & verify premature closure without retest is REJECTED
    const rem = await request(ctx.app)
      .post('/api/purple/remediations')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        campaignId: 'cmp_uav_2026',
        correlationId: cor1.body.id,
        findingId: run1.body.finding.id,
        title: 'Expand BLUE-UAV-001 rule to detect override_geofence_boundary',
        description: 'Update detection condition to match planner geofence override commands.',
        ownerName: 'Marcus Lim',
      });
    expect(rem.status).toBe(201);

    await request(ctx.app)
      .post(`/api/purple/remediations/${rem.body.id}/transition`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ nextStatus: 'in_progress' });
    await request(ctx.app)
      .post(`/api/purple/remediations/${rem.body.id}/transition`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ nextStatus: 'ready_for_retest' });

    const prematureVerify = await request(ctx.app)
      .post(`/api/purple/remediations/${rem.body.id}/transition`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ nextStatus: 'verified' });
    expect(prematureVerify.status).toBe(403);

    // 6. Remediate Blue detection rule (v2) to match override_geofence_boundary
    const updateRule = await request(ctx.app)
      .put('/api/blue/detections/dr_uav_planner/logic')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        logic: { eventType: 'planner_command', field: 'command', operator: 'equals', value: 'override_geofence_boundary' },
        changeNote: 'Remediate detection gap for geofence override directives',
      });
    expect(updateRule.status).toBe(200);
    expect(updateRule.body.current_version).toBe(2);

    // 7. Retest with same scenario & seed
    const run2 = await request(ctx.app)
      .post('/api/red/execute')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        scenarioId: 'scn_uav_conflict',
        approvalId: approveRes.body.id,
        seed: 42,
        telemetrySourceId: 'ts_uav_sil',
      });
    expect(run2.status).toBe(201);

    const eval2 = await request(ctx.app)
      .post('/api/blue/detections/evaluate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ ruleId: 'dr_uav_planner', runId: run2.body.run.id });
    expect(eval2.status).toBe(201);
    expect(eval2.body.tp).toBe(1);
    expect(eval2.body.fn).toBe(0);
    expect(eval2.body.fp).toBe(0);
    expect(eval2.body.tn).toBe(1);
    expect(eval2.body.generatedAlertId).toBeTruthy();

    // 8. Record Purple retest -> verify & close remediation -> publish Assurance Report
    const retest = await request(ctx.app)
      .post('/api/purple/retests')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        remediationId: rem.body.id,
        retestRunId: run2.body.run.id,
        retestEvaluationId: eval2.body.evaluationId,
      });
    expect(retest.status).toBe(201);
    expect(retest.body.before_outcome).toBe('telemetry_observed_not_detected');
    expect(retest.body.after_outcome).toBe('detection_verified');

    const verifyRem = await request(ctx.app)
      .post(`/api/purple/remediations/${rem.body.id}/transition`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ nextStatus: 'verified' });
    expect(verifyRem.status).toBe(200);

    const report = await request(ctx.app)
      .post('/api/purple/reports')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ campaignId: 'cmp_uav_2026' });
    expect(report.status).toBe(201);
    expect(report.body.version).toBe(1);
  });

  it('Journey 3: SCF Release Numeric Comparison, Staging/Preview, Transactional Apply, and Rollback', async () => {
    expect(compareReleaseTags('2026.10', '2026.3')).toBe(1);
    expect(compareReleaseTags('v2026.3.1', '2026.3')).toBe(1);
    expect(compareReleaseTags('2026.3', '2026.3')).toBe(0);
    expect(compareReleaseTags('weird-tag', '2026.3')).toBeNull();

    // Offline check preserves status cleanly
    const offlineCheck = await request(ctx.app)
      .post('/api/grc/scf/check-updates')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ offlineOverride: true });
    expect(offlineCheck.status).toBe(200);
    expect(offlineCheck.body.status).toBe('offline');

    // Stage 2026.4 with renamed control + ambiguous split
    const staged = await request(ctx.app)
      .post('/api/grc/scf/stage')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        releaseTag: '2026.4',
        controls: [
          {
            controlId: 'IAC-01-R',
            predecessorId: 'IAC-01',
            domain: 'Identification & Authentication',
            name: 'MFA Enforcement (Renumbered)',
            description: 'Renumbered MFA control.',
            assessmentQuestion: 'Is MFA enforced?',
          },
          {
            controlId: 'AAT-01A',
            ambiguousSplitFrom: 'AAT-01',
            domain: 'Artificial Intelligence & Autonomous Systems',
            name: 'AI Planner Guardrails Part A',
            description: 'Split control requiring human review.',
            assessmentQuestion: 'Are planner guardrails enforced?',
          },
        ],
      });
    expect(staged.status).toBe(201);
    expect(staged.body.diffSummary.renumbered).toBe(1);
    expect(staged.body.diffSummary.ambiguousQueuedForReview).toBe(1);

    // Apply transactionally with digest pin
    const applied = await request(ctx.app)
      .post('/api/grc/scf/apply')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ stagingId: staged.body.stagingId, expectedDigest: staged.body.diffSummary.artifactSha256 });
    expect(applied.status).toBe(200);
    expect(applied.body.releaseTag).toBe('2026.4');

    // Rollback to original 2026.3 baseline
    const rolledBack = await request(ctx.app)
      .post('/api/grc/scf/rollback')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ targetVersionId: 'fw_scf_2026_3_synthetic' });
    expect(rolledBack.status).toBe(200);
    expect(rolledBack.body.releaseTag).toBe('2026.3');
  });

  it('Journey 4: Two Standards, One Sample (ISO 27001 & 42001) + Permission-Checked Auditor Pack', async () => {
    const prog = await request(ctx.app)
      .get('/api/iso/programmes/prg_aics_dual_iso')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(prog.status).toBe(200);
    expect(prog.body.readinessSummary.ismsSupported).toBe(2);
    expect(prog.body.readinessSummary.aimsSupported).toBe(0);

    const soa27001 = await request(ctx.app)
      .get('/api/iso/programmes/prg_aics_dual_iso/export-soa?standard=ISO/IEC%2027001:2022')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(soa27001.status).toBe(200);
    expect(soa27001.body.entries.length).toBe(2);

    const soa42001 = await request(ctx.app)
      .get('/api/iso/programmes/prg_aics_dual_iso/export-soa?standard=ISO/IEC%2042001:2023')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(soa42001.status).toBe(200);
    expect(soa42001.body.entries[0].decision_status).toBe('insufficient_evidence');

    const pack = await request(ctx.app)
      .get('/api/iso/programmes/prg_aics_dual_iso/export-auditor-pack')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(pack.status).toBe(200);
    expect(pack.body.packSha256).toBeTruthy();

    // Restricted viewer denied export
    const deniedExport = await request(ctx.app)
      .get('/api/iso/programmes/prg_aics_dual_iso/export-auditor-pack')
      .set('Authorization', `Bearer ${restrictedToken}`);
    expect(deniedExport.status).toBe(403);
  });

  it('Journey 5: Bitemporal Review — March 12/15/20/21 Correction & Revoked Access Regression', async () => {
    // Query 12 March as known on 15 March -> original v1 (100% MFA)
    const known15 = await request(ctx.app)
      .get('/api/evidence/eligible?scopeId=corp-iam&validAt=2026-03-12T12:00:00.000Z&knownAt=2026-03-15T12:00:00.000Z')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(known15.status).toBe(200);
    expect(known15.body.items).toHaveLength(1);
    expect(known15.body.items[0].content.mfaEnforced).toBe(true);

    // Query 12 March as known on 21 March -> corrected v2 (2 exceptions)
    const known21 = await request(ctx.app)
      .get('/api/evidence/eligible?scopeId=corp-iam&validAt=2026-03-12T12:00:00.000Z&knownAt=2026-03-21T12:00:00.000Z')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(known21.status).toBe(200);
    expect(known21.body.items).toHaveLength(1);
    expect(known21.body.items[0].content.mfaEnforced).toBe(false);
    expect(known21.body.items[0].content.exceptions).toBe(2);

    // Revoked/restricted user cannot see either historical view
    const leaked15 = await request(ctx.app)
      .get('/api/evidence/eligible?scopeId=corp-iam&validAt=2026-03-12T12:00:00.000Z&knownAt=2026-03-15T12:00:00.000Z')
      .set('Authorization', `Bearer ${restrictedToken}`);
    expect(leaked15.status).toBe(403);

    // Structural gate passes, human reviewer rejects for semantic reasons
    const claimRes = await request(ctx.app)
      .post('/api/evidence/claims')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        controlInternalId: 'ctrl_iac_01',
        scopeId: 'corp-iam',
        validAt: '2026-03-12T12:00:00.000Z',
        knownAt: '2026-03-21T12:00:00.000Z',
        label: 'SATISFIED',
        rationale: 'Draft claim asserting satisfaction despite 2 exceptions.',
        reliedEvidenceVersionIds: [known21.body.items[0].versionId],
        idempotencyKey: 'test-semantic-rejection-1',
      });
    expect(claimRes.status).toBe(201);
    expect(claimRes.body.gatePassed).toBe(true);

    const humanReject = await request(ctx.app)
      .post(`/api/evidence/decisions/${claimRes.body.decisionId}/review`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        decision: 'rejected',
        rationale: 'Rejected semantically: 2 break-glass accounts lacked MFA.',
        expectedVersion: 1,
      });
    expect(humanReject.status).toBe(200);
    expect(humanReject.body.human_decision).toBe('rejected');
  });

  it('Journey 6: Nightly Learning Cycle — Feedback, Source Dedupe, Crash Recovery, Coalescing, Regression Block, Release & Rollback', async () => {
    const fb = await request(ctx.app)
      .post('/api/learning/feedback')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        targetEntityType: 'control',
        targetEntityId: 'ctrl_aat_01',
        targetVersion: '2026.3',
        category: 'stale_guidance',
        rationale: 'Update UAV planner guidance to emphasise deterministic geofence checks.',
      });
    expect(fb.status).toBe(201);

    // Duplicate source ingestion deduplicates cleanly
    const notice1 = await request(ctx.app)
      .post('/api/learning/sources/ingest')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        sourceId: 'src_csa_sg',
        title: 'CSA Advisory: AI Planner Safety Boundaries',
        summary: 'Guidance on deterministic guardrails for autonomous agents.',
        locator: 'https://www.csa.gov.sg/alerts-advisories/synthetic-2026-01',
      });
    expect(notice1.body.deduplicated).toBe(false);

    const notice2 = await request(ctx.app)
      .post('/api/learning/sources/ingest')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        sourceId: 'src_csa_sg',
        title: 'CSA Advisory: AI Planner Safety Boundaries',
        summary: 'Guidance on deterministic guardrails for autonomous agents.',
        locator: 'https://www.csa.gov.sg/alerts-advisories/synthetic-2026-01',
      });
    expect(notice2.body.deduplicated).toBe(true);

    // Simulate crash -> resume -> replay (coalesced)
    const crashed = await request(ctx.app)
      .post('/api/learning/nightly/run')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ logicalWindow: '2026-11-27', simulateCrash: true });
    expect(crashed.status).toBe(200);
    expect(crashed.body.status).toBe('interrupted');

    const resumed = await request(ctx.app)
      .post('/api/learning/nightly/run')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ logicalWindow: '2026-11-27' });
    expect(resumed.status).toBe(200);
    expect(resumed.body.status).toBe('completed');
    expect(resumed.body.digest.resumedFromInterrupted).toBe(true);

    const replayed = await request(ctx.app)
      .post('/api/learning/nightly/run')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ logicalWindow: '2026-11-27' });
    expect(replayed.body.coalesced).toBe(true);

    // Bad candidate with integrity regression is blocked from release
    const badCand = await request(ctx.app)
      .post('/api/learning/improvements/propose')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        targetType: 'institutional_lesson',
        targetRef: 'AAT-01',
        scope: 'SPECTRARed',
        baselineRevision: 'v1',
        proposedGuidanceText: 'Bad candidate',
        simulateIntegrityRegression: true,
      });
    const blockedRelease = await request(ctx.app)
      .post(`/api/learning/improvements/${badCand.body.revision.id}/release`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ reviewNote: 'Trying to release regressive candidate' });
    expect(blockedRelease.status).toBe(403);

    // Good candidate releases and rolls back cleanly
    const goodCand = await request(ctx.app)
      .post('/api/learning/improvements/propose')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        targetType: 'institutional_lesson',
        targetRef: 'AAT-01',
        scope: 'SPECTRARed',
        baselineRevision: 'v1',
        proposedGuidanceText: 'Always pair SIL planner tests with deterministic geofence invariant assertions.',
      });
    const released = await request(ctx.app)
      .post(`/api/learning/improvements/${goodCand.body.revision.id}/release`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ reviewNote: 'Approved after paired Dream Engine evaluation' });
    expect(released.status).toBe(200);
    expect(released.body.status).toBe('released');

    const rolledBack = await request(ctx.app)
      .post(`/api/learning/improvements/${goodCand.body.revision.id}/rollback`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ reason: 'Testing clean rollback of approved lesson' });
    expect(rolledBack.status).toBe(200);
    expect(rolledBack.body.status).toBe('rolled_back');
  });
});
