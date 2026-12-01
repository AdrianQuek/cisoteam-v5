import crypto from 'node:crypto';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';

export const SCF_2026_3_EXPECTED_SHA256 =
  '5a89bf2d3c106a9a87d4b6e3d62dd3e147d0e960d4c07473045a10aa8a7df697';

export const SCF_CC_BY_ND_ATTRIBUTION =
  'Secure Controls Framework (SCF) 2026.3 — Copyright © Secure Controls Framework Council, LLC. Licensed under Creative Commons Attribution-NoDerivatives 4.0 International (CC BY-ND 4.0).';

export const EXPECTED_SCF_2026_3_COUNTS = {
  controls: 1591,
  domains: 34,
  focalDocuments: 270,
  strmErrata: 157,
  erls: 422,
  assessmentObjectives: 6446,
  risks: 65,
  threats: 45,
  privacyPrinciples: 263,
  mergedControls: 23,
  coreFundamentals: 104,
  cmmcL1Aos: 58,
  changeOverview: 1591,
} as const;

export interface ScfImportResult {
  importId: string;
  workbookSha256: string;
  workbookBytes: number;
  durationMs: number;
  attribution: string;
  counts: {
    controls: number;
    domains: number;
    focalDocuments: number;
    strmErrata: number;
    erls: number;
    assessmentObjectives: number;
    risks: number;
    threats: number;
    privacyPrinciples: number;
    mergedControls: number;
    coreFundamentals: number;
    cmmcL1Aos: number;
    changeOverview: number;
    strmMappings: number;
    controlRisks: number;
    controlThreats: number;
    lists: number;
    lineageRows: number;
  };
}

export interface LineageResolutionItem {
  legacyScfId: string;
  newScfId: string | null;
  changeType: 'unchanged' | 'renumbered' | 'merged' | 'unknown';
  scfControlName: string;
  deprecatedControlName: string;
  errata: string;
}

export interface LineagePreviewResult {
  workspaceId: string;
  totalInput: number;
  resolvedCount: number;
  unchangedCount: number;
  renumberedCount: number;
  mergedCount: number;
  unknownCount: number;
  mappings: LineageResolutionItem[];
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return (obj.richText as Array<{ text?: string }>).map((r) => r.text ?? '').join('');
    }
    if ('result' in obj) {
      return cellToString(obj.result);
    }
    if ('text' in obj && typeof obj.text === 'string') {
      return obj.text;
    }
  }
  return String(val);
}

function normalizeHeader(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function splitLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function normalizeLikelihood(raw: string): 'Unlikely' | 'Possible' | 'Likely' | null {
  const trimmed = raw.trim();
  if (trimmed === 'Unlikely' || trimmed === 'Possible' || trimmed === 'Likely') {
    return trimmed;
  }
  return null;
}

export async function computeSha256(filePath: string): Promise<{ sha256: string; bytes: number }> {
  const stat = await fs.promises.stat(filePath);
  const sha256 = await new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
  return { sha256, bytes: stat.size };
}

export class Scf20263ImporterService {
  constructor(
    private readonly db: Db,
    private readonly audit?: AuditService,
  ) {}

  async importFromFile(
    workbookPath: string,
    options?: {
      expectedSha256?: string;
      skipShaCheck?: boolean;
      actorUserId?: string;
    },
  ): Promise<ScfImportResult> {
    const startMs = Date.now();
    if (!fs.existsSync(workbookPath)) {
      throw new Error(`SCF 2026.3 workbook not found at ${workbookPath}`);
    }

    const { sha256, bytes } = await computeSha256(workbookPath);
    const expectedSha = (options?.expectedSha256 ?? SCF_2026_3_EXPECTED_SHA256).toLowerCase();
    if (!options?.skipShaCheck && sha256.toLowerCase() !== expectedSha) {
      throw new Error(
        `SCF 2026.3 workbook SHA-256 mismatch: expected ${expectedSha}, got ${sha256}`,
      );
    }

    // Parse all 12 sheets via ExcelJS streaming WorkbookReader
    const domains: Array<{
      domainNumber: number;
      domainName: string;
      identifier: string;
      scrPrinciples: string;
      principleIntent: string;
    }> = [];

    const focalDocuments: Array<{
      colIndex: number;
      geography: string;
      scfColumnHeader: string;
      fdi: string;
      source: string;
      fdn: string;
      fds: string;
      strmUrl: string;
    }> = [];
    const fdiByColIndex = new Map<number, string>();

    const strmErrata: Array<{ fdn: string; fdi: string; errata: string }> = [];

    const readThisMerged: Array<{
      deprecatedName: string;
      legacyScfId: string;
      mergedIntoNewScfId: string;
    }> = [];

    const changeOverview: Array<{
      scfDomain: string;
      scfControl: string;
      scfId: string;
      controlDescription: string;
      legacyScfId: string;
      errata20263: string;
    }> = [];

    const controls: Array<{
      scfId: string;
      domainName: string;
      domainId: string;
      controlName: string;
      controlDescription: string;
      legacyScfId: string;
      validationCadence: string;
      erlIds: string[];
      blsMicroSmall: string;
      blsSmall: string;
      blsMedium: string;
      blsLarge: string;
      blsEnterprise: string;
      controlQuestion: string;
      relativeWeighting: number;
      pptdfApplicability: string;
      nistCsfFunction: string;
      scrmTier1: number;
      scrmTier2: number;
      scrmTier3: number;
      riskIfNotImplemented: string;
      comp1Id: string;
      comp1Name: string;
      comp1Description: string;
      comp1Justification: string;
      comp2Id: string;
      comp2Name: string;
      comp2Description: string;
      comp2Justification: string;
      cmmL0: string;
      cmmL1: string;
      cmmL2: string;
      cmmL3: string;
      cmmL4: string;
      cmmL5: string;
      isOrphaned: number;
      communityDerivedTicket: string;
      coreScrms: number;
      coreAiEnabledOps: number;
      coreAiModelDeploy: number;
      coreEspL1: number;
      coreEspL2: number;
      coreEspL3: number;
      coreFundamentals: number;
      coreMad: number;
      coreMsoL1: number;
      coreMsoL2: number;
      coreMsoL3: number;
      errata20263: string;
    }> = [];

    const strmMappings: Array<{ scfId: string; fdi: string; citationCode: string }> = [];
    const controlRisks: Array<{ scfId: string; riskId: string; likelihood: 'Unlikely' | 'Possible' | 'Likely' }> = [];
    const controlThreats: Array<{ scfId: string; threatId: string; likelihood: 'Unlikely' | 'Possible' | 'Likely' }> = [];

    const erls: Array<{
      seqNum: number;
      erlId: string;
      areaOfFocus: string;
      artifactName: string;
      artifactDescription: string;
      scfControlMappings: string[];
      legacyScfMappings: string[];
      cmmcL2Control: string;
    }> = [];

    const aos: Array<{
      scfId: string;
      aoId: string;
      aoStatement: string;
      reciprocalAos: string;
      sdpRecommended: string;
      pptdfApplicability: string;
      scrCapAr: string;
      aoOrigins: string;
      notes: string;
      legacyScfId: string;
      cmmcL1Ao: string;
      nist80053a: string;
      nist800171a: string;
      nist800171aR3: string;
      nist800172a: string;
      assetType: string;
      assessmentProcedure: string;
      expectedResults: string;
      assessmentStatusDefault: string;
      inheritedDefault: string;
      assessmentFrequencyDefault: string;
      lastDateAssessedDefault: string;
      performedByDefault: string;
    }> = [];

    const privacyPrinciples: Array<{
      seqNum: string;
      principleName: string;
      principleDescription: string;
      scfDomain: string;
      scfControl: string;
      scfId: string;
      controlDescription: string;
      frameworkMappings: Record<string, string>;
    }> = [];

    const riskCatalog: Array<{
      riskGrouping: string;
      riskId: string;
      oldRiskId: string;
      riskName: string;
      description: string;
      nistCsfFunction: string;
      matPretaxIncome: string;
      matTotalAssets: string;
      matTotalEquity: string;
      matTotalRevenue: string;
    }> = [];

    const threatCatalog: Array<{
      threatGrouping: string;
      threatId: string;
      threatName: string;
      description: string;
      matPretaxIncome: string;
      matTotalAssets: string;
      matTotalEquity: string;
      matTotalRevenue: string;
    }> = [];

    const lists: Array<{ listName: string; itemValue: string }> = [];

    const reader = new ExcelJS.stream.xlsx.WorkbookReader(workbookPath, {
      sharedStrings: 'cache',
      hyperlinks: 'ignore',
      styles: 'ignore',
      worksheets: 'emit',
    });

    for await (const worksheetReader of reader) {
      const sheetName = (worksheetReader as unknown as { name: string }).name?.trim() ?? '';
      let rowNum = 0;

      // Per-sheet parsing state
      const riskColToId = new Map<number, string>();
      const threatColToId = new Map<number, string>();
      const privacyHeaders = new Map<number, string>();
      let prevPrivacySeq = '';
      let prevPrivacyName = '';
      let prevPrivacyDesc = '';
      let prevRiskGrouping = '';
      let prevThreatGrouping = '';
      let currentListName = '';

      for await (const row of worksheetReader) {
        rowNum = row.number;
        const getVal = (col: number): string => cellToString(row.getCell(col).value).trim();

        if (sheetName === 'READ THIS') {
          if (rowNum >= 4) {
            const depName = getVal(5);
            const legId = getVal(6);
            const mergedNew = getVal(7);
            if (legId && mergedNew) {
              readThisMerged.push({
                deprecatedName: depName,
                legacyScfId: legId,
                mergedIntoNewScfId: mergedNew,
              });
            }
          }
        } else if (sheetName === 'Change Overview') {
          if (rowNum >= 2) {
            const scfId = getVal(3);
            if (scfId) {
              changeOverview.push({
                scfDomain: getVal(1),
                scfControl: getVal(2),
                scfId,
                controlDescription: getVal(4),
                legacyScfId: getVal(5),
                errata20263: getVal(6),
              });
            }
          }
        } else if (sheetName === 'STRM Errata') {
          if (rowNum >= 2) {
            const fdn = getVal(1);
            const fdi = getVal(2);
            const errata = getVal(3);
            if (fdn || fdi || errata) {
              strmErrata.push({ fdn, fdi, errata });
            }
          }
        } else if (sheetName === 'SCF Domains & Principles') {
          if (rowNum >= 2) {
            const identifier = getVal(3);
            if (identifier) {
              domains.push({
                domainNumber: Number.parseInt(getVal(1), 10) || domains.length + 1,
                domainName: getVal(2),
                identifier,
                scrPrinciples: getVal(4),
                principleIntent: getVal(5),
              });
            }
          }
        } else if (sheetName === 'Focal Documents (FD)') {
          if (rowNum >= 2) {
            const fdi = getVal(3);
            if (fdi) {
              const colIndex = 48 + (rowNum - 2);
              const header = cellToString(row.getCell(2).value);
              focalDocuments.push({
                colIndex,
                geography: getVal(1),
                scfColumnHeader: normalizeHeader(header),
                fdi,
                source: getVal(4),
                fdn: getVal(5),
                fds: getVal(6),
                strmUrl: getVal(7),
              });
              fdiByColIndex.set(colIndex, fdi);
            }
          }
        } else if (sheetName === 'SCF 2026.3') {
          if (rowNum === 1) {
            // Map Risk columns LI (321) .. NU (385) and Threat columns NV (386) .. PN (430)
            for (let c = 321; c <= 385; c++) {
              const h = getVal(c);
              const m = h.match(/R-[A-Z0-9-]+/);
              if (m) riskColToId.set(c, m[0]);
            }
            for (let c = 386; c <= 430; c++) {
              const h = getVal(c);
              const m = h.match(/(?:NT|MT)-\d+/);
              if (m) threatColToId.set(c, m[0]);
            }
          } else if (rowNum >= 2) {
            const scfId = getVal(3);
            if (!scfId) continue;

            const domainId = scfId.split('-')[0] || '';
            const weightParsed = Number.parseInt(getVal(14), 10);

            controls.push({
              scfId,
              domainName: getVal(1),
              domainId,
              controlName: getVal(2),
              controlDescription: getVal(4),
              legacyScfId: getVal(5),
              validationCadence: getVal(6),
              erlIds: splitLines(cellToString(row.getCell(7).value)),
              blsMicroSmall: getVal(8),
              blsSmall: getVal(9),
              blsMedium: getVal(10),
              blsLarge: getVal(11),
              blsEnterprise: getVal(12),
              controlQuestion: getVal(13),
              relativeWeighting: Number.isFinite(weightParsed) ? weightParsed : 5,
              pptdfApplicability: getVal(15),
              nistCsfFunction: getVal(16),
              scrmTier1: getVal(17).length > 0 ? 1 : 0,
              scrmTier2: getVal(18).length > 0 ? 1 : 0,
              scrmTier3: getVal(19).length > 0 ? 1 : 0,
              riskIfNotImplemented: getVal(20),
              comp1Id: getVal(21),
              comp1Name: getVal(22),
              comp1Description: getVal(23),
              comp1Justification: getVal(24),
              comp2Id: getVal(25),
              comp2Name: getVal(26),
              comp2Description: getVal(27),
              comp2Justification: getVal(28),
              cmmL0: getVal(29),
              cmmL1: getVal(30),
              cmmL2: getVal(31),
              cmmL3: getVal(32),
              cmmL4: getVal(33),
              cmmL5: getVal(34),
              isOrphaned: getVal(35).length > 0 ? 1 : 0,
              communityDerivedTicket: getVal(36),
              // Edge Case 2: AK..AU membership keyed by non-empty presence to row's canonical Col C (scfId)
              coreScrms: getVal(37).length > 0 ? 1 : 0,
              coreAiEnabledOps: getVal(38).length > 0 ? 1 : 0,
              coreAiModelDeploy: getVal(39).length > 0 ? 1 : 0,
              coreEspL1: getVal(40).length > 0 ? 1 : 0,
              coreEspL2: getVal(41).length > 0 ? 1 : 0,
              coreEspL3: getVal(42).length > 0 ? 1 : 0,
              coreFundamentals: getVal(43).length > 0 ? 1 : 0,
              coreMad: getVal(44).length > 0 ? 1 : 0,
              coreMsoL1: getVal(45).length > 0 ? 1 : 0,
              coreMsoL2: getVal(46).length > 0 ? 1 : 0,
              coreMsoL3: getVal(47).length > 0 ? 1 : 0,
              errata20263: getVal(431),
            });

            // Edge Case 5: AV (48) .. LE (317) 270 Focal Document STRM crosswalks — split strictly on /\r?\n/
            for (let c = 48; c <= 317; c++) {
              const raw = cellToString(row.getCell(c).value);
              if (!raw || raw.trim().length === 0) continue;
              const fdi = fdiByColIndex.get(c) ?? `FD_COL_${c}`;
              const citations = splitLines(raw);
              for (const citationCode of citations) {
                strmMappings.push({ scfId, fdi, citationCode });
              }
            }

            // Edge Case 4: LF..LH (318..320) intentionally skipped (formula/empty user-input columns)

            // Edge Case 3: LI..NU (321..385) 65 Risk crosswalks (3-level likelihood enum)
            for (const [c, riskId] of riskColToId.entries()) {
              const likelihood = normalizeLikelihood(getVal(c));
              if (likelihood) {
                controlRisks.push({ scfId, riskId, likelihood });
              }
            }

            // Edge Case 3: NV..PN (386..430) 45 Threat crosswalks (3-level likelihood enum)
            for (const [c, threatId] of threatColToId.entries()) {
              const likelihood = normalizeLikelihood(getVal(c));
              if (likelihood) {
                controlThreats.push({ scfId, threatId, likelihood });
              }
            }
          }
        } else if (sheetName === 'Evidence Request List 2026.3') {
          if (rowNum >= 2) {
            const erlId = getVal(2);
            if (erlId) {
              erls.push({
                seqNum: Number.parseInt(getVal(1), 10) || erls.length + 1,
                erlId,
                areaOfFocus: getVal(3),
                artifactName: getVal(4),
                artifactDescription: getVal(5),
                scfControlMappings: splitLines(cellToString(row.getCell(6).value)),
                legacyScfMappings: splitLines(cellToString(row.getCell(7).value)),
                cmmcL2Control: getVal(8),
              });
            }
          }
        } else if (sheetName === 'Assessment Objectives 2026.3') {
          if (rowNum >= 2) {
            const aoId = getVal(2);
            const scfId = getVal(1);
            if (aoId && scfId) {
              aos.push({
                scfId,
                aoId,
                aoStatement: getVal(3),
                reciprocalAos: getVal(4),
                sdpRecommended: getVal(5),
                pptdfApplicability: getVal(6),
                // Edge Case 8: store Col G (SCR CAP AR) verbatim as TEXT ('1', '2', '3', 'NIST 800-171')
                scrCapAr: getVal(7),
                aoOrigins: getVal(8),
                notes: getVal(9),
                legacyScfId: getVal(10),
                cmmcL1Ao: getVal(11),
                nist80053a: getVal(12),
                nist800171a: getVal(13),
                nist800171aR3: getVal(14),
                nist800172a: getVal(15),
                assetType: getVal(16),
                assessmentProcedure: getVal(17),
                expectedResults: getVal(18),
                assessmentStatusDefault: getVal(19),
                inheritedDefault: getVal(20),
                assessmentFrequencyDefault: getVal(21),
                lastDateAssessedDefault: getVal(22),
                performedByDefault: getVal(23),
              });
            }
          }
        } else if (sheetName === 'Data Privacy Mgmt Principles') {
          if (rowNum === 1) {
            for (let c = 8; c <= 39; c++) {
              const h = normalizeHeader(getVal(c));
              if (h) privacyHeaders.set(c, h);
            }
          } else if (rowNum >= 2) {
            // Edge Case 6: Forward-fill vertically merged A..C
            const seqRaw = getVal(1);
            const nameRaw = getVal(2);
            const descRaw = getVal(3);
            if (seqRaw) prevPrivacySeq = seqRaw;
            if (nameRaw) prevPrivacyName = nameRaw;
            if (descRaw) prevPrivacyDesc = descRaw;

            const scfId = getVal(6);
            const scfControl = getVal(5);
            const scfDomain = getVal(4);
            if (scfId || scfControl || scfDomain) {
              const fwMap: Record<string, string> = {};
              for (const [c, header] of privacyHeaders.entries()) {
                const v = getVal(c);
                if (v) fwMap[header] = v;
              }
              privacyPrinciples.push({
                seqNum: prevPrivacySeq,
                principleName: prevPrivacyName,
                principleDescription: prevPrivacyDesc,
                scfDomain,
                scfControl,
                scfId,
                controlDescription: getVal(7),
                frameworkMappings: fwMap,
              });
            }
          }
        } else if (sheetName === 'Risk Catalog') {
          // Edge Case 6 & 7: Forward-fill Col A; filter Col B matching /^R-/
          const groupingRaw = getVal(1);
          const riskId = getVal(2);
          if (groupingRaw && rowNum >= 8) {
            prevRiskGrouping = groupingRaw;
          }
          if (/^R-/.test(riskId)) {
            riskCatalog.push({
              riskGrouping: prevRiskGrouping,
              riskId,
              oldRiskId: getVal(3),
              riskName: getVal(4),
              description: getVal(5),
              nistCsfFunction: getVal(6),
              matPretaxIncome: getVal(7),
              matTotalAssets: getVal(8),
              matTotalEquity: getVal(9),
              matTotalRevenue: getVal(10),
            });
          }
        } else if (sheetName === 'Threat Catalog') {
          // Edge Case 6 & 7: Forward-fill Col A; filter Col B matching /^(NT|MT)-/
          const groupingRaw = getVal(1);
          const threatId = getVal(2);
          if (groupingRaw && rowNum >= 8) {
            prevThreatGrouping = groupingRaw;
          }
          if (/^(NT|MT)-/.test(threatId)) {
            threatCatalog.push({
              threatGrouping: prevThreatGrouping,
              threatId,
              threatName: getVal(3),
              description: getVal(4),
              matPretaxIncome: getVal(5),
              matTotalAssets: getVal(6),
              matTotalEquity: getVal(7),
              matTotalRevenue: getVal(8),
            });
          }
        } else if (sheetName === 'Lists') {
          const val = getVal(1);
          if (!val) {
            currentListName = '';
          } else if (!currentListName) {
            currentListName = val;
          } else {
            lists.push({ listName: currentListName, itemValue: val });
          }
        }
      }
    }

    // Verify exact authoritative SCF 2026.3 counts before committing
    const coreFundamentalsCount = controls.filter((c) => c.coreFundamentals === 1).length;
    const cmmcL1AoCount = aos.filter((a) => a.cmmcL1Ao.length > 0).length;

    const checks: Array<[string, number, number]> = [
      ['controls', controls.length, EXPECTED_SCF_2026_3_COUNTS.controls],
      ['domains', domains.length, EXPECTED_SCF_2026_3_COUNTS.domains],
      ['focalDocuments', focalDocuments.length, EXPECTED_SCF_2026_3_COUNTS.focalDocuments],
      ['strmErrata', strmErrata.length, EXPECTED_SCF_2026_3_COUNTS.strmErrata],
      ['erls', erls.length, EXPECTED_SCF_2026_3_COUNTS.erls],
      ['assessmentObjectives', aos.length, EXPECTED_SCF_2026_3_COUNTS.assessmentObjectives],
      ['risks', riskCatalog.length, EXPECTED_SCF_2026_3_COUNTS.risks],
      ['threats', threatCatalog.length, EXPECTED_SCF_2026_3_COUNTS.threats],
      ['privacyPrinciples', privacyPrinciples.length, EXPECTED_SCF_2026_3_COUNTS.privacyPrinciples],
      ['mergedControls', readThisMerged.length, EXPECTED_SCF_2026_3_COUNTS.mergedControls],
      ['coreFundamentals', coreFundamentalsCount, EXPECTED_SCF_2026_3_COUNTS.coreFundamentals],
      ['cmmcL1Aos', cmmcL1AoCount, EXPECTED_SCF_2026_3_COUNTS.cmmcL1Aos],
    ];

    const mismatches = checks.filter(([, actual, expected]) => actual !== expected);
    if (mismatches.length > 0) {
      const detail = mismatches.map(([k, a, e]) => `${k}: got ${a}, expected ${e}`).join('; ');
      throw new Error(`SCF 2026.3 lossless count verification failed: ${detail}`);
    }

    // Build lineage rows (23 merged + 1,591 control lineage entries)
    const mergedKeySet = new Set<string>();
    const lineageRows: Array<{
      newScfId: string;
      legacyScfId: string;
      scfControlName: string;
      deprecatedControlName: string;
      changeType: 'unchanged' | 'renumbered' | 'merged' | 'new';
      errata: string;
    }> = [];

    const controlById = new Map(controls.map((c) => [c.scfId, c]));

    for (const m of readThisMerged) {
      const target = controlById.get(m.mergedIntoNewScfId);
      const key = `${m.mergedIntoNewScfId}::${m.legacyScfId}`;
      mergedKeySet.add(key);
      lineageRows.push({
        newScfId: m.mergedIntoNewScfId,
        legacyScfId: m.legacyScfId,
        scfControlName: target?.controlName ?? '',
        deprecatedControlName: m.deprecatedName,
        changeType: 'merged',
        errata: target?.errata20263 ?? '',
      });
    }

    for (const c of controls) {
      if (!c.legacyScfId || c.legacyScfId.toUpperCase() === 'NONE') {
        lineageRows.push({
          newScfId: c.scfId,
          legacyScfId: 'NONE',
          scfControlName: c.controlName,
          deprecatedControlName: '',
          changeType: 'new',
          errata: c.errata20263,
        });
      } else {
        const legacyIds = splitLines(c.legacyScfId);
        for (const leg of legacyIds) {
          const key = `${c.scfId}::${leg}`;
          if (mergedKeySet.has(key)) continue;
          lineageRows.push({
            newScfId: c.scfId,
            legacyScfId: leg,
            scfControlName: c.controlName,
            deprecatedControlName: '',
            changeType: leg === c.scfId ? 'unchanged' : 'renumbered',
            errata: c.errata20263,
          });
        }
      }
    }

    const importId = `scf_imp_${crypto.randomBytes(6).toString('hex')}`;
    const importedAt = new Date().toISOString();

    // Edge Case 11: Single atomic transaction with reused prepared statements
    const commitTx = this.db.transaction(() => {
      // Clear immutable reference catalog tables before clean re-import
      this.db.exec(`
        DELETE FROM scf_controls_fts;
        DELETE FROM scf_aos_fts;
        DELETE FROM scf_erls_fts;
        DELETE FROM scf_lineage_v5;
        DELETE FROM scf_change_overview;
        DELETE FROM scf_lists;
        DELETE FROM scf_privacy_principles;
        DELETE FROM scf_assessment_objectives;
        DELETE FROM scf_erls;
        DELETE FROM scf_control_threats;
        DELETE FROM scf_control_risks;
        DELETE FROM scf_threat_catalog;
        DELETE FROM scf_risk_catalog;
        DELETE FROM scf_control_mappings;
        DELETE FROM scf_controls_v5;
        DELETE FROM scf_strm_errata;
        DELETE FROM scf_focal_documents;
        DELETE FROM scf_domains;
      `);

      const insDomain = this.db.prepare(
        `INSERT INTO scf_domains (identifier, domain_number, domain_name, scr_principles, principle_intent)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const d of domains) {
        insDomain.run(d.identifier, d.domainNumber, d.domainName, d.scrPrinciples, d.principleIntent);
      }

      const insFd = this.db.prepare(
        `INSERT INTO scf_focal_documents (fdi, col_index, geography, scf_column_header, source, fdn, fds, strm_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const fd of focalDocuments) {
        insFd.run(fd.fdi, fd.colIndex, fd.geography, fd.scfColumnHeader, fd.source, fd.fdn, fd.fds, fd.strmUrl);
      }

      const insErrata = this.db.prepare(
        `INSERT INTO scf_strm_errata (fdn, fdi, errata) VALUES (?, ?, ?)`,
      );
      for (const e of strmErrata) {
        insErrata.run(e.fdn, e.fdi, e.errata);
      }

      const insControl = this.db.prepare(
        `INSERT INTO scf_controls_v5 (
          scf_id, domain_name, domain_id, control_name, control_description, legacy_scf_id,
          validation_cadence, erl_ids_json, bls_micro_small, bls_small, bls_medium, bls_large, bls_enterprise,
          control_question, relative_weighting, pptdf_applicability, nist_csf_function,
          scrm_tier1, scrm_tier2, scrm_tier3, risk_if_not_implemented,
          comp1_id, comp1_name, comp1_description, comp1_justification,
          comp2_id, comp2_name, comp2_description, comp2_justification,
          cmm_l0, cmm_l1, cmm_l2, cmm_l3, cmm_l4, cmm_l5,
          is_orphaned, community_derived_ticket,
          core_scrms, core_ai_enabled_ops, core_ai_model_deploy,
          core_esp_l1, core_esp_l2, core_esp_l3, core_fundamentals,
          core_mad, core_mso_l1, core_mso_l2, core_mso_l3, errata_2026_3
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?
        )`,
      );

      const insControlFts = this.db.prepare(
        `INSERT INTO scf_controls_fts (scf_id, domain_name, control_name, control_description, control_question, legacy_scf_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );

      for (const c of controls) {
        insControl.run(
          c.scfId, c.domainName, c.domainId, c.controlName, c.controlDescription, c.legacyScfId,
          c.validationCadence, JSON.stringify(c.erlIds),
          c.blsMicroSmall, c.blsSmall, c.blsMedium, c.blsLarge, c.blsEnterprise,
          c.controlQuestion, c.relativeWeighting, c.pptdfApplicability, c.nistCsfFunction,
          c.scrmTier1, c.scrmTier2, c.scrmTier3, c.riskIfNotImplemented,
          c.comp1Id, c.comp1Name, c.comp1Description, c.comp1Justification,
          c.comp2Id, c.comp2Name, c.comp2Description, c.comp2Justification,
          c.cmmL0, c.cmmL1, c.cmmL2, c.cmmL3, c.cmmL4, c.cmmL5,
          c.isOrphaned, c.communityDerivedTicket,
          c.coreScrms, c.coreAiEnabledOps, c.coreAiModelDeploy,
          c.coreEspL1, c.coreEspL2, c.coreEspL3, c.coreFundamentals,
          c.coreMad, c.coreMsoL1, c.coreMsoL2, c.coreMsoL3, c.errata20263,
        );
        insControlFts.run(
          c.scfId, c.domainName, c.controlName, c.controlDescription, c.controlQuestion, c.legacyScfId,
        );
      }

      const insMapping = this.db.prepare(
        `INSERT INTO scf_control_mappings (framework_version_id, scf_id, fdi, citation_code)
         VALUES ('scf_2026_3', ?, ?, ?)`,
      );
      for (const m of strmMappings) {
        insMapping.run(m.scfId, m.fdi, m.citationCode);
      }

      const insRisk = this.db.prepare(
        `INSERT INTO scf_risk_catalog (
          risk_id, risk_grouping, old_risk_id, risk_name, description, nist_csf_function,
          mat_pretax_income, mat_total_assets, mat_total_equity, mat_total_revenue
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of riskCatalog) {
        insRisk.run(
          r.riskId, r.riskGrouping, r.oldRiskId, r.riskName, r.description, r.nistCsfFunction,
          r.matPretaxIncome, r.matTotalAssets, r.matTotalEquity, r.matTotalRevenue,
        );
      }

      const insThreat = this.db.prepare(
        `INSERT INTO scf_threat_catalog (
          threat_id, threat_grouping, threat_name, description,
          mat_pretax_income, mat_total_assets, mat_total_equity, mat_total_revenue
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const t of threatCatalog) {
        insThreat.run(
          t.threatId, t.threatGrouping, t.threatName, t.description,
          t.matPretaxIncome, t.matTotalAssets, t.matTotalEquity, t.matTotalRevenue,
        );
      }

      const insCtrlRisk = this.db.prepare(
        `INSERT INTO scf_control_risks (scf_id, risk_id, likelihood) VALUES (?, ?, ?)`,
      );
      for (const cr of controlRisks) {
        insCtrlRisk.run(cr.scfId, cr.riskId, cr.likelihood);
      }

      const insCtrlThreat = this.db.prepare(
        `INSERT INTO scf_control_threats (scf_id, threat_id, likelihood) VALUES (?, ?, ?)`,
      );
      for (const ct of controlThreats) {
        insCtrlThreat.run(ct.scfId, ct.threatId, ct.likelihood);
      }

      const insErl = this.db.prepare(
        `INSERT INTO scf_erls (
          erl_id, seq_num, area_of_focus, artifact_name, artifact_description,
          scf_control_mappings_json, legacy_scf_mappings_json, cmmc_l2_control
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insErlFts = this.db.prepare(
        `INSERT INTO scf_erls_fts (erl_id, area_of_focus, artifact_name, artifact_description)
         VALUES (?, ?, ?, ?)`,
      );
      for (const e of erls) {
        insErl.run(
          e.erlId, e.seqNum, e.areaOfFocus, e.artifactName, e.artifactDescription,
          JSON.stringify(e.scfControlMappings), JSON.stringify(e.legacyScfMappings), e.cmmcL2Control,
        );
        insErlFts.run(e.erlId, e.areaOfFocus, e.artifactName, e.artifactDescription);
      }

      const insAo = this.db.prepare(
        `INSERT INTO scf_assessment_objectives (
          ao_id, scf_id, ao_statement, reciprocal_aos, sdp_recommended, pptdf_applicability,
          scr_cap_ar, ao_origins, notes, legacy_scf_id, cmmc_l1_ao,
          nist_800_53a, nist_800_171a, nist_800_171a_r3, nist_800_172a,
          asset_type, assessment_procedure, expected_results,
          assessment_status_default, inherited_default, assessment_frequency_default,
          last_date_assessed_default, performed_by_default
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insAoFts = this.db.prepare(
        `INSERT INTO scf_aos_fts (ao_id, scf_id, ao_statement, assessment_procedure, expected_results)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const a of aos) {
        insAo.run(
          a.aoId, a.scfId, a.aoStatement, a.reciprocalAos, a.sdpRecommended, a.pptdfApplicability,
          a.scrCapAr, a.aoOrigins, a.notes, a.legacyScfId, a.cmmcL1Ao,
          a.nist80053a, a.nist800171a, a.nist800171aR3, a.nist800172a,
          a.assetType, a.assessmentProcedure, a.expectedResults,
          a.assessmentStatusDefault, a.inheritedDefault, a.assessmentFrequencyDefault,
          a.lastDateAssessedDefault, a.performedByDefault,
        );
        insAoFts.run(a.aoId, a.scfId, a.aoStatement, a.assessmentProcedure, a.expectedResults);
      }

      const insPrivacy = this.db.prepare(
        `INSERT INTO scf_privacy_principles (
          seq_num, principle_name, principle_description, scf_domain, scf_control,
          scf_id, control_description, framework_mappings_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const p of privacyPrinciples) {
        insPrivacy.run(
          p.seqNum, p.principleName, p.principleDescription, p.scfDomain, p.scfControl,
          p.scfId, p.controlDescription, JSON.stringify(p.frameworkMappings),
        );
      }

      const insList = this.db.prepare(
        `INSERT INTO scf_lists (list_name, item_value) VALUES (?, ?)`,
      );
      for (const l of lists) {
        insList.run(l.listName, l.itemValue);
      }

      const insChange = this.db.prepare(
        `INSERT INTO scf_change_overview (scf_id, scf_domain, scf_control, control_description, legacy_scf_id, errata_2026_3)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const ch of changeOverview) {
        insChange.run(ch.scfId, ch.scfDomain, ch.scfControl, ch.controlDescription, ch.legacyScfId, ch.errata20263);
      }

      const insLineage = this.db.prepare(
        `INSERT INTO scf_lineage_v5 (new_scf_id, legacy_scf_id, scf_control_name, deprecated_control_name, change_type, errata_2026_3)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const lin of lineageRows) {
        insLineage.run(
          lin.newScfId, lin.legacyScfId, lin.scfControlName, lin.deprecatedControlName, lin.changeType, lin.errata,
        );
      }

      const countsSummary = {
        controls: controls.length,
        domains: domains.length,
        focalDocuments: focalDocuments.length,
        strmErrata: strmErrata.length,
        erls: erls.length,
        assessmentObjectives: aos.length,
        risks: riskCatalog.length,
        threats: threatCatalog.length,
        privacyPrinciples: privacyPrinciples.length,
        mergedControls: readThisMerged.length,
        coreFundamentals: coreFundamentalsCount,
        cmmcL1Aos: cmmcL1AoCount,
        changeOverview: changeOverview.length,
        strmMappings: strmMappings.length,
        controlRisks: controlRisks.length,
        controlThreats: controlThreats.length,
        lists: lists.length,
        lineageRows: lineageRows.length,
      };

      this.db.prepare(
        `INSERT INTO scf_catalog_imports (
          id, version_tag, workbook_sha256, workbook_bytes, sheet_counts_json,
          imported_at, imported_by, status, license_attribution
        ) VALUES (?, '2026.3', ?, ?, ?, ?, ?, 'completed', ?)`,
      ).run(
        importId,
        sha256,
        bytes,
        JSON.stringify(countsSummary),
        importedAt,
        options?.actorUserId ?? null,
        SCF_CC_BY_ND_ATTRIBUTION,
      );
    });

    commitTx();

    const result: ScfImportResult = {
      importId,
      workbookSha256: sha256,
      workbookBytes: bytes,
      durationMs: Date.now() - startMs,
      attribution: SCF_CC_BY_ND_ATTRIBUTION,
      counts: {
        controls: controls.length,
        domains: domains.length,
        focalDocuments: focalDocuments.length,
        strmErrata: strmErrata.length,
        erls: erls.length,
        assessmentObjectives: aos.length,
        risks: riskCatalog.length,
        threats: threatCatalog.length,
        privacyPrinciples: privacyPrinciples.length,
        mergedControls: readThisMerged.length,
        coreFundamentals: coreFundamentalsCount,
        cmmcL1Aos: cmmcL1AoCount,
        changeOverview: changeOverview.length,
        strmMappings: strmMappings.length,
        controlRisks: controlRisks.length,
        controlThreats: controlThreats.length,
        lists: lists.length,
        lineageRows: lineageRows.length,
      },
    };

    if (this.audit) {
      this.audit.log({
        actorUserId: options?.actorUserId,
        action: 'scf.catalog_imported',
        entityType: 'scf_catalog',
        entityId: importId,
        details: { sha256, bytes, durationMs: result.durationMs, counts: result.counts },
      });
    }

    return result;
  }

  getCatalogSummary() {
    const latestImport = this.db
      .prepare(
        `SELECT * FROM scf_catalog_imports ORDER BY imported_at DESC LIMIT 1`,
      )
      .get() as Record<string, unknown> | undefined;

    const countOf = (table: string, where = ''): number => {
      const row = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM ${table} ${where}`)
        .get() as { cnt: number };
      return row.cnt;
    };

    return {
      imported: Boolean(latestImport),
      versionTag: (latestImport?.version_tag as string) ?? '2026.3',
      workbookSha256: (latestImport?.workbook_sha256 as string) ?? null,
      workbookBytes: (latestImport?.workbook_bytes as number) ?? 0,
      importedAt: (latestImport?.imported_at as string) ?? null,
      attribution: (latestImport?.license_attribution as string) ?? SCF_CC_BY_ND_ATTRIBUTION,
      counts: {
        controls: countOf('scf_controls_v5'),
        domains: countOf('scf_domains'),
        focalDocuments: countOf('scf_focal_documents'),
        strmErrata: countOf('scf_strm_errata'),
        erls: countOf('scf_erls'),
        assessmentObjectives: countOf('scf_assessment_objectives'),
        risks: countOf('scf_risk_catalog'),
        threats: countOf('scf_threat_catalog'),
        privacyPrinciples: countOf('scf_privacy_principles'),
        mergedControls: countOf('scf_lineage_v5', "WHERE change_type = 'merged'"),
        coreFundamentals: countOf('scf_controls_v5', 'WHERE core_fundamentals = 1'),
        cmmcL1Aos: countOf('scf_assessment_objectives', "WHERE cmmc_l1_ao <> ''"),
        strmMappings: countOf('scf_control_mappings'),
        controlRisks: countOf('scf_control_risks'),
        controlThreats: countOf('scf_control_threats'),
      },
    };
  }

  queryControls(params: {
    q?: string;
    domain?: string;
    coreBundle?: string;
    fdi?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));
    const offset = (page - 1) * pageSize;

    const validCoreCols = new Set([
      'core_scrms', 'core_ai_enabled_ops', 'core_ai_model_deploy',
      'core_esp_l1', 'core_esp_l2', 'core_esp_l3', 'core_fundamentals',
      'core_mad', 'core_mso_l1', 'core_mso_l2', 'core_mso_l3',
    ]);

    const where: string[] = [];
    const args: unknown[] = [];
    let fromClause = 'FROM scf_controls_v5 c';
    let orderBy = 'ORDER BY c.scf_id ASC';

    if (params.q && params.q.trim().length > 0) {
      const ftsQuery = params.q
        .replace(/[\u0000-\u001f\u007f"'*^()]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => `"${t}"*`)
        .join(' ');
      if (ftsQuery) {
        fromClause += ' INNER JOIN scf_controls_fts fts ON fts.scf_id = c.scf_id';
        where.push('scf_controls_fts MATCH ?');
        args.push(ftsQuery);
        orderBy = 'ORDER BY bm25(scf_controls_fts) ASC, c.scf_id ASC';
      }
    }

    if (params.domain) {
      where.push('(c.domain_id = ? OR c.domain_name = ?)');
      args.push(params.domain, params.domain);
    }

    if (params.coreBundle && validCoreCols.has(params.coreBundle)) {
      where.push(`c.${params.coreBundle} = 1`);
    }

    if (params.fdi) {
      where.push('EXISTS (SELECT 1 FROM scf_control_mappings m WHERE m.scf_id = c.scf_id AND m.fdi = ?)');
      args.push(params.fdi);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS total ${fromClause} ${whereSql}`)
      .get(...(args as never[])) as { total: number };

    const items = this.db
      .prepare(`SELECT c.* ${fromClause} ${whereSql} ${orderBy} LIMIT ? OFFSET ?`)
      .all(...(args as never[]), pageSize, offset);

    return {
      total: totalRow.total,
      page,
      pageSize,
      items,
    };
  }

  getControlDetail(scfId: string) {
    const control = this.db
      .prepare('SELECT * FROM scf_controls_v5 WHERE scf_id = ?')
      .get(scfId) as Record<string, unknown> | undefined;
    if (!control) return null;

    const mappings = this.db
      .prepare(
        `SELECT m.fdi, m.citation_code, fd.fdn, fd.geography
         FROM scf_control_mappings m
         LEFT JOIN scf_focal_documents fd ON fd.fdi = m.fdi
         WHERE m.scf_id = ?
         ORDER BY m.fdi ASC, m.citation_code ASC`,
      )
      .all(scfId);

    const aos = this.db
      .prepare('SELECT * FROM scf_assessment_objectives WHERE scf_id = ? ORDER BY ao_id ASC')
      .all(scfId);

    const erlIds: string[] = JSON.parse((control.erl_ids_json as string) || '[]');
    const erls = erlIds.length > 0
      ? this.db
          .prepare(`SELECT * FROM scf_erls WHERE erl_id IN (${erlIds.map(() => '?').join(',')}) ORDER BY erl_id ASC`)
          .all(...erlIds)
      : [];

    const risks = this.db
      .prepare(
        `SELECT cr.risk_id, cr.likelihood, rc.risk_grouping, rc.risk_name, rc.nist_csf_function
         FROM scf_control_risks cr
         JOIN scf_risk_catalog rc ON rc.risk_id = cr.risk_id
         WHERE cr.scf_id = ? AND cr.likelihood IN ('Possible', 'Likely')
         ORDER BY CASE cr.likelihood WHEN 'Likely' THEN 1 ELSE 2 END, cr.risk_id ASC`,
      )
      .all(scfId);

    const threats = this.db
      .prepare(
        `SELECT ct.threat_id, ct.likelihood, tc.threat_grouping, tc.threat_name
         FROM scf_control_threats ct
         JOIN scf_threat_catalog tc ON tc.threat_id = ct.threat_id
         WHERE ct.scf_id = ? AND ct.likelihood IN ('Possible', 'Likely')
         ORDER BY CASE ct.likelihood WHEN 'Likely' THEN 1 ELSE 2 END, ct.threat_id ASC`,
      )
      .all(scfId);

    const lineage = this.db
      .prepare('SELECT * FROM scf_lineage_v5 WHERE new_scf_id = ?')
      .all(scfId);

    return {
      control,
      mappings,
      assessmentObjectives: aos,
      erls,
      elevatedRisks: risks,
      elevatedThreats: threats,
      lineage,
      attribution: SCF_CC_BY_ND_ATTRIBUTION,
    };
  }

  queryStrmCrosswalk(fdis: string[], mode: 'union' | 'intersection' = 'union') {
    const cleanFdis = Array.from(new Set(fdis.map((f) => f.trim()).filter(Boolean)));
    const t0 = performance.now();
    if (cleanFdis.length === 0) {
      return { mode, fdis: [], count: 0, elapsedMs: 0, controls: [] };
    }

    const placeholders = cleanFdis.map(() => '?').join(',');
    const sql =
      mode === 'intersection'
        ? `SELECT m.scf_id, c.domain_id, c.control_name, c.relative_weighting,
                  COUNT(DISTINCT m.fdi) AS matched_fdi_count,
                  GROUP_CONCAT(DISTINCT m.fdi) AS matched_fdis
           FROM scf_control_mappings m
           JOIN scf_controls_v5 c ON c.scf_id = m.scf_id
           WHERE m.fdi IN (${placeholders})
           GROUP BY m.scf_id
           HAVING COUNT(DISTINCT m.fdi) = ?
           ORDER BY m.scf_id ASC`
        : `SELECT m.scf_id, c.domain_id, c.control_name, c.relative_weighting,
                  COUNT(DISTINCT m.fdi) AS matched_fdi_count,
                  GROUP_CONCAT(DISTINCT m.fdi) AS matched_fdis
           FROM scf_control_mappings m
           JOIN scf_controls_v5 c ON c.scf_id = m.scf_id
           WHERE m.fdi IN (${placeholders})
           GROUP BY m.scf_id
           ORDER BY matched_fdi_count DESC, m.scf_id ASC`;

    const rows =
      mode === 'intersection'
        ? this.db.prepare(sql).all(...cleanFdis, cleanFdis.length)
        : this.db.prepare(sql).all(...cleanFdis);

    const elapsedMs = Number((performance.now() - t0).toFixed(3));
    return {
      mode,
      fdis: cleanFdis,
      count: rows.length,
      elapsedMs,
      controls: rows,
    };
  }

  // Legacy SCF # -> 2026.3 SCF # Lineage Migration (Preview, Apply, Rollback)
  previewLegacyLineageMigration(workspaceId: string, legacyControlIds: string[]): LineagePreviewResult {
    const findLineage = this.db.prepare(
      `SELECT new_scf_id, legacy_scf_id, scf_control_name, deprecated_control_name, change_type, errata_2026_3
       FROM scf_lineage_v5
       WHERE legacy_scf_id = ?
       ORDER BY CASE change_type WHEN 'merged' THEN 1 WHEN 'renumbered' THEN 2 ELSE 3 END
       LIMIT 1`,
    );
    const findCurrent = this.db.prepare(
      `SELECT scf_id, control_name, errata_2026_3 FROM scf_controls_v5 WHERE scf_id = ?`,
    );

    const mappings: LineageResolutionItem[] = [];
    let unchangedCount = 0;
    let renumberedCount = 0;
    let mergedCount = 0;
    let unknownCount = 0;

    for (const rawId of legacyControlIds) {
      const legacyId = rawId.trim();
      const row = findLineage.get(legacyId) as
        | {
            new_scf_id: string;
            legacy_scf_id: string;
            scf_control_name: string;
            deprecated_control_name: string;
            change_type: 'unchanged' | 'renumbered' | 'merged' | 'new';
            errata_2026_3: string;
          }
        | undefined;

      if (row) {
        const changeType = row.change_type === 'new' ? 'unchanged' : row.change_type;
        if (changeType === 'unchanged') unchangedCount += 1;
        else if (changeType === 'renumbered') renumberedCount += 1;
        else if (changeType === 'merged') mergedCount += 1;

        mappings.push({
          legacyScfId: legacyId,
          newScfId: row.new_scf_id,
          changeType,
          scfControlName: row.scf_control_name,
          deprecatedControlName: row.deprecated_control_name,
          errata: row.errata_2026_3,
        });
      } else {
        const cur = findCurrent.get(legacyId) as
          | { scf_id: string; control_name: string; errata_2026_3: string }
          | undefined;
        if (cur) {
          unchangedCount += 1;
          mappings.push({
            legacyScfId: legacyId,
            newScfId: cur.scf_id,
            changeType: 'unchanged',
            scfControlName: cur.control_name,
            deprecatedControlName: '',
            errata: cur.errata_2026_3,
          });
        } else {
          unknownCount += 1;
          mappings.push({
            legacyScfId: legacyId,
            newScfId: null,
            changeType: 'unknown',
            scfControlName: '',
            deprecatedControlName: '',
            errata: '',
          });
        }
      }
    }

    return {
      workspaceId,
      totalInput: legacyControlIds.length,
      resolvedCount: unchangedCount + renumberedCount + mergedCount,
      unchangedCount,
      renumberedCount,
      mergedCount,
      unknownCount,
      mappings,
    };
  }

  applyLegacyLineageMigration(workspaceId: string, legacyControlIds: string[], actorUserId: string) {
    const preview = this.previewLegacyLineageMigration(workspaceId, legacyControlIds);
    const migrationId = `linmig_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();

    const applyTx = this.db.transaction(() => {
      const beforeRows = this.db
        .prepare('SELECT * FROM workspace_msr_controls WHERE workspace_id = ?')
        .all(workspaceId);

      // Remove legacy IDs that were renumbered/merged and upsert canonical 2026.3 SCF IDs
      const delLegacy = this.db.prepare(
        'DELETE FROM workspace_msr_controls WHERE workspace_id = ? AND scf_id = ?',
      );
      const upsertNew = this.db.prepare(
        `INSERT INTO workspace_msr_controls (
          id, workspace_id, scf_id, source_type, status, provenance_fdis_json,
          override_justification, updated_at
        ) VALUES (?, ?, ?, 'mcr', 'in_scope', '[]', ?, ?)
        ON CONFLICT(workspace_id, scf_id) DO UPDATE SET
          override_justification = excluded.override_justification,
          updated_at = excluded.updated_at`,
      );

      for (const m of preview.mappings) {
        if (!m.newScfId) continue;
        if (m.legacyScfId !== m.newScfId) {
          delLegacy.run(workspaceId, m.legacyScfId);
        }
        const id = `msr_${crypto.randomBytes(6).toString('hex')}`;
        const note = `Migrated from legacy SCF ${m.legacyScfId} (${m.changeType})`;
        upsertNew.run(id, workspaceId, m.newScfId, note, now);
      }

      this.db.prepare(
        `INSERT INTO scf_lineage_migrations (
          migration_id, workspace_id, status, preview_json, applied_snapshot_json,
          applied_by, applied_at
        ) VALUES (?, ?, 'applied', ?, ?, ?, ?)`,
      ).run(
        migrationId,
        workspaceId,
        JSON.stringify(preview),
        JSON.stringify({ workspaceMsrControlsBefore: beforeRows }),
        actorUserId,
        now,
      );
    });

    applyTx();

    if (this.audit) {
      this.audit.log({
        actorUserId,
        action: 'scf.lineage_migration_applied',
        entityType: 'scf_lineage_migration',
        entityId: migrationId,
        details: {
          workspaceId,
          resolvedCount: preview.resolvedCount,
          mergedCount: preview.mergedCount,
          renumberedCount: preview.renumberedCount,
        },
      });
    }

    return {
      migrationId,
      status: 'applied',
      appliedAt: now,
      preview,
    };
  }

  getLineageMigration(migrationId: string) {
    return this.db
      .prepare('SELECT * FROM scf_lineage_migrations WHERE migration_id = ?')
      .get(migrationId) as
      | {
          migration_id: string;
          workspace_id: string;
          status: string;
          applied_snapshot_json: string;
        }
      | undefined;
  }

  rollbackLegacyLineageMigration(
    migrationId: string,
    actorUserId: string,
    expectedWorkspaceId?: string,
  ) {
    const rec = this.getLineageMigration(migrationId);

    if (!rec) {
      throw new Error(`Lineage migration ${migrationId} not found`);
    }
    if (expectedWorkspaceId && rec.workspace_id !== expectedWorkspaceId) {
      throw new Error(`Permission denied: no access to workspace ${rec.workspace_id}`);
    }
    if (rec.status !== 'applied') {
      throw new Error(`Lineage migration ${migrationId} cannot be rolled back from status '${rec.status}'`);
    }

    const snapshot = JSON.parse(rec.applied_snapshot_json || '{}') as {
      workspaceMsrControlsBefore?: Array<Record<string, unknown>>;
    };
    const now = new Date().toISOString();

    const rollbackTx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM workspace_msr_controls WHERE workspace_id = ?').run(rec.workspace_id);

      const ins = this.db.prepare(
        `INSERT INTO workspace_msr_controls (
          id, workspace_id, scf_id, source_type, status, provenance_fdis_json,
          override_justification, compensating_control_id, compensating_justification,
          pptdf_people, pptdf_process, pptdf_technology, pptdf_data, pptdf_facility,
          owner_name, locked, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const row of snapshot.workspaceMsrControlsBefore ?? []) {
        ins.run(
          String(row.id),
          String(row.workspace_id),
          String(row.scf_id),
          String(row.source_type),
          String(row.status),
          String(row.provenance_fdis_json ?? '[]'),
          String(row.override_justification ?? ''),
          String(row.compensating_control_id ?? ''),
          String(row.compensating_justification ?? ''),
          Number(row.pptdf_people ?? 1),
          Number(row.pptdf_process ?? 1),
          Number(row.pptdf_technology ?? 1),
          Number(row.pptdf_data ?? 1),
          Number(row.pptdf_facility ?? 0),
          String(row.owner_name ?? ''),
          Number(row.locked ?? 0),
          String(row.updated_at ?? now),
        );
      }

      this.db
        .prepare(
          `UPDATE scf_lineage_migrations
           SET status = 'rolled_back', rolled_back_by = ?, rolled_back_at = ?
           WHERE migration_id = ?`,
        )
        .run(actorUserId, now, migrationId);
    });

    rollbackTx();

    if (this.audit) {
      this.audit.log({
        actorUserId,
        action: 'scf.lineage_migration_rolled_back',
        entityType: 'scf_lineage_migration',
        entityId: migrationId,
        details: {
          workspaceId: rec.workspace_id,
          restoredRows: snapshot.workspaceMsrControlsBefore?.length ?? 0,
        },
      });
    }

    return {
      migrationId,
      workspaceId: rec.workspace_id,
      status: 'rolled_back',
      rolledBackAt: now,
      restoredCount: snapshot.workspaceMsrControlsBefore?.length ?? 0,
    };
  }
}
