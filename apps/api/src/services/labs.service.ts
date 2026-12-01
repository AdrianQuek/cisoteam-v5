import crypto from 'node:crypto';
import JSZip from 'jszip';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import {
  sanitizeFtsQuery,
  tokenizeForSimilarity,
  cosineSimilarity,
} from './reasoning-engine.service.js';

const MS_PER_DAY = 86_400_000;

/**
 * Authoritative NIST SP 800-171 Rev 2 DoD Assessment Methodology v1.2.1 SPRS point weights:
 * 44 x 5 pts (220) + 14 x 3 pts (42) + 51 x 1 pt (51) + 1 x 0 pt (3.12.4 SSP) = 313 max deduction.
 * All 110 Met = +110; All 110 Not Met = 110 - 313 = -203.
 */
export interface SprsPracticeWeight {
  practiceId: string;
  family: string;
  weight: number;
  partialDeduction?: number;
}

export const NIST_800_171_SPRS_WEIGHTS: readonly SprsPracticeWeight[] = [
  // 3.1 Access Control (22 practices: 9x5, 1x3, 12x1)
  { practiceId: '3.1.1', family: 'AC', weight: 5 },
  { practiceId: '3.1.2', family: 'AC', weight: 5 },
  { practiceId: '3.1.3', family: 'AC', weight: 1 },
  { practiceId: '3.1.4', family: 'AC', weight: 1 },
  { practiceId: '3.1.5', family: 'AC', weight: 3 },
  { practiceId: '3.1.6', family: 'AC', weight: 1 },
  { practiceId: '3.1.7', family: 'AC', weight: 1 },
  { practiceId: '3.1.8', family: 'AC', weight: 1 },
  { practiceId: '3.1.9', family: 'AC', weight: 1 },
  { practiceId: '3.1.10', family: 'AC', weight: 1 },
  { practiceId: '3.1.11', family: 'AC', weight: 1 },
  { practiceId: '3.1.12', family: 'AC', weight: 5 },
  { practiceId: '3.1.13', family: 'AC', weight: 5 },
  { practiceId: '3.1.14', family: 'AC', weight: 5 },
  { practiceId: '3.1.15', family: 'AC', weight: 1 },
  { practiceId: '3.1.16', family: 'AC', weight: 5 },
  { practiceId: '3.1.17', family: 'AC', weight: 5 },
  { practiceId: '3.1.18', family: 'AC', weight: 5 },
  { practiceId: '3.1.19', family: 'AC', weight: 5 },
  { practiceId: '3.1.20', family: 'AC', weight: 1 },
  { practiceId: '3.1.21', family: 'AC', weight: 1 },
  { practiceId: '3.1.22', family: 'AC', weight: 1 },
  // 3.2 Awareness & Training (3 practices: 2x5, 1x1)
  { practiceId: '3.2.1', family: 'AT', weight: 5 },
  { practiceId: '3.2.2', family: 'AT', weight: 5 },
  { practiceId: '3.2.3', family: 'AT', weight: 1 },
  // 3.3 Audit & Accountability (9 practices: 2x5, 1x3, 6x1)
  { practiceId: '3.3.1', family: 'AU', weight: 5 },
  { practiceId: '3.3.2', family: 'AU', weight: 3 },
  { practiceId: '3.3.3', family: 'AU', weight: 1 },
  { practiceId: '3.3.4', family: 'AU', weight: 1 },
  { practiceId: '3.3.5', family: 'AU', weight: 5 },
  { practiceId: '3.3.6', family: 'AU', weight: 1 },
  { practiceId: '3.3.7', family: 'AU', weight: 1 },
  { practiceId: '3.3.8', family: 'AU', weight: 1 },
  { practiceId: '3.3.9', family: 'AU', weight: 1 },
  // 3.4 Configuration Management (9 practices: 6x5, 3x1)
  { practiceId: '3.4.1', family: 'CM', weight: 5 },
  { practiceId: '3.4.2', family: 'CM', weight: 5 },
  { practiceId: '3.4.3', family: 'CM', weight: 1 },
  { practiceId: '3.4.4', family: 'CM', weight: 1 },
  { practiceId: '3.4.5', family: 'CM', weight: 5 },
  { practiceId: '3.4.6', family: 'CM', weight: 5 },
  { practiceId: '3.4.7', family: 'CM', weight: 5 },
  { practiceId: '3.4.8', family: 'CM', weight: 5 },
  { practiceId: '3.4.9', family: 'CM', weight: 1 },
  // 3.5 Identification & Authentication (11 practices: 4x5, 7x1)
  { practiceId: '3.5.1', family: 'IA', weight: 5 },
  { practiceId: '3.5.2', family: 'IA', weight: 5 },
  { practiceId: '3.5.3', family: 'IA', weight: 5, partialDeduction: 3 },
  { practiceId: '3.5.4', family: 'IA', weight: 1 },
  { practiceId: '3.5.5', family: 'IA', weight: 1 },
  { practiceId: '3.5.6', family: 'IA', weight: 1 },
  { practiceId: '3.5.7', family: 'IA', weight: 1 },
  { practiceId: '3.5.8', family: 'IA', weight: 1 },
  { practiceId: '3.5.9', family: 'IA', weight: 1 },
  { practiceId: '3.5.10', family: 'IA', weight: 5 },
  { practiceId: '3.5.11', family: 'IA', weight: 1 },
  // 3.6 Incident Response (3 practices: 2x5, 1x1)
  { practiceId: '3.6.1', family: 'IR', weight: 5 },
  { practiceId: '3.6.2', family: 'IR', weight: 5 },
  { practiceId: '3.6.3', family: 'IR', weight: 1 },
  // 3.7 Maintenance (6 practices: 2x5, 2x3, 2x1)
  { practiceId: '3.7.1', family: 'MA', weight: 3 },
  { practiceId: '3.7.2', family: 'MA', weight: 5 },
  { practiceId: '3.7.3', family: 'MA', weight: 1 },
  { practiceId: '3.7.4', family: 'MA', weight: 3 },
  { practiceId: '3.7.5', family: 'MA', weight: 5 },
  { practiceId: '3.7.6', family: 'MA', weight: 1 },
  // 3.8 Media Protection (9 practices: 1x5, 3x3, 5x1)
  { practiceId: '3.8.1', family: 'MP', weight: 3 },
  { practiceId: '3.8.2', family: 'MP', weight: 3 },
  { practiceId: '3.8.3', family: 'MP', weight: 5 },
  { practiceId: '3.8.4', family: 'MP', weight: 1 },
  { practiceId: '3.8.5', family: 'MP', weight: 1 },
  { practiceId: '3.8.6', family: 'MP', weight: 1 },
  { practiceId: '3.8.7', family: 'MP', weight: 3 },
  { practiceId: '3.8.8', family: 'MP', weight: 1 },
  { practiceId: '3.8.9', family: 'MP', weight: 1 },
  // 3.9 Personnel Security (2 practices: 1x5, 1x3)
  { practiceId: '3.9.1', family: 'PS', weight: 3 },
  { practiceId: '3.9.2', family: 'PS', weight: 5 },
  // 3.10 Physical Protection (6 practices: 2x5, 4x1)
  { practiceId: '3.10.1', family: 'PE', weight: 5 },
  { practiceId: '3.10.2', family: 'PE', weight: 5 },
  { practiceId: '3.10.3', family: 'PE', weight: 1 },
  { practiceId: '3.10.4', family: 'PE', weight: 1 },
  { practiceId: '3.10.5', family: 'PE', weight: 1 },
  { practiceId: '3.10.6', family: 'PE', weight: 1 },
  // 3.11 Risk Assessment (3 practices: 1x5, 1x3, 1x1)
  { practiceId: '3.11.1', family: 'RA', weight: 3 },
  { practiceId: '3.11.2', family: 'RA', weight: 5 },
  { practiceId: '3.11.3', family: 'RA', weight: 1 },
  // 3.12 Security Assessment (4 practices: 1x5, 2x3, 1x0 [3.12.4 SSP])
  { practiceId: '3.12.1', family: 'CA', weight: 3 },
  { practiceId: '3.12.2', family: 'CA', weight: 3 },
  { practiceId: '3.12.3', family: 'CA', weight: 5 },
  { practiceId: '3.12.4', family: 'CA', weight: 0 },
  // 3.13 System & Communications Protection (16 practices: 6x5, 1x3, 9x1)
  { practiceId: '3.13.1', family: 'SC', weight: 5 },
  { practiceId: '3.13.2', family: 'SC', weight: 5 },
  { practiceId: '3.13.3', family: 'SC', weight: 1 },
  { practiceId: '3.13.4', family: 'SC', weight: 1 },
  { practiceId: '3.13.5', family: 'SC', weight: 5 },
  { practiceId: '3.13.6', family: 'SC', weight: 5 },
  { practiceId: '3.13.7', family: 'SC', weight: 1 },
  { practiceId: '3.13.8', family: 'SC', weight: 3 },
  { practiceId: '3.13.9', family: 'SC', weight: 1 },
  { practiceId: '3.13.10', family: 'SC', weight: 1 },
  { practiceId: '3.13.11', family: 'SC', weight: 5, partialDeduction: 3 },
  { practiceId: '3.13.12', family: 'SC', weight: 1 },
  { practiceId: '3.13.13', family: 'SC', weight: 1 },
  { practiceId: '3.13.14', family: 'SC', weight: 1 },
  { practiceId: '3.13.15', family: 'SC', weight: 5 },
  { practiceId: '3.13.16', family: 'SC', weight: 1 },
  // 3.14 System & Information Integrity (7 practices: 5x5, 2x3)
  { practiceId: '3.14.1', family: 'SI', weight: 5 },
  { practiceId: '3.14.2', family: 'SI', weight: 5 },
  { practiceId: '3.14.3', family: 'SI', weight: 3 },
  { practiceId: '3.14.4', family: 'SI', weight: 5 },
  { practiceId: '3.14.5', family: 'SI', weight: 3 },
  { practiceId: '3.14.6', family: 'SI', weight: 5 },
  { practiceId: '3.14.7', family: 'SI', weight: 5 },
];

const CMMC_L1_FAR_TO_NIST: Record<string, string[]> = {
  'AC.L1-B.1.I': ['3.1.1'],
  'AC.L1-B.1.II': ['3.1.2'],
  'AC.L1-B.1.III': ['3.1.20'],
  'AC.L1-B.1.IV': ['3.1.22'],
  'IA.L1-B.1.V': ['3.5.1'],
  'IA.L1-B.1.VI': ['3.5.2'],
  'MP.L1-B.1.VII': ['3.8.3'],
  'PE.L1-B.1.VIII': ['3.10.1'],
  'PE.L1-B.1.IX': ['3.10.3', '3.10.4', '3.10.5'],
  'SC.L1-B.1.X': ['3.13.1'],
  'SC.L1-B.1.XI': ['3.13.5'],
  'SI.L1-B.1.XII': ['3.14.1'],
  'SI.L1-B.1.XIII': ['3.14.2'],
  'SI.L1-B.1.XIV': ['3.14.4'],
  'SI.L1-B.1.XV': ['3.14.5'],
};

export class LabsService {
  constructor(
    private db: Db,
    private audit: AuditService,
  ) {}

  private async extractPolicyText(content?: string, docxBase64?: string): Promise<string> {
    if (docxBase64) {
      const buf = Buffer.from(docxBase64, 'base64');
      const zip = await JSZip.loadAsync(buf);
      const docXml = await zip.file('word/document.xml')?.async('string');
      if (docXml) {
        return docXml
          .replace(/<\/w:p>/g, '\n\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n[ \t]+/g, '\n')
          .replace(/[ \t]+/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      }
    }
    return (content || '').trim();
  }

  private segmentClauses(text: string): string[] {
    const blocks = text
      .split(/\r?\n\s*\r?\n|\r?\n(?=#{1,6}\s|\d+\.\s|[-*]\s)/)
      .map((b) => b.replace(/^#{1,6}\s*/, '').trim())
      .filter((b) => b.length >= 12);

    if (blocks.length > 0) return blocks.slice(0, 80);

    // Fallback to sentence splitting for single-paragraph policies
    return text
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12)
      .slice(0, 80);
  }

  private mapClauseToScfControls(clauseText: string, topK = 3) {
    const ftsQuery = sanitizeFtsQuery(clauseText);
    const clauseTokens = tokenizeForSimilarity(clauseText);
    if (!ftsQuery || clauseTokens.length === 0) return [];

    let candidates: Array<Record<string, unknown>> = [];
    try {
      candidates = this.db
        .prepare(
          `SELECT c.scf_id, c.domain_id, c.domain_name, c.control_name, c.control_description,
                  c.control_question, bm25(scf_controls_fts) AS rank
           FROM scf_controls_fts
           JOIN scf_controls_v5 c ON c.scf_id = scf_controls_fts.scf_id
           WHERE scf_controls_fts MATCH ?
           ORDER BY rank ASC
           LIMIT 12`,
        )
        .all(ftsQuery) as Array<Record<string, unknown>>;
    } catch {
      candidates = [];
    }

    const scored = candidates.map((c) => {
      const scfId = String(c.scf_id);
      const docText = `${scfId} ${String(c.domain_name)} ${String(c.control_name)} ${String(c.control_description)} ${String(c.control_question || '')}`;
      const sim = cosineSimilarity(clauseTokens, tokenizeForSimilarity(docText));
      const absRank = Math.abs(Number(c.rank ?? 0));
      const bm25Score = absRank / (absRank + 5);
      const confidence = Number(Math.min(0.99, Math.max(0.15, sim * 0.65 + bm25Score * 0.35)).toFixed(3));
      return {
        scfId,
        controlName: String(c.control_name),
        domainId: String(c.domain_id),
        domainName: String(c.domain_name),
        confidence,
      };
    });

    scored.sort((a, b) => b.confidence - a.confidence);
    return scored.slice(0, topK);
  }

  // ==========================================================================
  // LAB 1: SCF POLICY MAPPER
  // ==========================================================================

  async analyzeScfPolicy(
    workspaceId: string,
    input: { title?: string; content?: string; docxBase64?: string },
    actor: AuthUser,
  ) {
    const title = input.title || 'Uploaded Policy Document';
    const rawText = await this.extractPolicyText(input.content, input.docxBase64);
    if (!rawText) {
      throw new Error('Policy content or docxBase64 is required');
    }

    const clauses = this.segmentClauses(rawText);
    const mappings: Array<{
      clauseIndex: number;
      clauseText: string;
      scfId: string;
      controlName: string;
      domainId: string;
      domainName: string;
      confidence: number;
    }> = [];
    const unmappedGaps: Array<{ clauseIndex: number; clauseText: string; reason: string }> = [];
    const domainAgg = new Map<string, { domainId: string; domainName: string; count: number; totalConf: number }>();

    clauses.forEach((clauseText, clauseIndex) => {
      const matches = this.mapClauseToScfControls(clauseText, 2);
      if (matches.length === 0 || matches[0].confidence < 0.2) {
        unmappedGaps.push({
          clauseIndex,
          clauseText,
          reason: 'No high-confidence SCF 2026.3 control match found — review for custom control or policy clarification.',
        });
        return;
      }
      for (const m of matches) {
        mappings.push({
          clauseIndex,
          clauseText,
          ...m,
        });
        const agg = domainAgg.get(m.domainId) ?? {
          domainId: m.domainId,
          domainName: m.domainName,
          count: 0,
          totalConf: 0,
        };
        agg.count += 1;
        agg.totalConf += m.confidence;
        domainAgg.set(m.domainId, agg);
      }
    });

    const domainHeatmap = Array.from(domainAgg.values())
      .map((d) => ({
        domainId: d.domainId,
        domainName: d.domainName,
        matchedControls: d.count,
        avgConfidence: Number((d.totalConf / d.count).toFixed(3)),
      }))
      .sort((a, b) => b.matchedControls - a.matchedControls);

    const runId = `lab_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const result = {
      runId,
      title,
      clauseCount: clauses.length,
      clauses: clauses.map((text, index) => ({ index, text })),
      mappings,
      domainHeatmap,
      unmappedGaps,
      uniqueControlsMatched: new Set(mappings.map((m) => m.scfId)).size,
    };

    this.db
      .prepare(
        `INSERT INTO labs_runs (id, workspace_id, lab_type, title, input_json, output_json, promoted_to_workspace, created_by, created_at)
         VALUES (?, ?, 'scf_policy_mapper', ?, ?, ?, 0, ?, ?)`,
      )
      .run(runId, workspaceId, title, JSON.stringify({ title, length: rawText.length }), JSON.stringify(result), actor.id, now);

    return result;
  }

  promoteScfPolicyMapper(
    workspaceId: string,
    input: { runId?: string; title?: string; content?: string; scfIds?: string[] },
    actor: AuthUser,
  ) {
    const now = new Date().toISOString();
    let title = input.title || 'Promoted SCF Policy';
    let scfIds = input.scfIds ?? [];
    let bodyText = input.content || '';

    if (input.runId) {
      const run = this.db
        .prepare('SELECT * FROM labs_runs WHERE id = ? AND workspace_id = ?')
        .get(input.runId, workspaceId) as Record<string, unknown> | undefined;
      if (run) {
        title = input.title || String(run.title);
        const out = JSON.parse(String(run.output_json || '{}')) as {
          mappings?: Array<{ scfId: string }>;
          clauses?: Array<{ text: string }>;
        };
        if (scfIds.length === 0 && out.mappings) {
          scfIds = Array.from(new Set(out.mappings.map((m) => m.scfId)));
        }
        if (!bodyText && out.clauses) {
          bodyText = out.clauses.map((c) => c.text).join('\n\n');
        }
        this.db.prepare('UPDATE labs_runs SET promoted_to_workspace = 1 WHERE id = ?').run(input.runId);
      }
    }

    const policyId = `wpol_${crypto.randomUUID()}`;
    const policyCode = `LAB-POL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const markdown = bodyText || `Promoted policy: ${title}`;
    this.db
      .prepare(
        `INSERT INTO workspace_policies (
           id, workspace_id, template_id, bundle_code, policy_code, title, doc_type, mode,
           mapped_scf_ids_json, content_markdown, rendered_markdown, status, version, updated_by, updated_at
         ) VALUES (?, ?, NULL, 'LABS', ?, ?, 'policy', 'custom', ?, ?, ?, 'draft', 1, ?, ?)`,
      )
      .run(policyId, workspaceId, policyCode, title, JSON.stringify(scfIds), markdown, markdown, actor.id, now);

    let addedToMsr = 0;
    for (const scfId of scfIds) {
      const exists = this.db.prepare('SELECT 1 FROM scf_controls_v5 WHERE scf_id = ?').get(scfId);
      if (!exists) continue;
      const res = this.db
        .prepare(
          `INSERT OR IGNORE INTO workspace_msr_controls (
             id, workspace_id, scf_id, source_type, status,
             pptdf_people, pptdf_process, pptdf_technology, pptdf_data, pptdf_facility, updated_at
           ) VALUES (?, ?, ?, 'dsr', 'in_scope', 1, 1, 1, 1, 0, ?)`,
        )
        .run(`msr_${crypto.randomUUID()}`, workspaceId, scfId, now);
      if (Number(res.changes ?? 0) > 0) addedToMsr += 1;
    }

    this.audit.log({
      actorUserId: actor.id,
      action: 'labs.scf_policy_promoted',
      entityType: 'workspace_policy',
      entityId: policyId,
      details: { workspaceId, runId: input.runId ?? null, scfIdsCount: scfIds.length, addedToMsr },
    });

    return {
      promoted: true,
      policyId,
      title,
      mappedControlCount: scfIds.length,
      addedToMsr,
    };
  }

  // ==========================================================================
  // LAB 2: CMMC POLICY MAPPER
  // ==========================================================================

  async analyzeCmmcPolicy(
    workspaceId: string,
    input: { title?: string; content?: string; docxBase64?: string; level?: 'L1' | 'L2' | 'both' },
    actor: AuthUser,
  ) {
    const title = input.title || 'CMMC Policy Document';
    const level = input.level || 'both';
    const rawText = await this.extractPolicyText(input.content, input.docxBase64);
    if (!rawText) {
      throw new Error('Policy content or docxBase64 is required');
    }

    const clauses = this.segmentClauses(rawText);
    const fdis: string[] = [];
    if (level === 'L1' || level === 'both') fdis.push('usa-federal-dow-cmmc-2-level-1');
    if (level === 'L2' || level === 'both') fdis.push('usa-federal-dow-cmmc-2-level-2');
    const fdiPlaceholders = fdis.map(() => '?').join(', ');

    const mappings: Array<{
      clauseIndex: number;
      clauseText: string;
      practiceId: string;
      level: 'L1' | 'L2';
      scfId: string;
      controlName: string;
      aoIds: string[];
      confidence: number;
    }> = [];

    const matchedL1 = new Set<string>();
    const matchedL2 = new Set<string>();

    clauses.forEach((clauseText, clauseIndex) => {
      const scfMatches = this.mapClauseToScfControls(clauseText, 4);
      for (const m of scfMatches) {
        const cmmcRows = this.db
          .prepare(
            `SELECT fdi, citation_code
             FROM scf_control_mappings
             WHERE scf_id = ? AND fdi IN (${fdiPlaceholders})`,
          )
          .all(m.scfId, ...fdis) as Array<{ fdi: string; citation_code: string }>;

        if (cmmcRows.length === 0) continue;

        const aoRows = this.db
          .prepare(
            `SELECT ao_id FROM scf_assessment_objectives
             WHERE scf_id = ? AND (cmmc_l1_ao <> '' OR nist_800_171a <> '')
             LIMIT 6`,
          )
          .all(m.scfId) as Array<{ ao_id: string }>;
        const aoIds = aoRows.map((a) => a.ao_id);

        for (const cr of cmmcRows) {
          const isL1 = cr.fdi === 'usa-federal-dow-cmmc-2-level-1';
          // Normalize SCF Council typo "ACL2.-3.1.1" -> "AC.L2-3.1.1"
          const normalizedCode = cr.citation_code.replace(/^([A-Z]{2})L2\.-/, '$1.L2-');
          if (isL1) matchedL1.add(normalizedCode);
          else matchedL2.add(normalizedCode);

          mappings.push({
            clauseIndex,
            clauseText,
            practiceId: normalizedCode,
            level: isL1 ? 'L1' : 'L2',
            scfId: m.scfId,
            controlName: m.controlName,
            aoIds,
            confidence: m.confidence,
          });
        }
      }
    });

    const practices = Array.from(
      new Map(
        mappings.map((m) => [
          m.practiceId,
          { practiceId: m.practiceId, level: m.level, scfId: m.scfId, aoIds: m.aoIds, confidence: m.confidence },
        ]),
      ).values(),
    );

    const runId = `lab_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const result = {
      runId,
      title,
      level,
      mappings,
      practices,
      coverageSummary: {
        l1Matched: matchedL1.size,
        l1Total: 17,
        l2Matched: matchedL2.size,
        l2Total: 110,
      },
    };

    this.db
      .prepare(
        `INSERT INTO labs_runs (id, workspace_id, lab_type, title, input_json, output_json, promoted_to_workspace, created_by, created_at)
         VALUES (?, ?, 'cmmc_policy_mapper', ?, ?, ?, 0, ?, ?)`,
      )
      .run(runId, workspaceId, title, JSON.stringify({ title, level }), JSON.stringify(result), actor.id, now);

    return result;
  }

  // ==========================================================================
  // LAB 3: CMMC TRIAGE BUDDY
  // ==========================================================================

  evaluateCmmcTriage(
    workspaceId: string,
    input: {
      hasDodContracts: boolean;
      handlesFci: boolean;
      handlesCui: boolean;
      dfarsClauses?: string[];
      usesCloudForCui?: boolean;
      fedrampModerateEquivalent?: boolean;
      subcontractorFlowdown?: boolean;
      highValueAssetOrCriticalProgram?: boolean;
      provisionWorkspaceScope?: boolean;
    },
    actor: AuthUser,
  ) {
    const dfars = (input.dfarsClauses ?? []).map((c) => c.trim());
    const has7012 = dfars.some((c) => c.includes('7012'));
    const has7019 = dfars.some((c) => c.includes('7019'));
    const has7020 = dfars.some((c) => c.includes('7020'));
    const has7021 = dfars.some((c) => c.includes('7021'));

    let recommendedLevel: 'None' | 'L1 Self' | 'L2 Self' | 'L2 C3PAO' | 'L3 DIBCAC' = 'None';
    const rationale: string[] = [];
    const requiredDfars: string[] = [];

    if (!input.hasDodContracts && !input.handlesFci && !input.handlesCui) {
      recommendedLevel = 'None';
      rationale.push('No DoD contracts, FCI, or CUI handling indicated — CMMC certification is not currently required.');
    } else if (input.handlesCui && input.highValueAssetOrCriticalProgram) {
      recommendedLevel = 'L3 DIBCAC';
      rationale.push('Handles CUI on a critical defense program / High Value Asset requiring NIST SP 800-172 enhanced controls and DIBCAC assessment.');
      requiredDfars.push('252.204-7012', '252.204-7019', '252.204-7020', '252.204-7021');
    } else if (input.handlesCui) {
      if (has7021 || has7012 || has7019 || has7020 || input.subcontractorFlowdown) {
        recommendedLevel = 'L2 C3PAO';
        rationale.push('Handles Controlled Unclassified Information (CUI) under DFARS 252.204-7012/7019/7021 — requires CMMC Level 2 C3PAO third-party assessment across all 110 NIST SP 800-171 Rev 2 practices.');
      } else {
        recommendedLevel = 'L2 Self';
        rationale.push('Handles CUI without prioritized C3PAO clause — requires CMMC Level 2 Self-Assessment across all 110 NIST SP 800-171 Rev 2 practices.');
      }
      requiredDfars.push('252.204-7012', '252.204-7019', '252.204-7020', '252.204-7021');
    } else if (input.handlesFci) {
      recommendedLevel = 'L1 Self';
      rationale.push('Handles Federal Contract Information (FCI) only — requires annual CMMC Level 1 Self-Assessment across 17 practices / 58 AOs (FAR 52.204-21).');
      requiredDfars.push('FAR 52.204-21');
    }

    let cloudEquivalencyStatus = 'not_applicable';
    if (input.usesCloudForCui) {
      if (input.fedrampModerateEquivalent) {
        cloudEquivalencyStatus = 'compliant_fedramp_moderate_equivalent';
        rationale.push('Cloud Service Provider (CSP) storing/processing CUI meets FedRAMP Moderate or DoD Equivalency requirements.');
      } else {
        cloudEquivalencyStatus = 'action_required_fedramp_moderate';
        rationale.push('WARNING: Cloud environment processing CUI requires FedRAMP Moderate authorization or DoD FedRAMP Equivalency under DFARS 252.204-7012(b)(2)(ii)(D).');
      }
    }

    if (input.subcontractorFlowdown) {
      rationale.push('Subcontractor flow-down obligations apply: verify CMMC level and DFARS 252.204-7012/7021 compliance across all tier-1 suppliers handling FCI/CUI.');
    }

    let workspaceScopeProvisioned = false;
    let provisionedControlIds: string[] = [];

    if (input.provisionWorkspaceScope && recommendedLevel !== 'None') {
      const targetFdis =
        recommendedLevel === 'L1 Self'
          ? ['usa-federal-dow-cmmc-2-level-1']
          : recommendedLevel === 'L3 DIBCAC'
            ? ['usa-federal-dow-cmmc-2-level-2', 'usa-federal-dow-cmmc-2-level-3']
            : ['usa-federal-dow-cmmc-2-level-2'];

      const placeholders = targetFdis.map(() => '?').join(', ');
      const scfRows = this.db
        .prepare(`SELECT DISTINCT scf_id FROM scf_control_mappings WHERE fdi IN (${placeholders}) ORDER BY scf_id ASC`)
        .all(...targetFdis) as Array<{ scf_id: string }>;

      provisionedControlIds = scfRows.map((r) => r.scf_id);
      const now = new Date().toISOString();

      // Update SCRMS profile selected_fdis_json
      const existingProfile = this.db
        .prepare('SELECT id, selected_fdis_json FROM workspace_scrms_profiles WHERE workspace_id = ?')
        .get(workspaceId) as { id: string; selected_fdis_json: string } | undefined;

      if (existingProfile) {
        const currentFdis = JSON.parse(existingProfile.selected_fdis_json || '[]') as string[];
        const mergedFdis = Array.from(new Set([...currentFdis, ...targetFdis]));
        this.db
          .prepare('UPDATE workspace_scrms_profiles SET selected_fdis_json = ?, updated_by = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(mergedFdis), actor.id, now, existingProfile.id);
      } else {
        this.db
          .prepare(
            `INSERT INTO workspace_scrms_profiles (
               id, workspace_id, industry, geographies_json, bls_size_tier,
               pretax_income, total_assets, total_equity, total_revenue,
               risk_appetite, target_maturity, selected_fdis_json, selected_core_bundles_json,
               updated_by, updated_at
             ) VALUES (?, ?, 'Defense Industrial Base', '["USA"]', 'medium', 10000000, 50000000, 25000000, 40000000, 'conservative', 3, ?, '[]', ?, ?)`,
          )
          .run(`scrmsp_${crypto.randomUUID()}`, workspaceId, JSON.stringify(targetFdis), actor.id, now);
      }

      // Insert provisioned controls into workspace_msr_controls
      for (const scfId of provisionedControlIds) {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO workspace_msr_controls (
               id, workspace_id, scf_id, source_type, status,
               pptdf_people, pptdf_process, pptdf_technology, pptdf_data, pptdf_facility, updated_at
             ) VALUES (?, ?, ?, 'mcr', 'in_scope', 1, 1, 1, 1, 1, ?)`,
          )
          .run(`msr_${crypto.randomUUID()}`, workspaceId, scfId, now);
      }

      workspaceScopeProvisioned = true;
      this.audit.log({
        actorUserId: actor.id,
        action: 'labs.cmmc_triage_scope_provisioned',
        entityType: 'workspace_msr',
        entityId: workspaceId,
        details: { recommendedLevel, targetFdis, provisionedControls: provisionedControlIds.length },
      });
    }

    const runId = `lab_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const result = {
      runId,
      recommendedLevel,
      cmmcLevel: recommendedLevel,
      rationale,
      requiredDfars,
      cloudEquivalencyStatus,
      workspaceScopeProvisioned,
      provisionedControls: provisionedControlIds.length,
      provisionedControlIds,
    };

    this.db
      .prepare(
        `INSERT INTO labs_runs (id, workspace_id, lab_type, title, input_json, output_json, promoted_to_workspace, created_by, created_at)
         VALUES (?, ?, 'cmmc_triage', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        workspaceId,
        `CMMC Triage — ${recommendedLevel}`,
        JSON.stringify(input),
        JSON.stringify(result),
        workspaceScopeProvisioned ? 1 : 0,
        actor.id,
        now,
      );

    return result;
  }

  // ==========================================================================
  // LAB 4: CMMC LEVEL 1 ASSESSMENT TOOL (EXACT 58 AOs)
  // ==========================================================================

  getCmmcL1Objectives(workspaceId: string) {
    const rows = this.db
      .prepare(
        `SELECT a.ao_id, a.scf_id, a.ao_statement, a.cmmc_l1_ao, a.asset_type,
                a.assessment_procedure, a.expected_results, c.control_name, c.domain_id
         FROM scf_assessment_objectives a
         LEFT JOIN scf_controls_v5 c ON c.scf_id = a.scf_id
         WHERE a.cmmc_l1_ao <> ''
         ORDER BY a.ao_id ASC`,
      )
      .all() as Array<Record<string, unknown>>;

    // Merge workspace AO status if assessed
    const wsStatusRows = this.db
      .prepare('SELECT ao_id, status, findings_notes FROM workspace_ao_assessments WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ ao_id: string; status: string; findings_notes: string }>;
    const statusMap = new Map(wsStatusRows.map((r) => [r.ao_id, r]));

    const items = rows.map((r) => {
      const aoId = String(r.ao_id);
      const rawCitation = String(r.cmmc_l1_ao);
      // Handle IAC-25_A04 newline dual-citation & AC.L1-B.1.Ic] typo
      const citations = rawCitation
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((c) => c.replace(/^([A-Z]{2}\.L1-B\.1\.[IVX]+)([a-z])\]$/, '$1[$2]'));

      const farPractices = Array.from(
        new Set(
          citations
            .map((c) => c.match(/^([A-Z]{2}\.L1-B\.1\.[IVX]+)/)?.[1])
            .filter((p): p is string => Boolean(p)),
        ),
      );
      const nistPractices = Array.from(
        new Set(farPractices.flatMap((fp) => CMMC_L1_FAR_TO_NIST[fp] ?? [])),
      );

      const wsEval = statusMap.get(aoId);
      return {
        aoId,
        scfId: String(r.scf_id),
        domainId: String(r.domain_id || ''),
        controlName: String(r.control_name || ''),
        aoStatement: String(r.ao_statement),
        cmmcL1Ao: rawCitation,
        normalizedCitations: citations,
        farPractices,
        nistPractices,
        assetType: String(r.asset_type || 'Examine'),
        assessmentProcedure: String(r.assessment_procedure || ''),
        expectedResults: String(r.expected_results || ''),
        status: wsEval?.status || 'not_tested',
        notes: wsEval?.findings_notes || '',
      };
    });

    return {
      total: items.length,
      farPracticeCount: 15,
      nistPracticeCount: 17,
      items,
    };
  }

  submitCmmcL1Affirmation(
    workspaceId: string,
    input: { seniorOfficial: string; allMet?: boolean; responses?: Record<string, string>; notes?: string },
    actor: AuthUser,
  ) {
    const objectives = this.getCmmcL1Objectives(workspaceId);
    const responses = input.responses ?? {};
    const metCount = input.allMet
      ? objectives.total
      : objectives.items.filter((i) => responses[i.aoId] === 'met' || i.status === 'met').length;
    const allMet = Boolean(input.allMet || metCount === objectives.total);
    const now = new Date().toISOString();
    const id = `aff_${crypto.randomUUID()}`;

    const reportMarkdown = [
      `# CMMC 2.0 Level 1 Annual Self-Assessment Affirmation`,
      `- **Affirmation ID:** \`${id}\``,
      `- **Workspace:** \`${workspaceId}\``,
      `- **Affirming Senior Official:** ${input.seniorOfficial}`,
      `- **Affirmed At:** ${now}`,
      `- **Objectives Met:** ${metCount} / ${objectives.total} (17 NIST SP 800-171 L1 / 15 FAR 52.204-21 Practices)`,
      `- **Overall Status:** ${allMet ? 'AFFIRMED — ALL MET' : 'INCOMPLETE — REMEDIATION REQUIRED'}`,
      input.notes ? `\n## Notes\n${input.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const result = {
      id,
      seniorOfficial: input.seniorOfficial,
      allMet,
      metCount,
      totalObjectives: objectives.total,
      affirmedAt: now,
      summary: `${metCount}/${objectives.total} CMMC Level 1 Assessment Objectives met.`,
      reportMarkdown,
    };

    this.db
      .prepare(
        `INSERT INTO labs_runs (id, workspace_id, lab_type, title, input_json, output_json, promoted_to_workspace, created_by, created_at)
         VALUES (?, ?, 'cmmc_l1_affirmation', ?, ?, ?, 0, ?, ?)`,
      )
      .run(id, workspaceId, `CMMC L1 Affirmation (${input.seniorOfficial})`, JSON.stringify(input), JSON.stringify(result), actor.id, now);

    this.audit.log({
      actorUserId: actor.id,
      action: 'labs.cmmc_l1_affirmed',
      entityType: 'labs_run',
      entityId: id,
      details: { workspaceId, seniorOfficial: input.seniorOfficial, allMet, metCount },
    });

    return result;
  }

  // ==========================================================================
  // LAB 5: AUDITGREMLIN (EXACT DoD SPRS -203..+110, SSP, 180-DAY POA&M)
  // ==========================================================================

  calculateSprsScore(
    workspaceId: string,
    input: {
      mode?: 'all_unmet' | 'all_met' | 'workspace_current';
      practiceStatuses?: Record<string, 'met' | 'not_met' | 'partial' | boolean>;
    },
  ) {
    const mode = input.mode || (input.practiceStatuses && Object.keys(input.practiceStatuses).length > 0 ? 'workspace_current' : 'workspace_current');
    const overrides = input.practiceStatuses ?? {};

    // Build practice -> SCF mapping for workspace_current mode
    const practiceToScf = new Map<string, string[]>();
    const mapRows = this.db
      .prepare(`SELECT citation_code, scf_id FROM scf_control_mappings WHERE fdi = 'usa-federal-dow-cmmc-2-level-2'`)
      .all() as Array<{ citation_code: string; scf_id: string }>;
    for (const r of mapRows) {
      const m = r.citation_code.match(/(3\.\d+\.\d+)/);
      if (m) {
        const arr = practiceToScf.get(m[1]) ?? [];
        arr.push(r.scf_id);
        practiceToScf.set(m[1], arr);
      }
    }

    // Load workspace met controls/AOs
    const metScfRows = this.db
      .prepare(
        `SELECT DISTINCT scf_id FROM workspace_ao_assessments
         WHERE workspace_id = ? AND status = 'met'`,
      )
      .all(workspaceId) as Array<{ scf_id: string }>;
    const metScfSet = new Set(metScfRows.map((r) => r.scf_id));

    let totalDeduction = 0;
    let metCount = 0;
    let partialCount = 0;
    let unmetCount = 0;

    const breakdown = NIST_800_171_SPRS_WEIGHTS.map((p) => {
      let status: 'met' | 'partial' | 'not_met';

      if (mode === 'all_met') {
        status = 'met';
      } else if (mode === 'all_unmet') {
        status = 'not_met';
      } else {
        const ov = overrides[p.practiceId];
        if (ov !== undefined) {
          if (ov === true || ov === 'met') status = 'met';
          else if (ov === 'partial') status = 'partial';
          else status = 'not_met';
        } else {
          const linkedScfs = practiceToScf.get(p.practiceId) ?? [];
          status = linkedScfs.some((s) => metScfSet.has(s)) ? 'met' : 'not_met';
        }
      }

      let deduction = 0;
      if (status === 'met') {
        metCount += 1;
        deduction = 0;
      } else if (status === 'partial') {
        partialCount += 1;
        deduction = p.partialDeduction ?? Math.min(p.weight, Math.ceil(p.weight / 2));
      } else {
        unmetCount += 1;
        deduction = p.weight;
      }

      totalDeduction += deduction;
      return {
        practiceId: p.practiceId,
        cmmcId: `${p.family}.L2-${p.practiceId}`,
        family: p.family,
        weight: p.weight,
        status,
        deduction,
        scfIds: practiceToScf.get(p.practiceId) ?? [],
      };
    });

    const sprsScore = 110 - totalDeduction;

    return {
      sprsScore,
      maxScore: 110,
      minScore: -203,
      totalDeduction,
      metCount,
      partialCount,
      unmetCount,
      totalPractices: NIST_800_171_SPRS_WEIGHTS.length,
      breakdown,
    };
  }

  generateAuditGremlinSsp(
    workspaceId: string,
    input: { systemName: string; cmmcLevel?: string; systemOwner?: string },
    actor: AuthUser,
  ) {
    const sprs = this.calculateSprsScore(workspaceId, { mode: 'workspace_current' });
    const now = new Date().toISOString();
    const id = `ssp_${crypto.randomUUID()}`;
    const cmmcLevel = input.cmmcLevel || 'L2 C3PAO';

    const sections = [
      {
        section: '1. System Identification & Scope',
        content: `System Name: ${input.systemName} | Target Level: ${cmmcLevel} | Current SPRS Score: ${sprs.sprsScore} (${sprs.metCount}/110 Met).`,
      },
      {
        section: '2. Authorization Boundary & CUI Flows',
        content: `Workspace ${workspaceId} boundary aligned with SCF 2026.3 MSR controls and NIST SP 800-171 Rev 2 requirements.`,
      },
      {
        section: '3. Control Implementation Summary',
        content: `${sprs.metCount} practices implemented, ${sprs.partialCount} partially implemented, ${sprs.unmetCount} open for POA&M closeout.`,
      },
    ];

    const result = {
      id,
      systemName: input.systemName,
      cmmcLevel,
      systemOwner: input.systemOwner || actor.displayName || actor.email,
      sprsScore: sprs.sprsScore,
      generatedAt: now,
      ssp: {
        systemName: input.systemName,
        cmmcLevel,
        sprsScore: sprs.sprsScore,
        generatedAt: now,
      },
      sections,
      controls: sprs.breakdown,
    };

    this.db
      .prepare(
        `INSERT INTO labs_runs (id, workspace_id, lab_type, title, input_json, output_json, promoted_to_workspace, created_by, created_at)
         VALUES (?, ?, 'audit_gremlin_ssp', ?, ?, ?, 0, ?, ?)`,
      )
      .run(id, workspaceId, `SSP — ${input.systemName}`, JSON.stringify(input), JSON.stringify(result), actor.id, now);

    return result;
  }

  createAuditGremlinPoam(
    workspaceId: string,
    input: { practiceId: string; scfId?: string; weakness: string; remediationPlan: string; openedAt?: string },
    actor: AuthUser,
  ) {
    const opened = input.openedAt ? new Date(input.openedAt) : new Date();
    const dueDate = new Date(opened.getTime() + 180 * MS_PER_DAY).toISOString();
    const now = new Date().toISOString();
    const id = `poam_${crypto.randomUUID()}`;

    const item = {
      id,
      workspaceId,
      practiceId: input.practiceId,
      scfId: input.scfId || '',
      weakness: input.weakness,
      remediationPlan: input.remediationPlan,
      closeoutWindowDays: 180,
      openedAt: opened.toISOString(),
      dueDate,
      deadline: dueDate,
      status: 'open',
      createdBy: actor.email,
      createdAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO labs_runs (id, workspace_id, lab_type, title, input_json, output_json, promoted_to_workspace, created_by, created_at)
         VALUES (?, ?, 'audit_gremlin_poam', ?, ?, ?, 0, ?, ?)`,
      )
      .run(id, workspaceId, `POA&M ${input.practiceId}`, JSON.stringify(input), JSON.stringify(item), actor.id, now);

    this.audit.log({
      actorUserId: actor.id,
      action: 'labs.audit_gremlin_poam_created',
      entityType: 'labs_run',
      entityId: id,
      details: { workspaceId, practiceId: input.practiceId, dueDate },
    });

    return item;
  }

  listAuditGremlinPoams(workspaceId: string) {
    const rows = this.db
      .prepare(
        `SELECT output_json FROM labs_runs
         WHERE workspace_id = ? AND lab_type = 'audit_gremlin_poam'
         ORDER BY created_at DESC`,
      )
      .all(workspaceId) as Array<{ output_json: string }>;
    return {
      items: rows.map((r) => JSON.parse(r.output_json)),
    };
  }
}
