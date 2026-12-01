import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../src/config.js';
import { createApp, type AppContext } from '../src/app.js';
import { seedDatabase } from '../src/db/seed.js';
import {
  EXPECTED_SCF_2026_3_COUNTS,
  SCF_2026_3_EXPECTED_SHA256,
  SCF_CC_BY_ND_ATTRIBUTION,
  computeSha256,
} from '../src/services/scf-2026-3-importer.js';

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

describe('Gate F · CISOTeam v5.0 Repo, SCF 2026.3 Lossless Ingestion & Multi-Workspace Foundation', () => {
  let tmpDir: string;
  let ctx: AppContext;
  let cisoToken: string;
  let practitionerToken: string;
  let vendorToken: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cisoteam-v5-gate-f-'));
    const config = loadConfig({
      dataDir: tmpDir,
      databasePath: path.join(tmpDir, 'cisoteam-v5-gate-f.db'),
      evidenceDir: path.join(tmpDir, 'evidence'),
      omlxBaseUrl: 'http://127.0.0.1:19999/v1',
      demoMode: true,
    });
    ctx = createApp(config);
    await seedDatabase(ctx.db, config);

    cisoToken = await loginAs(ctx.app, 'ciso@spectra.local');
    practitionerToken = await loginAs(ctx.app, 'practitioner@spectra.local');
    vendorToken = await loginAs(ctx.app, 'vendor@acme-cloud.local');
  });

  afterAll(() => {
    ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Verifies cisoteam-v4 read-only baseline has zero git status modifications and health reports v5.0', async () => {
    const v4Dir = '/home/antigravity/AdrianQuek/cisoteam-v4';
    if (fs.existsSync(path.join(v4Dir, '.git'))) {
      const status = execSync(`git -C ${v4Dir} status --short`, { encoding: 'utf8' }).trim();
      expect(status).toBe('');
    }

    const health = await request(ctx.app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.product).toBe('CISOTeam v5.0');
    expect(health.body.version).toBe('5.0.0');
  });

  it('2. Verifies exact SCF 2026.3 workbook SHA-256 and rejects SHA-256 mismatch', async () => {
    expect(fs.existsSync(WORKBOOK_PATH)).toBe(true);
    const { sha256, bytes } = await computeSha256(WORKBOOK_PATH);
    expect(sha256).toBe(SCF_2026_3_EXPECTED_SHA256);
    expect(bytes).toBe(5378907);

    // Tampered / mismatched SHA-256 must be rejected
    await expect(
      ctx.services.scfImporter.importFromFile(WORKBOOK_PATH, {
        expectedSha256: '0000000000000000000000000000000000000000000000000000000000000000',
      }),
    ).rejects.toThrow(/SHA-256 mismatch/i);
  });

  it('3. Losslessly ingests all 12 sheets / 431 columns with exact authoritative DB counts & edge cases', async () => {
    const res = await request(ctx.app)
      .post('/api/grc/scf/import-workbook')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workbookPath: WORKBOOK_PATH });

    expect(res.status).toBe(200);
    expect(res.body.workbookSha256).toBe(SCF_2026_3_EXPECTED_SHA256);
    expect(res.body.attribution).toBe(SCF_CC_BY_ND_ATTRIBUTION);

    const c = res.body.counts;
    expect(c.controls).toBe(EXPECTED_SCF_2026_3_COUNTS.controls); // 1,591
    expect(c.domains).toBe(EXPECTED_SCF_2026_3_COUNTS.domains); // 34
    expect(c.focalDocuments).toBe(EXPECTED_SCF_2026_3_COUNTS.focalDocuments); // 270
    expect(c.strmErrata).toBe(EXPECTED_SCF_2026_3_COUNTS.strmErrata); // 157
    expect(c.erls).toBe(EXPECTED_SCF_2026_3_COUNTS.erls); // 422
    expect(c.assessmentObjectives).toBe(EXPECTED_SCF_2026_3_COUNTS.assessmentObjectives); // 6,446
    expect(c.risks).toBe(EXPECTED_SCF_2026_3_COUNTS.risks); // 65
    expect(c.threats).toBe(EXPECTED_SCF_2026_3_COUNTS.threats); // 45
    expect(c.privacyPrinciples).toBe(EXPECTED_SCF_2026_3_COUNTS.privacyPrinciples); // 263
    expect(c.mergedControls).toBe(EXPECTED_SCF_2026_3_COUNTS.mergedControls); // 23
    expect(c.coreFundamentals).toBe(EXPECTED_SCF_2026_3_COUNTS.coreFundamentals); // 104 authoritative
    expect(c.cmmcL1Aos).toBe(EXPECTED_SCF_2026_3_COUNTS.cmmcL1Aos); // 58

    // Verify Edge Case 8: 'NIST 800-171' preserved in scr_cap_ar TEXT column
    const nistArRow = ctx.db
      .prepare("SELECT COUNT(*) AS cnt FROM scf_assessment_objectives WHERE scr_cap_ar = 'NIST 800-171'")
      .get() as { cnt: number };
    expect(nistArRow.cnt).toBe(191);

    // Verify Edge Case 3: 3-level likelihood enums in scf_control_risks & scf_control_threats
    const riskLevels = ctx.db
      .prepare('SELECT likelihood, COUNT(*) AS cnt FROM scf_control_risks GROUP BY likelihood')
      .all() as Array<{ likelihood: string; cnt: number }>;
    const riskMap = Object.fromEntries(riskLevels.map((r) => [r.likelihood, r.cnt]));
    expect(riskMap.Unlikely).toBeGreaterThan(0);
    expect(riskMap.Possible).toBeGreaterThan(0);
    expect(riskMap.Likely).toBeGreaterThan(0);

    const threatLevels = ctx.db
      .prepare('SELECT likelihood, COUNT(*) AS cnt FROM scf_control_threats GROUP BY likelihood')
      .all() as Array<{ likelihood: string; cnt: number }>;
    const threatMap = Object.fromEntries(threatLevels.map((r) => [r.likelihood, r.cnt]));
    expect(threatMap.Unlikely).toBeGreaterThan(0);
    expect(threatMap.Possible).toBeGreaterThan(0);
    expect(threatMap.Likely).toBeGreaterThan(0);

    // Verify Edge Case 6: Forward-filled merged cells in Risk Catalog, Threat Catalog, and Privacy Principles
    const emptyRiskGroup = ctx.db
      .prepare("SELECT COUNT(*) AS cnt FROM scf_risk_catalog WHERE risk_grouping = ''")
      .get() as { cnt: number };
    expect(emptyRiskGroup.cnt).toBe(0);

    const emptyThreatGroup = ctx.db
      .prepare("SELECT COUNT(*) AS cnt FROM scf_threat_catalog WHERE threat_grouping = ''")
      .get() as { cnt: number };
    expect(emptyThreatGroup.cnt).toBe(0);

    const emptyPrivacyName = ctx.db
      .prepare("SELECT COUNT(*) AS cnt FROM scf_privacy_principles WHERE principle_name = ''")
      .get() as { cnt: number };
    expect(emptyPrivacyName.cnt).toBe(0);
  }, 60_000);

  it('4. Executes <10ms multi-framework STRM union & intersection queries via indexed SQL', async () => {
    // Look up actual FDIs for AICPA TSC (SOC 2), ISO 27001, and HIPAA from scf_focal_documents
    const fds = ctx.db
      .prepare(
        `SELECT fdi, fdn, scf_column_header FROM scf_focal_documents
         WHERE fdn LIKE '%SOC 2%' OR fdn LIKE '%Trust Services%' OR scf_column_header LIKE '%AICPA%'
            OR fdn LIKE '%27001%' OR fdn LIKE '%HIPAA%'`,
      )
      .all() as Array<{ fdi: string; fdn: string; scf_column_header: string }>;
    expect(fds.length).toBeGreaterThanOrEqual(3);

    const soc2 = (
      fds.find((f) => /TSC|SOC 2/i.test(`${f.fdn} ${f.scf_column_header}`)) ??
      fds.find((f) => /AICPA/i.test(`${f.fdn} ${f.scf_column_header}`))
    )!.fdi;
    const iso27001 = (
      fds.find((f) => /27001.*2022/i.test(`${f.fdn} ${f.scf_column_header}`)) ??
      fds.find((f) => /27001/i.test(`${f.fdn} ${f.scf_column_header}`))
    )!.fdi;
    const hipaa = (
      fds.find((f) => /HIPAA.*Security|HIPAA\b/i.test(`${f.fdn} ${f.scf_column_header}`)) ??
      fds.find((f) => /HIPAA/i.test(`${f.fdn} ${f.scf_column_header}`))
    )!.fdi;

    // Warm up prepared statement cache once, then assert <10ms
    ctx.services.scfImporter.queryStrmCrosswalk([soc2, iso27001, hipaa], 'union');

    const unionRes = ctx.services.scfImporter.queryStrmCrosswalk([soc2, iso27001, hipaa], 'union');
    expect(unionRes.count).toBeGreaterThan(100);
    expect(unionRes.elapsedMs).toBeLessThan(10);

    const interRes = ctx.services.scfImporter.queryStrmCrosswalk([soc2, iso27001, hipaa], 'intersection');
    expect(interRes.count).toBeGreaterThan(0);
    expect(interRes.elapsedMs).toBeLessThan(10);

    // Also verify via HTTP endpoint
    const apiRes = await request(ctx.app)
      .get(`/api/grc/scf/catalog/strm-query?fdis=${encodeURIComponent([soc2, iso27001, hipaa].join(','))}&mode=intersection`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(apiRes.status).toBe(200);
    expect(apiRes.body.count).toBe(interRes.count);
  });

  it('5. Supports native SQLite FTS5 + BM25 search across controls, AOs, and ERLs', () => {
    const ctrlHits = ctx.db
      .prepare(
        `SELECT scf_id, control_name, bm25(scf_controls_fts) AS rank
         FROM scf_controls_fts
         WHERE scf_controls_fts MATCH 'cryptographic OR encryption'
         ORDER BY rank ASC LIMIT 10`,
      )
      .all() as Array<{ scf_id: string; control_name: string; rank: number }>;
    expect(ctrlHits.length).toBeGreaterThan(0);

    const aoHits = ctx.db
      .prepare(
        `SELECT ao_id, scf_id, bm25(scf_aos_fts) AS rank
         FROM scf_aos_fts
         WHERE scf_aos_fts MATCH 'authentication'
         ORDER BY rank ASC LIMIT 10`,
      )
      .all() as Array<{ ao_id: string; scf_id: string; rank: number }>;
    expect(aoHits.length).toBeGreaterThan(0);

    const erlHits = ctx.db
      .prepare(
        `SELECT erl_id, artifact_name, bm25(scf_erls_fts) AS rank
         FROM scf_erls_fts
         WHERE scf_erls_fts MATCH 'policy'
         ORDER BY rank ASC LIMIT 10`,
      )
      .all() as Array<{ erl_id: string; artifact_name: string; rank: number }>;
    expect(erlHits.length).toBeGreaterThan(0);
  });

  it('6. Preserves CC BY-ND 4.0 attribution and immutable catalog summary', async () => {
    const summaryRes = await request(ctx.app)
      .get('/api/grc/scf/catalog/summary')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.imported).toBe(true);
    expect(summaryRes.body.attribution).toContain('CC BY-ND 4.0');
    expect(summaryRes.body.attribution).toContain('Secure Controls Framework Council');
    expect(summaryRes.body.counts.controls).toBe(1591);
    expect(summaryRes.body.counts.coreFundamentals).toBe(104);
  });

  it('7. Executes Legacy SCF # -> 2026.3 SCF # lineage migration preview, apply, and rollback (including merged END-03 -> CHG-04.2)', async () => {
    const legacyInputs = ['END-03', 'CHG-04.4', 'GOV-01'];

    // Preview
    const previewRes = await request(ctx.app)
      .post('/api/grc/scf/lineage/preview')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workspaceId: 'ws_spectra_osa', legacyControlIds: legacyInputs });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.resolvedCount).toBe(3);
    const end03 = previewRes.body.mappings.find((m: { legacyScfId: string }) => m.legacyScfId === 'END-03');
    expect(end03).toBeTruthy();
    expect(end03.newScfId).toBe('CHG-04.2');
    expect(end03.changeType).toBe('merged');

    // Apply
    const applyRes = await request(ctx.app)
      .post('/api/grc/scf/lineage/apply')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workspaceId: 'ws_spectra_osa', legacyControlIds: legacyInputs });
    expect(applyRes.status).toBe(200);
    expect(applyRes.body.status).toBe('applied');
    const migrationId = applyRes.body.migrationId as string;

    const afterApply = ctx.db
      .prepare("SELECT scf_id FROM workspace_msr_controls WHERE workspace_id = 'ws_spectra_osa' AND scf_id = 'CHG-04.2'")
      .get() as { scf_id: string } | undefined;
    expect(afterApply?.scf_id).toBe('CHG-04.2');

    // Rollback
    const rollbackRes = await request(ctx.app)
      .post(`/api/grc/scf/lineage/${migrationId}/rollback`)
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(rollbackRes.status).toBe(200);
    expect(rollbackRes.body.status).toBe('rolled_back');

    const afterRollback = ctx.db
      .prepare("SELECT scf_id FROM workspace_msr_controls WHERE workspace_id = 'ws_spectra_osa' AND scf_id = 'CHG-04.2'")
      .get();
    expect(afterRollback).toBeUndefined();
  });

  it('8. Enforces multi-workspace tenant isolation via X-Workspace-Id header', async () => {
    // Vendor user attempting to access OSA workspace MUST be rejected with HTTP 403
    const vendorCrossTenant = await request(ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${vendorToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(vendorCrossTenant.status).toBe(403);

    // Vendor user accessing their own vendor workspace succeeds with HTTP 200
    const vendorOwn = await request(ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${vendorToken}`)
      .set('X-Workspace-Id', 'ws_vendor_acme');
    expect(vendorOwn.status).toBe(200);
    expect(vendorOwn.body.activeWorkspaceId).toBe('ws_vendor_acme');
    expect(vendorOwn.body.items).toHaveLength(1);

    // vCISO Practitioner switching between OSA and Client workspaces succeeds with HTTP 200
    const practOsa = await request(ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_spectra_osa');
    expect(practOsa.status).toBe(200);
    expect(practOsa.body.activeWorkspaceId).toBe('ws_spectra_osa');

    const practClient = await request(ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .set('X-Workspace-Id', 'ws_client_finserv');
    expect(practClient.status).toBe(200);
    expect(practClient.body.activeWorkspaceId).toBe('ws_client_finserv');
  });

  it('9. Enforces strictly zero GEMINI_API_KEY in environment and source code', () => {
    expect(process.env['GEMINI_' + 'API_KEY']).toBeUndefined();
    const scanDirs = [
      path.join(REPO_ROOT, 'apps/api/src'),
      path.join(REPO_ROOT, 'apps/web/src'),
      path.join(REPO_ROOT, 'packages/shared/src'),
      path.join(REPO_ROOT, 'scripts'),
    ];
    const forbidden = 'GEMINI_' + 'API_KEY';
    const hits: string[] = [];

    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|mjs|json)$/.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          if (content.includes(forbidden)) hits.push(full);
        }
      }
    };
    for (const d of scanDirs) walk(d);
    expect(hits).toEqual([]);
  });

  it('10. Blocks cross-tenant lineage preview/apply and cross-tenant lineage rollback with HTTP 403', async () => {
    // practitioner@spectra.local is NOT a member of ws_vendor_acme
    const previewRes = await request(ctx.app)
      .post('/api/grc/scf/lineage/preview')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .send({ workspaceId: 'ws_vendor_acme', legacyControlIds: ['END-03'] });
    expect(previewRes.status).toBe(403);

    const applyRes = await request(ctx.app)
      .post('/api/grc/scf/lineage/apply')
      .set('Authorization', `Bearer ${practitionerToken}`)
      .send({ workspaceId: 'ws_vendor_acme', legacyControlIds: ['END-03'] });
    expect(applyRes.status).toBe(403);

    const vendorRows = ctx.db
      .prepare("SELECT COUNT(*) AS cnt FROM workspace_msr_controls WHERE workspace_id = 'ws_vendor_acme'")
      .get() as { cnt: number };
    expect(vendorRows.cnt).toBe(0);

    // ciso@spectra.local applies a migration in ws_3pao_cyber; practitioner (non-member) must get 403 on rollback
    const cisoApply = await request(ctx.app)
      .post('/api/grc/scf/lineage/apply')
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber')
      .send({ workspaceId: 'ws_3pao_cyber', legacyControlIds: ['END-03'] });
    expect(cisoApply.status).toBe(200);
    const foreignMigrationId = cisoApply.body.migrationId as string;

    const practRollback = await request(ctx.app)
      .post(`/api/grc/scf/lineage/${foreignMigrationId}/rollback`)
      .set('Authorization', `Bearer ${practitionerToken}`);
    expect(practRollback.status).toBe(403);

    // Verify ws_3pao_cyber row is still intact after blocked rollback
    const stillPresent = ctx.db
      .prepare("SELECT scf_id FROM workspace_msr_controls WHERE workspace_id = 'ws_3pao_cyber' AND scf_id = 'CHG-04.2'")
      .get() as { scf_id: string } | undefined;
    expect(stillPresent?.scf_id).toBe('CHG-04.2');

    // Clean up via authorized CISO rollback
    const cisoRollback = await request(ctx.app)
      .post(`/api/grc/scf/lineage/${foreignMigrationId}/rollback`)
      .set('Authorization', `Bearer ${cisoToken}`)
      .set('X-Workspace-Id', 'ws_3pao_cyber');
    expect(cisoRollback.status).toBe(200);
  });

  it('11. Enforces requirePerm on SCF catalog read & import routes (blocks vendor_user with HTTP 403)', async () => {
    const controlsRes = await request(ctx.app)
      .get('/api/grc/scf/catalog/controls')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(controlsRes.status).toBe(403);

    const domainsRes = await request(ctx.app)
      .get('/api/grc/scf/domains')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(domainsRes.status).toBe(403);

    const importRes = await request(ctx.app)
      .post('/api/grc/scf/import-workbook')
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({});
    expect(importRes.status).toBe(403);
  });

  it('12. Sanitizes NUL bytes and control characters in FTS5 catalog control queries without crashing', async () => {
    const nulMidRes = await request(ctx.app)
      .get('/api/grc/scf/catalog/controls?q=foo%00bar')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(nulMidRes.status).toBe(200);
    expect(Array.isArray(nulMidRes.body.items)).toBe(true);

    const nulOnlyRes = await request(ctx.app)
      .get('/api/grc/scf/catalog/controls?q=%00')
      .set('Authorization', `Bearer ${cisoToken}`);
    expect(nulOnlyRes.status).toBe(200);
    expect(nulOnlyRes.body.total).toBe(1591);

    const directMid = ctx.services.scfImporter.queryControls({ q: 'foo\0bar' });
    expect(Array.isArray(directMid.items)).toBe(true);

    const directOnly = ctx.services.scfImporter.queryControls({ q: '\0' });
    expect(directOnly.total).toBe(1591);
  });

  it('13. Fails closed with HTTP 403 when an authenticated user has zero workspace memberships', async () => {
    const reg = await request(ctx.app)
      .post('/api/auth/register')
      .send({
        email: 'unassigned@spectra.local',
        displayName: 'Unassigned User',
        password: 'Unassigned2026!',
      });
    expect(reg.status).toBe(201);

    const unassignedToken = await loginAs(ctx.app, 'unassigned@spectra.local', 'Unassigned2026!');
    const wsRes = await request(ctx.app)
      .get('/api/workspaces')
      .set('Authorization', `Bearer ${unassignedToken}`);
    expect(wsRes.status).toBe(403);
    expect(wsRes.body.error).toMatch(/no workspace membership/i);
  });

  it('14. Rejects workbookPath traversal outside data/catalogs/ with HTTP 400', async () => {
    const traversalRes = await request(ctx.app)
      .post('/api/grc/scf/import-workbook')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workbookPath: '/etc/passwd' });
    expect(traversalRes.status).toBe(400);
    expect(traversalRes.body.error).toMatch(/workbookPath/i);

    const relativeRes = await request(ctx.app)
      .post('/api/grc/scf/import-workbook')
      .set('Authorization', `Bearer ${cisoToken}`)
      .send({ workbookPath: '../../../etc/passwd' });
    expect(relativeRes.status).toBe(400);
  });
});
