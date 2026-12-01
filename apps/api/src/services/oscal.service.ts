import crypto from 'node:crypto';
import type { Db } from '../db/connection.js';
import type { AuditService } from './audit.service.js';
import type { AuthUser } from './auth.service.js';

export const OSCAL_DOCUMENT_TYPES = [
  'catalog',
  'profile',
  'component-definition',
  'system-security-plan',
  'assessment-plan',
  'assessment-results',
  'plan-of-action-and-milestones',
] as const;

export type OscalDocType = (typeof OSCAL_DOCUMENT_TYPES)[number];

export class OscalValidationError extends Error {
  constructor(
    message: string,
    public readonly diagnostics: string[],
  ) {
    super(message);
    this.name = 'OscalValidationError';
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class OscalService {
  constructor(
    private db: Db,
    private audit: AuditService,
  ) {}

  private sha256(str: string): string {
    return crypto.createHash('sha256').update(str).digest('hex');
  }

  private buildMetadata(title: string, remarks?: string) {
    return {
      title,
      'last-modified': new Date().toISOString(),
      version: '5.0.0',
      'oscal-version': '1.1.2',
      ...(remarks ? { remarks } : {}),
    };
  }

  exportDocument(
    workspaceId: string,
    docType: OscalDocType,
    actor: AuthUser,
    options?: { domain?: string; limit?: number; persist?: boolean },
  ): Record<string, unknown> {
    if (!OSCAL_DOCUMENT_TYPES.includes(docType)) {
      throw new OscalValidationError(`Unsupported OSCAL document type: ${String(docType)}`, [
        `Supported types: ${OSCAL_DOCUMENT_TYPES.join(', ')}`,
      ]);
    }

    const ws = this.db
      .prepare('SELECT id, name, industry FROM workspaces WHERE id = ?')
      .get(workspaceId) as { id: string; name: string; industry: string } | undefined;
    const wsName = ws?.name || workspaceId;
    const uuid = crypto.randomUUID();
    const now = new Date().toISOString();

    let document: Record<string, unknown>;
    let title = '';

    if (docType === 'catalog') {
      title = `SCF 2026.3 Controls Catalog — ${wsName}`;
      const domains = this.db
        .prepare(
          options?.domain
            ? 'SELECT identifier, domain_name, scr_principles FROM scf_domains WHERE identifier = ? ORDER BY domain_number ASC'
            : 'SELECT identifier, domain_name, scr_principles FROM scf_domains ORDER BY domain_number ASC',
        )
        .all(...(options?.domain ? [options.domain] : [])) as Array<{
        identifier: string;
        domain_name: string;
        scr_principles: string;
      }>;

      const ctrlRows = this.db
        .prepare(
          options?.domain
            ? 'SELECT scf_id, domain_id, control_name, control_description, control_question FROM scf_controls_v5 WHERE domain_id = ? ORDER BY scf_id ASC'
            : 'SELECT scf_id, domain_id, control_name, control_description, control_question FROM scf_controls_v5 ORDER BY scf_id ASC LIMIT ?',
        )
        .all(...(options?.domain ? [options.domain] : [options?.limit ?? 200])) as Array<{
        scf_id: string;
        domain_id: string;
        control_name: string;
        control_description: string;
        control_question: string;
      }>;

      const byDomain = new Map<string, typeof ctrlRows>();
      for (const c of ctrlRows) {
        const arr = byDomain.get(c.domain_id) ?? [];
        arr.push(c);
        byDomain.set(c.domain_id, arr);
      }

      const sdps = this.db
        .prepare('SELECT sdp_key, label, value FROM workspace_sdps WHERE workspace_id = ?')
        .all(workspaceId) as Array<{ sdp_key: string; label: string; value: string }>;

      document = {
        catalog: {
          uuid,
          metadata: this.buildMetadata(
            title,
            'SCF 2026.3 catalog attributed to Secure Controls Framework Council, LLC (CC BY-ND 4.0).',
          ),
          params: sdps.map((p) => ({
            id: p.sdp_key,
            label: p.label,
            values: [p.value],
          })),
          groups: domains.map((d) => ({
            id: d.identifier.toLowerCase(),
            title: `${d.identifier} — ${d.domain_name}`,
            controls: (byDomain.get(d.identifier) ?? []).map((c) => ({
              id: c.scf_id.toLowerCase(),
              title: c.control_name,
              props: [{ name: 'scf-id', value: c.scf_id }],
              parts: [
                {
                  id: `${c.scf_id.toLowerCase()}_smt`,
                  name: 'statement',
                  prose: c.control_description,
                },
                {
                  id: `${c.scf_id.toLowerCase()}_obj`,
                  name: 'assessment-objective',
                  prose: c.control_question || c.control_description,
                },
              ],
            })),
          })),
        },
      };
    } else if (docType === 'profile') {
      title = `MSR Control Profile — ${wsName}`;
      const msrControls = this.db
        .prepare('SELECT scf_id, source_type FROM workspace_msr_controls WHERE workspace_id = ? ORDER BY scf_id ASC')
        .all(workspaceId) as Array<{ scf_id: string; source_type: string }>;

      const includeIds =
        msrControls.length > 0
          ? msrControls.map((m) => m.scf_id.toLowerCase())
          : (
              this.db
                .prepare('SELECT scf_id FROM scf_controls_v5 WHERE core_fundamentals = 1 ORDER BY scf_id ASC LIMIT 68')
                .all() as Array<{ scf_id: string }>
            ).map((c) => c.scf_id.toLowerCase());

      document = {
        profile: {
          uuid,
          metadata: this.buildMetadata(title, 'Workspace Living Control Set (MSR = MCR + DSR) OSCAL 1.1.2 Profile.'),
          imports: [
            {
              href: '#scf-2026-3-catalog',
              'include-controls': [
                {
                  'with-ids': includeIds,
                },
              ],
            },
          ],
          merge: { 'as-is': true },
        },
      };
    } else if (docType === 'component-definition') {
      title = `Component Definition — ${wsName}`;
      const vendors = this.db
        .prepare('SELECT id, name, data_classification, is_common_control_provider FROM vendors WHERE workspace_id = ?')
        .all(workspaceId) as Array<{
        id: string;
        name: string;
        data_classification: string;
        is_common_control_provider: number;
      }>;
      const assets = this.db
        .prepare('SELECT id, name, asset_type, criticality FROM assets LIMIT 25')
        .all() as Array<{ id: string; name: string; asset_type: string; criticality: string }>;

      const components: Array<Record<string, unknown>> = [
        ...vendors.map((v) => ({
          uuid: crypto.randomUUID(),
          type: v.is_common_control_provider ? 'service' : 'software',
          title: v.name,
          description: `External vendor / CCP (${v.data_classification || 'confidential'})`,
          props: [
            { name: 'vendor-id', value: v.id },
            { name: 'common-control-provider', value: String(Boolean(v.is_common_control_provider)) },
          ],
        })),
        ...assets.map((a) => ({
          uuid: crypto.randomUUID(),
          type: 'software',
          title: a.name,
          description: `Asset (${a.asset_type}, criticality: ${a.criticality})`,
          props: [{ name: 'asset-id', value: a.id }],
        })),
      ];

      if (components.length === 0) {
        components.push({
          uuid: crypto.randomUUID(),
          type: 'software',
          title: `${wsName} Core Platform`,
          description: 'Primary organizational security boundary component.',
        });
      }

      document = {
        'component-definition': {
          uuid,
          metadata: this.buildMetadata(title),
          components,
        },
      };
    } else if (docType === 'system-security-plan') {
      title = `System Security Plan (SSP) — ${wsName}`;
      const profile = this.db
        .prepare('SELECT * FROM workspace_scrms_profiles WHERE workspace_id = ?')
        .get(workspaceId) as Record<string, unknown> | undefined;
      const msrControls = this.db
        .prepare(
          `SELECT m.scf_id, m.source_type, c.control_name, c.control_description
           FROM workspace_msr_controls m
           JOIN scf_controls_v5 c ON c.scf_id = m.scf_id
           WHERE m.workspace_id = ?
           ORDER BY m.scf_id ASC
           LIMIT 250`,
        )
        .all(workspaceId) as Array<{
        scf_id: string;
        source_type: string;
        control_name: string;
        control_description: string;
      }>;

      const effectiveControls =
        msrControls.length > 0
          ? msrControls
          : (
              this.db
                .prepare(
                  `SELECT scf_id, 'mcr' AS source_type, control_name, control_description
                   FROM scf_controls_v5 WHERE core_fundamentals = 1 ORDER BY scf_id ASC LIMIT 50`,
                )
                .all() as typeof msrControls
            );

      const sysCompUuid = crypto.randomUUID();
      document = {
        'system-security-plan': {
          uuid,
          metadata: this.buildMetadata(title),
          'import-profile': { href: '#workspace-msr-profile' },
          'system-characteristics': {
            'system-ids': [{ 'identifier-type': 'https://ietf.org/rfc/rfc4122', id: workspaceId }],
            'system-name': wsName,
            description: `CISOTeam v5.0 managed system (${ws?.industry || 'Enterprise'}, target SCR-CMM L${profile?.target_maturity ?? 3}).`,
            'security-sensitivity-level': 'moderate',
            'system-information': {
              'information-types': [
                {
                  uuid: crypto.randomUUID(),
                  title: 'Controlled Unclassified & Enterprise Security Information',
                  description: 'Primary operational and compliance data within the workspace boundary.',
                  'confidentiality-impact': { base: 'fips-199-moderate' },
                  'integrity-impact': { base: 'fips-199-moderate' },
                  'availability-impact': { base: 'fips-199-moderate' },
                },
              ],
            },
            'security-impact-level': {
              'security-objective-confidentiality': 'moderate',
              'security-objective-integrity': 'moderate',
              'security-objective-availability': 'moderate',
            },
            status: { state: 'operational' },
            'authorization-boundary': {
              description: `Workspace ${wsName} (${workspaceId}) boundary governed by SCF 2026.3 MSR.`,
            },
          },
          'system-implementation': {
            users: [
              {
                uuid: crypto.randomUUID(),
                title: 'CISO / System Owner',
                'role-ids': ['ciso'],
              },
            ],
            components: [
              {
                uuid: sysCompUuid,
                type: 'this-system',
                title: wsName,
                description: 'Primary system under authorization.',
                status: { state: 'operational' },
              },
            ],
          },
          'control-implementation': {
            description: `Implemented SCF 2026.3 MSR controls (${effectiveControls.length} controls).`,
            'implemented-requirements': effectiveControls.map((c) => ({
              uuid: crypto.randomUUID(),
              'control-id': c.scf_id.toLowerCase(),
              props: [
                { name: 'scf-id', value: c.scf_id },
                { name: 'scrms-source', value: c.source_type },
              ],
              statements: [
                {
                  'statement-id': `${c.scf_id.toLowerCase()}_smt`,
                  uuid: crypto.randomUUID(),
                  'by-components': [
                    {
                      'component-uuid': sysCompUuid,
                      uuid: crypto.randomUUID(),
                      description: `${c.control_name}: ${c.control_description}`,
                    },
                  ],
                },
              ],
            })),
          },
        },
      };
    } else if (docType === 'assessment-plan') {
      title = `Assessment Plan (AP) — ${wsName}`;
      const msrControls = this.db
        .prepare('SELECT scf_id FROM workspace_msr_controls WHERE workspace_id = ? ORDER BY scf_id ASC LIMIT 150')
        .all(workspaceId) as Array<{ scf_id: string }>;
      const controlIds =
        msrControls.length > 0
          ? msrControls.map((m) => m.scf_id.toLowerCase())
          : ['gov-01', 'iac-01', 'cry-01', 'mon-01'];

      document = {
        'assessment-plan': {
          uuid,
          metadata: this.buildMetadata(title),
          'import-ssp': { href: '#workspace-ssp' },
          'reviewed-controls': {
            'control-selections': [
              {
                description: 'SCF 2026.3 MSR controls scheduled for Examine/Interview/Test (EIT) assessment.',
                'include-controls': controlIds.map((cid) => ({ 'control-id': cid })),
              },
            ],
          },
          'assessment-assets': {
            components: [
              {
                uuid: crypto.randomUUID(),
                type: 'assessment-platform',
                title: 'CISOTeam v5.0 SCF-CAP Assessor Workbench',
                description: 'Automated EIT, bitemporal evidence, and 3PAO QC platform.',
                status: { state: 'operational' },
              },
            ],
          },
          tasks: [
            {
              uuid: crypto.randomUUID(),
              type: 'action',
              title: 'Execute SCF-CAP EIT Assessment Objectives',
              description: 'Perform Examine, Interview, and Test procedures across all scoped AOs.',
            },
          ],
        },
      };
    } else if (docType === 'assessment-results') {
      title = `Assessment Results (AR) — ${wsName}`;
      const aoRows = this.db
        .prepare(
          `SELECT ao_id, scf_id, status, findings_notes, updated_at
           FROM workspace_ao_assessments
           WHERE workspace_id = ?
           ORDER BY updated_at DESC
           LIMIT 100`,
        )
        .all(workspaceId) as Array<{
        ao_id: string;
        scf_id: string;
        status: string;
        findings_notes: string;
        updated_at: string;
      }>;

      const observations = aoRows.map((a) => ({
        uuid: crypto.randomUUID(),
        title: `AO ${a.ao_id} (${a.scf_id})`,
        description: a.findings_notes || `Assessment objective ${a.ao_id} status: ${a.status}`,
        methods: ['EXAMINE'],
        collected: a.updated_at || now,
      }));

      const findings = aoRows
        .filter((a) => a.status === 'not_met' || a.status === 'at_risk')
        .map((a) => ({
          uuid: crypto.randomUUID(),
          title: `Deficiency on ${a.ao_id}`,
          description: a.findings_notes || `AO ${a.ao_id} evaluated as ${a.status}.`,
          target: {
            type: 'objective-id',
            'target-id': a.ao_id.toLowerCase(),
            status: { state: 'not-satisfied' },
          },
        }));

      document = {
        'assessment-results': {
          uuid,
          metadata: this.buildMetadata(title),
          'import-ap': { href: '#workspace-ap' },
          results: [
            {
              uuid: crypto.randomUUID(),
              title: `${wsName} Conformity Assessment Result`,
              description: `Generated from ${aoRows.length} evaluated SCF Assessment Objectives.`,
              start: now,
              'reviewed-controls': {
                'control-selections': [
                  {
                    description: 'Reviewed MSR controls',
                  },
                ],
              },
              observations,
              findings,
            },
          ],
        },
      };
    } else {
      // plan-of-action-and-milestones
      title = `Plan of Action & Milestones (POA&M) — ${wsName}`;
      const aoGaps = this.db
        .prepare(
          `SELECT ao_id, scf_id, status, findings_notes, updated_at
           FROM workspace_ao_assessments
           WHERE workspace_id = ? AND status IN ('not_met', 'at_risk')
           LIMIT 50`,
        )
        .all(workspaceId) as Array<{
        ao_id: string;
        scf_id: string;
        status: string;
        findings_notes: string;
        updated_at: string;
      }>;

      const poamRuns = this.db
        .prepare(
          `SELECT id, title, output_json, created_at
           FROM labs_runs
           WHERE workspace_id = ? AND lab_type = 'audit_gremlin_poam'
           ORDER BY created_at DESC LIMIT 50`,
        )
        .all(workspaceId) as Array<{ id: string; title: string; output_json: string; created_at: string }>;

      const poamItems: Array<Record<string, unknown>> = [
        ...aoGaps.map((g) => ({
          uuid: crypto.randomUUID(),
          title: `Remediate ${g.scf_id} / ${g.ao_id}`,
          description: g.findings_notes || `Address ${g.status} finding on ${g.ao_id} within 180 days.`,
          props: [
            { name: 'scf-id', value: g.scf_id },
            { name: 'ao-id', value: g.ao_id },
            { name: 'closeout-window-days', value: '180' },
          ],
        })),
        ...poamRuns.map((r) => {
          let out: Record<string, unknown> = {};
          try {
            out = JSON.parse(r.output_json);
          } catch {
            out = {};
          }
          return {
            uuid: crypto.randomUUID(),
            title: r.title || `CMMC POA&M ${String(out.practiceId || '')}`,
            description: String(out.remediationPlan || out.weakness || '180-day CMMC remediation item.'),
            props: [
              { name: 'practice-id', value: String(out.practiceId || '') },
              { name: 'due-date', value: String(out.dueDate || '') },
              { name: 'closeout-window-days', value: '180' },
            ],
          };
        }),
      ];

      document = {
        'plan-of-action-and-milestones': {
          uuid,
          metadata: this.buildMetadata(title),
          'poam-items': poamItems,
        },
      };
    }

    if (options?.persist !== false) {
      const jsonStr = JSON.stringify(document);
      const id = `oscal_${crypto.randomUUID()}`;
      this.db
        .prepare(
          `INSERT INTO oscal_documents (
             id, workspace_id, doc_type, oscal_version, title, content_json, sha256, created_by, created_at
           ) VALUES (?, ?, ?, '1.1.2', ?, ?, ?, ?, ?)`,
        )
        .run(id, workspaceId, docType, title, jsonStr, this.sha256(jsonStr), actor.id, now);
    }

    return document;
  }

  importDocument(workspaceId: string, rawInput: unknown, actor: AuthUser) {
    const diagnostics: string[] = [];

    if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
      throw new OscalValidationError('Invalid OSCAL 1.1.2 document: expected JSON object', [
        'Payload must be a JSON object containing a valid OSCAL 1.1.2 root key.',
      ]);
    }

    const container = rawInput as Record<string, unknown>;
    const candidate =
      container.document && typeof container.document === 'object' && !Array.isArray(container.document)
        ? (container.document as Record<string, unknown>)
        : container;

    const matchedKeys = OSCAL_DOCUMENT_TYPES.filter((k) => k in candidate);
    if (matchedKeys.length !== 1) {
      diagnostics.push(
        `Document must contain exactly one valid OSCAL 1.1.2 root key (${OSCAL_DOCUMENT_TYPES.join(', ')}); found: ${matchedKeys.join(', ') || 'none'}.`,
      );
      throw new OscalValidationError('Invalid OSCAL 1.1.2 document: unrecognized or missing root key', diagnostics);
    }

    const docType = matchedKeys[0];
    const root = candidate[docType];
    if (!root || typeof root !== 'object' || Array.isArray(root)) {
      diagnostics.push(`Root '${docType}' must be a JSON object.`);
      throw new OscalValidationError('Invalid OSCAL 1.1.2 document: malformed root object', diagnostics);
    }

    const rootObj = root as Record<string, unknown>;
    const uuid = typeof rootObj.uuid === 'string' ? rootObj.uuid.trim() : '';
    if (!uuid || (!UUID_REGEX.test(uuid) && uuid.length < 32)) {
      diagnostics.push("Root 'uuid' must be a valid RFC 4122 UUID string.");
    }

    const metadata = rootObj.metadata;
    let title = '';
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      diagnostics.push("Missing required 'metadata' object.");
    } else {
      const metaObj = metadata as Record<string, unknown>;
      title = typeof metaObj.title === 'string' ? metaObj.title.trim() : '';
      const oscalVersion = typeof metaObj['oscal-version'] === 'string' ? metaObj['oscal-version'].trim() : '';
      if (!title) {
        diagnostics.push("Missing required 'metadata.title'.");
      }
      if (oscalVersion !== '1.1.2') {
        diagnostics.push(`Unsupported 'metadata.oscal-version': expected '1.1.2', received '${oscalVersion || 'missing'}'.`);
      }
    }

    if (diagnostics.length > 0) {
      throw new OscalValidationError('OSCAL 1.1.2 schema validation failed', diagnostics);
    }

    const id = `oscal_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const jsonStr = JSON.stringify(candidate);
    const sha256 = this.sha256(jsonStr);

    this.db
      .prepare(
        `INSERT INTO oscal_documents (
           id, workspace_id, doc_type, oscal_version, title, content_json, sha256, created_by, created_at
         ) VALUES (?, ?, ?, '1.1.2', ?, ?, ?, ?, ?)`,
      )
      .run(id, workspaceId, docType, title, jsonStr, sha256, actor.id, now);

    this.audit.log({
      actorUserId: actor.id,
      action: 'labs.oscal_imported',
      entityType: 'oscal_document',
      entityId: id,
      details: { workspaceId, docType, uuid, sha256 },
    });

    return {
      id,
      valid: true,
      imported: true,
      documentType: docType,
      oscalVersion: '1.1.2',
      uuid,
      title,
      sha256,
      importedAt: now,
    };
  }

  listDocuments(workspaceId: string) {
    const rows = this.db
      .prepare(
        `SELECT id, doc_type, oscal_version, title, sha256, created_by, created_at
         FROM oscal_documents
         WHERE workspace_id = ?
         ORDER BY created_at DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => ({
        id: String(r.id),
        documentType: String(r.doc_type),
        oscalVersion: String(r.oscal_version),
        title: String(r.title),
        sha256: String(r.sha256),
        createdBy: r.created_by ? String(r.created_by) : null,
        createdAt: String(r.created_at),
      })),
    };
  }
}
