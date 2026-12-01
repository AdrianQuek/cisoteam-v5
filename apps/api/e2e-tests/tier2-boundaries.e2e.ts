import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import {
  WORKBOOK_PATH,
  createE2EContext,
  ingestScf2026Workbook,
  loginAs,
  type E2EContext,
} from './helpers.js';

describe('Tier 2 — Boundary, Negative & Security Corner Cases', () => {
  let env: E2EContext;
  let cisoToken: string;
  let practitionerToken: string;
  let vendorToken: string;
  let assessorToken: string;
  let qcToken: string;

  beforeAll(async () => {
    env = await createE2EContext('tier2');
    cisoToken = (await loginAs(env.ctx.app, 'ciso@spectra.local')).token;
    practitionerToken = (await loginAs(env.ctx.app, 'practitioner@spectra.local')).token;
    vendorToken = (await loginAs(env.ctx.app, 'vendor@acme-cloud.local')).token;
    assessorToken = (await loginAs(env.ctx.app, 'assessor@cyber3pao.local')).token;
    qcToken = (await loginAs(env.ctx.app, 'qc@cyber3pao.local')).token;

    await ingestScf2026Workbook(env.ctx.app, cisoToken);
  });

  afterAll(() => {
    env?.cleanup();
  });

  it('[M1] Rejects SCF 2026.3 workbook import when SHA-256 checksum mismatches', async () => {
    const res = await request(env.ctx.app)
      .post('/api/grc/scf/import-workbook')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        workbookPath: WORKBOOK_PATH,
        expectedSha256: '0000000000000000000000000000000000000000000000000000000000000000',
      });

    expect(res.status).toBe(400);
    expect(String(res.body.error)).toMatch(/sha-256|mismatch|checksum/i);
  });

  it('[M1] Rejects path traversal (../../etc/passwd and /etc/passwd) on workbookPath with HTTP 400', async () => {
    const absTraversal = await request(env.ctx.app)
      .post('/api/grc/scf/import-workbook')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workbookPath: '/etc/passwd' });
    expect(absTraversal.status).toBe(400);
    expect(String(absTraversal.body.error)).toMatch(/workbookPath/i);

    const relTraversal = await request(env.ctx.app)
      .post('/api/grc/scf/import-workbook')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workbookPath: '../../../etc/passwd' });
    expect(relTraversal.status).toBe(400);
    expect(String(relTraversal.body.error)).toMatch(/workbookPath/i);
  });

  it('[M1] Rejects cross-tenant X-Workspace-Id switching with HTTP 403', async () => {
    const vendorToOsa = await request(env.ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${vendorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(vendorToOsa.status).toBe(403);

    const practToVendor = await request(env.ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_vendor_acme');
    expect(practToVendor.status).toBe(403);

    const practTo3pao = await request(env.ctx.app)
      .get('/api/workspaces/ws_3pao_cyber')
      .set('Authorization', `Bearer ${practitionerToken}`);
    expect(practTo3pao.status).toBe(403);
  });

  it('[M1] Enforces vendor_user isolation (HTTP 403) across internal OSA SCF catalog and lineage endpoints', async () => {
    const blockedGetRoutes = [
      '/api/grc/scf/catalog/summary',
      '/api/grc/scf/catalog/controls',
      '/api/grc/scf/catalog/controls/GOV-01',
      '/api/grc/scf/catalog/strm-query?fdis=AICPA-TSC&mode=union',
      '/api/grc/scf/domains',
      '/api/grc/scf/focal-documents',
      '/api/grc/scf/risk-catalog',
      '/api/grc/scf/threat-catalog',
      '/api/grc/scf/privacy-principles',
      '/api/grc/scf/strm-errata',
    ];

    for (const route of blockedGetRoutes) {
      const res = await request(env.ctx.app)
        .get(route)
        .set('Authorization', `Bearer ${vendorToken}`);
      expect(res.status, `vendor_user should be blocked on ${route}`).toBe(403);
    }

    const lineagePreview = await request(env.ctx.app)
      .post('/api/grc/scf/lineage/preview')
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({ workspaceId: 'ws_vendor_acme', legacyControlIds: ['END-03'] });
    expect(lineagePreview.status).toBe(403);

    const importAttempt = await request(env.ctx.app)
      .post('/api/grc/scf/import-workbook')
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({});
    expect(importAttempt.status).toBe(403);
  });

  it('[M1] Handles FTS5 special characters, quotes, operators, and NUL bytes safely without HTTP 500', async () => {
    const rawAdversarialQueries = [
      encodeURIComponent('"unterminated quote'),
      encodeURIComponent('AND OR NOT * ^ : ( )'),
      'foo%00bar',
      '%00',
      encodeURIComponent('*** --- +++ NEAR/5'),
      encodeURIComponent('GOV-01" OR "1"="1'),
      encodeURIComponent('\t\r\n   '),
    ];

    for (const q of rawAdversarialQueries) {
      const res = await request(env.ctx.app)
        .get(`/api/grc/scf/catalog/controls?q=${q}`)
        .set('Authorization', `Bearer ${cisoToken}`);
      expect(res.status, `FTS5 query "${q}" caused unexpected status ${res.status}`).toBe(200);
      expect(Array.isArray(res.body.items)).toBe(true);
    }
  });

  it('[M1] Blocks cross-tenant lineage preview/apply and lineage rollback IDOR with HTTP 403', async () => {
    // Practitioner is not a member of ws_vendor_acme
    const foreignPreview = await request(env.ctx.app)
      .post('/api/grc/scf/lineage/preview')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .send({ workspaceId: 'ws_vendor_acme', legacyControlIds: ['END-03'] });
    expect(foreignPreview.status).toBe(403);

    // CISO applies a migration in ws_3pao_cyber; practitioner tries to roll it back by migrationId (IDOR)
    const cisoApply = await request(env.ctx.app)
      .post('/api/grc/scf/lineage/apply')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ workspaceId: 'ws_3pao_cyber', legacyControlIds: ['END-03'] });
    expect(cisoApply.status).toBe(200);
    const migrationId = cisoApply.body.migrationId as string;

    const idorRollback = await request(env.ctx.app)
      .post(`/api/grc/scf/lineage/${migrationId}/rollback`)
      .set('Authorization', `Bearer ${practitionerToken}`);
    expect(idorRollback.status).toBe(403);

    // Clean up via authorized CISO rollback
    const cleanupRollback = await request(env.ctx.app)
      .post(`/api/grc/scf/lineage/${migrationId}/rollback`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber');
    expect(cleanupRollback.status).toBe(200);
  });

  it('[M1] Rejects unauthenticated access to protected endpoints with HTTP 401', async () => {
    const protectedEndpoints = [
      '/api/workspaces',
      '/api/grc/scf/catalog/summary',
      '/api/grc/scf/catalog/controls',
      '/api/grc/controls',
      '/api/evidence',
      '/api/admin/audit-log',
    ];

    for (const endpoint of protectedEndpoints) {
      const res = await request(env.ctx.app).get(endpoint);
      expect(res.status, `Unauthenticated GET ${endpoint} must return 401`).toBe(401);
    }
  });

  it('[M1] Fails closed with HTTP 403 when an authenticated user has zero workspace memberships', async () => {
    const reg = await request(env.ctx.app)
      .post('/api/auth/register')
      .send({
        email: 'zero-ws-e2e@spectra.local',
        displayName: 'Zero Workspace User',
        password: 'ZeroWsUser2026!',
      });
    expect(reg.status).toBe(201);

    const zeroWsSession = await loginAs(env.ctx.app, 'zero-ws-e2e@spectra.local', 'ZeroWsUser2026!');
    const wsRes = await request(env.ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${zeroWsSession.token}`);
    expect(wsRes.status).toBe(403);
    expect(String(wsRes.body.error)).toMatch(/workspace|membership/i);
  });

  it('Enforces 3PAO Separation of Duties: 3pao_assessor blocked (HTTP 403) from QC sign-off', async () => {
    const onePd = await request(env.ctx.app)
      .post('/api/scf-cap/1pd/attest')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        track: 'SCF CORE Fundamentals',
        attestorName: 'Elena Tan',
        statement: 'SoD boundary verification 1PD.',
      });
    expect([200, 201]).toContain(onePd.status);
    const onePdId = (onePd.body.id ?? onePd.body.attestation?.id) as string;

    const createCap = await request(env.ctx.app)
      .post('/api/scf-cap/assessments')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ onePdId, track: 'SCF CORE Fundamentals', threePaoWorkspaceId: 'ws_3pao_cyber' });
    expect([200, 201]).toContain(createCap.status);
    const assessmentId = (createCap.body.id ?? createCap.body.assessment?.id) as string;

    // Assessor performs EIT testing
    const eit = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(assessmentId)}/eit`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ aoId: 'GOV-01.1', method: 'examine', result: 'met', notes: 'Checked charter.' });
    expect([200, 201]).toContain(eit.status);

    // Same 3pao_assessor attempting QC sign-off MUST be blocked with HTTP 403
    const selfQc = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(assessmentId)}/qc-approve`)
      .set('Authorization', `Bearer ${assessorToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ decision: 'approved', notes: 'Attempting self-approval' });
    expect(selfQc.status).toBe(403);

    // Independent 3pao_qc_reviewer succeeds
    const validQc = await request(env.ctx.app)
      .post(`/api/assessor-portal/assessments/${encodeURIComponent(assessmentId)}/qc-approve`)
      .set('Authorization', `Bearer ${qcToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ decision: 'approved', notes: 'Independent QC verified.' });
    expect([200, 201]).toContain(validQc.status);
  });

  it('Rejects missing mandatory justification (HTTP 400) on MCR tailoring override and DSR rejection', async () => {
    const mcrOverrideNoReason = await request(env.ctx.app)
      .post('/api/scrms/msr/decisions')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ scfId: 'GOV-01', decision: 'override', justification: '' });
    expect(mcrOverrideNoReason.status).toBe(400);

    const dsrRejectNoReason = await request(env.ctx.app)
      .post('/api/scrms/msr/decisions')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ scfId: 'AAT-01', decision: 'reject' });
    expect(dsrRejectNoReason.status).toBe(400);
  });

  it('Rejects out-of-bounds SCR-CMM maturity levels (-1, 6, non-numeric) with HTTP 400', async () => {
    const invalidPayloads = [
      { scfId: 'GOV-01', peopleLevel: -1, processLevel: 2, technologyLevel: 2, targetLevel: 3 },
      { scfId: 'GOV-01', peopleLevel: 2, processLevel: 6, technologyLevel: 2, targetLevel: 3 },
      { scfId: 'GOV-01', peopleLevel: 2, processLevel: 2, technologyLevel: 99, targetLevel: 3 },
      { scfId: 'GOV-01', peopleLevel: 'invalid', processLevel: 2, technologyLevel: 2, targetLevel: 3 },
    ];

    for (const payload of invalidPayloads) {
      const res = await request(env.ctx.app)
        .post('/api/assessments/maturity')
        .set('Authorization', `Bearer ${cisoToken}`)
        .set('X-Workspace-Id', 'ws_spectra_osa')
        .send(payload);
      expect(res.status, `Invalid maturity payload should return 400: ${JSON.stringify(payload)}`).toBe(400);
    }
  });

  it('Rejects malformed NIST OSCAL 1.1.2 JSON import with HTTP 400 and schema diagnostics', async () => {
    const badOscal = await request(env.ctx.app)
      .post('/api/labs/oscal/import')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        document: {
          'system-security-plan': {
            metadata: { title: 'Broken SSP missing uuid and oscal-version' },
          },
        },
      });
    expect(badOscal.status).toBe(400);
    expect(badOscal.body.error ?? badOscal.body.diagnostics ?? badOscal.body.issues).toBeTruthy();
  });

  it('Verifies AuditGremlin DoD SPRS boundary math: all 110 unmet = -203 and all 110 met = +110', async () => {
    const allUnmet = await request(env.ctx.app)
      .post('/api/labs/audit-gremlin/sprs')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ mode: 'all_unmet' });
    expect(allUnmet.status).toBe(200);
    expect(allUnmet.body.sprsScore).toBe(-203);

    const allMet = await request(env.ctx.app)
      .post('/api/labs/audit-gremlin/sprs')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({ mode: 'all_met' });
    expect(allMet.status).toBe(200);
    expect(allMet.body.sprsScore).toBe(110);
  });

  it('Enforces SCF-CAP 180-day annual 1PD deficiency expiration -> certification suspension transition', async () => {
    const defRes = await request(env.ctx.app)
      .post('/api/scf-cap/surveillance/deficiencies')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        scfId: 'IAC-01',
        description: 'Annual 1PD uncovered expired MFA exception.',
        openedAt: new Date(Date.now() - 185 * 24 * 60 * 60 * 1000).toISOString(),
      });
    expect([200, 201]).toContain(defRes.status);

    const evalClock = await request(env.ctx.app)
      .post('/api/scf-cap/surveillance/evaluate-clock')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({});
    expect(evalClock.status).toBe(200);
    expect(
      evalClock.body.certificateStatus === 'suspended' ||
        evalClock.body.suspended === true ||
        (evalClock.body.expiredDeficiencies ?? 0) > 0,
    ).toBe(true);
  });

  it('Detects SHA-256 tamper verification failure on bitemporal evidence artifacts', async () => {
    const verifyRes = await request(env.ctx.app)
      .post('/api/audits/aos/verify-evidence')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa')
      .send({
        content: { controlId: 'IAC-01', mfaEnforced: true },
        expectedSha256: 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      });
    expect([200, 400, 409, 422]).toContain(verifyRes.status);
    if (verifyRes.status === 200) {
      expect(verifyRes.body.valid).toBe(false);
      expect(verifyRes.body.tampered).not.toBe(false);
      expect(
        verifyRes.body.tampered === true ||
          verifyRes.body.mismatch === true ||
          /sha-256|tamper|hash|mismatch/i.test(JSON.stringify(verifyRes.body)),
      ).toBe(true);
    } else {
      expect(String(verifyRes.body.error)).toMatch(/sha-256|tamper|hash|mismatch/i);
    }
  });
});
