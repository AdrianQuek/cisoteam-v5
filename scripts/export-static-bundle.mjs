#!/usr/bin/env node
/**
 * Exports the verified SCF 2026.3 catalog + clean-room policy bundles + CMMC/SPRS reference data
 * from apps/api/data/cisoteam.db into apps/web/public/data/scf-2026-3-static.json
 * for the 100% self-contained GitHub Pages static edition of CISOTeam v5.0.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const dbPath = path.join(root, 'apps/api/data/cisoteam.db');
const outDir = path.join(root, 'apps/web/public/data');
const outFile = path.join(outDir, 'scf-2026-3-static.json');

if (!fs.existsSync(dbPath)) {
  console.error(`Database not found at ${dbPath}. Run "pnpm --filter @cisoteam/api db:reset" first.`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const db = new DatabaseSync(dbPath, { open: true, readOnly: true });

const domains = db
  .prepare('SELECT domain_number, domain_name, identifier, scr_principles, principle_intent FROM scf_domains ORDER BY domain_number ASC')
  .all();

const focalDocuments = db
  .prepare('SELECT fdi, fdn, geography, source, scf_column_header FROM scf_focal_documents ORDER BY fdn ASC')
  .all();

// Top 15 high-interest frameworks for compact per-control crosswalks in static mode
const TOP_FDIS = new Set([
  'general-aicpa-tsc-2017-2022',
  'general-iso-27001-v2022',
  'general-iso-42001-v2023',
  'general-nist-csf-2-0',
  'usa-federal-nist-800-53-r5',
  'usa-federal-nist-800-171-r2',
  'usa-federal-dow-cmmc-2-level-1',
  'usa-federal-dow-cmmc-2-level-2',
  'usa-federal-hipaa-security-rule',
  'emea-eu-gdpr',
  'emea-eu-ai-act',
  'emea-eu-dora',
  'emea-eu-nis2',
  'general-pci-dss-v4-0-1',
  'apac-sg-mas-trm-2021',
]);

const mappingRows = db
  .prepare('SELECT scf_id, fdi, citation_code FROM scf_control_mappings')
  .all();

const fdiByScf = new Map();
const cmmcByScf = new Map();
for (const m of mappingRows) {
  if (TOP_FDIS.has(m.fdi)) {
    const arr = fdiByScf.get(m.scf_id) || [];
    if (!arr.includes(m.fdi)) arr.push(m.fdi);
    fdiByScf.set(m.scf_id, arr);
  }
  if (m.fdi === 'usa-federal-dow-cmmc-2-level-1' || m.fdi === 'usa-federal-dow-cmmc-2-level-2') {
    const arr = cmmcByScf.get(m.scf_id) || [];
    arr.push({ fdi: m.fdi, code: String(m.citation_code).replace(/^([A-Z]{2})L2\.-/, '$1.L2-') });
    cmmcByScf.set(m.scf_id, arr);
  }
}

const controlsRaw = db
  .prepare(
    `SELECT scf_id, domain_id, domain_name, control_name, control_description, control_question,
            relative_weighting, pptdf_applicability, nist_csf_function,
            scrm_tier1, scrm_tier2, scrm_tier3,
            comp1_id, comp1_name, comp2_id, comp2_name,
            cmm_l0, cmm_l1, cmm_l2, cmm_l3, cmm_l4, cmm_l5,
            core_scrms, core_ai_enabled_ops, core_ai_model_deploy,
            core_esp_l1, core_esp_l2, core_esp_l3, core_fundamentals,
            core_mad, core_mso_l1, core_mso_l2, core_mso_l3
     FROM scf_controls_v5
     ORDER BY scf_id ASC`,
  )
  .all();

const controls = controlsRaw.map((c) => {
  const bundles = [];
  if (c.core_scrms) bundles.push('core_scrms');
  if (c.core_ai_enabled_ops) bundles.push('core_ai_enabled_ops');
  if (c.core_ai_model_deploy) bundles.push('core_ai_model_deploy');
  if (c.core_esp_l1) bundles.push('core_esp_l1');
  if (c.core_esp_l2) bundles.push('core_esp_l2');
  if (c.core_esp_l3) bundles.push('core_esp_l3');
  if (c.core_fundamentals) bundles.push('core_fundamentals');
  if (c.core_mad) bundles.push('core_mad');
  if (c.core_mso_l1) bundles.push('core_mso_l1');
  if (c.core_mso_l2) bundles.push('core_mso_l2');
  if (c.core_mso_l3) bundles.push('core_mso_l3');
  return {
    id: c.scf_id,
    d: c.domain_id,
    dn: c.domain_name,
    n: c.control_name,
    desc: String(c.control_description || '').slice(0, 420),
    q: String(c.control_question || '').slice(0, 220),
    w: Number(c.relative_weighting ?? 5),
    pptdf: c.pptdf_applicability || '',
    csf: c.nist_csf_function || '',
    scrm: [c.scrm_tier1 ? 1 : 0, c.scrm_tier2 ? 1 : 0, c.scrm_tier3 ? 1 : 0],
    comp1: c.comp1_id ? [c.comp1_id, c.comp1_name || ''] : null,
    comp2: c.comp2_id ? [c.comp2_id, c.comp2_name || ''] : null,
    b: bundles,
    fdis: fdiByScf.get(c.scf_id) || [],
    cmmc: cmmcByScf.get(c.scf_id) || [],
  };
});

const erls = db
  .prepare(
    `SELECT erl_id, seq_num, area_of_focus, artifact_name, artifact_description, scf_control_mappings_json, cmmc_l2_control
     FROM scf_erls ORDER BY seq_num ASC`,
  )
  .all()
  .map((e) => ({
    erlId: e.erl_id,
    seqNum: Number(e.seq_num),
    areaOfFocus: e.area_of_focus,
    artifactName: e.artifact_name,
    artifactDescription: String(e.artifact_description || '').slice(0, 220),
    scfControlMappings: JSON.parse(String(e.scf_control_mappings_json || '[]')),
    cmmcL2Control: e.cmmc_l2_control || '',
  }));

// Export all 58 CMMC L1 AOs + up to 320 representative AOs across all 34 domains
const cmmcL1Aos = db
  .prepare(
    `SELECT a.ao_id, a.scf_id, a.ao_statement, a.cmmc_l1_ao, a.scr_cap_ar, a.asset_type, a.reciprocal_aos, c.control_name, c.domain_id
     FROM scf_assessment_objectives a
     LEFT JOIN scf_controls_v5 c ON c.scf_id = a.scf_id
     WHERE a.cmmc_l1_ao <> ''
     ORDER BY a.ao_id ASC`,
  )
  .all();

const sampleAos = db
  .prepare(
    `SELECT a.ao_id, a.scf_id, a.ao_statement, a.cmmc_l1_ao, a.scr_cap_ar, a.asset_type, a.reciprocal_aos, c.control_name, c.domain_id
     FROM scf_assessment_objectives a
     JOIN scf_controls_v5 c ON c.scf_id = a.scf_id
     WHERE c.core_fundamentals = 1 OR c.scf_id IN ('GOV-01','IAC-01','AAT-01','CRY-01','MON-01','OPS-01','RSK-01','IRO-01','TDA-01')
     ORDER BY a.ao_id ASC
     LIMIT 320`,
  )
  .all();

const risks = db
  .prepare('SELECT risk_id, risk_grouping, risk_name, description, nist_csf_function FROM scf_risk_catalog ORDER BY risk_id ASC')
  .all();

const threats = db
  .prepare('SELECT threat_id, threat_grouping, threat_name, description FROM scf_threat_catalog ORDER BY threat_id ASC')
  .all();

const bundles = db.prepare('SELECT * FROM policy_bundles ORDER BY code ASC').all();
const templates = db.prepare('SELECT * FROM policy_templates ORDER BY template_code ASC').all();

const totalAosCount = Number(db.prepare('SELECT COUNT(*) AS c FROM scf_assessment_objectives').get().c);
const totalPrivacyCount = Number(db.prepare('SELECT COUNT(*) AS c FROM scf_privacy_principles').get().c);

const payload = {
  meta: {
    version: '5.0.0',
    scfVersion: '2026.3',
    attribution: 'Secure Controls Framework (SCF) 2026.3 — © Secure Controls Framework Council, LLC (CC BY-ND 4.0)',
    counts: {
      controls: controls.length,
      domains: domains.length,
      focalDocuments: focalDocuments.length,
      erls: erls.length,
      aos: totalAosCount,
      cmmcL1Aos: cmmcL1Aos.length,
      risks: risks.length,
      threats: threats.length,
      privacyPrinciples: totalPrivacyCount,
      coreFundamentals: controls.filter((c) => c.b.includes('core_fundamentals')).length,
    },
    exportedAt: new Date().toISOString(),
  },
  domains,
  focalDocuments,
  controls,
  erls,
  cmmcL1Aos,
  sampleAos,
  risks,
  threats,
  policyBundles: bundles.map((b) => ({
    id: b.id,
    code: b.code,
    name: b.name,
    description: b.description,
    version: b.version,
    licenseNotice: b.license_notice,
    templates: templates
      .filter((t) => t.bundle_id === b.id)
      .map((t) => ({
        id: t.id,
        templateCode: t.template_code,
        title: t.title,
        docType: t.doc_type,
        scfDomain: t.scf_domain,
        mappedScfIds: JSON.parse(String(t.mapped_scf_ids_json || '[]')),
        contentMarkdown: t.content_markdown,
        templateVersion: Number(t.template_version),
      })),
  })),
};

fs.writeFileSync(outFile, JSON.stringify(payload));
const sizeMb = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(2);
console.log(`Exported ${outFile} (${sizeMb} MB):`, payload.meta.counts);
db.close();
