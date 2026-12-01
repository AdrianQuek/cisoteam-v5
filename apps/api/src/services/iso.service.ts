import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';
import type { EvidenceService } from './evidence.service.js';

const DOC_TRANSITIONS: Record<string, string[]> = {
  draft: ['in_review'],
  in_review: ['approved', 'draft'],
  approved: ['published', 'archived'],
  published: ['archived', 'draft'],
  archived: [],
};

export class IsoService {
  constructor(
    private db: Db,
    private audit: AuditService,
    private evidence: EvidenceService
  ) {}

  private canAccessProgramme(prog: Record<string, unknown>, user: AuthUser): boolean {
    if (!user.permissions.includes('iso:read')) return false;
    if (user.role === 'administrator') return true;
    const roles = JSON.parse(String(prog.permitted_roles_json || '[]')) as string[];
    return roles.includes(user.role);
  }

  listProgrammes(user: AuthUser): Array<Record<string, unknown>> {
    if (!user.permissions.includes('iso:read')) return [];
    const rows = this.db.prepare('SELECT * FROM iso_programmes ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>;
    return rows
      .filter((r) => this.canAccessProgramme(r, user))
      .map((r) => ({
        ...r,
        standards: JSON.parse(String(r.standards_json || '[]')),
        interestedParties: JSON.parse(String(r.interested_parties_json || '[]')),
        suppliers: JSON.parse(String(r.suppliers_json || '[]')),
      }));
  }

  getProgrammeDetail(user: AuthUser, programmeId: string): Record<string, unknown> {
    const row = this.db.prepare('SELECT * FROM iso_programmes WHERE id = ?').get(programmeId) as
      | Record<string, unknown>
      | undefined;
    if (!row || !this.canAccessProgramme(row, user)) {
      throw new Error('Programme not found or access denied');
    }
    const docs = this.db.prepare('SELECT * FROM iso_controlled_documents WHERE programme_id = ?').all(programmeId);
    const soa = this.db.prepare('SELECT * FROM iso_soa_entries WHERE programme_id = ? ORDER BY standard_code, clause_ref').all(programmeId);
    const audits = this.db.prepare('SELECT * FROM iso_audits WHERE programme_id = ? ORDER BY updated_at DESC').all(programmeId);

    const ismsSoa = (soa as Array<Record<string, unknown>>).filter((s) => s.standard_code === 'ISO/IEC 27001:2022');
    const aimsSoa = (soa as Array<Record<string, unknown>>).filter((s) => s.standard_code === 'ISO/IEC 42001:2023');

    return {
      ...row,
      standards: JSON.parse(String(row.standards_json || '[]')),
      interestedParties: JSON.parse(String(row.interested_parties_json || '[]')),
      suppliers: JSON.parse(String(row.suppliers_json || '[]')),
      documents: docs,
      soaEntries: soa,
      audits,
      readinessSummary: {
        ismsSupported: ismsSoa.filter((s) => s.decision_status === 'supported').length,
        ismsTotal: ismsSoa.length,
        aimsSupported: aimsSoa.filter((s) => s.decision_status === 'supported').length,
        aimsTotal: aimsSoa.length,
      },
    };
  }

  transitionDocument(
    user: AuthUser,
    docId: string,
    input: { nextStatus: string; contentMarkdown?: string; comment?: string }
  ): Record<string, unknown> {
    const doc = this.db.prepare('SELECT * FROM iso_controlled_documents WHERE id = ?').get(docId) as
      | Record<string, unknown>
      | undefined;
    if (!doc) throw new Error('Controlled document not found');
    const current = String(doc.status);
    const allowed = DOC_TRANSITIONS[current] ?? [];
    if (!allowed.includes(input.nextStatus)) {
      throw new Error(`Invalid controlled document transition: ${current} -> ${input.nextStatus}`);
    }
    if ((input.nextStatus === 'approved' || input.nextStatus === 'published') && !user.permissions.includes('iso:approve')) {
      throw new Error('Permission iso:approve required to approve or publish controlled documents');
    }

    const now = new Date().toISOString();
    const revisions = JSON.parse(String(doc.revisions_json || '[]')) as Array<Record<string, unknown>>;
    const nextVersion = input.contentMarkdown && input.contentMarkdown !== doc.content_markdown
      ? Number(doc.current_version) + 1
      : Number(doc.current_version);
    const content = input.contentMarkdown ?? String(doc.content_markdown);

    revisions.push({
      version: nextVersion,
      status: input.nextStatus,
      actor: user.displayName,
      at: now,
      comment: input.comment || '',
      frozenSha256: crypto.createHash('sha256').update(content).digest('hex'),
    });

    this.db
      .prepare(
        `UPDATE iso_controlled_documents
         SET status = ?, current_version = ?, content_markdown = ?, effective_date = COALESCE(?, effective_date), revisions_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.nextStatus,
        nextVersion,
        content,
        input.nextStatus === 'published' ? now : null,
        JSON.stringify(revisions),
        now,
        docId
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'iso.document_transitioned',
      entityType: 'iso_controlled_document',
      entityId: docId,
      details: { from: current, to: input.nextStatus, version: nextVersion },
    });

    return this.db.prepare('SELECT * FROM iso_controlled_documents WHERE id = ?').get(docId) as Record<string, unknown>;
  }

  updateSoaEntry(
    user: AuthUser,
    entryId: string,
    input: { implementationStatus?: string; decisionStatus?: string; evidenceVersionId?: string | null; justification?: string }
  ): Record<string, unknown> {
    if (!user.permissions.includes('iso:manage') && !user.permissions.includes('iso:approve')) {
      throw new Error('Permission iso:manage required');
    }
    const existing = this.db.prepare('SELECT * FROM iso_soa_entries WHERE id = ?').get(entryId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new Error('SoA entry not found');

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE iso_soa_entries
         SET implementation_status = ?, decision_status = ?, evidence_version_id = ?, justification = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.implementationStatus ?? existing.implementation_status,
        input.decisionStatus ?? existing.decision_status,
        input.evidenceVersionId !== undefined ? input.evidenceVersionId : existing.evidence_version_id,
        input.justification ?? existing.justification,
        now,
        entryId
      );

    this.audit.log({
      actorUserId: user.id,
      action: 'iso.soa_entry_updated',
      entityType: 'iso_soa_entry',
      entityId: entryId,
      details: input,
    });

    return this.db.prepare('SELECT * FROM iso_soa_entries WHERE id = ?').get(entryId) as Record<string, unknown>;
  }

  /**
   * Section 25: Export Statement of Applicability for a specific standard with boundary, cutoff & decision owner.
   */
  exportSoA(user: AuthUser, programmeId: string, standardCode: string): Record<string, unknown> {
    if (!user.permissions.includes('reports:export') || !user.permissions.includes('iso:read')) {
      throw new Error('Permissions reports:export and iso:read required');
    }
    const prog = this.getProgrammeDetail(user, programmeId);
    const entries = (prog.soaEntries as Array<Record<string, unknown>>).filter(
      (e) => String(e.standard_code) === standardCode
    );
    const now = new Date().toISOString();

    this.audit.log({
      actorUserId: user.id,
      action: 'iso.soa_exported',
      entityType: 'iso_programme',
      entityId: programmeId,
      details: { standardCode, entryCount: entries.length },
    });

    return {
      exportType: 'StatementOfApplicability',
      standard: standardCode,
      programmeId,
      programmeName: prog.name,
      boundary: standardCode.includes('27001') ? prog.scope_isms : prog.scope_aims,
      assessmentDate: now,
      evidenceCutoff: now,
      decisionOwner: user.displayName,
      disclaimer: 'Contains independently authored synthetic requirements. Certification is decided solely by an accredited external certification body.',
      entries,
    };
  }

  /**
   * Section 25: Version-pinned auditor pack export with per-item permission checks & withheld item counts.
   */
  exportAuditorPack(user: AuthUser, programmeId: string): Record<string, unknown> {
    if (!user.permissions.includes('reports:export') || !user.permissions.includes('iso:read')) {
      throw new Error('Permissions reports:export and iso:read required');
    }
    const prog = this.getProgrammeDetail(user, programmeId);
    const soa = prog.soaEntries as Array<Record<string, unknown>>;

    const permittedEvidence: Array<Record<string, unknown>> = [];
    let withheldCount = 0;

    for (const entry of soa) {
      if (!entry.evidence_version_id) continue;
      const ev = this.evidence.getByVersionId(String(entry.evidence_version_id), user);
      if (ev) {
        permittedEvidence.push({
          clauseRef: entry.clause_ref,
          standardCode: entry.standard_code,
          versionId: ev.versionId,
          title: ev.title,
          contentHash: ev.contentHash,
          sourceLocator: ev.sourceLocator,
          observedAt: ev.observedAt,
        });
      } else {
        withheldCount += 1;
      }
    }

    const pack = {
      exportType: 'VersionPinnedAuditorPack',
      generatedAt: new Date().toISOString(),
      generatedBy: user.displayName,
      programmeId,
      programmeName: prog.name,
      readinessSummary: prog.readinessSummary,
      controlledDocuments: prog.documents,
      permittedEvidence,
      withheldEvidenceCount: withheldCount,
      limitations: 'Synthetic demonstration pack. Withheld items are omitted based on current user role permissions.',
    };

    const packSha256 = crypto.createHash('sha256').update(JSON.stringify(pack)).digest('hex');

    this.audit.log({
      actorUserId: user.id,
      action: 'iso.auditor_pack_exported',
      entityType: 'iso_programme',
      entityId: programmeId,
      details: { packSha256, permittedEvidenceCount: permittedEvidence.length, withheldCount },
    });

    return { ...pack, packSha256 };
  }
}
