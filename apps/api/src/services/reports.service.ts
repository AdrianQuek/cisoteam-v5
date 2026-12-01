import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import type { GraphService } from './graph.service.js';

const MS_PER_DAY = 86_400_000;

export type EvidenceBinderFormat = 'zip' | 'xlsx' | 'csv' | 'json' | 'md' | 'html';

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export class ReportsService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private evidence: EvidenceService,
    private graph: GraphService,
  ) {}

  getExecutiveReport(workspaceId: string) {
    const ws = this.db
      .prepare('SELECT id, name, industry, bls_size_tier FROM workspaces WHERE id = ?')
      .get(workspaceId) as { id: string; name: string; industry: string; bls_size_tier: string } | undefined;

    const profile = this.db
      .prepare('SELECT * FROM workspace_scrms_profiles WHERE workspace_id = ?')
      .get(workspaceId) as Record<string, unknown> | undefined;

    const targetMaturityNum = Number(profile?.target_maturity ?? 3);
    const selectedFdis = profile?.selected_fdis_json
      ? (JSON.parse(String(profile.selected_fdis_json)) as string[])
      : [];

    // Catalog counts
    const catalogCounts = {
      controls: Number((this.db.prepare('SELECT COUNT(*) AS c FROM scf_controls_v5').get() as { c: number })?.c ?? 0),
      domains: Number((this.db.prepare('SELECT COUNT(*) AS c FROM scf_domains').get() as { c: number })?.c ?? 0),
      focalDocuments: Number((this.db.prepare('SELECT COUNT(*) AS c FROM scf_focal_documents').get() as { c: number })?.c ?? 0),
      erls: Number((this.db.prepare('SELECT COUNT(*) AS c FROM scf_erls').get() as { c: number })?.c ?? 0),
      aos: Number((this.db.prepare('SELECT COUNT(*) AS c FROM scf_assessment_objectives').get() as { c: number })?.c ?? 0),
      risks: Number((this.db.prepare('SELECT COUNT(*) AS c FROM scf_risk_catalog').get() as { c: number })?.c ?? 0),
      threats: Number((this.db.prepare('SELECT COUNT(*) AS c FROM scf_threat_catalog').get() as { c: number })?.c ?? 0),
    };

    // SCRMS MCR / DSR / MSR counts
    const msrRows = this.db
      .prepare('SELECT scf_id, source_type, status FROM workspace_msr_controls WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ scf_id: string; source_type: string; status: string }>;
    const mcrRows = msrRows.filter((r) => r.source_type === 'mcr');
    const dsrRows = msrRows.filter((r) => r.source_type === 'dsr');
    const msrLocked = Boolean(
      this.db
        .prepare('SELECT 1 FROM workspace_msr_snapshots WHERE workspace_id = ? LIMIT 1')
        .get(workspaceId),
    );

    // AO assessments for this workspace
    const aoRows = this.db
      .prepare('SELECT ao_id, scf_id, status FROM workspace_ao_assessments WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ ao_id: string; scf_id: string; status: string }>;

    const satisfiedAos = aoRows.filter((a) => a.status === 'met').length;
    const metScfIds = new Set(aoRows.filter((a) => a.status === 'met').map((a) => a.scf_id));

    const mcrComplete = mcrRows.filter((r) => metScfIds.has(r.scf_id)).length;
    const dsrComplete = dsrRows.filter((r) => metScfIds.has(r.scf_id)).length;

    // Multi-framework readiness % (live from workspace AO assessments + STRM crosswalks)
    let targetFdis = selectedFdis;
    if (targetFdis.length === 0) {
      const defaults = this.db
        .prepare(
          `SELECT fdi FROM scf_focal_documents
           WHERE fdi IN (
             'general-aicpa-tsc-2017-2022',
             'general-iso-27001-v2022',
             'general-nist-csf-2-0',
             'usa-federal-dow-cmmc-2-level-2',
             'usa-federal-hipaa-security-rule'
           )
           LIMIT 5`,
        )
        .all() as Array<{ fdi: string }>;
      targetFdis = defaults.map((d) => d.fdi);
    }

    const frameworks = targetFdis.map((fdi) => {
      const fd = this.db
        .prepare('SELECT fdi, fdn FROM scf_focal_documents WHERE fdi = ?')
        .get(fdi) as { fdi: string; fdn: string } | undefined;
      const mappedScfs = this.db
        .prepare('SELECT DISTINCT scf_id FROM scf_control_mappings WHERE fdi = ?')
        .all(fdi) as Array<{ scf_id: string }>;
      const total = mappedScfs.length;
      const satisfied = mappedScfs.filter((m) => metScfIds.has(m.scf_id)).length;
      const readinessPct = total > 0 ? Number(((satisfied / total) * 100).toFixed(1)) : 0;
      return {
        fdi,
        name: fd?.fdn || fdi,
        readinessPct,
        readinessPercent: readinessPct,
        satisfied,
        total,
      };
    });

    const overallReadinessPct =
      aoRows.length > 0
        ? Number(((satisfiedAos / aoRows.length) * 100).toFixed(1))
        : frameworks.length > 0
          ? Number((frameworks.reduce((acc, f) => acc + f.readinessPct, 0) / frameworks.length).toFixed(1))
          : 0;

    // 34-domain SCR-CMM maturity radar
    const domainRows = this.db
      .prepare('SELECT identifier, domain_name FROM scf_domains ORDER BY domain_number ASC')
      .all() as Array<{ identifier: string; domain_name: string }>;
    const matRows = this.db
      .prepare(
        `SELECT c.domain_id, AVG(m.overall_level) AS avg_level
         FROM workspace_maturity_assessments m
         JOIN scf_controls_v5 c ON c.scf_id = m.scf_id
         WHERE m.workspace_id = ?
         GROUP BY c.domain_id`,
      )
      .all(workspaceId) as Array<{ domain_id: string; avg_level: number }>;
    const matMap = new Map(matRows.map((m) => [m.domain_id, Number(m.avg_level)]));

    const domainMaturity = domainRows.map((d) => ({
      domainId: d.identifier,
      domainName: d.domain_name,
      current: Number((matMap.get(d.identifier) ?? 0).toFixed(2)),
      target: targetMaturityNum,
    }));

    // Financial materiality thresholds
    const pretax = Number(profile?.pretax_income ?? 10_000_000);
    const assets = Number(profile?.total_assets ?? 50_000_000);
    const equity = Number(profile?.total_equity ?? 25_000_000);
    const revenue = Number(profile?.total_revenue ?? 40_000_000);
    const materiality = {
      thresholds: {
        pretaxIncome5Pct: Number((pretax * 0.05).toFixed(2)),
        totalAssets05Pct: Number((assets * 0.005).toFixed(2)),
        totalEquity1Pct: Number((equity * 0.01).toFixed(2)),
        totalRevenue05Pct: Number((revenue * 0.005).toFixed(2)),
      },
      riskCatalogCount: catalogCounts.risks,
      threatCatalogCount: catalogCounts.threats,
    };

    // Open risks (workspace risk acceptances + v4 open risks)
    const wsRiskAcc = Number(
      (
        this.db
          .prepare('SELECT COUNT(*) AS c FROM workspace_risk_acceptances WHERE workspace_id = ?')
          .get(workspaceId) as { c: number }
      )?.c ?? 0,
    );
    const v4OpenRisks = Number(
      (this.db.prepare(`SELECT COUNT(*) AS c FROM risks WHERE treatment_status <> 'closed'`).get() as { c: number })?.c ?? 0,
    );
    const openRisks = wsRiskAcc + v4OpenRisks;

    // TPRM vendor health
    const vendorStats = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN criticality_tier = 'tier_1_critical' THEN 1 ELSE 0 END) AS tier1
         FROM vendors WHERE workspace_id = ?`,
      )
      .get(workspaceId) as { total: number; tier1: number | null };
    const assessStats = this.db
      .prepare(
        `SELECT COUNT(*) AS active, AVG(score_percent) AS avg_score
         FROM vendor_assessments WHERE workspace_id = ?`,
      )
      .get(workspaceId) as { active: number; avg_score: number | null };
    const openVendorFindings = Number(
      (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c
             FROM vendor_findings vf
             JOIN vendor_assessments va ON va.id = vf.assessment_id
             WHERE va.workspace_id = ? AND vf.status IN ('open', 'in_remediation')`,
          )
          .get(workspaceId) as { c: number }
      )?.c ?? 0,
    );

    const tprm = {
      totalVendors: Number(vendorStats?.total ?? 0),
      tier1Count: Number(vendorStats?.tier1 ?? 0),
      activeAssessments: Number(assessStats?.active ?? 0),
      avgScorePct: Number((assessStats?.avg_score ?? 0).toFixed(1)),
      openFindings: openVendorFindings,
    };

    // SCF-CAP 3PAO / 1PD status & countdowns
    const onePdCount = Number(
      (
        this.db
          .prepare('SELECT COUNT(*) AS c FROM scf_cap_1pd_attestations WHERE workspace_id = ?')
          .get(workspaceId) as { c: number }
      )?.c ?? 0,
    );
    const latestCap = this.db
      .prepare('SELECT phase FROM scf_cap_assessments WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(workspaceId) as { phase: string } | undefined;
    const latestCert = this.db
      .prepare('SELECT id, status FROM scf_cap_certificates WHERE workspace_id = ? ORDER BY issued_at DESC LIMIT 1')
      .get(workspaceId) as { id: string; status: string } | undefined;

    let daysToAnnual1pd: number | null = null;
    let remediationClockDays: number | null = null;
    if (latestCert) {
      const nextSurv = this.db
        .prepare(`SELECT due_date FROM scf_cap_surveillance WHERE certificate_id = ? AND status = 'scheduled' ORDER BY due_date ASC LIMIT 1`)
        .get(latestCert.id) as { due_date: string } | undefined;
      if (nextSurv) {
        daysToAnnual1pd = Math.max(0, Math.ceil((new Date(nextSurv.due_date).getTime() - Date.now()) / MS_PER_DAY));
      }
      const openDef = this.db
        .prepare(`SELECT remediation_deadline FROM scf_cap_surveillance WHERE certificate_id = ? AND status = 'deficiency_open' ORDER BY remediation_deadline ASC LIMIT 1`)
        .get(latestCert.id) as { remediation_deadline: string } | undefined;
      if (openDef?.remediation_deadline) {
        remediationClockDays = Math.max(
          0,
          Math.ceil((new Date(openDef.remediation_deadline).getTime() - Date.now()) / MS_PER_DAY),
        );
      }
    }

    return {
      workspaceId,
      workspaceName: ws?.name || workspaceId,
      industry: ws?.industry || String(profile?.industry || 'Enterprise'),
      overallReadinessPct,
      msrCount: msrRows.length,
      targetMaturity: `L${targetMaturityNum}`,
      openRisks,
      satisfiedAos,
      totalAosEvaluated: aoRows.length,
      frameworks,
      scrms: {
        mcrCount: mcrRows.length,
        mcrComplete,
        dsrCount: dsrRows.length,
        dsrComplete,
        msrTotal: msrRows.length,
        locked: msrLocked,
      },
      domainMaturity,
      materiality,
      tprm,
      scfCap: {
        phase1Signed: onePdCount > 0,
        phase2Status: latestCap?.phase || 'not_started',
        certificateStatus: latestCert?.status || 'none',
        daysToAnnual1pd,
        remediationClockDays,
      },
      catalogCounts,
      generatedAt: new Date().toISOString(),
    };
  }

  buildStatisticalReport(
    workspaceId: string,
    filters?: {
      includeDomains?: boolean;
      includeFrameworks?: boolean;
      includeMateriality?: boolean;
      domainId?: string;
      fdi?: string;
      minMaturity?: number;
      status?: string;
    },
  ) {
    const exec = this.getExecutiveReport(workspaceId);
    const includeDomains = filters?.includeDomains !== false;
    const includeFrameworks = filters?.includeFrameworks !== false;
    const includeMateriality = filters?.includeMateriality !== false;

    let domains = exec.domainMaturity;
    if (filters?.domainId) {
      domains = domains.filter((d) => d.domainId === filters.domainId);
    }
    if (typeof filters?.minMaturity === 'number') {
      domains = domains.filter((d) => d.current >= filters.minMaturity!);
    }

    let frameworks = exec.frameworks;
    if (filters?.fdi) {
      frameworks = frameworks.filter((f) => f.fdi === filters.fdi);
    }

    const exposures = includeMateriality
      ? (this.db
          .prepare(
            `SELECT risk_id, risk_name, risk_grouping, nist_csf_function, mat_pretax_income, mat_total_revenue
             FROM scf_risk_catalog
             ORDER BY risk_id ASC LIMIT 15`,
          )
          .all() as Array<Record<string, unknown>>)
      : undefined;

    return {
      workspaceId,
      workspaceName: exec.workspaceName,
      generatedAt: new Date().toISOString(),
      filters: filters ?? {},
      summary: {
        overallReadinessPct: exec.overallReadinessPct,
        msrCount: exec.msrCount,
        satisfiedAos: exec.satisfiedAos,
        openRisks: exec.openRisks,
        tprmVendors: exec.tprm.totalVendors,
      },
      ...(includeDomains ? { domains } : {}),
      ...(includeFrameworks ? { frameworks } : {}),
      ...(includeMateriality ? { materiality: { thresholds: exec.materiality.thresholds, exposures } } : {}),
    };
  }

  async generateEvidenceBinder(
    workspaceId: string,
    format: EvidenceBinderFormat,
    user: AuthUser,
  ): Promise<{ contentType: string; filename: string; body: Buffer | string }> {
    const exec = this.getExecutiveReport(workspaceId);
    const msrControls = this.db
      .prepare(
        `SELECT m.scf_id, m.source_type, m.status, c.domain_id, c.control_name
         FROM workspace_msr_controls m
         JOIN scf_controls_v5 c ON c.scf_id = m.scf_id
         WHERE m.workspace_id = ?
         ORDER BY m.scf_id ASC`,
      )
      .all(workspaceId) as Array<{
      scf_id: string;
      source_type: string;
      status: string;
      domain_id: string;
      control_name: string;
    }>;

    const aoAssessments = this.db
      .prepare(
        `SELECT ao_id, scf_id, status, operational_flag, findings_notes, updated_at
         FROM workspace_ao_assessments
         WHERE workspace_id = ?
         ORDER BY ao_id ASC`,
      )
      .all(workspaceId) as Array<{
      ao_id: string;
      scf_id: string;
      status: string;
      operational_flag: string;
      findings_notes: string;
      updated_at: string;
    }>;

    const visibleEvidence = user.permissions.includes('evidence:read')
      ? this.evidence.listVisible(user).slice(0, 100)
      : [];
    const auditChain = this.audit.verifyChain();

    const stamp = new Date().toISOString().slice(0, 10);
    const baseName = `cisoteam-evidence-binder-${workspaceId}-${stamp}`;

    const controlsCsv = [
      'scf_id,domain_id,source_type,status,control_name',
      ...msrControls.map((c) =>
        [c.scf_id, c.domain_id, c.source_type, c.status, c.control_name].map(csvEscape).join(','),
      ),
    ].join('\n');

    const aosCsv = [
      'ao_id,scf_id,status,operational_flag,updated_at,findings_notes',
      ...aoAssessments.map((a) =>
        [a.ao_id, a.scf_id, a.status, a.operational_flag, a.updated_at, a.findings_notes].map(csvEscape).join(','),
      ),
    ].join('\n');

    const reportMd = [
      `# CISOTeam v5.0 Auditor Evidence Binder`,
      `- **Workspace:** ${exec.workspaceName} (\`${workspaceId}\`)`,
      `- **Generated At:** ${exec.generatedAt}`,
      `- **Overall Readiness:** ${exec.overallReadinessPct}%`,
      `- **MSR Controls:** ${exec.msrCount} (MCR: ${exec.scrms.mcrCount}, DSR: ${exec.scrms.dsrCount})`,
      `- **Satisfied AOs:** ${exec.satisfiedAos} / ${exec.totalAosEvaluated}`,
      `- **Audit Chain Verified:** ${auditChain.valid ? 'VALID' : 'INVALID'}`,
      ``,
      `## Framework Readiness`,
      `| Framework | FDI | Satisfied / Total | Readiness % |`,
      `|---|---|---:|---:|`,
      ...exec.frameworks.map((f) => `| ${f.name} | \`${f.fdi}\` | ${f.satisfied}/${f.total} | ${f.readinessPct}% |`),
      ``,
      `## Evidence Revisions (${visibleEvidence.length})`,
      ...visibleEvidence.slice(0, 30).map((e) => `- \`${e.logicalId}\` — ${e.title} (SHA-256: \`${e.contentHash}\`)`),
    ].join('\n');

    if (format === 'json') {
      const payload = {
        manifest: {
          product: 'CISOTeam v5.0',
          workspaceId,
          generatedAt: exec.generatedAt,
          generatedBy: user.email,
          auditChainValid: auditChain.valid,
        },
        executiveSummary: exec,
        msrControls,
        aoAssessments,
        evidenceHashes: visibleEvidence.map((e) => ({
          evidenceId: e.logicalId,
          versionId: e.versionId,
          title: e.title,
          sha256: e.contentHash,
          validFrom: e.validFrom,
        })),
      };
      return {
        contentType: 'application/json; charset=utf-8',
        filename: `${baseName}.json`,
        body: JSON.stringify(payload, null, 2),
      };
    }

    if (format === 'csv') {
      return {
        contentType: 'text/csv; charset=utf-8',
        filename: `${baseName}.csv`,
        body: controlsCsv,
      };
    }

    if (format === 'md') {
      return {
        contentType: 'text/markdown; charset=utf-8',
        filename: `${baseName}.md`,
        body: reportMd,
      };
    }

    if (format === 'html') {
      const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>CISOTeam v5.0 Auditor Evidence Binder — ${exec.workspaceName}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 2rem; }
    h1, h2 { color: #0b1f3a; }
    table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; font-size: 13px; }
    th { background: #f1f5f9; }
  </style>
</head>
<body>
  <h1>CISOTeam v5.0 Auditor Evidence Binder</h1>
  <p><strong>Workspace:</strong> ${exec.workspaceName} (${workspaceId}) | <strong>Overall Readiness:</strong> ${exec.overallReadinessPct}% | <strong>Audit Chain:</strong> ${auditChain.valid ? 'VERIFIED' : 'INVALID'}</p>
  <h2>Multi-Framework Readiness</h2>
  <table>
    <thead><tr><th>Framework</th><th>FDI</th><th>Satisfied</th><th>Total</th><th>Readiness %</th></tr></thead>
    <tbody>
      ${exec.frameworks.map((f) => `<tr><td>${f.name}</td><td>${f.fdi}</td><td>${f.satisfied}</td><td>${f.total}</td><td>${f.readinessPct}%</td></tr>`).join('')}
    </tbody>
  </table>
  <h2>Scoped MSR Controls (${msrControls.length})</h2>
  <table>
    <thead><tr><th>SCF #</th><th>Domain</th><th>Source</th><th>Status</th><th>Control Name</th></tr></thead>
    <tbody>
      ${msrControls.slice(0, 100).map((c) => `<tr><td>${c.scf_id}</td><td>${c.domain_id}</td><td>${c.source_type}</td><td>${c.status}</td><td>${c.control_name}</td></tr>`).join('')}
    </tbody>
  </table>
</body>
</html>`;
      return {
        contentType: 'text/html; charset=utf-8',
        filename: `${baseName}.html`,
        body: html,
      };
    }

    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      wb.creator = 'CISOTeam v5.0';
      wb.created = new Date();

      const summarySheet = wb.addWorksheet('Executive Summary');
      summarySheet.columns = [
        { header: 'Metric', key: 'metric', width: 32 },
        { header: 'Value', key: 'value', width: 42 },
      ];
      summarySheet.addRows([
        { metric: 'Workspace', value: `${exec.workspaceName} (${workspaceId})` },
        { metric: 'Overall Readiness %', value: exec.overallReadinessPct },
        { metric: 'MSR Control Count', value: exec.msrCount },
        { metric: 'Satisfied AOs', value: exec.satisfiedAos },
        { metric: 'Open Risks', value: exec.openRisks },
        { metric: 'Audit Chain Valid', value: String(auditChain.valid) },
      ]);

      const msrSheet = wb.addWorksheet('MSR Controls');
      msrSheet.columns = [
        { header: 'SCF #', key: 'scf_id', width: 14 },
        { header: 'Domain', key: 'domain_id', width: 10 },
        { header: 'Source', key: 'source_type', width: 10 },
        { header: 'Status', key: 'status', width: 14 },
        { header: 'Control Name', key: 'control_name', width: 48 },
      ];
      msrSheet.addRows(msrControls);

      const aoSheet = wb.addWorksheet('Assessment Objectives');
      aoSheet.columns = [
        { header: 'AO #', key: 'ao_id', width: 18 },
        { header: 'SCF #', key: 'scf_id', width: 14 },
        { header: 'Status', key: 'status', width: 14 },
        { header: 'Operational Flag', key: 'operational_flag', width: 16 },
        { header: 'Updated At', key: 'updated_at', width: 24 },
      ];
      aoSheet.addRows(aoAssessments);

      const evSheet = wb.addWorksheet('Evidence Manifest');
      evSheet.columns = [
        { header: 'Evidence ID', key: 'evidenceId', width: 18 },
        { header: 'Title', key: 'title', width: 40 },
        { header: 'SHA-256', key: 'sha256', width: 66 },
      ];
      evSheet.addRows(visibleEvidence.map((e) => ({ evidenceId: e.logicalId, title: e.title, sha256: e.contentHash })));

      const arrayBuf = await wb.xlsx.writeBuffer();
      return {
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: `${baseName}.xlsx`,
        body: Buffer.from(arrayBuf),
      };
    }

    // Default: ZIP via JSZip
    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify(
        {
          product: 'CISOTeam v5.0',
          workspaceId,
          generatedAt: exec.generatedAt,
          generatedBy: user.email,
          auditChainValid: auditChain.valid,
          files: ['manifest.json', 'executive-summary.md', 'msr-controls.csv', 'ao-assessments.csv', 'evidence-hashes.json', 'audit-chain.json'],
        },
        null,
        2,
      ),
    );
    zip.file('executive-summary.md', reportMd);
    zip.file('msr-controls.csv', controlsCsv);
    zip.file('ao-assessments.csv', aosCsv);
    zip.file(
      'evidence-hashes.json',
      JSON.stringify(
        visibleEvidence.map((e) => ({
          evidenceId: e.logicalId,
          versionId: e.versionId,
          title: e.title,
          sha256: e.contentHash,
        })),
        null,
        2,
      ),
    );
    zip.file('audit-chain.json', JSON.stringify(auditChain, null, 2));

    const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return {
      contentType: 'application/zip',
      filename: `${baseName}.zip`,
      body: zipBuf,
    };
  }

  // ==========================================================================
  // 1,591-NODE CONTROL ATLAS & NEIGHBORHOOD EXPANSION
  // ==========================================================================

  queryControlAtlas(
    user: AuthUser,
    workspaceId: string,
    options: {
      domain?: string;
      search?: string;
      asOf?: string;
      knownAt?: string;
      maxNodes?: number;
      maxEdges?: number;
    },
  ) {
    const asOf = options.asOf || new Date().toISOString();
    const scfCount = Number(
      (this.db.prepare('SELECT COUNT(*) AS c FROM scf_controls_v5').get() as { c: number })?.c ?? 0,
    );

    // If SCF 2026.3 catalog is not imported (e.g. legacy v4 tests), delegate cleanly to v4 GraphService
    if (scfCount === 0) {
      return this.graph.queryAtlas(user, options);
    }

    const maxNodes = Math.min(Math.max(options.maxNodes ?? 2500, 10), 5000);
    const maxEdges = Math.min(Math.max(options.maxEdges ?? 4000, 10), 10000);
    const domainFilter = options.domain?.trim().toUpperCase();
    const searchLower = options.search?.trim().toLowerCase();

    const msrSet = new Set(
      (
        this.db
          .prepare('SELECT scf_id FROM workspace_msr_controls WHERE workspace_id = ?')
          .all(workspaceId) as Array<{ scf_id: string }>
      ).map((r) => r.scf_id),
    );

    const allNodes: Array<Record<string, unknown>> = [];
    const allEdges: Array<Record<string, unknown>> = [];

    // 1. 34 SCF Domains
    const domainRows = this.db
      .prepare('SELECT identifier, domain_name, scr_principles FROM scf_domains ORDER BY domain_number ASC')
      .all() as Array<{ identifier: string; domain_name: string; scr_principles: string }>;
    for (const d of domainRows) {
      if (domainFilter && d.identifier.toUpperCase() !== domainFilter) continue;
      if (searchLower && !`${d.identifier} ${d.domain_name}`.toLowerCase().includes(searchLower)) continue;
      allNodes.push({
        id: `dom:${d.identifier}`,
        entityType: 'Domain',
        entityId: d.identifier,
        label: `${d.identifier} — ${d.domain_name}`,
        domain: d.domain_name,
        domainId: d.identifier,
        module: 'scf',
        metadata: { principles: d.scr_principles },
        validFrom: asOf,
        validTo: null,
        recordedAt: asOf,
      });
    }

    // 2. 1,591 SCF Controls
    const ctrlRows = this.db
      .prepare(
        `SELECT scf_id, domain_id, domain_name, control_name, legacy_scf_id, relative_weighting, core_fundamentals
         FROM scf_controls_v5
         ORDER BY scf_id ASC`,
      )
      .all() as Array<{
      scf_id: string;
      domain_id: string;
      domain_name: string;
      control_name: string;
      legacy_scf_id: string;
      relative_weighting: number;
      core_fundamentals: number;
    }>;

    const domainCounts = new Map<string, number>();
    for (const c of ctrlRows) {
      if (domainFilter && c.domain_id.toUpperCase() !== domainFilter) continue;
      if (
        searchLower &&
        !`${c.scf_id} ${c.control_name} ${c.domain_name} ${c.legacy_scf_id || ''}`.toLowerCase().includes(searchLower)
      ) {
        continue;
      }
      domainCounts.set(c.domain_name, (domainCounts.get(c.domain_name) ?? 0) + 1);
      allNodes.push({
        id: `ctrl:${c.scf_id}`,
        entityType: 'Control',
        entityId: c.scf_id,
        label: `${c.scf_id} — ${c.control_name}`,
        domain: c.domain_name,
        domainId: c.domain_id,
        module: 'scf',
        metadata: {
          legacyId: c.legacy_scf_id || null,
          weight: c.relative_weighting,
          inMsr: msrSet.has(c.scf_id),
          coreFundamentals: Boolean(c.core_fundamentals),
        },
        validFrom: asOf,
        validTo: null,
        recordedAt: asOf,
      });
      allEdges.push({
        id: `e:dom:${c.domain_id}:${c.scf_id}`,
        source: `dom:${c.domain_id}`,
        target: `ctrl:${c.scf_id}`,
        relationship: 'IN_DOMAIN',
        colorBucket: 'domain',
        sourceRevision: 'scf-2026.3',
        confidence: 1,
        validFrom: asOf,
        validTo: null,
        recordedFrom: asOf,
      });
    }

    // 3. 270 Focal Documents
    if (!domainFilter) {
      const fdRows = this.db
        .prepare('SELECT fdi, fdn, geography FROM scf_focal_documents ORDER BY col_index ASC')
        .all() as Array<{ fdi: string; fdn: string; geography: string }>;
      for (const f of fdRows) {
        if (searchLower && !`${f.fdi} ${f.fdn} ${f.geography}`.toLowerCase().includes(searchLower)) continue;
        allNodes.push({
          id: `fd:${f.fdi}`,
          entityType: 'FocalDocument',
          entityId: f.fdi,
          label: f.fdn,
          domain: f.geography || 'Global',
          module: 'strm',
          metadata: { geography: f.geography },
          validFrom: asOf,
          validTo: null,
          recordedAt: asOf,
        });
      }

      // 4. 65 Risk Catalog entries
      const riskRows = this.db
        .prepare('SELECT risk_id, risk_name, risk_grouping FROM scf_risk_catalog ORDER BY risk_id ASC')
        .all() as Array<{ risk_id: string; risk_name: string; risk_grouping: string }>;
      for (const r of riskRows) {
        if (searchLower && !`${r.risk_id} ${r.risk_name} ${r.risk_grouping}`.toLowerCase().includes(searchLower)) continue;
        allNodes.push({
          id: `risk:${r.risk_id}`,
          entityType: 'Risk',
          entityId: r.risk_id,
          label: `${r.risk_id} — ${r.risk_name}`,
          domain: r.risk_grouping || 'Risk',
          module: 'risk',
          metadata: { grouping: r.risk_grouping },
          validFrom: asOf,
          validTo: null,
          recordedAt: asOf,
        });
      }

      // 5. 45 Threat Catalog entries
      const threatRows = this.db
        .prepare('SELECT threat_id, threat_name, threat_grouping FROM scf_threat_catalog ORDER BY threat_id ASC')
        .all() as Array<{ threat_id: string; threat_name: string; threat_grouping: string }>;
      for (const t of threatRows) {
        if (searchLower && !`${t.threat_id} ${t.threat_name} ${t.threat_grouping}`.toLowerCase().includes(searchLower)) continue;
        allNodes.push({
          id: `threat:${t.threat_id}`,
          entityType: 'Threat',
          entityId: t.threat_id,
          label: `${t.threat_id} — ${t.threat_name}`,
          domain: t.threat_grouping || 'Threat',
          module: 'threat',
          metadata: { grouping: t.threat_grouping },
          validFrom: asOf,
          validTo: null,
          recordedAt: asOf,
        });
      }
    }

    const totalPermittedNodes = allNodes.length;
    const nodes = allNodes.slice(0, maxNodes);
    const visibleIds = new Set(nodes.map((n) => String(n.id)));
    const edges = allEdges
      .filter((e) => visibleIds.has(String(e.source)) && visibleIds.has(String(e.target)))
      .slice(0, maxEdges);
    const truncated = totalPermittedNodes > nodes.length;

    return {
      nodes,
      edges,
      domains: Array.from(domainCounts.entries()).map(([domain, count]) => ({ domain, count })),
      totalPermittedNodes,
      visibleNodes: nodes.length,
      truncated,
      truncationReason: truncated ? `Truncated to maxNodes=${maxNodes}` : null,
      asOf,
    };
  }

  getGraphNeighborhood(rawNodeId: string) {
    const trimmed = rawNodeId.trim();
    if (!trimmed) {
      throw new Error('nodeId query parameter is required');
    }

    // Parse optional prefix (`ctrl:`, `dom:`, `fd:`, `risk:`, `threat:`) or resolve unprefixed IDs
    let prefix = '';
    let entityId = trimmed;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0) {
      prefix = trimmed.slice(0, colonIdx).toLowerCase();
      entityId = trimmed.slice(colonIdx + 1);
    }

    const neighborNodes: Array<Record<string, unknown>> = [];
    const edges: Array<Record<string, unknown>> = [];

    // 1. Control neighborhood (prefixed `ctrl:GOV-01` or unprefixed `GOV-01`)
    if (!prefix || prefix === 'ctrl') {
      const ctrl = this.db
        .prepare('SELECT scf_id, domain_id, domain_name, control_name, control_description FROM scf_controls_v5 WHERE scf_id = ?')
        .get(entityId) as
        | { scf_id: string; domain_id: string; domain_name: string; control_name: string; control_description: string }
        | undefined;

      if (ctrl) {
        const rootId = `ctrl:${ctrl.scf_id}`;
        const node = {
          id: rootId,
          entityType: 'Control',
          entityId: ctrl.scf_id,
          label: `${ctrl.scf_id} — ${ctrl.control_name}`,
          domain: ctrl.domain_name,
          domainId: ctrl.domain_id,
          module: 'scf',
        };

        // Domain neighbor
        neighborNodes.push({
          id: `dom:${ctrl.domain_id}`,
          entityType: 'Domain',
          entityId: ctrl.domain_id,
          label: `${ctrl.domain_id} — ${ctrl.domain_name}`,
          domain: ctrl.domain_name,
          module: 'scf',
        });
        edges.push({
          id: `dyn:dom:${ctrl.domain_id}:${ctrl.scf_id}`,
          source: `dom:${ctrl.domain_id}`,
          target: rootId,
          relationship: 'IN_DOMAIN',
          colorBucket: 'domain',
        });

        // Mapped Focal Documents (STRM)
        const fdMaps = this.db
          .prepare(
            `SELECT m.fdi, m.citation_code, f.fdn, f.geography
             FROM scf_control_mappings m
             JOIN scf_focal_documents f ON f.fdi = m.fdi
             WHERE m.scf_id = ?
             GROUP BY m.fdi
             LIMIT 20`,
          )
          .all(ctrl.scf_id) as Array<{ fdi: string; citation_code: string; fdn: string; geography: string }>;

        for (const fm of fdMaps) {
          const targetId = `fd:${fm.fdi}`;
          neighborNodes.push({
            id: targetId,
            entityType: 'FocalDocument',
            entityId: fm.fdi,
            label: fm.fdn,
            domain: fm.geography || 'Global',
            module: 'strm',
          });
          edges.push({
            id: `dyn:strm:${rootId}:${fm.fdi}`,
            source: rootId,
            target: targetId,
            relationship: `SATISFIES (${fm.citation_code})`,
            colorBucket: 'strm',
          });
        }

        // Elevated Risks (Likely / Possible)
        const riskMaps = this.db
          .prepare(
            `SELECT cr.risk_id, cr.likelihood, r.risk_name, r.risk_grouping
             FROM scf_control_risks cr
             JOIN scf_risk_catalog r ON r.risk_id = cr.risk_id
             WHERE cr.scf_id = ? AND cr.likelihood IN ('Likely', 'Possible')
             ORDER BY CASE cr.likelihood WHEN 'Likely' THEN 1 ELSE 2 END
             LIMIT 10`,
          )
          .all(ctrl.scf_id) as Array<{ risk_id: string; likelihood: string; risk_name: string; risk_grouping: string }>;

        for (const rm of riskMaps) {
          const targetId = `risk:${rm.risk_id}`;
          neighborNodes.push({
            id: targetId,
            entityType: 'Risk',
            entityId: rm.risk_id,
            label: `${rm.risk_id} — ${rm.risk_name}`,
            domain: rm.risk_grouping,
            module: 'risk',
          });
          edges.push({
            id: `dyn:rsk:${rootId}:${rm.risk_id}`,
            source: rootId,
            target: targetId,
            relationship: `MITIGATES (${rm.likelihood})`,
            colorBucket: 'risk',
          });
        }

        // Elevated Threats (Likely / Possible)
        const threatMaps = this.db
          .prepare(
            `SELECT ct.threat_id, ct.likelihood, t.threat_name, t.threat_grouping
             FROM scf_control_threats ct
             JOIN scf_threat_catalog t ON t.threat_id = ct.threat_id
             WHERE ct.scf_id = ? AND ct.likelihood IN ('Likely', 'Possible')
             ORDER BY CASE ct.likelihood WHEN 'Likely' THEN 1 ELSE 2 END
             LIMIT 10`,
          )
          .all(ctrl.scf_id) as Array<{ threat_id: string; likelihood: string; threat_name: string; threat_grouping: string }>;

        for (const tm of threatMaps) {
          const targetId = `threat:${tm.threat_id}`;
          neighborNodes.push({
            id: targetId,
            entityType: 'Threat',
            entityId: tm.threat_id,
            label: `${tm.threat_id} — ${tm.threat_name}`,
            domain: tm.threat_grouping,
            module: 'threat',
          });
          edges.push({
            id: `dyn:thr:${rootId}:${tm.threat_id}`,
            source: rootId,
            target: targetId,
            relationship: `COUNTERS (${tm.likelihood})`,
            colorBucket: 'threat',
          });
        }

        return { node, nodes: neighborNodes, edges };
      }
    }

    // 2. Domain neighborhood (`dom:GOV` or `GOV`)
    if (!prefix || prefix === 'dom') {
      const dom = this.db
        .prepare('SELECT identifier, domain_name FROM scf_domains WHERE identifier = ?')
        .get(entityId) as { identifier: string; domain_name: string } | undefined;
      if (dom) {
        const rootId = `dom:${dom.identifier}`;
        const ctrls = this.db
          .prepare('SELECT scf_id, control_name FROM scf_controls_v5 WHERE domain_id = ? ORDER BY scf_id ASC LIMIT 50')
          .all(dom.identifier) as Array<{ scf_id: string; control_name: string }>;
        for (const c of ctrls) {
          const cid = `ctrl:${c.scf_id}`;
          neighborNodes.push({
            id: cid,
            entityType: 'Control',
            entityId: c.scf_id,
            label: `${c.scf_id} — ${c.control_name}`,
            domain: dom.domain_name,
            module: 'scf',
          });
          edges.push({
            id: `dyn:dom:${dom.identifier}:${c.scf_id}`,
            source: rootId,
            target: cid,
            relationship: 'IN_DOMAIN',
            colorBucket: 'domain',
          });
        }
        return {
          node: {
            id: rootId,
            entityType: 'Domain',
            entityId: dom.identifier,
            label: `${dom.identifier} — ${dom.domain_name}`,
            domain: dom.domain_name,
            module: 'scf',
          },
          nodes: neighborNodes,
          edges,
        };
      }
    }

    // 3. Focal Document neighborhood (`fd:...`)
    if (!prefix || prefix === 'fd') {
      const fd = this.db
        .prepare('SELECT fdi, fdn, geography FROM scf_focal_documents WHERE fdi = ?')
        .get(entityId) as { fdi: string; fdn: string; geography: string } | undefined;
      if (fd) {
        const rootId = `fd:${fd.fdi}`;
        const ctrls = this.db
          .prepare(
            `SELECT DISTINCT m.scf_id, c.control_name, c.domain_name, m.citation_code
             FROM scf_control_mappings m
             JOIN scf_controls_v5 c ON c.scf_id = m.scf_id
             WHERE m.fdi = ?
             LIMIT 40`,
          )
          .all(fd.fdi) as Array<{ scf_id: string; control_name: string; domain_name: string; citation_code: string }>;
        for (const c of ctrls) {
          const cid = `ctrl:${c.scf_id}`;
          neighborNodes.push({
            id: cid,
            entityType: 'Control',
            entityId: c.scf_id,
            label: `${c.scf_id} — ${c.control_name}`,
            domain: c.domain_name,
            module: 'scf',
          });
          edges.push({
            id: `dyn:strm:${cid}:${fd.fdi}`,
            source: cid,
            target: rootId,
            relationship: `SATISFIES (${c.citation_code})`,
            colorBucket: 'strm',
          });
        }
        return {
          node: {
            id: rootId,
            entityType: 'FocalDocument',
            entityId: fd.fdi,
            label: fd.fdn,
            domain: fd.geography || 'Global',
            module: 'strm',
          },
          nodes: neighborNodes,
          edges,
        };
      }
    }

    throw new Error(`Graph node not found: ${rawNodeId}`);
  }
}
