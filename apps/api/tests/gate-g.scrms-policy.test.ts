import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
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

describe('Gate G · SCRMS (MCR + DSR = MSR), PPTDF, SCR-CMM Maturity, SDPs & Policy Studio', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let cisoToken: string;
  let practitionerToken: string;
  let vendorToken: string;

  let selectedFdis: string[] = [];
  let mcrCount = 0;
  let dsrItems: Array<{ scfId: string; totalScore: number }> = [];
  let riskAcceptanceIds: string[] = [];
  let adoptedPolicyId = '';
  let exportedDocxBuffer: Buffer;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cisoteam-v5-gate-g-'));
    const config = loadConfig({
      dataDir: tmpDir,
      databasePath: path.join(tmpDir, 'cisoteam-v5-gate-g.db'),
      evidenceDir: path.join(tmpDir, 'evidence'),
      omlxBaseUrl: 'http://127.0.0.1:19999/v1',
      demoMode: true,
    });
    ctx = createApp(config);
    await seedDatabase(ctx.db, config);
    await ctx.services.scfImporter.importFromFile(WORKBOOK_PATH);

    cisoToken = await loginAs(ctx.app, 'ciso@spectra.local');
    practitionerToken = await loginAs(ctx.app, 'practitioner@spectra.local');
    vendorToken = await loginAs(ctx.app, 'vendor@acme-cloud.local');

    // Resolve authoritative FDIs for SOC 2, ISO 27001, HIPAA, and EU AI Act from ingested scf_focal_documents
    const fds = ctx.db
      .prepare('SELECT fdi, fdn, scf_column_header FROM scf_focal_documents')
      .all() as Array<{ fdi: string; fdn: string; scf_column_header: string }>;

    const findFdi = (regex: RegExp): string => {
      const match = fds.find((f) => regex.test(f.fdn) || regex.test(f.scf_column_header) || regex.test(f.fdi));
      expect(match).toBeDefined();
      return match!.fdi;
    };

    selectedFdis = [
      findFdi(/SOC\s*2|TSC/i),
      findFdi(/ISO.*27001/i),
      findFdi(/HIPAA/i),
      findFdi(/EU.*AI\s*Act|AI\s*Act/i),
    ];
  }, 60_000);

  afterAll(() => {
    ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Configures SCRMS Step 1 Profile (SOC 2 + ISO 27001 + HIPAA + EU AI Act) & enforces vendor_user 403 isolation', async () => {
    // Vendor user must be blocked from OSA SCRMS endpoints
    const vendorRes = await request(ctx.app)
      .get('/api/scrms/profile')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vendorRes.status).toBe(403);

    const putRes = await request(ctx.app)
      .put('/api/scrms/profile')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        industry: 'Technology / AI SaaS',
        geographies: ['US', 'EU'],
        blsSizeTier: 'medium',
        pretaxIncome: 25_000_000,
        totalAssets: 120_000_000,
        totalEquity: 60_000_000,
        totalRevenue: 150_000_000,
        riskAppetite: 'moderate',
        targetMaturity: 3,
        selectedFdis,
        selectedCoreBundles: [],
      });

    expect(putRes.status).toBe(200);
    expect(putRes.body.industry).toBe('Technology / AI SaaS');
    expect(putRes.body.blsSizeTier).toBe('medium');
    expect(putRes.body.selectedFdis).toEqual(selectedFdis);
    expect(putRes.body.materialityThresholds.pretaxIncome5Pct).toBeGreaterThan(0);
  });

  it('2. Calculates exact deduplicated STRM MCR set with framework provenance and enforces mandatory justification on governed overrides', async () => {
    const calcRes = await request(ctx.app)
      .post('/api/scrms/mcr/calculate')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ selectedFdis });

    expect(calcRes.status).toBe(200);
    expect(calcRes.body.total).toBeGreaterThan(200);
    mcrCount = Number(calcRes.body.total);

    // Cross-check exact deduplicated count directly against scf_control_mappings
    const placeholders = selectedFdis.map(() => '?').join(',');
    const expectedDistinct = Number(
      (
        ctx.db
          .prepare(`SELECT COUNT(DISTINCT scf_id) AS c FROM scf_control_mappings WHERE fdi IN (${placeholders})`)
          .get(...selectedFdis) as { c: number }
      ).c,
    );
    expect(mcrCount).toBe(expectedDistinct);

    const mcrRes = await request(ctx.app)
      .get('/api/scrms/mcr')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(mcrRes.status).toBe(200);
    expect(mcrRes.body.total).toBe(expectedDistinct);
    const sampleControl = mcrRes.body.items.find((c: { provenance: Array<unknown> }) => c.provenance.length >= 2);
    expect(sampleControl).toBeDefined();

    // Missing justification on MCR override must be rejected with HTTP 400
    const badOverride = await request(ctx.app)
      .post('/api/scrms/mcr/override')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ scfId: sampleControl.scfId, action: 'exclude', justification: '' });
    expect(badOverride.status).toBe(400);

    // Valid governed override succeeds
    const goodOverride = await request(ctx.app)
      .post('/api/scrms/mcr/override')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        scfId: sampleControl.scfId,
        action: 'add',
        justification: 'Board-mandated retention in MCR scope for multi-framework audit alignment.',
      });
    expect(goodOverride.status).toBe(200);
    expect(goodOverride.body.override_justification).toContain('Board-mandated');
  });

  it('3. Runs 5-factor Algorithmic DSR Engine [0..100], accepts 5 DSRs, rejects 2 DSRs (with CISO sign-off), and applies 1 Compensating Control', async () => {
    const calcRes = await request(ctx.app)
      .post('/api/scrms/dsr/calculate')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(calcRes.status).toBe(200);
    expect(calcRes.body.total).toBeGreaterThan(20);

    const listRes = await request(ctx.app)
      .get('/api/scrms/dsr?limit=25')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items.length).toBeGreaterThanOrEqual(10);

    dsrItems = listRes.body.items;
    for (const item of dsrItems.slice(0, 10) as Array<Record<string, unknown>>) {
      expect(Number(item.totalScore)).toBeGreaterThanOrEqual(0);
      expect(Number(item.totalScore)).toBeLessThanOrEqual(100);
      expect(typeof item.domainGapScore).toBe('number');
      expect(typeof item.industryBlsScore).toBe('number');
      expect(typeof item.riskMaterialityScore).toBe('number');
      expect(typeof item.relativeWeightScore).toBe('number');
      expect(typeof item.maturityAlignmentScore).toBe('number');
      expect(item.rationale).toBeDefined();
    }

    // Accept 5 DSRs
    for (const item of dsrItems.slice(0, 5)) {
      const res = await request(ctx.app)
        .post(`/api/scrms/dsr/${encodeURIComponent(item.scfId)}/decide`)
        .set('Authorization', `Bearer ${cisoToken}`)
        .send({ decision: 'accept' });
      expect(res.status).toBe(200);
      expect(res.body.decision).toBe('accepted');
    }

    // Rejecting a DSR without justification must return HTTP 400
    const badReject = await request(ctx.app)
      .post(`/api/scrms/dsr/${encodeURIComponent(dsrItems[5]!.scfId)}/decide`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ decision: 'reject', justification: '' });
    expect(badReject.status).toBe(400);

    // Reject 2 DSRs with justification -> creates governed Risk Acceptances linked to Risk Catalog
    for (const item of dsrItems.slice(5, 7)) {
      const res = await request(ctx.app)
        .post(`/api/scrms/dsr/${encodeURIComponent(item.scfId)}/decide`)
        .set('Authorization', `Bearer ${cisoToken}`)
        .send({
          decision: 'reject',
          justification: 'Residual exposure within Board risk appetite; mitigated via network segmentation.',
        });
      expect(res.status).toBe(200);
      expect(res.body.decision).toBe('rejected');
      expect(res.body.riskAcceptance).toBeDefined();
      expect(res.body.riskAcceptance.status).toBe('pending_ciso_signoff');
      riskAcceptanceIds.push(String(res.body.riskAcceptance.id));
    }

    // Verify Risk Acceptances list and enforce CISO/admin sign-off (practitioner must receive 403)
    const raList = await request(ctx.app)
      .get('/api/scrms/risk-acceptances')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(raList.status).toBe(200);
    expect(raList.body.items.length).toBeGreaterThanOrEqual(2);

    const nonCisoApprove = await request(ctx.app)
      .post(`/api/scrms/risk-acceptances/${riskAcceptanceIds[0]}/approve`)
      .set('Authorization', `Bearer ${practitionerToken}`);
    expect(nonCisoApprove.status).toBe(403);

    const cisoApprove = await request(ctx.app)
      .post(`/api/scrms/risk-acceptances/${riskAcceptanceIds[0]}/approve`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(cisoApprove.status).toBe(200);
    expect(cisoApprove.body.status).toBe('approved');

    // Apply 1 Compensating Control (pre-mapped U1..AB1 slot 1 if available, else custom)
    const compCandidate = dsrItems[7]!;
    const compRes = await request(ctx.app)
      .post(`/api/scrms/compensating/${encodeURIComponent(compCandidate.scfId)}`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        preMappedSlot: 1,
        compensatingControlId: 'COMP-CTRL-01',
        justification: 'Compensating automated guardrail enforced at cloud ingress gateway.',
      });
    expect(compRes.status).toBe(200);
    expect(compRes.body.source_type).toBe('compensating');
    expect(compRes.body.compensating_control_id).toBeTruthy();
  });

  it('4. Configures PPTDF toggles, locks MSR snapshot, validates SCR-CMM L0-L5 bounds, and manages SDPs', async () => {
    const msrBefore = await request(ctx.app)
      .get('/api/scrms/msr')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(msrBefore.status).toBe(200);
    const firstScfId = String(msrBefore.body.items[0].scfId);

    const pptdfRes = await request(ctx.app)
      .patch(`/api/scrms/msr/${encodeURIComponent(firstScfId)}/pptdf`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ people: true, process: true, technology: true, data: true, facility: false, ownerName: 'CISO Governance Lead' });
    expect(pptdfRes.status).toBe(200);
    expect(pptdfRes.body.pptdf.facility).toBe(false);
    expect(pptdfRes.body.ownerName).toBe('CISO Governance Lead');

    const lockRes = await request(ctx.app)
      .post('/api/scrms/msr/lock')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(lockRes.status).toBe(201);
    expect(lockRes.body.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
    expect(lockRes.body.totalMsrCount).toBeGreaterThanOrEqual(mcrCount + 5);

    const snapRes = await request(ctx.app)
      .get('/api/scrms/msr/snapshots')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(snapRes.status).toBe(200);
    expect(snapRes.body.items.length).toBeGreaterThanOrEqual(1);

    // SCR-CMM maturity validation: <0 and >5 must return HTTP 400
    const negMat = await request(ctx.app)
      .put(`/api/assessments/maturity/${encodeURIComponent(firstScfId)}`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ peopleLevel: -1, processLevel: 2, technologyLevel: 2 });
    expect(negMat.status).toBe(400);

    const overMat = await request(ctx.app)
      .put(`/api/assessments/maturity/${encodeURIComponent(firstScfId)}`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ peopleLevel: 3, processLevel: 6, technologyLevel: 3 });
    expect(overMat.status).toBe(400);

    // Valid SCR-CMM L0-L5 maturity upsert
    const goodMat = await request(ctx.app)
      .put(`/api/assessments/maturity/${encodeURIComponent(firstScfId)}`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ peopleLevel: 3, processLevel: 4, technologyLevel: 3, targetLevel: 4, gapNotes: 'Automating quarterly metrics.' });
    expect(goodMat.status).toBe(200);
    expect(goodMat.body.overallLevel).toBeCloseTo(3.33, 1);
    expect(goodMat.body.cmmCriteria).toBeDefined();

    // SDP CRUD for Policy Studio interpolation
    const sdp1 = await request(ctx.app)
      .put('/api/assessments/sdps/org_name')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ label: 'Organization Name', value: 'SPECTRA Financial Holdings' });
    expect(sdp1.status).toBe(200);

    const sdp2 = await request(ctx.app)
      .put('/api/assessments/sdps/sdp.password_length')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ scfId: 'IAC-01', label: 'Minimum Password Length', value: '16 characters' });
    expect(sdp2.status).toBe(200);

    const sdpList = await request(ctx.app)
      .get('/api/assessments/sdps')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(sdpList.status).toBe(200);
    expect(sdpList.body.variableMap.org_name).toBe('SPECTRA Financial Holdings');
    expect(sdpList.body.variableMap['sdp.password_length']).toBe('16 characters');
  });

  it('5. Policy Studio: bulk-adopts DSP + CSOP with SDP interpolation, override, diff/merge, approval, and byte-valid .docx/.md/.html export & import', async () => {
    const bundlesRes = await request(ctx.app)
      .get('/api/policies/bundles')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(bundlesRes.status).toBe(200);
    expect(bundlesRes.body.items.length).toBe(5);

    const adoptRes = await request(ctx.app)
      .post('/api/policies/bulk-adopt')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ bundleCode: 'DSP_CSOP' });
    expect(adoptRes.status).toBe(201);
    expect(adoptRes.body.adoptedCount).toBeGreaterThan(0);

    const listRes = await request(ctx.app)
      .get('/api/policies')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items.length).toBeGreaterThan(0);

    const targetPolicy = listRes.body.items[0];
    adoptedPolicyId = String(targetPolicy.id);
    // Verify SDP interpolation applied
    expect(String(targetPolicy.renderedMarkdown)).toContain('SPECTRA Financial Holdings');

    // Per-control override with SDP variable
    const overrideRes = await request(ctx.app)
      .put(`/api/policies/${adoptedPolicyId}/override`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        contentMarkdown:
          '# Tailored Access Control Policy\n\nOrganization: {{org_name}}\nMinimum Password Length: {{sdp.password_length}}\n\n- All privileged accounts require hardware MFA.',
      });
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body.mode).toBe('overridden');
    expect(overrideRes.body.renderedMarkdown).toContain('SPECTRA Financial Holdings');
    expect(overrideRes.body.renderedMarkdown).toContain('16 characters');

    // Diff & merge against upstream template
    const diffRes = await request(ctx.app)
      .get(`/api/policies/${adoptedPolicyId}/diff`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(diffRes.status).toBe(200);
    expect(diffRes.body.hasDifferences).toBe(true);

    const mergeRes = await request(ctx.app)
      .post(`/api/policies/${adoptedPolicyId}/merge`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.renderedMarkdown).toContain('SPECTRA Financial Holdings');

    // Re-apply custom override with password_length SDP so we verify it in the .docx export
    await request(ctx.app)
      .put(`/api/policies/${adoptedPolicyId}/override`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        contentMarkdown:
          '# Approved Security Policy\n\nEntity: {{org_name}}\nPassword Standard: {{sdp.password_length}}\n\n- Continuous compliance verification enabled.',
      });

    // Approve policy version
    const approveRes = await request(ctx.app)
      .post(`/api/policies/${adoptedPolicyId}/approve`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.status).toBe('approved');

    // Export .docx -> verify PKZIP magic bytes PK\x03\x04 and word/document.xml containing interpolated SDPs
    const docxRes = await request(ctx.app)
      .get(`/api/policies/${adoptedPolicyId}/export?format=docx`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(docxRes.status).toBe(200);
    expect(docxRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    exportedDocxBuffer = docxRes.body as Buffer;
    expect(exportedDocxBuffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);

    const zip = await JSZip.loadAsync(exportedDocxBuffer);
    const docXml = await zip.file('word/document.xml')?.async('string');
    expect(docXml).toBeDefined();
    expect(docXml).toContain('SPECTRA Financial Holdings');
    expect(docXml).toContain('16 characters');

    // Export .md and .html
    const mdRes = await request(ctx.app)
      .get(`/api/policies/${adoptedPolicyId}/export?format=md`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(mdRes.status).toBe(200);
    expect(mdRes.text).toContain('SPECTRA Financial Holdings');

    const htmlRes = await request(ctx.app)
      .get(`/api/policies/${adoptedPolicyId}/export?format=html`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.text).toContain('<!DOCTYPE html>');
    expect(htmlRes.text).toContain('SPECTRA Financial Holdings');

    // Import .md and .docx round-trip
    const importMdRes = await request(ctx.app)
      .post('/api/policies/import')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        title: 'Imported Licensed Policy (Markdown)',
        format: 'md',
        contentText: '# External Policy\n\nApplies to {{org_name}}.',
        mappedScfIds: ['GOV-01'],
      });
    expect(importMdRes.status).toBe(201);
    expect(importMdRes.body.renderedMarkdown).toContain('SPECTRA Financial Holdings');

    const importDocxRes = await request(ctx.app)
      .post('/api/policies/import')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({
        title: 'Imported Licensed Policy (DOCX)',
        format: 'docx',
        fileBase64: exportedDocxBuffer.toString('base64'),
        mappedScfIds: ['IAC-01'],
      });
    expect(importDocxRes.status).toBe(201);
    expect(importDocxRes.body.renderedMarkdown).toContain('SPECTRA Financial Holdings');
  });

  it('6. Regression: invalid DSR reject and compensating decisions return HTTP 400 and leave SQLite state completely unchanged', async () => {
    const rejectCandidate = dsrItems[8]!;
    const compCandidate = dsrItems[9]!;
    expect(rejectCandidate).toBeDefined();
    expect(compCandidate).toBeDefined();

    // Confirm both controls start in 'pending' state in SQLite
    const initialRejectRow = ctx.db
      .prepare('SELECT decision, decided_by, decided_at FROM workspace_dsr_evaluations WHERE scf_id = ?')
      .get(rejectCandidate.scfId) as { decision: string; decided_by: string | null; decided_at: string | null };
    expect(initialRejectRow.decision).toBe('pending');

    const initialCompRow = ctx.db
      .prepare('SELECT decision, decided_by, decided_at FROM workspace_dsr_evaluations WHERE scf_id = ?')
      .get(compCandidate.scfId) as { decision: string; decided_by: string | null; decided_at: string | null };
    expect(initialCompRow.decision).toBe('pending');

    // 1. Reject with empty justification -> HTTP 400, DB unchanged
    const emptyRejectRes = await request(ctx.app)
      .post(`/api/scrms/dsr/${encodeURIComponent(rejectCandidate.scfId)}/decide`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ decision: 'reject', justification: '' });
    expect(emptyRejectRes.status).toBe(400);

    // 2. Reject with short justification ('ab') -> HTTP 400, DB unchanged
    const shortRejectRes = await request(ctx.app)
      .post(`/api/scrms/dsr/${encodeURIComponent(rejectCandidate.scfId)}/decide`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ decision: 'reject', justification: 'ab' });
    expect(shortRejectRes.status).toBe(400);

    const afterRejectRow = ctx.db
      .prepare('SELECT decision, decided_by, decided_at FROM workspace_dsr_evaluations WHERE scf_id = ?')
      .get(rejectCandidate.scfId) as { decision: string; decided_by: string | null; decided_at: string | null };
    expect(afterRejectRow.decision).toBe('pending');
    expect(afterRejectRow.decided_by).toBeNull();
    expect(afterRejectRow.decided_at).toBeNull();

    const rejectedListRes = await request(ctx.app)
      .get('/api/scrms/dsr?decision=rejected&limit=200')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(rejectedListRes.status).toBe(200);
    expect(
      (rejectedListRes.body.items as Array<{ scfId: string }>).some((i) => i.scfId === rejectCandidate.scfId),
    ).toBe(false);

    const orphanRa = ctx.db
      .prepare('SELECT id FROM workspace_risk_acceptances WHERE scf_id = ?')
      .get(rejectCandidate.scfId);
    expect(orphanRa).toBeUndefined();

    // 3. Compensating with missing required fields -> HTTP 400, DB unchanged
    const missingCompRes = await request(ctx.app)
      .post(`/api/scrms/dsr/${encodeURIComponent(compCandidate.scfId)}/decide`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ decision: 'compensating' });
    expect(missingCompRes.status).toBe(400);

    // 4. Compensating with short justification -> HTTP 400, DB unchanged
    const shortCompRes = await request(ctx.app)
      .post(`/api/scrms/dsr/${encodeURIComponent(compCandidate.scfId)}/decide`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ decision: 'compensating', compensatingControlId: 'COMP-TEST-01', justification: 'ab' });
    expect(shortCompRes.status).toBe(400);

    const afterCompRow = ctx.db
      .prepare('SELECT decision, decided_by, decided_at FROM workspace_dsr_evaluations WHERE scf_id = ?')
      .get(compCandidate.scfId) as { decision: string; decided_by: string | null; decided_at: string | null };
    expect(afterCompRow.decision).toBe('pending');
    expect(afterCompRow.decided_by).toBeNull();
    expect(afterCompRow.decided_at).toBeNull();

    const compListRes = await request(ctx.app)
      .get('/api/scrms/dsr?decision=compensating&limit=200')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(compListRes.status).toBe(200);
    expect(
      (compListRes.body.items as Array<{ scfId: string }>).some((i) => i.scfId === compCandidate.scfId),
    ).toBe(false);

    const orphanMsr = ctx.db
      .prepare('SELECT id FROM workspace_msr_controls WHERE scf_id = ?')
      .get(compCandidate.scfId);
    expect(orphanMsr).toBeUndefined();
  });
});
