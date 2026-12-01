import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import { SCF_CC_BY_ND_ATTRIBUTION } from './scf-2026-3-importer.js';

export type BlsTier = 'micro_small' | 'small' | 'medium' | 'large' | 'enterprise';
export type RiskAppetite = 'conservative' | 'moderate' | 'aggressive';

export const CORE_BUNDLE_COLUMNS: Record<string, { column: string; label: string }> = {
  core_scrms: { column: 'core_scrms', label: 'SCF SCRMS Baseline' },
  core_ai_enabled_ops: { column: 'core_ai_enabled_ops', label: 'SCF CORE AI-Enabled Operations' },
  core_ai_model_deploy: { column: 'core_ai_model_deploy', label: 'SCF CORE AI Model Deployment' },
  core_esp_l1: { column: 'core_esp_l1', label: 'SCF CORE ESP Level 1 Foundational' },
  core_esp_l2: { column: 'core_esp_l2', label: 'SCF CORE ESP Level 2 Critical Infrastructure' },
  core_esp_l3: { column: 'core_esp_l3', label: 'SCF CORE ESP Level 3 Advanced Threats' },
  core_fundamentals: { column: 'core_fundamentals', label: 'SCF CORE Fundamentals' },
  core_mad: { column: 'core_mad', label: 'SCF CORE Mergers, Acquisitions & Divestitures (MA&D)' },
  core_mso_l1: { column: 'core_mso_l1', label: 'SCF CORE MSO Level 1' },
  core_mso_l2: { column: 'core_mso_l2', label: 'SCF CORE MSO Level 2' },
  core_mso_l3: { column: 'core_mso_l3', label: 'SCF CORE MSO Level 3' },
};

const BLS_COLUMN_MAP: Record<BlsTier, { column: string; label: string }> = {
  micro_small: { column: 'bls_micro_small', label: 'Micro-Small (<10 staff)' },
  small: { column: 'bls_small', label: 'Small (10-49 staff)' },
  medium: { column: 'bls_medium', label: 'Medium (50-249 staff)' },
  large: { column: 'bls_large', label: 'Large (250-999 staff)' },
  enterprise: { column: 'bls_enterprise', label: 'Enterprise (>1,000 staff)' },
};

const INDUSTRY_DOMAIN_AFFINITY: Array<{ keywords: RegExp; domains: string[] }> = [
  { keywords: /ai|autonomous|ml|robot|tech|software|saas/i, domains: ['AAT', 'CLD', 'TDA', 'MON', 'IAC', 'CRY', 'WEB', 'CFG'] },
  { keywords: /health|med|bio|pharma|hipaa/i, domains: ['PRI', 'DCH', 'IAC', 'CRY', 'BCD', 'CPL', 'RSK'] },
  { keywords: /fin|bank|insur|pay|fintech|capital/i, domains: ['RSK', 'CPL', 'GOV', 'IAC', 'MON', 'DCH', 'TPM', 'BCD'] },
  { keywords: /defen|gov|aerospace|dod|cmmc|mil/i, domains: ['SEA', 'TPM', 'CFG', 'IAC', 'NET', 'PES', 'IRO', 'EMB'] },
  { keywords: /cloud|infra|telecom|hosting/i, domains: ['CLD', 'NET', 'OPS', 'BCD', 'MON', 'VPM', 'IAC', 'CFG'] },
  { keywords: /manufact|ot|ics|energy|util/i, domains: ['EMB', 'PES', 'MNT', 'OPS', 'BCD', 'NET', 'AST'] },
];

export interface ScrmsProfileRecord {
  id: string;
  workspaceId: string;
  industry: string;
  geographies: string[];
  blsSizeTier: BlsTier;
  blsColumn: string;
  blsTierLabel: string;
  pretaxIncome: number;
  totalAssets: number;
  totalEquity: number;
  totalRevenue: number;
  materialityThresholds: {
    pretaxIncome5Pct: number;
    totalAssets05Pct: number;
    totalEquity1Pct: number;
    totalRevenue05Pct: number;
  };
  riskAppetite: RiskAppetite;
  targetMaturity: number;
  selectedFdis: string[];
  selectedCoreBundles: string[];
  updatedBy: string | null;
  updatedAt: string;
}

export class ScrmsService {
  constructor(
    private db: Db,
    private audit: AuditService,
  ) {}

  private computeMateriality(pretaxIncome: number, totalAssets: number, totalEquity: number, totalRevenue: number) {
    return {
      pretaxIncome5Pct: Number((pretaxIncome * 0.05).toFixed(2)),
      totalAssets05Pct: Number((totalAssets * 0.005).toFixed(2)),
      totalEquity1Pct: Number((totalEquity * 0.01).toFixed(2)),
      totalRevenue05Pct: Number((totalRevenue * 0.005).toFixed(2)),
    };
  }

  private mapProfileRow(row: Record<string, unknown>): ScrmsProfileRecord {
    const tier = (BLS_COLUMN_MAP[String(row.bls_size_tier) as BlsTier] ? String(row.bls_size_tier) : 'medium') as BlsTier;
    const bls = BLS_COLUMN_MAP[tier];
    const pretaxIncome = Number(row.pretax_income ?? 10000000);
    const totalAssets = Number(row.total_assets ?? 50000000);
    const totalEquity = Number(row.total_equity ?? 25000000);
    const totalRevenue = Number(row.total_revenue ?? 40000000);
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      industry: String(row.industry),
      geographies: JSON.parse(String(row.geographies_json || '[]')),
      blsSizeTier: tier,
      blsColumn: bls.column,
      blsTierLabel: bls.label,
      pretaxIncome,
      totalAssets,
      totalEquity,
      totalRevenue,
      materialityThresholds: this.computeMateriality(pretaxIncome, totalAssets, totalEquity, totalRevenue),
      riskAppetite: (['conservative', 'moderate', 'aggressive'].includes(String(row.risk_appetite))
        ? String(row.risk_appetite)
        : 'moderate') as RiskAppetite,
      targetMaturity: Number(row.target_maturity ?? 3),
      selectedFdis: JSON.parse(String(row.selected_fdis_json || '[]')),
      selectedCoreBundles: JSON.parse(String(row.selected_core_bundles_json || '[]')),
      updatedBy: row.updated_by ? String(row.updated_by) : null,
      updatedAt: String(row.updated_at),
    };
  }

  getProfile(workspaceId: string): ScrmsProfileRecord {
    let row = this.db
      .prepare('SELECT * FROM workspace_scrms_profiles WHERE workspace_id = ?')
      .get(workspaceId) as Record<string, unknown> | undefined;

    if (!row) {
      const ws = this.db.prepare('SELECT industry, bls_size_tier FROM workspaces WHERE id = ?').get(workspaceId) as
        | { industry: string; bls_size_tier: string }
        | undefined;
      const now = new Date().toISOString();
      const id = `scrmsp_${crypto.randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO workspace_scrms_profiles (
            id, workspace_id, industry, geographies_json, bls_size_tier,
            pretax_income, total_assets, total_equity, total_revenue,
            risk_appetite, target_maturity, selected_fdis_json, selected_core_bundles_json,
            updated_by, updated_at
          ) VALUES (?, ?, ?, '["USA","EU","SG"]', ?, 10000000, 50000000, 25000000, 40000000, 'moderate', 3, '[]', '[]', NULL, ?)`,
        )
        .run(id, workspaceId, ws?.industry || 'Technology & AI', ws?.bls_size_tier || 'medium', now);

      row = this.db
        .prepare('SELECT * FROM workspace_scrms_profiles WHERE workspace_id = ?')
        .get(workspaceId) as Record<string, unknown>;
    }
    return this.mapProfileRow(row);
  }

  upsertProfile(
    workspaceId: string,
    input: {
      industry?: string;
      geographies?: string[];
      blsSizeTier?: BlsTier;
      pretaxIncome?: number;
      totalAssets?: number;
      totalEquity?: number;
      totalRevenue?: number;
      riskAppetite?: RiskAppetite;
      targetMaturity?: number;
      selectedFdis?: string[];
      selectedCoreBundles?: string[];
    },
    user: AuthUser,
  ): ScrmsProfileRecord {
    const existing = this.getProfile(workspaceId);
    const now = new Date().toISOString();

    const validBundles = (input.selectedCoreBundles ?? existing.selectedCoreBundles).filter(
      (b) => Boolean(CORE_BUNDLE_COLUMNS[b]),
    );
    const selectedFdis = Array.from(
      new Set((input.selectedFdis ?? existing.selectedFdis).map((f) => f.trim()).filter(Boolean)),
    );

    this.db
      .prepare(
        `UPDATE workspace_scrms_profiles
         SET industry = ?, geographies_json = ?, bls_size_tier = ?,
             pretax_income = ?, total_assets = ?, total_equity = ?, total_revenue = ?,
             risk_appetite = ?, target_maturity = ?, selected_fdis_json = ?, selected_core_bundles_json = ?,
             updated_by = ?, updated_at = ?
         WHERE workspace_id = ?`,
      )
      .run(
        input.industry ?? existing.industry,
        JSON.stringify(input.geographies ?? existing.geographies),
        input.blsSizeTier ?? existing.blsSizeTier,
        input.pretaxIncome ?? existing.pretaxIncome,
        input.totalAssets ?? existing.totalAssets,
        input.totalEquity ?? existing.totalEquity,
        input.totalRevenue ?? existing.totalRevenue,
        input.riskAppetite ?? existing.riskAppetite,
        input.targetMaturity ?? existing.targetMaturity,
        JSON.stringify(selectedFdis),
        JSON.stringify(validBundles),
        user.id,
        now,
        workspaceId,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'scrms.profile_updated',
      entityType: 'workspace_scrms_profile',
      entityId: existing.id,
      details: { workspaceId, fdiCount: selectedFdis.length, bundleCount: validBundles.length },
    });

    return this.getProfile(workspaceId);
  }

  /**
   * Step 2: Compute exact deduplicated Minimum Compliance Requirements (MCR)
   * from selected Focal Documents (via STRM crosswalks) + selected SCF CORE bundles.
   */
  calculateMcr(
    workspaceId: string,
    user: AuthUser,
    overrideSelection?: { selectedFdis?: string[]; selectedCoreBundles?: string[] },
  ): Record<string, unknown> {
    let profile = this.getProfile(workspaceId);
    if (overrideSelection?.selectedFdis || overrideSelection?.selectedCoreBundles) {
      profile = this.upsertProfile(
        workspaceId,
        {
          selectedFdis: overrideSelection.selectedFdis,
          selectedCoreBundles: overrideSelection.selectedCoreBundles,
        },
        user,
      );
    }

    const provenanceMap = new Map<string, Array<{ source: string; fdi: string; fdn: string; citations: string[] }>>();

    // 1. Resolve Focal Documents via STRM crosswalks
    if (profile.selectedFdis.length > 0) {
      const placeholders = profile.selectedFdis.map(() => '?').join(',');
      const fdnRows = this.db
        .prepare(`SELECT fdi, fdn FROM scf_focal_documents WHERE fdi IN (${placeholders})`)
        .all(...profile.selectedFdis) as Array<{ fdi: string; fdn: string }>;
      const fdnMap = new Map(fdnRows.map((r) => [r.fdi, r.fdn]));

      const mappingRows = this.db
        .prepare(
          `SELECT scf_id, fdi, citation_code
           FROM scf_control_mappings
           WHERE fdi IN (${placeholders})
           ORDER BY scf_id, fdi`,
        )
        .all(...profile.selectedFdis) as Array<{ scf_id: string; fdi: string; citation_code: string }>;

      const byScfFdi = new Map<string, Map<string, string[]>>();
      for (const row of mappingRows) {
        let fdiMap = byScfFdi.get(row.scf_id);
        if (!fdiMap) {
          fdiMap = new Map();
          byScfFdi.set(row.scf_id, fdiMap);
        }
        const arr = fdiMap.get(row.fdi) ?? [];
        if (!arr.includes(row.citation_code)) arr.push(row.citation_code);
        fdiMap.set(row.fdi, arr);
      }

      for (const [scfId, fdiMap] of byScfFdi.entries()) {
        const entries = provenanceMap.get(scfId) ?? [];
        for (const [fdi, citations] of fdiMap.entries()) {
          entries.push({
            source: 'focal_document',
            fdi,
            fdn: fdnMap.get(fdi) || fdi,
            citations,
          });
        }
        provenanceMap.set(scfId, entries);
      }
    }

    // 2. Resolve SCF CORE bundles
    for (const bundleKey of profile.selectedCoreBundles) {
      const bundleDef = CORE_BUNDLE_COLUMNS[bundleKey];
      if (!bundleDef) continue;
      const rows = this.db
        .prepare(`SELECT scf_id FROM scf_controls_v5 WHERE ${bundleDef.column} = 1`)
        .all() as Array<{ scf_id: string }>;
      for (const r of rows) {
        const entries = provenanceMap.get(r.scf_id) ?? [];
        entries.push({
          source: 'core_bundle',
          fdi: bundleKey,
          fdn: bundleDef.label,
          citations: [bundleDef.label],
        });
        provenanceMap.set(r.scf_id, entries);
      }
    }

    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      // Remove previous auto-computed MCR rows that are no longer in the new MCR set
      // while preserving manual_override, dsr, and compensating rows
      const existingMcr = this.db
        .prepare("SELECT scf_id FROM workspace_msr_controls WHERE workspace_id = ? AND source_type = 'mcr'")
        .all(workspaceId) as Array<{ scf_id: string }>;

      for (const row of existingMcr) {
        if (!provenanceMap.has(row.scf_id)) {
          this.db
            .prepare("DELETE FROM workspace_msr_controls WHERE workspace_id = ? AND scf_id = ? AND source_type = 'mcr'")
            .run(workspaceId, row.scf_id);
        }
      }

      const upsertStmt = this.db.prepare(
        `INSERT INTO workspace_msr_controls (
          id, workspace_id, scf_id, source_type, status, provenance_fdis_json,
          pptdf_people, pptdf_process, pptdf_technology, pptdf_data, pptdf_facility,
          locked, updated_at
        ) VALUES (?, ?, ?, 'mcr', 'in_scope', ?, 1, 1, 1, 1, 0, 0, ?)
        ON CONFLICT(workspace_id, scf_id) DO UPDATE SET
          provenance_fdis_json = excluded.provenance_fdis_json,
          source_type = CASE WHEN workspace_msr_controls.source_type = 'manual_override' THEN 'manual_override' ELSE 'mcr' END,
          updated_at = excluded.updated_at`,
      );

      for (const [scfId, prov] of provenanceMap.entries()) {
        upsertStmt.run(`msr_${crypto.randomUUID()}`, workspaceId, scfId, JSON.stringify(prov), now);
      }
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'scrms.mcr_calculated',
      entityType: 'workspace_msr_controls',
      entityId: workspaceId,
      details: {
        selectedFdis: profile.selectedFdis,
        selectedCoreBundles: profile.selectedCoreBundles,
        mcrCount: provenanceMap.size,
      },
    });

    return this.getMcr(workspaceId);
  }

  getMcr(workspaceId: string): Record<string, unknown> {
    const profile = this.getProfile(workspaceId);
    const blsCol = profile.blsColumn;
    const rows = this.db
      .prepare(
        `SELECT m.*, c.domain_id, c.domain_name, c.control_name, c.control_description,
                c.relative_weighting, c.pptdf_applicability, c.nist_csf_function,
                c.${blsCol} AS bls_guidance
         FROM workspace_msr_controls m
         LEFT JOIN scf_controls_v5 c ON c.scf_id = m.scf_id
         WHERE m.workspace_id = ? AND m.source_type IN ('mcr', 'manual_override')
         ORDER BY m.scf_id ASC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const items = rows.map((r) => ({
      id: r.id,
      scfId: r.scf_id,
      sourceType: r.source_type,
      status: r.status,
      domainId: r.domain_id,
      domainName: r.domain_name,
      controlName: r.control_name,
      controlDescription: r.control_description,
      relativeWeighting: Number(r.relative_weighting ?? 5),
      nistCsfFunction: r.nist_csf_function,
      blsTier: profile.blsSizeTier,
      blsTierLabel: profile.blsTierLabel,
      blsGuidance: r.bls_guidance || '',
      provenance: JSON.parse(String(r.provenance_fdis_json || '[]')),
      overrideJustification: r.override_justification || '',
      locked: Number(r.locked) === 1,
      updatedAt: r.updated_at,
    }));

    return {
      workspaceId,
      selectedFdis: profile.selectedFdis,
      selectedCoreBundles: profile.selectedCoreBundles,
      blsTier: profile.blsSizeTier,
      blsTierLabel: profile.blsTierLabel,
      total: items.length,
      inScopeCount: items.filter((i) => i.status === 'in_scope').length,
      excludedCount: items.filter((i) => i.status === 'excluded').length,
      items,
      attribution: SCF_CC_BY_ND_ATTRIBUTION,
    };
  }

  overrideMcrControl(
    workspaceId: string,
    input: { scfId: string; action: 'add' | 'exclude'; justification: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const justification = (input.justification || '').trim();
    if (justification.length < 3) {
      throw new Error('Mandatory justification (at least 3 characters) is required for governed tailoring overrides');
    }

    const ctrl = this.db.prepare('SELECT scf_id FROM scf_controls_v5 WHERE scf_id = ?').get(input.scfId);
    if (!ctrl) {
      throw new Error(`SCF control ${input.scfId} not found in SCF 2026.3 catalog`);
    }

    const now = new Date().toISOString();
    const status = input.action === 'exclude' ? 'excluded' : 'in_scope';

    this.db
      .prepare(
        `INSERT INTO workspace_msr_controls (
          id, workspace_id, scf_id, source_type, status, provenance_fdis_json,
          override_justification, locked, updated_at
        ) VALUES (?, ?, ?, 'manual_override', ?, '[]', ?, 0, ?)
        ON CONFLICT(workspace_id, scf_id) DO UPDATE SET
          source_type = 'manual_override',
          status = excluded.status,
          override_justification = excluded.override_justification,
          updated_at = excluded.updated_at`,
      )
      .run(`msr_${crypto.randomUUID()}`, workspaceId, input.scfId, status, justification, now);

    this.audit.log({
      actorUserId: user.id,
      action: 'scrms.mcr_override_applied',
      entityType: 'workspace_msr_control',
      entityId: `${workspaceId}:${input.scfId}`,
      details: { action: input.action, justification },
    });

    return this.db
      .prepare('SELECT * FROM workspace_msr_controls WHERE workspace_id = ? AND scf_id = ?')
      .get(workspaceId, input.scfId) as Record<string, unknown>;
  }

  /**
   * Step 3: 5-Factor Algorithmic DSR Engine.
   * Scores every unscoped SCF 2026.3 control [0..100] with transparent per-factor breakdown.
   */
  calculateDsr(workspaceId: string, user: AuthUser): Record<string, unknown> {
    const profile = this.getProfile(workspaceId);
    const blsCol = profile.blsColumn;

    // 1. Active MCR / in-scope controls
    const scopedRows = this.db
      .prepare("SELECT scf_id, source_type, status FROM workspace_msr_controls WHERE workspace_id = ?")
      .all(workspaceId) as Array<{ scf_id: string; source_type: string; status: string }>;
    const mcrSet = new Set(
      scopedRows.filter((r) => r.source_type === 'mcr' && r.status === 'in_scope').map((r) => r.scf_id),
    );
    const excludedOrInScopeMcr = new Set(scopedRows.filter((r) => r.source_type === 'mcr').map((r) => r.scf_id));

    // 2. All SCF 2026.3 controls
    const allControls = this.db
      .prepare(
        `SELECT scf_id, domain_id, domain_name, control_name, relative_weighting,
                ${blsCol} AS bls_guidance, core_scrms, core_fundamentals,
                cmm_l1, cmm_l2, cmm_l3, cmm_l4, cmm_l5
         FROM scf_controls_v5`,
      )
      .all() as Array<Record<string, unknown>>;

    // Domain totals & MCR coverage ratios
    const domainTotals = new Map<string, number>();
    const domainMcrCounts = new Map<string, number>();
    for (const c of allControls) {
      const dom = String(c.domain_id);
      domainTotals.set(dom, (domainTotals.get(dom) ?? 0) + 1);
      if (mcrSet.has(String(c.scf_id))) {
        domainMcrCounts.set(dom, (domainMcrCounts.get(dom) ?? 0) + 1);
      }
    }

    // 3. Risk & Threat likelihood aggregation (Likely=3, Possible=2, Unlikely=1)
    const riskAggRows = this.db
      .prepare(
        `SELECT scf_id,
                SUM(CASE likelihood WHEN 'Likely' THEN 3 WHEN 'Possible' THEN 2 ELSE 1 END) AS risk_points,
                SUM(CASE WHEN likelihood = 'Likely' THEN 1 ELSE 0 END) AS likely_risks,
                SUM(CASE WHEN likelihood = 'Possible' THEN 1 ELSE 0 END) AS possible_risks
         FROM scf_control_risks
         GROUP BY scf_id`,
      )
      .all() as Array<{ scf_id: string; risk_points: number; likely_risks: number; possible_risks: number }>;
    const riskAggMap = new Map(riskAggRows.map((r) => [r.scf_id, r]));

    const threatAggRows = this.db
      .prepare(
        `SELECT scf_id,
                SUM(CASE likelihood WHEN 'Likely' THEN 3 WHEN 'Possible' THEN 2 ELSE 1 END) AS threat_points,
                SUM(CASE WHEN likelihood = 'Likely' THEN 1 ELSE 0 END) AS likely_threats,
                SUM(CASE WHEN likelihood = 'Possible' THEN 1 ELSE 0 END) AS possible_threats
         FROM scf_control_threats
         GROUP BY scf_id`,
      )
      .all() as Array<{ scf_id: string; threat_points: number; likely_threats: number; possible_threats: number }>;
    const threatAggMap = new Map(threatAggRows.map((r) => [r.scf_id, r]));

    // Determine max combined risk+threat points for normalization
    let maxExposurePoints = 1;
    for (const c of allControls) {
      const id = String(c.scf_id);
      const pts = Number(riskAggMap.get(id)?.risk_points ?? 0) + Number(threatAggMap.get(id)?.threat_points ?? 0);
      if (pts > maxExposurePoints) maxExposurePoints = pts;
    }

    // 4. Current maturity assessments for workspace
    const matRows = this.db
      .prepare('SELECT scf_id, overall_level FROM workspace_maturity_assessments WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ scf_id: string; overall_level: number }>;
    const matMap = new Map(matRows.map((r) => [r.scf_id, Number(r.overall_level)]));
    const avgMaturity =
      matRows.length > 0 ? matRows.reduce((s, r) => s + Number(r.overall_level), 0) / matRows.length : 1.0;

    // Sector domain affinity set
    const affinityDomains = new Set<string>();
    for (const entry of INDUSTRY_DOMAIN_AFFINITY) {
      if (entry.keywords.test(profile.industry)) {
        for (const d of entry.domains) affinityDomains.add(d);
      }
    }
    if (affinityDomains.size === 0) {
      ['GOV', 'IAC', 'MON', 'RSK', 'DCH', 'CLD'].forEach((d) => affinityDomains.add(d));
    }

    const appetiteMultiplier =
      profile.riskAppetite === 'conservative' ? 1.25 : profile.riskAppetite === 'aggressive' ? 0.75 : 1.0;

    // Financial materiality factor: higher financial footprint increases materiality weight
    const materialityScale = Math.min(
      1.15,
      Math.max(
        0.85,
        0.9 +
          Math.log10(Math.max(1, profile.materialityThresholds.pretaxIncome5Pct + profile.materialityThresholds.totalRevenue05Pct)) /
            40,
      ),
    );

    const existingDecisions = new Map<string, { decision: string; decided_by: string | null; decided_at: string | null }>();
    const prevDsrRows = this.db
      .prepare('SELECT scf_id, decision, decided_by, decided_at FROM workspace_dsr_evaluations WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ scf_id: string; decision: string; decided_by: string | null; decided_at: string | null }>;
    for (const r of prevDsrRows) {
      existingDecisions.set(r.scf_id, { decision: r.decision, decided_by: r.decided_by, decided_at: r.decided_at });
    }

    const clamp = (n: number) => Number(Math.max(0, Math.min(100, n)).toFixed(2));

    const evaluated: Array<{
      scfId: string;
      totalScore: number;
      domainGapScore: number;
      industryBlsScore: number;
      riskMaterialityScore: number;
      relativeWeightScore: number;
      maturityAlignmentScore: number;
      rationale: Record<string, unknown>;
    }> = [];

    for (const ctrl of allControls) {
      const scfId = String(ctrl.scf_id);
      if (excludedOrInScopeMcr.has(scfId)) continue;

      const domId = String(ctrl.domain_id);
      const domTotal = Math.max(1, domainTotals.get(domId) ?? 1);
      const domMcr = domainMcrCounts.get(domId) ?? 0;
      const domRatio = domMcr / domTotal;

      // Factor 1: Domain Coverage Gap (25%)
      const domainGapScore = clamp((1 - domRatio) * 100);

      // Factor 2: Industry & BLS Firm-Size Relevance (20%)
      const blsText = String(ctrl.bls_guidance || '').trim();
      const hasBlsGuidance = blsText.length > 0 && !/^(n\/a|none|not applicable)$/i.test(blsText);
      const inSectorAffinity = affinityDomains.has(domId);
      const isCoreScrms = Number(ctrl.core_scrms) === 1;
      const isCoreFund = Number(ctrl.core_fundamentals) === 1;
      const industryBlsScore = clamp(
        (inSectorAffinity ? 45 : 15) + (hasBlsGuidance ? 35 : 5) + (isCoreScrms ? 10 : 0) + (isCoreFund ? 10 : 0),
      );

      // Factor 3: Risk Tolerance & Materiality Exposure (25%)
      const rAgg = riskAggMap.get(scfId);
      const tAgg = threatAggMap.get(scfId);
      const rawPoints = Number(rAgg?.risk_points ?? 0) + Number(tAgg?.threat_points ?? 0);
      const normalizedExposure = (rawPoints / maxExposurePoints) * 100;
      const riskMaterialityScore = clamp(normalizedExposure * appetiteMultiplier * materialityScale);

      // Factor 4: Relative Control Weighting (15%)
      const relWeight = Math.max(1, Math.min(10, Number(ctrl.relative_weighting ?? 5)));
      const relativeWeightScore = clamp((relWeight / 10) * 100);

      // Factor 5: Maturity Alignment (15%)
      const currentLevel = matMap.has(scfId) ? matMap.get(scfId)! : avgMaturity;
      const maturityGap = Math.max(0, profile.targetMaturity - currentLevel);
      const cmmDefinedCount = [ctrl.cmm_l1, ctrl.cmm_l2, ctrl.cmm_l3, ctrl.cmm_l4, ctrl.cmm_l5].filter(
        (v) => String(v || '').trim().length > 0,
      ).length;
      const maturityAlignmentScore = clamp((maturityGap / 5) * 70 + (cmmDefinedCount / 5) * 20 + (relWeight / 10) * 10);

      const totalScore = clamp(
        domainGapScore * 0.25 +
          industryBlsScore * 0.2 +
          riskMaterialityScore * 0.25 +
          relativeWeightScore * 0.15 +
          maturityAlignmentScore * 0.15,
      );

      evaluated.push({
        scfId,
        totalScore,
        domainGapScore,
        industryBlsScore,
        riskMaterialityScore,
        relativeWeightScore,
        maturityAlignmentScore,
        rationale: {
          domainCoverage: {
            domainId: domId,
            domainMcrCount: domMcr,
            domainTotalCount: domTotal,
            coverageRatioPct: Number((domRatio * 100).toFixed(1)),
          },
          industryAndBls: {
            industry: profile.industry,
            sectorAffinityMatch: inSectorAffinity,
            blsSizeTier: profile.blsSizeTier,
            hasBlsGuidance,
            coreScrms: isCoreScrms,
            coreFundamentals: isCoreFund,
          },
          riskAndMateriality: {
            riskAppetite: profile.riskAppetite,
            appetiteMultiplier,
            likelyRisks: Number(rAgg?.likely_risks ?? 0),
            possibleRisks: Number(rAgg?.possible_risks ?? 0),
            likelyThreats: Number(tAgg?.likely_threats ?? 0),
            possibleThreats: Number(tAgg?.possible_threats ?? 0),
            materialityThresholds: profile.materialityThresholds,
          },
          relativeWeighting: relWeight,
          maturityAlignment: {
            currentLevel: Number(currentLevel.toFixed(2)),
            targetMaturity: profile.targetMaturity,
            maturityGap: Number(maturityGap.toFixed(2)),
          },
        },
      });
    }

    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM workspace_dsr_evaluations WHERE workspace_id = ?').run(workspaceId);
      const ins = this.db.prepare(
        `INSERT INTO workspace_dsr_evaluations (
          id, workspace_id, scf_id, total_score, domain_gap_score, industry_bls_score,
          risk_materiality_score, relative_weight_score, maturity_alignment_score,
          rationale_json, decision, decided_by, decided_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of evaluated) {
        const prev = existingDecisions.get(item.scfId);
        ins.run(
          `dsr_${crypto.randomUUID()}`,
          workspaceId,
          item.scfId,
          item.totalScore,
          item.domainGapScore,
          item.industryBlsScore,
          item.riskMaterialityScore,
          item.relativeWeightScore,
          item.maturityAlignmentScore,
          JSON.stringify(item.rationale),
          prev?.decision ?? 'pending',
          prev?.decided_by ?? null,
          prev?.decided_at ?? null,
        );
      }
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'scrms.dsr_calculated',
      entityType: 'workspace_dsr_evaluations',
      entityId: workspaceId,
      details: { evaluatedCount: evaluated.length, riskAppetite: profile.riskAppetite },
    });

    return this.listDsr(workspaceId, { limit: 100, offset: 0 });
  }

  listDsr(
    workspaceId: string,
    query: { decision?: string; domainId?: string; minScore?: number; limit?: number; offset?: number } = {},
  ): Record<string, unknown> {
    const profile = this.getProfile(workspaceId);
    const blsCol = profile.blsColumn;
    const conditions: string[] = ['d.workspace_id = ?'];
    const bindings: unknown[] = [workspaceId];

    if (query.decision) {
      conditions.push('d.decision = ?');
      bindings.push(query.decision);
    }
    if (query.domainId) {
      conditions.push('c.domain_id = ?');
      bindings.push(query.domainId);
    }
    if (query.minScore !== undefined && !Number.isNaN(query.minScore)) {
      conditions.push('d.total_score >= ?');
      bindings.push(query.minScore);
    }

    const where = conditions.join(' AND ');
    const total = Number(
      (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c
             FROM workspace_dsr_evaluations d
             JOIN scf_controls_v5 c ON c.scf_id = d.scf_id
             WHERE ${where}`,
          )
          .get(...bindings) as { c: number }
      ).c,
    );

    const limit = Math.min(500, Math.max(1, query.limit ?? 50));
    const offset = Math.max(0, query.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT d.*, c.domain_id, c.domain_name, c.control_name, c.control_description,
                c.relative_weighting, c.${blsCol} AS bls_guidance,
                c.comp1_id, c.comp1_name, c.comp1_justification,
                c.comp2_id, c.comp2_name, c.comp2_justification
         FROM workspace_dsr_evaluations d
         JOIN scf_controls_v5 c ON c.scf_id = d.scf_id
         WHERE ${where}
         ORDER BY d.total_score DESC, d.scf_id ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...bindings, limit, offset) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      total,
      limit,
      offset,
      weights: {
        domainGap: 0.25,
        industryBls: 0.2,
        riskMateriality: 0.25,
        relativeWeight: 0.15,
        maturityAlignment: 0.15,
      },
      items: rows.map((r) => ({
        id: r.id,
        scfId: r.scf_id,
        domainId: r.domain_id,
        domainName: r.domain_name,
        controlName: r.control_name,
        controlDescription: r.control_description,
        relativeWeighting: Number(r.relative_weighting ?? 5),
        blsGuidance: r.bls_guidance || '',
        totalScore: Number(r.total_score),
        domainGapScore: Number(r.domain_gap_score),
        industryBlsScore: Number(r.industry_bls_score),
        riskMaterialityScore: Number(r.risk_materiality_score),
        relativeWeightScore: Number(r.relative_weight_score),
        maturityAlignmentScore: Number(r.maturity_alignment_score),
        rationale: JSON.parse(String(r.rationale_json || '{}')),
        decision: r.decision,
        decidedBy: r.decided_by,
        decidedAt: r.decided_at,
        preMappedCompensating: [
          r.comp1_id ? { slot: 1, id: r.comp1_id, name: r.comp1_name, justification: r.comp1_justification } : null,
          r.comp2_id ? { slot: 2, id: r.comp2_id, name: r.comp2_name, justification: r.comp2_justification } : null,
        ].filter(Boolean),
      })),
    };
  }

  private resolveCompensatingInput(
    ctrl: Record<string, unknown>,
    input: { compensatingControlId?: string; preMappedSlot?: 1 | 2; justification?: string },
  ): { compId: string; justification: string } {
    let compId = (input.compensatingControlId ?? '').trim();
    let justification = (input.justification ?? '').trim();

    if (input.preMappedSlot === 1 && String(ctrl.comp1_id || '').trim()) {
      compId = String(ctrl.comp1_id).trim();
      if (!justification) {
        justification = String(
          ctrl.comp1_justification || ctrl.comp1_description || 'Pre-mapped SCF Compensating Control #1',
        ).trim();
      }
    } else if (input.preMappedSlot === 2 && String(ctrl.comp2_id || '').trim()) {
      compId = String(ctrl.comp2_id).trim();
      if (!justification) {
        justification = String(
          ctrl.comp2_justification || ctrl.comp2_description || 'Pre-mapped SCF Compensating Control #2',
        ).trim();
      }
    }

    if (!compId) {
      throw new Error('compensatingControlId or valid preMappedSlot (1 or 2) is required');
    }
    if (justification.length < 3) {
      throw new Error('Mandatory justification is required for compensating controls');
    }

    return { compId, justification };
  }

  /**
   * Step 4: DSR Decision (accept | reject | compensating).
   */
  decideDsr(
    workspaceId: string,
    scfId: string,
    input: {
      decision: 'accept' | 'reject' | 'compensating';
      justification?: string;
      compensatingControlId?: string;
      preMappedSlot?: 1 | 2;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    // 1. Validate target control and ALL decision-specific inputs BEFORE executing any SQL writes
    const ctrl = this.db.prepare('SELECT * FROM scf_controls_v5 WHERE scf_id = ?').get(scfId) as
      | Record<string, unknown>
      | undefined;
    if (!ctrl) {
      throw new Error(`SCF control ${scfId} not found`);
    }

    if (input.decision !== 'accept' && input.decision !== 'reject' && input.decision !== 'compensating') {
      throw new Error(`Invalid DSR decision: ${String(input.decision)}`);
    }

    let rejectJustification = '';
    if (input.decision === 'reject') {
      rejectJustification = (input.justification ?? '').trim();
      if (rejectJustification.length < 3) {
        throw new Error('Mandatory justification is required when rejecting a DSR control');
      }
    } else if (input.decision === 'compensating') {
      this.resolveCompensatingInput(ctrl, input);
    }

    const now = new Date().toISOString();
    const dbDecision =
      input.decision === 'accept' ? 'accepted' : input.decision === 'reject' ? 'rejected' : 'compensating';

    // 2. Wrap ALL SQL writes in a single atomic transaction so any error rolls back all mutations
    const execute = this.db.transaction(() => {
      // Ensure DSR row exists (even if decided directly)
      const existingDsr = this.db
        .prepare('SELECT id FROM workspace_dsr_evaluations WHERE workspace_id = ? AND scf_id = ?')
        .get(workspaceId, scfId);
      if (!existingDsr) {
        this.db
          .prepare(
            `INSERT INTO workspace_dsr_evaluations (
              id, workspace_id, scf_id, total_score, domain_gap_score, industry_bls_score,
              risk_materiality_score, relative_weight_score, maturity_alignment_score,
              rationale_json, decision, decided_by, decided_at
            ) VALUES (?, ?, ?, 50, 50, 50, 50, 50, 50, '{}', ?, ?, ?)`,
          )
          .run(`dsr_${crypto.randomUUID()}`, workspaceId, scfId, dbDecision, user.id, now);
      } else {
        this.db
          .prepare(
            'UPDATE workspace_dsr_evaluations SET decision = ?, decided_by = ?, decided_at = ? WHERE workspace_id = ? AND scf_id = ?',
          )
          .run(dbDecision, user.id, now, workspaceId, scfId);
      }

      let riskAcceptance: Record<string, unknown> | null = null;
      let msrControl: Record<string, unknown> | null = null;

      if (input.decision === 'accept') {
        this.db
          .prepare(
            `INSERT INTO workspace_msr_controls (
              id, workspace_id, scf_id, source_type, status, provenance_fdis_json,
              pptdf_people, pptdf_process, pptdf_technology, pptdf_data, pptdf_facility,
              locked, updated_at
            ) VALUES (?, ?, ?, 'dsr', 'in_scope', '[{"source":"dsr","fdi":"DSR","fdn":"Discretionary Security Requirement","citations":["DSR Accepted"]}]', 1, 1, 1, 1, 0, 0, ?)
            ON CONFLICT(workspace_id, scf_id) DO UPDATE SET
              source_type = 'dsr', status = 'in_scope', updated_at = excluded.updated_at`,
          )
          .run(`msr_${crypto.randomUUID()}`, workspaceId, scfId, now);
        msrControl = this.db
          .prepare('SELECT * FROM workspace_msr_controls WHERE workspace_id = ? AND scf_id = ?')
          .get(workspaceId, scfId) as Record<string, unknown>;
      } else if (input.decision === 'reject') {
        // Link to SCF Risk Catalog entries (Likely / Possible risks first)
        let riskRows = this.db
          .prepare(
            `SELECT cr.risk_id, rc.risk_name, cr.likelihood
             FROM scf_control_risks cr
             JOIN scf_risk_catalog rc ON rc.risk_id = cr.risk_id
             WHERE cr.scf_id = ? AND cr.likelihood IN ('Likely', 'Possible')
             ORDER BY CASE cr.likelihood WHEN 'Likely' THEN 1 ELSE 2 END, cr.risk_id ASC
             LIMIT 15`,
          )
          .all(scfId) as Array<{ risk_id: string; risk_name: string; likelihood: string }>;

        if (riskRows.length === 0) {
          riskRows = this.db
            .prepare(
              `SELECT cr.risk_id, rc.risk_name, cr.likelihood
               FROM scf_control_risks cr
               JOIN scf_risk_catalog rc ON rc.risk_id = cr.risk_id
               WHERE cr.scf_id = ?
               LIMIT 10`,
            )
            .all(scfId) as Array<{ risk_id: string; risk_name: string; likelihood: string }>;
        }

        const raId = `ra_${crypto.randomUUID()}`;
        const linkedRiskIds = riskRows.map((r) => r.risk_id);
        this.db
          .prepare(
            `INSERT INTO workspace_risk_acceptances (
              id, workspace_id, scf_id, linked_risk_ids_json, justification, status, requested_by, created_at
            ) VALUES (?, ?, ?, ?, ?, 'pending_ciso_signoff', ?, ?)`,
          )
          .run(raId, workspaceId, scfId, JSON.stringify(linkedRiskIds), rejectJustification, user.id, now);

        riskAcceptance = {
          id: raId,
          workspaceId,
          scfId,
          linkedRiskIds,
          linkedRisks: riskRows,
          justification: rejectJustification,
          status: 'pending_ciso_signoff',
          requestedBy: user.id,
          createdAt: now,
        };
      } else if (input.decision === 'compensating') {
        msrControl = this.applyCompensatingControl(workspaceId, scfId, input, user);
      }

      this.audit.log({
        actorUserId: user.id,
        action: `scrms.dsr_${input.decision}`,
        entityType: 'workspace_dsr_evaluation',
        entityId: `${workspaceId}:${scfId}`,
        details: { decision: input.decision, riskAcceptanceId: riskAcceptance?.id ?? null },
      });

      return {
        workspaceId,
        scfId,
        decision: dbDecision,
        msrControl,
        riskAcceptance,
      };
    });

    return execute();
  }

  applyCompensatingControl(
    workspaceId: string,
    scfId: string,
    input: { compensatingControlId?: string; preMappedSlot?: 1 | 2; justification?: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const ctrl = this.db.prepare('SELECT * FROM scf_controls_v5 WHERE scf_id = ?').get(scfId) as
      | Record<string, unknown>
      | undefined;
    if (!ctrl) throw new Error(`SCF control ${scfId} not found`);

    const { compId, justification } = this.resolveCompensatingInput(ctrl, input);

    const now = new Date().toISOString();
    return this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO workspace_msr_controls (
            id, workspace_id, scf_id, source_type, status, provenance_fdis_json,
            compensating_control_id, compensating_justification, locked, updated_at
          ) VALUES (?, ?, ?, 'compensating', 'in_scope', '[]', ?, ?, 0, ?)
          ON CONFLICT(workspace_id, scf_id) DO UPDATE SET
            source_type = 'compensating',
            status = 'in_scope',
            compensating_control_id = excluded.compensating_control_id,
            compensating_justification = excluded.compensating_justification,
            updated_at = excluded.updated_at`,
        )
        .run(`msr_${crypto.randomUUID()}`, workspaceId, scfId, compId, justification, now);

      this.audit.log({
        actorUserId: user.id,
        action: 'scrms.compensating_control_applied',
        entityType: 'workspace_msr_control',
        entityId: `${workspaceId}:${scfId}`,
        details: { compensatingControlId: compId, justification },
      });

      return this.db
        .prepare('SELECT * FROM workspace_msr_controls WHERE workspace_id = ? AND scf_id = ?')
        .get(workspaceId, scfId) as Record<string, unknown>;
    })();
  }

  listRiskAcceptances(workspaceId: string): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare(
        `SELECT ra.*, c.control_name, c.domain_id
         FROM workspace_risk_acceptances ra
         LEFT JOIN scf_controls_v5 c ON c.scf_id = ra.scf_id
         WHERE ra.workspace_id = ?
         ORDER BY ra.created_at DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      scfId: r.scf_id,
      controlName: r.control_name || '',
      domainId: r.domain_id || '',
      linkedRiskIds: JSON.parse(String(r.linked_risk_ids_json || '[]')),
      justification: r.justification,
      status: r.status,
      requestedBy: r.requested_by,
      approvedBy: r.approved_by,
      approvedAt: r.approved_at,
      createdAt: r.created_at,
    }));
  }

  approveRiskAcceptance(workspaceId: string, id: string, user: AuthUser): Record<string, unknown> {
    if (user.role !== 'ciso' && user.role !== 'administrator') {
      throw new Error('Permission denied: CISO or Administrator sign-off is required to approve risk acceptances');
    }
    const existing = this.db
      .prepare('SELECT * FROM workspace_risk_acceptances WHERE id = ? AND workspace_id = ?')
      .get(id, workspaceId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Risk acceptance record not found');

    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE workspace_risk_acceptances SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?")
      .run(user.id, now, id);

    this.audit.log({
      actorUserId: user.id,
      action: 'scrms.risk_acceptance_approved',
      entityType: 'workspace_risk_acceptance',
      entityId: id,
      details: { workspaceId, scfId: existing.scf_id },
    });

    return this.listRiskAcceptances(workspaceId).find((r) => r.id === id)!;
  }

  getMsr(workspaceId: string): Record<string, unknown> {
    const profile = this.getProfile(workspaceId);
    const blsCol = profile.blsColumn;
    const rows = this.db
      .prepare(
        `SELECT m.*, c.domain_id, c.domain_name, c.control_name, c.control_description,
                c.relative_weighting, c.pptdf_applicability, c.${blsCol} AS bls_guidance
         FROM workspace_msr_controls m
         LEFT JOIN scf_controls_v5 c ON c.scf_id = m.scf_id
         WHERE m.workspace_id = ?
         ORDER BY m.scf_id ASC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const items = rows.map((r) => ({
      id: r.id,
      scfId: r.scf_id,
      sourceType: r.source_type,
      status: r.status,
      domainId: r.domain_id,
      domainName: r.domain_name,
      controlName: r.control_name,
      relativeWeighting: Number(r.relative_weighting ?? 5),
      blsGuidance: r.bls_guidance || '',
      provenance: JSON.parse(String(r.provenance_fdis_json || '[]')),
      overrideJustification: r.override_justification || '',
      compensatingControlId: r.compensating_control_id || '',
      compensatingJustification: r.compensating_justification || '',
      pptdf: {
        people: Number(r.pptdf_people) === 1,
        process: Number(r.pptdf_process) === 1,
        technology: Number(r.pptdf_technology) === 1,
        data: Number(r.pptdf_data) === 1,
        facility: Number(r.pptdf_facility) === 1,
      },
      ownerName: r.owner_name || '',
      locked: Number(r.locked) === 1,
      updatedAt: r.updated_at,
    }));

    const inScope = items.filter((i) => i.status === 'in_scope');
    return {
      workspaceId,
      total: items.length,
      inScopeCount: inScope.length,
      mcrCount: inScope.filter((i) => i.sourceType === 'mcr').length,
      dsrAcceptedCount: inScope.filter((i) => i.sourceType === 'dsr').length,
      compensatingCount: inScope.filter((i) => i.sourceType === 'compensating').length,
      manualOverrideCount: inScope.filter((i) => i.sourceType === 'manual_override').length,
      lockedCount: items.filter((i) => i.locked).length,
      items,
    };
  }

  updatePptdf(
    workspaceId: string,
    scfId: string,
    input: {
      people?: boolean;
      process?: boolean;
      technology?: boolean;
      data?: boolean;
      facility?: boolean;
      ownerName?: string;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const existing = this.db
      .prepare('SELECT * FROM workspace_msr_controls WHERE workspace_id = ? AND scf_id = ?')
      .get(workspaceId, scfId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error(`Control ${scfId} is not in workspace MSR`);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE workspace_msr_controls
         SET pptdf_people = ?, pptdf_process = ?, pptdf_technology = ?, pptdf_data = ?, pptdf_facility = ?,
             owner_name = ?, updated_at = ?
         WHERE workspace_id = ? AND scf_id = ?`,
      )
      .run(
        input.people === undefined ? existing.pptdf_people : input.people ? 1 : 0,
        input.process === undefined ? existing.pptdf_process : input.process ? 1 : 0,
        input.technology === undefined ? existing.pptdf_technology : input.technology ? 1 : 0,
        input.data === undefined ? existing.pptdf_data : input.data ? 1 : 0,
        input.facility === undefined ? existing.pptdf_facility : input.facility ? 1 : 0,
        input.ownerName === undefined ? existing.owner_name : input.ownerName,
        now,
        workspaceId,
        scfId,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'scrms.pptdf_updated',
      entityType: 'workspace_msr_control',
      entityId: `${workspaceId}:${scfId}`,
      details: input,
    });

    const updated = this.db
      .prepare('SELECT * FROM workspace_msr_controls WHERE workspace_id = ? AND scf_id = ?')
      .get(workspaceId, scfId) as Record<string, unknown>;
    return {
      scfId: updated.scf_id,
      pptdf: {
        people: Number(updated.pptdf_people) === 1,
        process: Number(updated.pptdf_process) === 1,
        technology: Number(updated.pptdf_technology) === 1,
        data: Number(updated.pptdf_data) === 1,
        facility: Number(updated.pptdf_facility) === 1,
      },
      ownerName: updated.owner_name,
      updatedAt: updated.updated_at,
    };
  }

  lockMsr(workspaceId: string, user: AuthUser): Record<string, unknown> {
    const msrRows = this.db
      .prepare('SELECT * FROM workspace_msr_controls WHERE workspace_id = ? ORDER BY scf_id ASC')
      .all(workspaceId) as Array<Record<string, unknown>>;

    const inScope = msrRows.filter((r) => r.status === 'in_scope');
    const mcrCount = inScope.filter((r) => r.source_type === 'mcr').length;
    const dsrAcceptedCount = inScope.filter((r) => r.source_type === 'dsr').length;
    const compensatingCount = inScope.filter((r) => r.source_type === 'compensating').length;
    const dsrRejectedCount = Number(
      (
        this.db
          .prepare("SELECT COUNT(*) AS c FROM workspace_dsr_evaluations WHERE workspace_id = ? AND decision = 'rejected'")
          .get(workspaceId) as { c: number }
      ).c,
    );

    const lastSnap = this.db
      .prepare('SELECT MAX(version_number) AS max_v FROM workspace_msr_snapshots WHERE workspace_id = ?')
      .get(workspaceId) as { max_v: number | null };
    const versionNumber = Number(lastSnap?.max_v ?? 0) + 1;

    const now = new Date().toISOString();
    const snapshotPayload = {
      workspaceId,
      versionNumber,
      lockedAt: now,
      lockedBy: user.id,
      counts: {
        mcrCount,
        dsrAcceptedCount,
        dsrRejectedCount,
        compensatingCount,
        totalMsrCount: inScope.length,
      },
      controls: inScope.map((r) => ({
        scfId: r.scf_id,
        sourceType: r.source_type,
        compensatingControlId: r.compensating_control_id,
        pptdf: [r.pptdf_people, r.pptdf_process, r.pptdf_technology, r.pptdf_data, r.pptdf_facility],
        ownerName: r.owner_name,
      })),
    };
    const snapshotJson = JSON.stringify(snapshotPayload);
    const snapshotHash = crypto.createHash('sha256').update(snapshotJson).digest('hex');
    const snapId = `msrsnap_${crypto.randomUUID()}`;

    const tx = this.db.transaction(() => {
      this.db
        .prepare('UPDATE workspace_msr_controls SET locked = 1, updated_at = ? WHERE workspace_id = ?')
        .run(now, workspaceId);

      this.db
        .prepare(
          `INSERT INTO workspace_msr_snapshots (
            id, workspace_id, version_number, mcr_count, dsr_accepted_count, dsr_rejected_count,
            compensating_count, total_msr_count, snapshot_hash, snapshot_json, locked_by, locked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          snapId,
          workspaceId,
          versionNumber,
          mcrCount,
          dsrAcceptedCount,
          dsrRejectedCount,
          compensatingCount,
          inScope.length,
          snapshotHash,
          snapshotJson,
          user.id,
          now,
        );
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'scrms.msr_locked',
      entityType: 'workspace_msr_snapshot',
      entityId: snapId,
      details: { workspaceId, versionNumber, totalMsrCount: inScope.length, snapshotHash },
    });

    return {
      id: snapId,
      workspaceId,
      versionNumber,
      mcrCount,
      dsrAcceptedCount,
      dsrRejectedCount,
      compensatingCount,
      totalMsrCount: inScope.length,
      snapshotHash,
      lockedBy: user.id,
      lockedAt: now,
    };
  }

  listSnapshots(workspaceId: string): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare('SELECT * FROM workspace_msr_snapshots WHERE workspace_id = ? ORDER BY version_number DESC')
      .all(workspaceId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      versionNumber: Number(r.version_number),
      mcrCount: Number(r.mcr_count),
      dsrAcceptedCount: Number(r.dsr_accepted_count),
      dsrRejectedCount: Number(r.dsr_rejected_count),
      compensatingCount: Number(r.compensating_count),
      totalMsrCount: Number(r.total_msr_count),
      snapshotHash: r.snapshot_hash,
      lockedBy: r.locked_by,
      lockedAt: r.locked_at,
    }));
  }

  // ============================================================================
  // Gap & SCR-CMM (L0-L5) Maturity Workbench & Centralized SDPs
  // ============================================================================

  listMaturity(
    workspaceId: string,
    query: { domainId?: string; scopedOnly?: boolean; limit?: number; offset?: number } = {},
  ): Record<string, unknown> {
    const profile = this.getProfile(workspaceId);
    const conditions: string[] = [];
    const bindings: unknown[] = [workspaceId];
    let joinClause = `LEFT JOIN workspace_maturity_assessments m ON m.scf_id = c.scf_id AND m.workspace_id = ?`;

    if (query.scopedOnly) {
      joinClause += ` INNER JOIN workspace_msr_controls msr ON msr.scf_id = c.scf_id AND msr.workspace_id = ? AND msr.status = 'in_scope'`;
      bindings.push(workspaceId);
    }
    if (query.domainId) {
      conditions.push('c.domain_id = ?');
      bindings.push(query.domainId);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = Number(
      (
        this.db
          .prepare(`SELECT COUNT(*) AS c FROM scf_controls_v5 c ${joinClause} ${where}`)
          .get(...bindings) as { c: number }
      ).c,
    );

    const limit = Math.min(200, Math.max(1, query.limit ?? 50));
    const offset = Math.max(0, query.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT c.scf_id, c.domain_id, c.domain_name, c.control_name, c.control_description,
                c.cmm_l0, c.cmm_l1, c.cmm_l2, c.cmm_l3, c.cmm_l4, c.cmm_l5,
                m.people_level, m.process_level, m.technology_level, m.overall_level,
                m.target_level, m.gap_notes, m.assessed_by, m.assessed_at
         FROM scf_controls_v5 c
         ${joinClause}
         ${where}
         ORDER BY (m.assessed_at IS NULL) ASC, m.assessed_at DESC, c.scf_id ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...bindings, limit, offset) as Array<Record<string, unknown>>;

    return {
      workspaceId,
      targetMaturityDefault: profile.targetMaturity,
      total,
      limit,
      offset,
      items: rows.map((r) => ({
        scfId: r.scf_id,
        domainId: r.domain_id,
        domainName: r.domain_name,
        controlName: r.control_name,
        cmmCriteria: {
          l0: r.cmm_l0 || '',
          l1: r.cmm_l1 || '',
          l2: r.cmm_l2 || '',
          l3: r.cmm_l3 || '',
          l4: r.cmm_l4 || '',
          l5: r.cmm_l5 || '',
        },
        assessment: r.assessed_at
          ? {
              peopleLevel: Number(r.people_level),
              processLevel: Number(r.process_level),
              technologyLevel: Number(r.technology_level),
              overallLevel: Number(r.overall_level),
              targetLevel: Number(r.target_level),
              gapNotes: r.gap_notes || '',
              assessedBy: r.assessed_by,
              assessedAt: r.assessed_at,
            }
          : null,
      })),
      attribution: SCF_CC_BY_ND_ATTRIBUTION,
    };
  }

  upsertMaturity(
    workspaceId: string,
    scfId: string,
    input: {
      peopleLevel: number;
      processLevel: number;
      technologyLevel: number;
      targetLevel?: number;
      gapNotes?: string;
    },
    user: AuthUser,
  ): Record<string, unknown> {
    const levels: Array<[string, number]> = [
      ['peopleLevel', input.peopleLevel],
      ['processLevel', input.processLevel],
      ['technologyLevel', input.technologyLevel],
    ];
    if (input.targetLevel !== undefined) {
      levels.push(['targetLevel', input.targetLevel]);
    }
    for (const [name, val] of levels) {
      if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > 5) {
        throw new Error(`Invalid SCR-CMM maturity level for ${name}: must be an integer between 0 and 5`);
      }
    }

    const ctrl = this.db.prepare('SELECT scf_id, cmm_l0, cmm_l1, cmm_l2, cmm_l3, cmm_l4, cmm_l5 FROM scf_controls_v5 WHERE scf_id = ?').get(scfId) as
      | Record<string, unknown>
      | undefined;
    if (!ctrl) throw new Error(`SCF control ${scfId} not found`);

    const overall = Number(((input.peopleLevel + input.processLevel + input.technologyLevel) / 3).toFixed(2));
    const profile = this.getProfile(workspaceId);
    const targetLevel = input.targetLevel ?? profile.targetMaturity;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO workspace_maturity_assessments (
          id, workspace_id, scf_id, people_level, process_level, technology_level,
          overall_level, target_level, gap_notes, assessed_by, assessed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(workspace_id, scf_id) DO UPDATE SET
          people_level = excluded.people_level,
          process_level = excluded.process_level,
          technology_level = excluded.technology_level,
          overall_level = excluded.overall_level,
          target_level = excluded.target_level,
          gap_notes = excluded.gap_notes,
          assessed_by = excluded.assessed_by,
          assessed_at = excluded.assessed_at`,
      )
      .run(
        `mat_${crypto.randomUUID()}`,
        workspaceId,
        scfId,
        input.peopleLevel,
        input.processLevel,
        input.technologyLevel,
        overall,
        targetLevel,
        input.gapNotes ?? '',
        user.id,
        now,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'assessments.maturity_updated',
      entityType: 'workspace_maturity_assessment',
      entityId: `${workspaceId}:${scfId}`,
      details: { peopleLevel: input.peopleLevel, processLevel: input.processLevel, technologyLevel: input.technologyLevel, overall, targetLevel },
    });

    return {
      workspaceId,
      scfId,
      peopleLevel: input.peopleLevel,
      processLevel: input.processLevel,
      technologyLevel: input.technologyLevel,
      overallLevel: overall,
      targetLevel,
      gap: Number(Math.max(0, targetLevel - overall).toFixed(2)),
      gapNotes: input.gapNotes ?? '',
      cmmCriteria: {
        l0: ctrl.cmm_l0 || '',
        l1: ctrl.cmm_l1 || '',
        l2: ctrl.cmm_l2 || '',
        l3: ctrl.cmm_l3 || '',
        l4: ctrl.cmm_l4 || '',
        l5: ctrl.cmm_l5 || '',
      },
      assessedBy: user.id,
      assessedAt: now,
    };
  }

  getMaturitySummary(workspaceId: string): Record<string, unknown> {
    const profile = this.getProfile(workspaceId);
    const domainRows = this.db
      .prepare(
        `SELECT d.identifier AS domain_id, d.domain_name,
                COUNT(m.id) AS assessed_count,
                AVG(m.overall_level) AS avg_overall,
                AVG(m.target_level) AS avg_target
         FROM scf_domains d
         LEFT JOIN scf_controls_v5 c ON c.domain_id = d.identifier
         LEFT JOIN workspace_maturity_assessments m ON m.scf_id = c.scf_id AND m.workspace_id = ?
         GROUP BY d.identifier, d.domain_name
         ORDER BY d.domain_number ASC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const assessedTotal = domainRows.reduce((s, r) => s + Number(r.assessed_count ?? 0), 0);
    const scoredDomains = domainRows.filter((r) => Number(r.assessed_count ?? 0) > 0);
    const overallAvg =
      scoredDomains.length > 0
        ? Number((scoredDomains.reduce((s, r) => s + Number(r.avg_overall ?? 0), 0) / scoredDomains.length).toFixed(2))
        : 0;

    return {
      workspaceId,
      targetMaturity: profile.targetMaturity,
      assessedControlsCount: assessedTotal,
      overallAverageMaturity: overallAvg,
      domains: domainRows.map((r) => ({
        domainId: r.domain_id,
        domainName: r.domain_name,
        assessedCount: Number(r.assessed_count ?? 0),
        averageLevel: r.avg_overall !== null ? Number(Number(r.avg_overall).toFixed(2)) : 0,
        targetLevel: r.avg_target !== null ? Number(Number(r.avg_target).toFixed(2)) : profile.targetMaturity,
      })),
    };
  }

  listSdps(workspaceId: string): Array<Record<string, unknown>> {
    const rows = this.db
      .prepare('SELECT * FROM workspace_sdps WHERE workspace_id = ? ORDER BY sdp_key ASC')
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      sdpKey: r.sdp_key,
      scfId: r.scf_id,
      label: r.label,
      value: r.value,
      recommendedDefault: r.recommended_default,
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
    }));
  }

  upsertSdp(
    workspaceId: string,
    sdpKey: string,
    input: { label?: string; value: string; scfId?: string; recommendedDefault?: string },
    user: AuthUser,
  ): Record<string, unknown> {
    const cleanKey = sdpKey.trim().replace(/[^a-zA-Z0-9_.-]/g, '_');
    if (!cleanKey) throw new Error('Invalid SDP key');
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO workspace_sdps (
          id, workspace_id, sdp_key, scf_id, label, value, recommended_default, updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(workspace_id, sdp_key) DO UPDATE SET
          scf_id = excluded.scf_id,
          label = excluded.label,
          value = excluded.value,
          recommended_default = excluded.recommended_default,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`,
      )
      .run(
        `sdp_${crypto.randomUUID()}`,
        workspaceId,
        cleanKey,
        input.scfId ?? '',
        input.label ?? cleanKey,
        input.value,
        input.recommendedDefault ?? '',
        user.id,
        now,
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'assessments.sdp_upserted',
      entityType: 'workspace_sdp',
      entityId: `${workspaceId}:${cleanKey}`,
      details: { sdpKey: cleanKey, value: input.value },
    });

    return this.listSdps(workspaceId).find((s) => s.sdpKey === cleanKey)!;
  }

  deleteSdp(workspaceId: string, sdpKey: string, user: AuthUser): { deleted: boolean } {
    const res = this.db
      .prepare('DELETE FROM workspace_sdps WHERE workspace_id = ? AND sdp_key = ?')
      .run(workspaceId, sdpKey);
    if (res.changes > 0) {
      this.audit.log({
        actorUserId: user.id,
        action: 'assessments.sdp_deleted',
        entityType: 'workspace_sdp',
        entityId: `${workspaceId}:${sdpKey}`,
      });
    }
    return { deleted: res.changes > 0 };
  }

  getSdpVariableMap(workspaceId: string): Record<string, string> {
    const ws = this.db.prepare('SELECT name FROM workspaces WHERE id = ?').get(workspaceId) as
      | { name: string }
      | undefined;
    const vars: Record<string, string> = {
      org_name: ws?.name || 'Organization',
      'sdp.password_length': '14 characters',
      'sdp.mfa_policy': 'Phishing-resistant FIDO2/WebAuthn MFA for all privileged and remote accounts',
      'sdp.log_retention_days': '365 days hot / 7 years archived',
      'sdp.review_cadence': 'Annual (or upon significant system change)',
      'sdp.incident_sla_hours': '4 hours for Critical / 24 hours for High',
    };

    const sdps = this.db
      .prepare('SELECT sdp_key, value FROM workspace_sdps WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ sdp_key: string; value: string }>;

    for (const row of sdps) {
      if (row.sdp_key === 'org_name') {
        vars.org_name = row.value;
      }
      vars[`sdp.${row.sdp_key}`] = row.value;
      vars[row.sdp_key] = row.value;
    }

    return vars;
  }
}
