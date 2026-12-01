import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';
import type { GraphService } from './graph.service.js';
import type { AppConfig } from '../config.js';

/**
 * Compare semantic/numeric release tags like 2026.10 vs 2026.3 or v2026.3.1.
 * Returns 1 if a > b, -1 if a < b, 0 if equal, or null if format unrecognised.
 */
export function compareReleaseTags(a: string, b: string): number | null {
  const parse = (tag: string): number[] | null => {
    const clean = tag.trim().replace(/^v/i, '');
    if (!/^\d+(\.\d+)*$/.test(clean)) return null;
    return clean.split('.').map((n) => Number(n));
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return null;
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

const VALID_INCIDENT_TRANSITIONS: Record<string, string[]> = {
  new: ['triaging', 'investigating', 'closed'],
  triaging: ['investigating', 'contained', 'closed'],
  investigating: ['contained', 'eradicated', 'closed'],
  contained: ['eradicated', 'recovered', 'closed'],
  eradicated: ['recovered', 'closed'],
  recovered: ['closed'],
  closed: ['investigating'], // audited reopen
};

export interface ScfReleaseCheckCache {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  etag: string | null;
  newestRecognisedTag: string | null;
  sourceUrl: string;
  status: 'never_checked' | 'up_to_date' | 'update_available' | 'unable_to_check' | 'review_version_format' | 'offline';
  message: string;
  releaseNotes?: string;
  publishedAt?: string;
  retryAfterSeconds?: number;
}

export class GrcService {
  private scfCheckCache: ScfReleaseCheckCache = {
    lastAttemptAt: null,
    lastSuccessAt: null,
    etag: null,
    newestRecognisedTag: null,
    sourceUrl: 'https://api.github.com/repos/securecontrolsframework/securecontrolsframework/releases',
    status: 'never_checked',
    message: 'No release check performed yet.',
  };
  private inFlightCheck: Promise<ScfReleaseCheckCache> | null = null;
  private activationLock = false;

  constructor(
    private db: Db,
    private config: AppConfig,
    private audit: AuditService,
    private evidence: EvidenceService,
    private graph: GraphService
  ) {}

  getActiveFrameworkVersion(frameworkCode = 'SCF'): Record<string, unknown> | undefined {
    return this.db
      .prepare('SELECT * FROM framework_versions WHERE framework_code = ? AND is_active = 1 LIMIT 1')
      .get(frameworkCode) as Record<string, unknown> | undefined;
  }

  getExecutiveDashboard(): Record<string, unknown> {
    const activeFw = this.getActiveFrameworkVersion('SCF');
    const totalControls = activeFw
      ? Number(
          (
            this.db
              .prepare('SELECT COUNT(*) as c FROM scf_controls WHERE framework_version_id = ?')
              .get(String(activeFw.id)) as { c: number }
          ).c
        )
      : 0;

    const assessedRows = activeFw
      ? (this.db
          .prepare(
            `SELECT a.implementation_status, COUNT(*) as c, AVG(a.maturity_level) as avg_mat
             FROM control_assessments a
             WHERE a.framework_version_id = ?
             GROUP BY a.implementation_status`
          )
          .all(String(activeFw.id)) as Array<{ implementation_status: string; c: number; avg_mat: number }>)
      : [];

    const implementedCount = assessedRows
      .filter((r) => r.implementation_status === 'implemented' || r.implementation_status === 'verified')
      .reduce((s, r) => s + Number(r.c), 0);
    const totalAssessed = assessedRows.reduce((s, r) => s + Number(r.c), 0);
    const controlCoveragePct = totalControls > 0 ? Number(((implementedCount / totalControls) * 100).toFixed(1)) : 0;

    const risks = this.db.prepare('SELECT * FROM risks ORDER BY residual_score DESC').all() as Array<Record<string, unknown>>;
    const openRisks = risks.filter((r) => r.treatment_status !== 'closed');
    const criticalRisks = openRisks.filter((r) => r.severity === 'critical' || r.severity === 'high');

    const assets = this.db.prepare('SELECT * FROM assets ORDER BY exposure_score DESC').all() as Array<Record<string, unknown>>;
    const incidents = this.db.prepare('SELECT * FROM incidents ORDER BY created_at DESC LIMIT 10').all() as Array<Record<string, unknown>>;

    const blueRules = Number((this.db.prepare("SELECT COUNT(*) as c FROM detection_rules WHERE status = 'enabled'").get() as { c: number }).c);
    const blueEvals = this.db.prepare('SELECT SUM(tp) as tp, SUM(fn) as fn, SUM(fp) as fp, SUM(tn) as tn FROM detection_evaluations').get() as Record<string, number | null>;
    const redFindings = Number((this.db.prepare('SELECT COUNT(*) as c FROM red_findings').get() as { c: number }).c);
    const purpleRemediations = this.db
      .prepare('SELECT status, COUNT(*) as c FROM purple_remediations GROUP BY status')
      .all() as Array<{ status: string; c: number }>;

    const evidenceCount = Number((this.db.prepare('SELECT COUNT(*) as c FROM evidence_revisions WHERE is_tombstoned = 0').get() as { c: number }).c);
    const recentAudit = this.audit.list(12);

    // Traceable posture score formula: 60% control coverage + 40% risk mitigation ratio
    const riskMitigationRatio = risks.length > 0 ? ((risks.length - criticalRisks.length) / risks.length) * 100 : 100;
    const postureScore = Number((controlCoveragePct * 0.6 + riskMitigationRatio * 0.4).toFixed(1));

    return {
      dataLabel: activeFw && Number(activeFw.is_synthetic) === 1 ? 'Synthetic Clean-Install Catalog' : 'Imported Licensed Catalog',
      activeFramework: activeFw ?? null,
      posture: {
        score: postureScore,
        formula: '0.6 * (implemented_controls / total_controls * 100) + 0.4 * ((total_risks - high_or_critical_open_risks) / total_risks * 100)',
        numerator: implementedCount,
        denominator: totalControls,
      },
      controls: {
        total: totalControls,
        assessed: totalAssessed,
        implemented: implementedCount,
        coveragePct: controlCoveragePct,
        statusDistribution: assessedRows,
      },
      risks: {
        total: risks.length,
        open: openRisks.length,
        highOrCritical: criticalRisks.length,
        topExposures: openRisks.slice(0, 5),
      },
      assets: {
        total: assets.length,
        criticalCount: assets.filter((a) => a.criticality === 'critical').length,
        items: assets.slice(0, 5),
      },
      incidents: {
        total: incidents.length,
        open: incidents.filter((i) => i.status !== 'closed').length,
        recent: incidents.slice(0, 5),
      },
      crossModule: {
        blueActiveRules: blueRules,
        blueDetectionMetrics: {
          tp: blueEvals.tp ?? 0,
          fn: blueEvals.fn ?? 0,
          fp: blueEvals.fp ?? 0,
          tn: blueEvals.tn ?? 0,
        },
        redFindingsCount: redFindings,
        purpleRemediations,
        evidenceRevisionsCount: evidenceCount,
      },
      securityPulse: recentAudit,
      recommendedActions: [
        ...(criticalRisks.length > 0
          ? [{ priority: 'high', title: `Review ${criticalRisks.length} high/critical open risks`, route: '/risks' }]
          : []),
        { priority: 'medium', title: 'Inspect SCF Control Atlas evidence paths', route: '/graph' },
        { priority: 'medium', title: 'Run or review SPECTRAPurple assurance loop', route: '/purple' },
      ],
    };
  }

  listControls(query: {
    search?: string;
    domain?: string;
    status?: string;
    sortBy?: string;
    page?: number;
    pageSize?: number;
    frameworkVersionId?: string;
  }): Record<string, unknown> {
    const fw = query.frameworkVersionId
      ? (this.db.prepare('SELECT * FROM framework_versions WHERE id = ?').get(query.frameworkVersionId) as Record<string, unknown> | undefined)
      : this.getActiveFrameworkVersion('SCF');

    if (!fw) {
      return { frameworkVersion: null, items: [], total: 0, domains: [] };
    }

    const conditions = ['c.framework_version_id = ?'];
    const bindings: unknown[] = [String(fw.id)];

    if (query.domain) {
      conditions.push('c.domain = ?');
      bindings.push(query.domain);
    }
    if (query.status) {
      conditions.push("COALESCE(a.implementation_status, 'not_assessed') = ?");
      bindings.push(query.status);
    }
    if (query.search && query.search.trim()) {
      const s = `%${query.search.trim().toLowerCase()}%`;
      conditions.push(
        '(LOWER(c.control_id) LIKE ? OR LOWER(COALESCE(c.legacy_id, \'\')) LIKE ? OR LOWER(c.name) LIKE ? OR LOWER(c.description) LIKE ? OR LOWER(c.domain) LIKE ? OR LOWER(c.mappings_json) LIKE ?)'
      );
      bindings.push(s, s, s, s, s, s);
    }

    const sortMap: Record<string, string> = {
      id: 'c.control_id ASC',
      name: 'c.name ASC',
      domain: 'c.domain ASC, c.control_id ASC',
      weight: 'c.weight DESC',
      status: "COALESCE(a.implementation_status, 'not_assessed') ASC",
      maturity: 'COALESCE(a.maturity_level, 0) DESC',
    };
    const orderBy = sortMap[query.sortBy || 'id'] || 'c.control_id ASC';

    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize || 25));
    const offset = (page - 1) * pageSize;

    const total = Number(
      (
        this.db
          .prepare(
            `SELECT COUNT(*) as c
             FROM scf_controls c
             LEFT JOIN control_assessments a ON a.control_internal_id = c.internal_id
             WHERE ${conditions.join(' AND ')}`
          )
          .get(...bindings) as { c: number }
      ).c
    );

    const rows = this.db
      .prepare(
        `SELECT c.*,
                COALESCE(a.implementation_status, 'not_assessed') as implementation_status,
                COALESCE(a.maturity_level, 0) as maturity_level,
                COALESCE(a.owner_name, 'Unassigned') as owner_name,
                COALESCE(a.cadence_days, 90) as cadence_days,
                a.evidence_request_id,
                a.notes as assessment_notes,
                a.assessed_at,
                a.review_state
         FROM scf_controls c
         LEFT JOIN control_assessments a ON a.control_internal_id = c.internal_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`
      )
      .all(...bindings, pageSize, offset) as Array<Record<string, unknown>>;

    const domains = (
      this.db
        .prepare('SELECT DISTINCT domain FROM scf_controls WHERE framework_version_id = ? ORDER BY domain ASC')
        .all(String(fw.id)) as Array<{ domain: string }>
    ).map((d) => d.domain);

    return {
      frameworkVersion: fw,
      total,
      page,
      pageSize,
      domains,
      items: rows.map((r) => ({
        ...r,
        pptdf: JSON.parse(String(r.pptdf_json || '[]')),
        mappings: JSON.parse(String(r.mappings_json || '{}')),
      })),
    };
  }

  getControlDetail(internalId: string, user: AuthUser): Record<string, unknown> | null {
    const row = this.db
      .prepare(
        `SELECT c.*, fv.release_tag, fv.licence_label, fv.is_synthetic,
                COALESCE(a.implementation_status, 'not_assessed') as implementation_status,
                COALESCE(a.maturity_level, 0) as maturity_level,
                COALESCE(a.owner_name, 'Unassigned') as owner_name,
                COALESCE(a.cadence_days, 90) as cadence_days,
                a.evidence_request_id, a.notes as assessment_notes, a.assessed_at, a.review_state
         FROM scf_controls c
         JOIN framework_versions fv ON fv.id = c.framework_version_id
         LEFT JOIN control_assessments a ON a.control_internal_id = c.internal_id
         WHERE c.internal_id = ? OR c.control_id = ?
         ORDER BY fv.is_active DESC LIMIT 1`
      )
      .get(internalId, internalId) as Record<string, unknown> | undefined;

    if (!row) return null;
    const cid = String(row.internal_id);
    const risks = this.db.prepare('SELECT * FROM risks WHERE control_internal_id = ?').all(cid);
    const lineage = this.db
      .prepare('SELECT * FROM scf_control_lineage WHERE from_internal_id = ? OR to_internal_id = ?')
      .all(cid, cid);
    const evidenceItems = this.evidence.listVisible(user, { sourceEntityId: cid });
    const history = this.db
      .prepare('SELECT * FROM control_assessments WHERE control_internal_id = ? ORDER BY assessed_at DESC')
      .all(cid);

    return {
      ...row,
      pptdf: JSON.parse(String(row.pptdf_json || '[]')),
      mappings: JSON.parse(String(row.mappings_json || '{}')),
      relatedRisks: risks,
      lineage,
      evidence: evidenceItems,
      assessmentHistory: history,
    };
  }

  updateControlAssessment(
    internalId: string,
    input: {
      implementationStatus: string;
      maturityLevel: number;
      ownerName: string;
      notes: string;
      cadenceDays?: number;
    },
    user: AuthUser
  ): Record<string, unknown> {
    const ctrl = this.db
      .prepare('SELECT internal_id, framework_version_id, control_id FROM scf_controls WHERE internal_id = ?')
      .get(internalId) as { internal_id: string; framework_version_id: string; control_id: string } | undefined;
    if (!ctrl) throw new Error('Control not found');

    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT id FROM control_assessments WHERE control_internal_id = ?')
      .get(internalId) as { id: string } | undefined;

    if (existing) {
      this.db
        .prepare(
          `UPDATE control_assessments
           SET implementation_status = ?, maturity_level = ?, owner_name = ?, notes = ?, cadence_days = ?, assessed_by = ?, assessed_at = ?, review_state = 'current'
           WHERE id = ?`
        )
        .run(
          input.implementationStatus,
          input.maturityLevel,
          input.ownerName,
          input.notes,
          input.cadenceDays ?? 90,
          user.id,
          now,
          existing.id
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO control_assessments (id, control_internal_id, framework_version_id, implementation_status, maturity_level, owner_name, cadence_days, notes, assessed_by, assessed_at, review_state)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'current')`
        )
        .run(
          `ca_${crypto.randomUUID()}`,
          internalId,
          ctrl.framework_version_id,
          input.implementationStatus,
          input.maturityLevel,
          input.ownerName,
          input.cadenceDays ?? 90,
          input.notes,
          user.id,
          now
        );
    }

    this.audit.log({
      actorUserId: user.id,
      action: 'grc.control_assessed',
      entityType: 'control',
      entityId: internalId,
      details: { controlId: ctrl.control_id, status: input.implementationStatus, maturity: input.maturityLevel },
    });

    return this.getControlDetail(internalId, user) as Record<string, unknown>;
  }

  /**
   * Section 6.2.2: Check for SCF updates (coalesced, ETag-aware, offline-safe, numeric version comparison).
   */
  getScfUpdateStatus(): ScfReleaseCheckCache {
    return { ...this.scfCheckCache };
  }

  async checkForScfUpdates(
    user: AuthUser,
    options?: { fetcher?: typeof fetch; offlineOverride?: boolean }
  ): Promise<ScfReleaseCheckCache> {
    if (!user.permissions.includes('frameworks:check_updates')) {
      throw new Error('Permission frameworks:check_updates required');
    }

    const isOffline = options?.offlineOverride ?? (this.config.offlineMode || !this.config.allowScfUpdateCheck);
    const active = this.getActiveFrameworkVersion('SCF');
    const installedTag = active ? String(active.release_tag) : '0.0';

    if (isOffline) {
      this.scfCheckCache = {
        ...this.scfCheckCache,
        lastAttemptAt: new Date().toISOString(),
        status: 'offline',
        message: 'Strict offline mode or egress disabled. Showing cached timestamp; use Import local file.',
      };
      return this.getScfUpdateStatus();
    }

    if (this.inFlightCheck) {
      return this.inFlightCheck;
    }

    this.inFlightCheck = (async () => {
      const now = new Date().toISOString();
      this.scfCheckCache.lastAttemptAt = now;
      const doFetch = options?.fetcher ?? fetch;
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'CISOTeam-v5.0-ReleaseChecker',
      };
      if (this.scfCheckCache.etag) {
        headers['If-None-Match'] = this.scfCheckCache.etag;
      }

      try {
        const resp = await doFetch(this.scfCheckCache.sourceUrl, { method: 'GET', headers });
        if (resp.status === 304 && this.scfCheckCache.newestRecognisedTag) {
          this.scfCheckCache.lastSuccessAt = now;
          return this.getScfUpdateStatus();
        }
        if (resp.status === 403 || resp.status === 429) {
          const retryAfter = Number(resp.headers.get('retry-after') || 60);
          this.scfCheckCache = {
            ...this.scfCheckCache,
            status: 'unable_to_check',
            message: `GitHub API rate limit (${resp.status}). Cached status preserved.`,
            retryAfterSeconds: retryAfter,
          };
          return this.getScfUpdateStatus();
        }
        if (!resp.ok) {
          this.scfCheckCache = {
            ...this.scfCheckCache,
            status: 'unable_to_check',
            message: `Unable to check releases (HTTP ${resp.status}). Cached status preserved.`,
          };
          return this.getScfUpdateStatus();
        }

        const data = (await resp.json()) as unknown;
        if (!Array.isArray(data)) {
          this.scfCheckCache = {
            ...this.scfCheckCache,
            status: 'unable_to_check',
            message: 'Malformed release metadata response.',
          };
          return this.getScfUpdateStatus();
        }

        const stable = data.filter(
          (r: Record<string, unknown>) => !r.draft && !r.prerelease && typeof r.tag_name === 'string'
        ) as Array<Record<string, unknown>>;

        let newest: Record<string, unknown> | null = null;
        let hasUnrecognised = false;
        for (const rel of stable) {
          const tag = String(rel.tag_name);
          if (compareReleaseTags(tag, '0.0') === null) {
            hasUnrecognised = true;
            continue;
          }
          if (!newest || (compareReleaseTags(tag, String(newest.tag_name)) ?? 0) > 0) {
            newest = rel;
          }
        }

        if (!newest) {
          this.scfCheckCache = {
            ...this.scfCheckCache,
            lastSuccessAt: now,
            status: hasUnrecognised ? 'review_version_format' : 'unable_to_check',
            message: hasUnrecognised
              ? 'Review version format: release tags did not match supported numeric format.'
              : 'No stable releases found.',
          };
          return this.getScfUpdateStatus();
        }

        const newestTag = String(newest.tag_name);
        const cmp = compareReleaseTags(newestTag, installedTag);
        const etag = resp.headers.get('etag');

        this.scfCheckCache = {
          lastAttemptAt: now,
          lastSuccessAt: now,
          etag: etag ?? this.scfCheckCache.etag,
          newestRecognisedTag: newestTag,
          sourceUrl: String(newest.html_url || this.scfCheckCache.sourceUrl),
          publishedAt: newest.published_at ? String(newest.published_at) : undefined,
          releaseNotes: String(newest.body || '').replace(/[<>]/g, '').slice(0, 1000),
          status: cmp === null ? 'review_version_format' : cmp > 0 ? 'update_available' : 'up_to_date',
          message:
            cmp === null
              ? 'Review version format'
              : cmp > 0
                ? `Newer stable release ${newestTag} available (installed: ${installedTag}).`
                : `Up to date (${installedTag}).`,
        };

        this.audit.log({
          actorUserId: user.id,
          action: 'frameworks.scf_update_checked',
          entityType: 'framework',
          details: { installedTag, newestTag, status: this.scfCheckCache.status },
        });
        return this.getScfUpdateStatus();
      } catch (err) {
        this.scfCheckCache = {
          ...this.scfCheckCache,
          status: 'unable_to_check',
          message: `Unable to check: ${err instanceof Error ? err.message : String(err)}`,
        };
        return this.getScfUpdateStatus();
      } finally {
        this.inFlightCheck = null;
      }
    })();

    return this.inFlightCheck;
  }

  /**
   * Section 6.2.2 Step 4: Stage & preview an SCF update without changing the active release.
   */
  stageScfUpdate(
    user: AuthUser,
    payload: {
      releaseTag: string;
      sourceUrl?: string;
      licenceLabel?: string;
      isSynthetic?: boolean;
      controls: Array<{
        controlId: string;
        legacyId?: string | null;
        predecessorId?: string | null;
        domain: string;
        name: string;
        description: string;
        assessmentQuestion: string;
        weight?: number;
        mappings?: Record<string, string[]>;
        ambiguousSplitFrom?: string | null;
      }>;
    }
  ): Record<string, unknown> {
    if (!user.permissions.includes('frameworks:admin')) {
      throw new Error('Permission frameworks:admin required to stage SCF updates');
    }
    const active = this.getActiveFrameworkVersion('SCF');
    const existingControls = active
      ? (this.db
          .prepare('SELECT internal_id, control_id, name, domain FROM scf_controls WHERE framework_version_id = ?')
          .all(String(active.id)) as Array<{ internal_id: string; control_id: string; name: string; domain: string }>)
      : [];
    const existingById = new Map(existingControls.map((c) => [c.control_id, c]));

    let added = 0;
    let revised = 0;
    let renumbered = 0;
    let ambiguous = 0;
    const matchedOld = new Set<string>();

    for (const c of payload.controls) {
      if (c.ambiguousSplitFrom) {
        ambiguous += 1;
        matchedOld.add(c.ambiguousSplitFrom);
      } else if (c.predecessorId && existingById.has(c.predecessorId)) {
        renumbered += 1;
        matchedOld.add(c.predecessorId);
      } else if (existingById.has(c.controlId)) {
        revised += 1;
        matchedOld.add(c.controlId);
      } else {
        added += 1;
      }
    }

    const retired = existingControls.filter((c) => !matchedOld.has(c.control_id)).length;
    const artifactSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(payload))
      .digest('hex');

    const diffSummary = {
      installedTag: active ? String(active.release_tag) : null,
      candidateTag: payload.releaseTag,
      added,
      revised,
      renumbered,
      retired,
      ambiguousQueuedForReview: ambiguous,
      artifactSha256,
    };

    const stagingId = `stg_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO scf_staging_releases (id, release_tag, source_url, artifact_sha256, expected_active_version_id, diff_summary_json, payload_json, status, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'staged', ?, ?)`
      )
      .run(
        stagingId,
        payload.releaseTag,
        payload.sourceUrl ?? null,
        artifactSha256,
        active ? String(active.id) : null,
        JSON.stringify(diffSummary),
        JSON.stringify(payload),
        user.id,
        new Date().toISOString()
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'frameworks.scf_update_staged',
      entityType: 'framework_staging',
      entityId: stagingId,
      details: diffSummary,
    });

    return { stagingId, status: 'staged', diffSummary };
  }

  /**
   * Section 6.2.2 Step 5: Transactional activation pinning staging digest & expected active revision.
   * Preserves historical releases and assessments; queues ambiguous splits.
   */
  applyStagedScfUpdate(
    user: AuthUser,
    stagingId: string,
    expectedDigest: string
  ): Record<string, unknown> {
    if (!user.permissions.includes('frameworks:admin')) {
      throw new Error('Permission frameworks:admin required to apply SCF updates');
    }
    if (this.activationLock) {
      throw new Error('Concurrent framework activation in progress — retry after completion');
    }
    this.activationLock = true;
    try {
      const staged = this.db
        .prepare('SELECT * FROM scf_staging_releases WHERE id = ?')
        .get(stagingId) as Record<string, unknown> | undefined;
      if (!staged || staged.status !== 'staged') {
        throw new Error('Staging record not found or already processed');
      }
      if (String(staged.artifact_sha256) !== expectedDigest) {
        throw new Error('Stale preview: staging digest mismatch');
      }

      const active = this.getActiveFrameworkVersion('SCF');
      if (staged.expected_active_version_id && active && String(active.id) !== String(staged.expected_active_version_id)) {
        throw new Error('Stale preview: active framework version changed since staging');
      }

      const payload = JSON.parse(String(staged.payload_json)) as {
        releaseTag: string;
        licenceLabel?: string;
        isSynthetic?: boolean;
        controls: Array<{
          controlId: string;
          legacyId?: string | null;
          predecessorId?: string | null;
          domain: string;
          name: string;
          description: string;
          assessmentQuestion: string;
          weight?: number;
          mappings?: Record<string, string[]>;
          ambiguousSplitFrom?: string | null;
        }>;
      };

      const newVersionId = `fw_scf_${payload.releaseTag.replace(/[^a-zA-Z0-9._-]/g, '_')}_${crypto.randomUUID().slice(0, 6)}`;
      const now = new Date().toISOString();

      const tx = this.db.transaction(() => {
        this.db.prepare("UPDATE framework_versions SET is_active = 0 WHERE framework_code = 'SCF'").run();
        this.db
          .prepare(
            `INSERT INTO framework_versions (id, framework_code, provider, release_tag, artifact_name, artifact_sha256, licence_label, is_synthetic, is_active, imported_count, imported_at)
             VALUES (?, 'SCF', 'Secure Controls Framework', ?, ?, ?, ?, ?, 1, ?, ?)`
          )
          .run(
            newVersionId,
            payload.releaseTag,
            `scf-${payload.releaseTag}.json`,
            String(staged.artifact_sha256),
            payload.licenceLabel || 'Synthetic Demonstration Catalog (Independently Authored)',
            payload.isSynthetic === false ? 0 : 1,
            payload.controls.length,
            now
          );

        const prevControls = active
          ? (this.db
              .prepare('SELECT internal_id, control_id FROM scf_controls WHERE framework_version_id = ?')
              .all(String(active.id)) as Array<{ internal_id: string; control_id: string }>)
          : [];
        const prevMap = new Map(prevControls.map((c) => [c.control_id, c.internal_id]));

        for (let i = 0; i < payload.controls.length; i++) {
          const c = payload.controls[i];
          const internalId = `ctrl_${crypto.randomUUID()}`;
          const reviewStatus = c.ambiguousSplitFrom ? 'review_required' : 'aligned';
          this.db
            .prepare(
              `INSERT INTO scf_controls (internal_id, framework_version_id, control_id, legacy_id, domain, name, description, assessment_question, weight, mappings_json, row_locator, review_status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              internalId,
              newVersionId,
              c.controlId,
              c.legacyId ?? c.predecessorId ?? null,
              c.domain,
              c.name,
              c.description,
              c.assessmentQuestion,
              c.weight ?? 5,
              JSON.stringify(c.mappings ?? {}),
              `row:${i + 1}`,
              reviewStatus
            );

          const predKey = c.ambiguousSplitFrom || c.predecessorId;
          if (predKey && prevMap.has(predKey)) {
            this.db
              .prepare(
                `INSERT INTO scf_control_lineage (id, from_internal_id, to_internal_id, from_control_id, to_control_id, change_type, source_ref, resolution_status, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                `lin_${crypto.randomUUID()}`,
                prevMap.get(predKey),
                internalId,
                predKey,
                c.controlId,
                c.ambiguousSplitFrom ? 'ambiguous_split' : 'renumbered',
                `release:${payload.releaseTag}`,
                c.ambiguousSplitFrom ? 'queued_for_review' : 'resolved',
                now
              );
          }

          this.graph.upsertNode({
            entityType: 'Control',
            entityId: internalId,
            label: `${c.controlId} — ${c.name}`,
            domain: c.domain,
            module: 'grc',
            metadata: { controlId: c.controlId, legacyId: c.legacyId ?? c.predecessorId, releaseTag: payload.releaseTag },
            validFrom: now,
          });
        }

        this.db.prepare("UPDATE scf_staging_releases SET status = 'applied' WHERE id = ?").run(stagingId);
      });

      tx();

      this.audit.log({
        actorUserId: user.id,
        action: 'frameworks.scf_update_applied',
        entityType: 'framework_version',
        entityId: newVersionId,
        details: { releaseTag: payload.releaseTag, stagingId },
      });

      return { activeVersionId: newVersionId, releaseTag: payload.releaseTag, status: 'applied' };
    } finally {
      this.activationLock = false;
    }
  }

  rollbackFrameworkVersion(user: AuthUser, targetVersionId: string): Record<string, unknown> {
    if (!user.permissions.includes('frameworks:admin')) {
      throw new Error('Permission frameworks:admin required to roll back framework version');
    }
    const target = this.db
      .prepare('SELECT * FROM framework_versions WHERE id = ?')
      .get(targetVersionId) as Record<string, unknown> | undefined;
    if (!target) throw new Error('Target framework version not found');

    const tx = this.db.transaction(() => {
      this.db
        .prepare('UPDATE framework_versions SET is_active = 0 WHERE framework_code = ?')
        .run(String(target.framework_code));
      this.db.prepare('UPDATE framework_versions SET is_active = 1 WHERE id = ?').run(targetVersionId);
    });
    tx();

    this.audit.log({
      actorUserId: user.id,
      action: 'frameworks.scf_rolled_back',
      entityType: 'framework_version',
      entityId: targetVersionId,
      details: { releaseTag: target.release_tag },
    });

    return { activeVersionId: targetVersionId, releaseTag: target.release_tag, status: 'rolled_back' };
  }

  listFrameworkVersions(): Array<Record<string, unknown>> {
    return this.db.prepare('SELECT * FROM framework_versions ORDER BY imported_at DESC').all() as Array<Record<string, unknown>>;
  }

  // Assets
  listAssets(): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT * FROM assets ORDER BY exposure_score DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...r, exposureInputs: JSON.parse(String(r.exposure_inputs_json || '{}')) }));
  }

  createAsset(
    input: {
      code: string;
      name: string;
      assetType: string;
      businessUnit: string;
      ownerName: string;
      environment?: string;
      classification?: string;
      criticality?: string;
      exposureScore?: number;
      description?: string;
    },
    user: AuthUser
  ): Record<string, unknown> {
    const id = `ast_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO assets (id, code, name, asset_type, business_unit, owner_name, environment, classification, criticality, exposure_score, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.code,
        input.name,
        input.assetType,
        input.businessUnit,
        input.ownerName,
        input.environment || 'simulation',
        input.classification || 'internal',
        input.criticality || 'high',
        input.exposureScore ?? 65,
        input.description || '',
        now,
        now
      );

    this.graph.upsertNode({
      entityType: 'Asset',
      entityId: id,
      label: `${input.code} — ${input.name}`,
      domain: input.businessUnit,
      module: 'grc',
      metadata: { assetType: input.assetType, criticality: input.criticality || 'high' },
      validFrom: now,
    });

    this.audit.log({
      actorUserId: user.id,
      action: 'grc.asset_created',
      entityType: 'asset',
      entityId: id,
      details: { code: input.code, name: input.name },
    });

    return this.db.prepare('SELECT * FROM assets WHERE id = ?').get(id) as Record<string, unknown>;
  }

  // Risks
  listRisks(): Array<Record<string, unknown>> {
    return this.db
      .prepare(
        `SELECT r.*, a.name as asset_name, c.control_id as scf_control_id
         FROM risks r
         LEFT JOIN assets a ON a.id = r.asset_id
         LEFT JOIN scf_controls c ON c.internal_id = r.control_internal_id
         ORDER BY r.residual_score DESC`
      )
      .all() as Array<Record<string, unknown>>;
  }

  createRisk(
    input: {
      code: string;
      title: string;
      domain: string;
      assetId?: string | null;
      controlInternalId?: string | null;
      likelihood: number;
      impact: number;
      ownerName: string;
      description?: string;
    },
    user: AuthUser
  ): Record<string, unknown> {
    const id = `rsk_${crypto.randomUUID()}`;
    const score = input.likelihood * input.impact;
    const severity = score >= 16 ? 'critical' : score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low';
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO risks (id, code, title, domain, asset_id, control_internal_id, likelihood, impact, residual_score, severity, treatment_status, owner_name, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`
      )
      .run(
        id,
        input.code,
        input.title,
        input.domain,
        input.assetId ?? null,
        input.controlInternalId ?? null,
        input.likelihood,
        input.impact,
        score,
        severity,
        input.ownerName,
        input.description || '',
        now,
        now
      );

    const riskNode = this.graph.upsertNode({
      entityType: 'Risk',
      entityId: id,
      label: `${input.code} — ${input.title}`,
      domain: input.domain,
      module: 'grc',
      metadata: { severity, residualScore: score },
      validFrom: now,
    });

    if (input.assetId) {
      const assetNode = this.db
        .prepare("SELECT id FROM graph_nodes WHERE entity_type = 'Asset' AND entity_id = ?")
        .get(input.assetId) as { id: string } | undefined;
      if (assetNode) {
        this.graph.upsertEdge({
          idempotencyKey: `affects:${id}:${input.assetId}`,
          sourceNodeId: riskNode,
          targetNodeId: assetNode.id,
          relationship: 'AFFECTS',
          sourceRevision: 'grc:risk:v1',
          validFrom: now,
        });
      }
    }

    this.audit.log({
      actorUserId: user.id,
      action: 'grc.risk_created',
      entityType: 'risk',
      entityId: id,
      details: { code: input.code, severity, residualScore: score },
    });

    return this.db.prepare('SELECT * FROM risks WHERE id = ?').get(id) as Record<string, unknown>;
  }

  // Incidents with validated transitions
  listIncidents(): Array<Record<string, unknown>> {
    const rows = this.db.prepare('SELECT * FROM incidents ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      playbookSteps: JSON.parse(String(r.playbook_steps_json || '[]')),
      comments: JSON.parse(String(r.comments_json || '[]')),
      timeline: JSON.parse(String(r.timeline_json || '[]')),
    }));
  }

  transitionIncident(id: string, nextStatus: string, note: string, user: AuthUser): Record<string, unknown> {
    const row = this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error('Incident not found');
    const current = String(row.status);
    const allowed = VALID_INCIDENT_TRANSITIONS[current] ?? [];
    if (!allowed.includes(nextStatus)) {
      throw new Error(`Invalid incident transition from "${current}" to "${nextStatus}"`);
    }
    const now = new Date().toISOString();
    const timeline = JSON.parse(String(row.timeline_json || '[]')) as Array<Record<string, unknown>>;
    timeline.push({ at: now, actor: user.displayName, from: current, to: nextStatus, note });

    this.db
      .prepare('UPDATE incidents SET status = ?, timeline_json = ?, updated_at = ? WHERE id = ?')
      .run(nextStatus, JSON.stringify(timeline), now, id);

    this.audit.log({
      actorUserId: user.id,
      action: 'grc.incident_transitioned',
      entityType: 'incident',
      entityId: id,
      details: { from: current, to: nextStatus, note },
    });

    return this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id) as Record<string, unknown>;
  }
}
