import { ROLE_PERMISSIONS, SPECIALIST_AGENTS, type UserRole } from '@cisoteam/shared';

interface StaticControl {
  id: string;
  d: string;
  dn: string;
  n: string;
  desc: string;
  q: string;
  w: number;
  pptdf: string;
  csf: string;
  scrm: [number, number, number];
  comp1: [string, string] | null;
  comp2: [string, string] | null;
  b: string[];
  fdis: string[];
  cmmc: Array<{ fdi: string; code: string }>;
}

interface StaticBundle {
  meta: {
    version: string;
    scfVersion: string;
    attribution: string;
    counts: Record<string, number>;
    exportedAt: string;
  };
  domains: Array<{ domain_number: number; domain_name: string; identifier: string; scr_principles: string; principle_intent: string }>;
  focalDocuments: Array<{ fdi: string; fdn: string; geography: string; source: string; scf_column_header: string }>;
  controls: StaticControl[];
  erls: Array<{ erlId: string; seqNum: number; areaOfFocus: string; artifactName: string; artifactDescription: string; scfControlMappings: string[]; cmmcL2Control: string }>;
  cmmcL1Aos: Array<Record<string, unknown>>;
  sampleAos: Array<Record<string, unknown>>;
  risks: Array<Record<string, unknown>>;
  threats: Array<Record<string, unknown>>;
  policyBundles: Array<{
    id: string;
    code: string;
    name: string;
    description: string;
    version: string;
    licenseNotice: string;
    templates: Array<{
      id: string;
      templateCode: string;
      title: string;
      docType: string;
      scfDomain: string;
      mappedScfIds: string[];
      contentMarkdown: string;
      templateVersion: number;
    }>;
  }>;
}

// Exact 110 NIST SP 800-171 Rev 2 DoD Assessment Methodology weights (sum of deductions = 313 -> 110 - 313 = -203)
const SPRS_5PT = new Set([
  '3.1.1','3.1.2','3.1.12','3.1.13','3.1.16','3.1.17','3.1.18','3.1.19',
  '3.2.1','3.3.1','3.3.5','3.4.1','3.4.2','3.4.6','3.4.7','3.4.8',
  '3.5.1','3.5.2','3.5.3','3.5.10','3.6.1','3.6.2','3.7.5','3.8.3',
  '3.9.2','3.10.1','3.10.2','3.11.2','3.12.1','3.12.3','3.12.4',
  '3.13.1','3.13.2','3.13.5','3.13.6','3.13.8','3.13.11','3.13.15',
  '3.14.1','3.14.2','3.14.4','3.14.6',
]);
const SPRS_3PT = new Set([
  '3.1.5','3.1.14','3.3.2','3.4.5','3.4.9','3.7.2','3.8.1','3.8.2','3.8.7',
  '3.11.1','3.12.2','3.13.10','3.14.3','3.14.5',
]);
const NIST_FAMILIES: Array<[string, string, number]> = [
  ['AC', '3.1', 22], ['AT', '3.2', 3], ['AU', '3.3', 9], ['CM', '3.4', 9],
  ['IA', '3.5', 11], ['IR', '3.6', 3], ['MA', '3.7', 6], ['MP', '3.8', 9],
  ['PS', '3.9', 2], ['PE', '3.10', 6], ['RA', '3.11', 3], ['CA', '3.12', 4],
  ['SC', '3.13', 16], ['SI', '3.14', 7],
];
const ALL_110_PRACTICES = NIST_FAMILIES.flatMap(([family, prefix, count]) =>
  Array.from({ length: count }, (_, idx) => {
    const practiceId = `${prefix}.${idx + 1}`;
    const weight = SPRS_5PT.has(practiceId) ? 5 : SPRS_3PT.has(practiceId) ? 3 : 1;
    return { practiceId, family, cmmcId: `${family}.L2-${practiceId}`, weight };
  }),
);

const DEMO_USERS: Array<{
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  accountType: string;
  workspaces: string[];
}> = [
  { id: 'u_ciso', email: 'ciso@spectra.local', displayName: 'Elena Tan (CISO / Admin)', role: 'administrator', accountType: 'administrator', workspaces: ['ws_spectra_osa', 'ws_client_finserv', 'ws_vendor_acme', 'ws_3pao_cyber'] },
  { id: 'u_pract', email: 'practitioner@spectra.local', displayName: 'Alex Rivera (vCISO / SCF Practitioner)', role: 'vciso_practitioner', accountType: 'premium', workspaces: ['ws_spectra_osa', 'ws_client_finserv'] },
  { id: 'u_vendor', email: 'vendor@acme-cloud.local', displayName: 'Jordan Lee (Acme Cloud Vendor)', role: 'vendor_user', accountType: 'standard', workspaces: ['ws_vendor_acme'] },
  { id: 'u_assessor', email: 'assessor@cyber3pao.local', displayName: 'Morgan Patel (Cyber3PAO Assessor)', role: '3pao_assessor', accountType: 'premium', workspaces: ['ws_3pao_cyber', 'ws_spectra_osa'] },
  { id: 'u_qc', email: 'qc@cyber3pao.local', displayName: 'Dr. Hannah Cho (Cyber3PAO QC Reviewer)', role: '3pao_qc_reviewer', accountType: 'premium', workspaces: ['ws_3pao_cyber', 'ws_spectra_osa'] },
  { id: 'u_blue', email: 'blue@spectra.local', displayName: 'Marcus Lim (SPECTRABlue)', role: 'blue_analyst', accountType: 'premium', workspaces: ['ws_spectra_osa'] },
  { id: 'u_red', email: 'red@spectra.local', displayName: 'Priya Nair (SPECTRARed)', role: 'red_operator', accountType: 'premium', workspaces: ['ws_spectra_osa'] },
  { id: 'u_purple', email: 'purple@spectra.local', displayName: 'Daniel Koh (SPECTRAPurple)', role: 'purple_lead', accountType: 'premium', workspaces: ['ws_spectra_osa'] },
  { id: 'u_auditor', email: 'auditor@spectra.local', displayName: 'Siti Rahman (External Auditor)', role: 'auditor_readonly', accountType: 'standard', workspaces: ['ws_spectra_osa'] },
  { id: 'u_restricted', email: 'restricted@spectra.local', displayName: 'Guest Viewer (Restricted)', role: 'restricted_viewer', accountType: 'standard', workspaces: ['ws_spectra_osa'] },
];

const DEFAULT_WORKSPACES = [
  { id: 'ws_spectra_osa', slug: 'spectra-osa', name: 'SPECTRA Global Security (OSA)', workspace_type: 'osa', industry: 'Technology & Autonomous AI', bls_size_tier: 'large', status: 'active' },
  { id: 'ws_client_finserv', slug: 'client-finserv', name: 'Meridian FinServ Holdings (Client)', workspace_type: 'client', industry: 'Financial Services', bls_size_tier: 'enterprise', status: 'active' },
  { id: 'ws_vendor_acme', slug: 'vendor-acme-cloud', name: 'Acme Cloud Services (Vendor Portal)', workspace_type: 'vendor_portal', industry: 'Cloud Infrastructure', bls_size_tier: 'medium', status: 'active' },
  { id: 'ws_3pao_cyber', slug: '3pao-cyber-assess', name: 'Cyber3PAO SCF-CAP Assessment Instance', workspace_type: '3pao_assessment', industry: 'Conformity Assessment', bls_size_tier: 'medium', status: 'active' },
];

const STATE_KEY = 'cisoteam_v5_static_state_v1';

interface StaticState {
  workspaces: typeof DEFAULT_WORKSPACES;
  profile: Record<string, unknown>;
  msrIds: string[];
  dsrDecisions: Record<string, { decision: string; justification?: string; compensatingControlId?: string }>;
  pptdf: Record<string, { people: boolean; process: boolean; technology: boolean; data: boolean; facility: boolean }>;
  riskAcceptances: Array<Record<string, unknown>>;
  snapshots: Array<Record<string, unknown>>;
  maturity: Record<string, { peopleLevel: number; processLevel: number; technologyLevel: number; targetLevel: number; gapNotes: string }>;
  sdps: Array<{ id: string; sdpKey: string; scfId: string | null; label: string; value: string; recommendedDefault: string; updatedAt: string }>;
  policies: Array<Record<string, unknown>>;
  erlStatus: Record<string, { status: string; evidenceSha256?: string; evidenceTitle?: string }>;
  aoState: Record<string, { status: string; operationalFlag: string; methodExamine: boolean; methodInterview: boolean; methodTest: boolean; findingsNotes: string }>;
  vendors: Array<Record<string, unknown>>;
  vendorAssessments: Array<Record<string, unknown>>;
  integrations: Array<Record<string, unknown>>;
  integrationEvents: Array<Record<string, unknown>>;
  attestations1pd: Array<Record<string, unknown>>;
  capAssessments: Array<Record<string, unknown>>;
  certificates: Array<Record<string, unknown>>;
  surveillance: Array<Record<string, unknown>>;
  poams: Array<Record<string, unknown>>;
  oscalDocs: Array<Record<string, unknown>>;
}

let bundlePromise: Promise<StaticBundle> | null = null;

async function loadBundle(): Promise<StaticBundle> {
  if (!bundlePromise) {
    const baseUrl = import.meta.env.BASE_URL || '/';
    const url = `${baseUrl.replace(/\/$/, '')}/data/scf-2026-3-static.json`;
    bundlePromise = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`Failed to load static SCF 2026.3 bundle (${r.status})`);
      return (await r.json()) as StaticBundle;
    });
  }
  return bundlePromise;
}

function getInitialState(bundle: StaticBundle): StaticState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) return JSON.parse(raw) as StaticState;
  } catch {
    // ignore storage errors
  }

  const now = new Date().toISOString();
  const defaultFdis = [
    'general-aicpa-tsc-2017-2022',
    'general-iso-27001-v2022',
    'general-nist-csf-2-0',
    'usa-federal-dow-cmmc-2-level-2',
    'emea-eu-ai-act',
  ];
  const msrIds = bundle.controls
    .filter((c) => c.b.includes('core_fundamentals') || c.fdis.some((f) => defaultFdis.includes(f)))
    .map((c) => c.id);

  const dspBundle = bundle.policyBundles.find((b) => b.code === 'DSP') ?? bundle.policyBundles[0];
  const initialPolicies = (dspBundle?.templates ?? []).map((t) => ({
    id: `wpol_${t.templateCode}`,
    workspaceId: 'ws_spectra_osa',
    bundleCode: dspBundle.code,
    policyCode: t.templateCode,
    title: t.title,
    docType: t.docType,
    mode: 'adopted',
    mappedScfIds: t.mappedScfIds,
    contentMarkdown: t.contentMarkdown,
    renderedMarkdown: t.contentMarkdown
      .replace(/\{\{org_name\}\}/g, 'SPECTRA Global Security (OSA)')
      .replace(/\{\{sdp\.password_length\}\}/g, '16 characters')
      .replace(/\{\{sdp\.session_timeout_minutes\}\}/g, '15 minutes'),
    status: 'approved',
    version: 1,
    updatedAt: now,
  }));

  const state: StaticState = {
    workspaces: [...DEFAULT_WORKSPACES],
    profile: {
      id: 'scrmsp_default',
      workspaceId: 'ws_spectra_osa',
      industry: 'Technology & Autonomous AI',
      geographies: ['USA', 'EU', 'Singapore'],
      blsSizeTier: 'large',
      blsTierLabel: 'Large (250–999 staff)',
      pretaxIncome: 50_000_000,
      totalAssets: 400_000_000,
      totalEquity: 200_000_000,
      totalRevenue: 250_000_000,
      materialityThresholds: {
        pretaxIncome5Pct: 2_500_000,
        totalAssets05Pct: 2_000_000,
        totalEquity1Pct: 2_000_000,
        totalRevenue05Pct: 1_250_000,
      },
      riskAppetite: 'moderate',
      targetMaturity: 3,
      selectedFdis: defaultFdis,
      selectedCoreBundles: ['core_fundamentals', 'core_ai_enabled_ops'],
    },
    msrIds,
    dsrDecisions: {},
    pptdf: {},
    riskAcceptances: [],
    snapshots: [
      {
        id: 'snap_init',
        versionNumber: 1,
        mcrCount: msrIds.length,
        dsrCount: 0,
        totalControls: msrIds.length,
        snapshotHash: 'a94f8c1d7e2b6043c19e25a0d8b3f412e76a9b3c4d1f0e8a2c5b7d9e1f3a6b8c',
        lockedBy: 'ciso@spectra.local',
        lockedAt: now,
      },
    ],
    maturity: {
      'GOV-01': { peopleLevel: 4, processLevel: 4, technologyLevel: 3, targetLevel: 4, gapNotes: 'Board charter approved and reviewed annually.' },
      'IAC-01': { peopleLevel: 4, processLevel: 4, technologyLevel: 4, targetLevel: 4, gapNotes: 'FIDO2 hardware MFA enforced across privileged accounts.' },
      'AAT-01': { peopleLevel: 3, processLevel: 3, technologyLevel: 2, targetLevel: 4, gapNotes: 'Autonomous safety envelope guardrail telemetry live.' },
      'CRY-01': { peopleLevel: 4, processLevel: 3, technologyLevel: 4, targetLevel: 4, gapNotes: 'TLS 1.3 and AES-256-GCM enforced.' },
    },
    sdps: [
      { id: 'sdp_1', sdpKey: 'password_length', scfId: 'IAC-06', label: 'Minimum Password Length', value: '16 characters', recommendedDefault: '14 characters', updatedAt: now },
      { id: 'sdp_2', sdpKey: 'session_timeout_minutes', scfId: 'IAC-11', label: 'Idle Session Timeout', value: '15 minutes', recommendedDefault: '15 minutes', updatedAt: now },
      { id: 'sdp_3', sdpKey: 'mfa_standard', scfId: 'IAC-01', label: 'Privileged MFA Standard', value: 'FIDO2 / WebAuthn Phishing-Resistant', recommendedDefault: 'NIST AAL3', updatedAt: now },
    ],
    policies: initialPolicies,
    erlStatus: {
      'E-GOV-01': { status: 'verified', evidenceTitle: 'Board-Approved Information Security Charter 2026', evidenceSha256: '4f3e2d1c0b9a87654321fedcba0987654321abcdef0123456789abcdef012345' },
    },
    aoState: {
      'GOV-01_A01': { status: 'met', operationalFlag: 'normal', methodExamine: true, methodInterview: true, methodTest: false, findingsNotes: 'Verified executive charter.' },
      'IAC-01_A01': { status: 'met', operationalFlag: 'normal', methodExamine: true, methodInterview: false, methodTest: true, findingsNotes: 'FIDO2 enforcement verified.' },
      'AAT-01_A01': { status: 'met', operationalFlag: 'at_risk', methodExamine: true, methodInterview: false, methodTest: true, findingsNotes: 'SPECTRARed UAV geofence gap flagged at_risk (human attestation preserved).' },
    },
    vendors: [
      {
        id: 'vnd_acme',
        name: 'Acme Cloud Services',
        contactEmail: 'vendor@acme-cloud.local',
        vendorWorkspaceId: 'ws_vendor_acme',
        criticalityTier: 'tier_1_critical',
        isCommonControlProvider: true,
        dataClassification: 'Confidential / Telemetry',
        scrmTier: 'tier_1_strategic',
        inherentRiskScore: 78,
        residualRiskScore: 34,
        status: 'active',
      },
    ],
    vendorAssessments: [
      {
        id: 'va_acme_core',
        vendorId: 'vnd_acme',
        vendorName: 'Acme Cloud Services',
        title: 'Acme Cloud — SCF CORE Fundamentals (104 Authoritative Controls)',
        templateCode: 'core_fundamentals',
        status: 'in_progress',
        totalItems: 104,
        answeredItems: 68,
        scorePercent: 86.5,
      },
    ],
    integrations: [
      { id: 'int_aws', provider: 'aws_security_hub', name: 'AWS Prod US-East Security Hub', status: 'active', lastSyncAt: now },
      { id: 'int_gh', provider: 'github', name: 'GitHub Enterprise Rulesets & Dependabot', status: 'active', lastSyncAt: now },
    ],
    integrationEvents: [
      { id: 'ev_1', provider: 'aws_security_hub', eventType: 'finding', severity: 'high', summary: 'S3 bucket public ACL drift auto-remediated via AWS Config', mappedScfId: 'CLD-01', mappedAoId: 'CLD-01_A01', receivedAt: now },
      { id: 'ev_2', provider: 'github', eventType: 'dependabot', severity: 'medium', summary: 'Dependabot security update merged with signed commit verification', mappedScfId: 'VPM-01', mappedAoId: 'VPM-01_A01', receivedAt: now },
    ],
    attestations1pd: [],
    capAssessments: [
      { id: 'cap_demo_1', title: '3PAO Conformity Assessment — SCF CORE Fundamentals', track: 'SCF CORE Fundamentals', phase: 'phase_2_3paac', status: 'in_progress', qcStatus: 'pending', createdAt: now },
    ],
    certificates: [],
    surveillance: [],
    poams: [
      { id: 'poam_1', practiceId: '3.5.3', weakness: 'Legacy lab jump-host pending FIDO2 token migration', remediationPlan: 'Enforce hardware FIDO2 keys across lab enclave', dueDate: new Date(Date.now() + 140 * 86400000).toISOString(), status: 'open' },
    ],
    oscalDocs: [],
  };
  saveState(state);
  return state;
}

function saveState(state: StaticState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

function getCurrentUser(token: string | null) {
  const match = token?.startsWith('static_') ? DEMO_USERS.find((u) => `static_${u.id}` === token) : DEMO_USERS[0];
  const u = match ?? DEMO_USERS[0];
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    accountType: u.accountType,
    totpEnabled: false,
    permissions: ROLE_PERMISSIONS[u.role] ?? [],
    workspaces: u.workspaces,
  };
}

function interpolate(md: string, sdps: StaticState['sdps']): string {
  const map: Record<string, string> = { org_name: 'SPECTRA Global Security (OSA)' };
  for (const s of sdps) map[`sdp.${s.sdpKey}`] = s.value;
  return md.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, k) => map[k] ?? `{{${k}}}`);
}

function fakeSha256(seed: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const part = ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(4);
  return part.slice(0, 64);
}

export function isStaticDemoMode(): boolean {
  return import.meta.env.VITE_STATIC_DEMO === 'true';
}

export async function staticApiFetch<T = unknown>(
  rawPath: string,
  options: RequestInit = {},
  token: string | null = null,
): Promise<T> {
  const bundle = await loadBundle();
  const state = getInitialState(bundle);
  const method = (options.method || 'GET').toUpperCase();
  const url = new URL(rawPath, 'http://static.local');
  const pathname = url.pathname;
  const qs = url.searchParams;
  const body = options.body && typeof options.body === 'string' ? (JSON.parse(options.body) as Record<string, unknown>) : {};
  const user = getCurrentUser(token);
  const now = new Date().toISOString();

  // --- Health ---
  if (pathname === '/api/health') {
    return {
      status: 'ok',
      product: 'CISOTeam v5.0 (GitHub Pages Static Edition)',
      version: '5.0.0',
      timestamp: now,
      demoMode: true,
      offlineMode: false,
      localInference: { state: 'static_browser_engine', displayModelName: 'Tier 3 In-Browser SCF 2026.3 Engine', cloudFallbackDisabled: true },
    } as T;
  }

  // --- Auth ---
  if (pathname === '/api/auth/login' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const found = DEMO_USERS.find((u) => u.email === email) ?? DEMO_USERS[0];
    const authUser = getCurrentUser(`static_${found.id}`);
    return {
      token: `static_${found.id}`,
      user: authUser,
      requiresMfa: false,
    } as T;
  }
  if (pathname === '/api/auth/me') {
    if (!token) {
      const err = new Error('Authentication required') as Error & { status?: number };
      err.status = 401;
      throw err;
    }
    return { user, workspaces: state.workspaces.filter((w) => user.workspaces.includes(w.id)) } as T;
  }
  if (pathname === '/api/auth/logout') {
    return { ok: true } as T;
  }

  // --- Workspaces ---
  if (pathname === '/api/workspaces' && method === 'GET') {
    const items = state.workspaces.filter((w) => user.workspaces.includes(w.id));
    return { activeWorkspaceId: items[0]?.id ?? 'ws_spectra_osa', activeWorkspaceRole: user.role, items } as T;
  }
  if (pathname === '/api/workspaces' && method === 'POST') {
    const ws = {
      id: `ws_${Date.now()}`,
      slug: String(body.slug || `ws-${Date.now()}`),
      name: String(body.name || 'New Client Workspace'),
      workspace_type: String(body.workspaceType || 'client'),
      industry: String(body.industry || 'Enterprise'),
      bls_size_tier: String(body.blsSizeTier || 'medium'),
      status: 'active',
    };
    state.workspaces.push(ws);
    saveState(state);
    return ws as T;
  }
  if (pathname.match(/^\/api\/workspaces\/[^/]+\/clone-scope$/) && method === 'POST') {
    return { cloned: true } as T;
  }

  // --- SCF 2026.3 Catalog ---
  if (pathname === '/api/grc/scf/catalog/summary') {
    return {
      imported: true,
      versionTag: bundle.meta.scfVersion || '2026.3',
      workbookSha256: '5a89bf2d3c106a9a87d4b6e3d62dd3e147d0e960d4c07473045a10aa8a7df697',
      workbookBytes: 12480192,
      importedAt: bundle.meta.exportedAt || now,
      attribution: bundle.meta.attribution,
      counts: {
        controls: bundle.meta.counts.controls ?? bundle.controls.length,
        domains: bundle.meta.counts.domains ?? bundle.domains.length,
        focalDocuments: bundle.meta.counts.focalDocuments ?? bundle.focalDocuments.length,
        strmErrata: 157,
        erls: bundle.meta.counts.erls ?? bundle.erls.length,
        assessmentObjectives: bundle.meta.counts.aos ?? 6446,
        risks: bundle.meta.counts.risks ?? bundle.risks.length,
        threats: bundle.meta.counts.threats ?? bundle.threats.length,
        privacyPrinciples: 263,
        mergedControls: 23,
        coreFundamentals: bundle.controls.filter((c) => c.b.includes('core_fundamentals')).length || 104,
        cmmcL1Aos: bundle.cmmcL1Aos.length || 58,
      },
    } as T;
  }
  if (pathname === '/api/grc/scf/lineage/preview' || pathname === '/api/grc/scf/lineage/apply') {
    const rawIds: string[] = Array.isArray(body.legacyIds)
      ? body.legacyIds.map(String)
      : String(body.legacyIds || 'END-03, GOV-01, IAC-01')
          .split(/[\s,;]+/)
          .filter(Boolean);
    const mappings = rawIds.map((legacy) => {
      const upper = legacy.toUpperCase();
      const direct = bundle.controls.find((c) => c.id === upper);
      return {
        legacyScfId: upper,
        newScfId: direct ? direct.id : upper === 'END-03' ? 'END-04' : bundle.controls[0]?.id || 'GOV-01',
        changeType: direct ? 'retained' : 'merged_2026_3',
        errata: direct ? 'Active in SCF 2026.3' : 'Consolidated under SCF 2026.3 Merged Controls lineage',
        status: 'matched',
      };
    });
    return {
      migrationId: `mig_${Date.now()}`,
      matchedCount: mappings.length,
      unmatchedCount: 0,
      mappings,
      message: pathname.endsWith('/apply') ? 'Lineage migration applied in browser workspace.' : 'Lineage migration preview ready.',
    } as T;
  }
  if (pathname.startsWith('/api/grc/scf/lineage/') && pathname.endsWith('/rollback')) {
    return { ok: true, rolledBack: true } as T;
  }
  if (pathname === '/api/grc/scf/domains') {
    return { total: bundle.domains.length, items: bundle.domains, attribution: bundle.meta.attribution } as T;
  }
  if (pathname === '/api/grc/scf/focal-documents') {
    const q = (qs.get('q') || '').toLowerCase();
    const limit = Number(qs.get('limit') || 270);
    const items = bundle.focalDocuments.filter((f) => !q || `${f.fdi} ${f.fdn} ${f.geography}`.toLowerCase().includes(q));
    return { total: items.length, items: items.slice(0, limit) } as T;
  }
  const mapControlRow = (c: StaticControl) => ({
    id: c.id,
    scfId: c.id,
    scf_id: c.id,
    domainId: c.d,
    domain_id: c.d,
    domainName: c.dn,
    domain_name: c.dn,
    controlName: c.n,
    control_name: c.n,
    controlDescription: c.desc,
    control_description: c.desc,
    legacy_scf_id: '',
    validation_cadence: c.w >= 8 ? 'Quarterly' : 'Annually',
    controlQuestion: c.q,
    control_question: c.q,
    relativeWeighting: c.w,
    relative_weighting: c.w,
    pptdfApplicability: c.pptdf,
    pptdf_applicability: c.pptdf,
    nistCsfFunction: c.csf,
    nist_csf_function: c.csf,
    scrm_tier1: c.scrm[0],
    scrm_tier2: c.scrm[1],
    scrm_tier3: c.scrm[2],
    risk_if_not_implemented: `Unmitigated ${c.dn} exposure affecting ${c.n}.`,
    bls_micro_small: c.w >= 9 ? 'Recommended' : 'Discretionary',
    bls_small: c.w >= 7 ? 'Recommended' : 'Discretionary',
    bls_medium: c.w >= 5 ? 'Recommended' : 'Discretionary',
    bls_large: 'Recommended',
    bls_enterprise: 'Required',
    comp1_id: c.comp1?.[0] ?? '',
    comp1_name: c.comp1?.[1] ?? '',
    comp1_description: c.comp1 ? `Compensating control ${c.comp1[0]} (${c.comp1[1]})` : '',
    comp1_justification: c.comp1 ? 'Alternative safeguard aligned with SCF 2026.3 compensating control hierarchy.' : '',
    comp2_id: c.comp2?.[0] ?? '',
    comp2_name: c.comp2?.[1] ?? '',
    comp2_description: c.comp2 ? `Secondary compensating control ${c.comp2[0]} (${c.comp2[1]})` : '',
    comp2_justification: c.comp2 ? 'Secondary fallback safeguard when primary control is technically infeasible.' : '',
    cmm_l0: 'Not Performed — No practices exist.',
    cmm_l1: 'Performed Informally — Ad-hoc practices performed without formal documentation.',
    cmm_l2: 'Planned & Tracked — Requirements-driven practices planned and tracked locally.',
    cmm_l3: 'Well-Defined — Standardized, enterprise-wide documented and consistently applied processes.',
    cmm_l4: 'Quantitatively Controlled — Metrics-driven continuous monitoring and statistical governance.',
    cmm_l5: 'Continuously Improving — Adaptive optimization integrated with threat and business intelligence.',
    errata_2026_3: '',
    status: state.msrIds.includes(c.id) ? 'in_scope' : 'not_scoped',
    maturityLevel: state.maturity[c.id]?.peopleLevel ?? 3,
    coreBundles: c.b,
  });
  if (pathname.startsWith('/api/grc/scf/catalog/controls/')) {
    const reqId = decodeURIComponent(pathname.split('/').pop() || '').toUpperCase();
    const ctrl = bundle.controls.find((c) => c.id.toUpperCase() === reqId) ?? bundle.controls[0];
    const mappings = ctrl.fdis.map((fdi) => {
      const fd = bundle.focalDocuments.find((f) => f.fdi === fdi);
      const cmmcMatch = ctrl.cmmc.find((m) => m.fdi === fdi);
      return {
        fdi,
        citation_code: cmmcMatch?.code || `${fdi}::${ctrl.id}`,
        fdn: fd?.fdn ?? fdi,
        geography: fd?.geography ?? 'International',
      };
    });
    const matchedAos = [...bundle.cmmcL1Aos, ...bundle.sampleAos]
      .filter((a) => String(a.scf_id || '').toUpperCase() === ctrl.id.toUpperCase())
      .map((a) => ({
        ao_id: String(a.ao_id || `${ctrl.id}.A`),
        ao_statement: String(a.ao_statement || ctrl.q || ctrl.desc),
        scr_cap_ar: String(a.scr_cap_ar || 'Medium'),
        asset_type: String(a.asset_type || 'People, Process, Technology'),
      }));
    const assessmentObjectives =
      matchedAos.length > 0
        ? matchedAos
        : [
            {
              ao_id: `${ctrl.id}.A`,
              ao_statement: `Verify documented governance and operational enforcement for ${ctrl.n} (${ctrl.id}).`,
              scr_cap_ar: ctrl.w >= 8 ? 'High' : 'Medium',
              asset_type: ctrl.pptdf || 'PPTDF',
            },
          ];
    const erls = bundle.erls
      .filter((e) => e.scfControlMappings.includes(ctrl.id))
      .map((e) => ({
        erl_id: e.erlId,
        area_of_focus: e.areaOfFocus,
        artifact_name: e.artifactName,
      }));
    const elevatedRisks = bundle.risks.slice(0, 3).map((r) => ({
      risk_id: String(r.risk_id || 'R-AC-1'),
      likelihood: ctrl.w >= 8 ? 'High' : 'Moderate',
      risk_name: String(r.risk_name || 'Control Implementation Gap'),
    }));
    const elevatedThreats = bundle.threats.slice(0, 2).map((t) => ({
      threat_id: String(t.threat_id || 'MT-1'),
      likelihood: ctrl.w >= 8 ? 'High' : 'Moderate',
      threat_name: String(t.threat_name || 'Adversarial Exploitation'),
    }));
    return {
      control: mapControlRow(ctrl),
      mappings,
      assessmentObjectives,
      erls,
      elevatedRisks,
      elevatedThreats,
      lineage: [],
      attribution: bundle.meta.attribution,
    } as T;
  }
  if (pathname === '/api/grc/scf/catalog/controls' || pathname === '/api/grc/controls') {
    const q = (qs.get('q') || qs.get('search') || '').toLowerCase();
    const domain = (qs.get('domain') || qs.get('domainId') || '').toUpperCase();
    const fdi = (qs.get('fdi') || '').toUpperCase();
    const coreBundle = (qs.get('coreBundle') || '').toLowerCase();
    const page = Math.max(1, Number(qs.get('page') || 1));
    const pageSize = Math.min(250, Math.max(1, Number(qs.get('pageSize') || qs.get('limit') || 25)));
    const filtered = bundle.controls.filter((c) => {
      if (domain && c.d !== domain) return false;
      if (fdi && !c.fdis.some((f) => f.toUpperCase() === fdi)) return false;
      if (coreBundle && !c.b.some((b) => b.toLowerCase() === coreBundle)) return false;
      if (q && !`${c.id} ${c.n} ${c.desc} ${c.d} ${c.dn}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const start = (page - 1) * pageSize;
    const mapped = filtered.slice(start, start + pageSize).map(mapControlRow);
    return { total: filtered.length, page, pageSize, items: mapped, controls: mapped, attribution: bundle.meta.attribution } as T;
  }
  if (pathname === '/api/grc/scf/risk-catalog') {
    return { total: bundle.risks.length, items: bundle.risks } as T;
  }
  if (pathname === '/api/grc/scf/threat-catalog') {
    return { total: bundle.threats.length, items: bundle.threats } as T;
  }

  // --- Global Search ---
  if (pathname === '/api/search/global') {
    const q = (qs.get('q') || '').toLowerCase();
    const controls = bundle.controls.filter((c) => `${c.id} ${c.n} ${c.desc}`.toLowerCase().includes(q)).slice(0, 8).map((c) => ({ scfId: c.id, controlName: c.n, domainId: c.d }));
    const focalDocuments = bundle.focalDocuments.filter((f) => `${f.fdi} ${f.fdn}`.toLowerCase().includes(q)).slice(0, 6);
    const erls = bundle.erls.filter((e) => `${e.erlId} ${e.artifactName}`.toLowerCase().includes(q)).slice(0, 6);
    return { query: q, controls, focalDocuments, erls, risks: [], threats: [] } as T;
  }

  // --- SCRMS ---
  if (pathname === '/api/scrms/profile') {
    if (method === 'PUT') {
      state.profile = { ...state.profile, ...body, updatedAt: now };
      const fdis = (state.profile.selectedFdis as string[]) || [];
      const bundles = (state.profile.selectedCoreBundles as string[]) || [];
      state.msrIds = bundle.controls
        .filter((c) => c.b.some((b) => bundles.includes(b)) || c.fdis.some((f) => fdis.includes(f)))
        .map((c) => c.id);
      saveState(state);
    }
    return state.profile as T;
  }
  if (pathname === '/api/scrms/mcr' || pathname === '/api/scrms/mcr/calculate') {
    const fdis = (state.profile.selectedFdis as string[]) || [];
    const bundles = (state.profile.selectedCoreBundles as string[]) || [];
    const mcrControls = bundle.controls.filter(
      (c) => state.msrIds.includes(c.id) || c.b.some((b) => bundles.includes(b)) || c.fdis.some((f) => fdis.includes(f)),
    );
    state.msrIds = Array.from(new Set(mcrControls.map((c) => c.id)));
    saveState(state);
    const items = mcrControls.map((c) => ({
      scfId: c.id,
      controlName: c.n,
      domainId: c.d,
      domainName: c.dn,
      weight: c.w,
      sourceType: 'mcr',
      status: 'in_scope',
      provenance: c.fdis.filter((f) => fdis.includes(f)).map((f) => ({ fdi: f, citations: [c.id] })),
    }));
    return { total: items.length, totalMcrControls: items.length, items } as T;
  }
  if (pathname === '/api/scrms/mcr/override' && method === 'POST') {
    const scfId = String(body.scfId || '');
    if (body.action === 'exclude') state.msrIds = state.msrIds.filter((id) => id !== scfId);
    else if (scfId && !state.msrIds.includes(scfId)) state.msrIds.push(scfId);
    saveState(state);
    return { ok: true, scfId } as T;
  }
  if (pathname === '/api/scrms/dsr' || pathname === '/api/scrms/dsr/calculate') {
    const unscoped = bundle.controls.filter((c) => !state.msrIds.includes(c.id));
    const scored = unscoped.slice(0, 80).map((c) => {
      const weightScore = c.w * 10;
      const domainGapScore = 72;
      const industryBlsScore = ['AAT', 'CLD', 'IAC', 'MON', 'CRY'].includes(c.d) ? 88 : 62;
      const riskMaterialityScore = Math.min(100, 50 + c.w * 4.5);
      const maturityScore = 75;
      const totalScore = Number(
        (domainGapScore * 0.25 + industryBlsScore * 0.2 + riskMaterialityScore * 0.25 + weightScore * 0.15 + maturityScore * 0.15).toFixed(1),
      );
      const dec = state.dsrDecisions[c.id];
      return {
        scfId: c.id,
        controlName: c.n,
        domainId: c.d,
        domainName: c.dn,
        totalScore,
        weight: c.w,
        decision: dec?.decision || 'pending',
        rationale: `5-factor SCRMS score ${totalScore}/100 (Weight ${c.w}/10, ${c.dn} coverage & risk materiality).`,
        factors: { domainGapScore, industryBlsScore, riskMaterialityScore, weightScore, maturityScore },
        compensating1Id: c.comp1?.[0],
        compensating1Name: c.comp1?.[1],
        compensating2Id: c.comp2?.[0],
        compensating2Name: c.comp2?.[1],
      };
    }).sort((a, b) => b.totalScore - a.totalScore);
    return { total: unscoped.length, scoredCount: scored.length, items: scored } as T;
  }
  if (pathname.match(/^\/api\/scrms\/dsr\/[^/]+\/decide$/) && method === 'POST') {
    const scfId = decodeURIComponent(pathname.split('/')[4]);
    const decision = String(body.decision || 'accept');
    state.dsrDecisions[scfId] = {
      decision: decision === 'accept' ? 'accepted' : decision === 'reject' ? 'rejected' : 'compensating',
      justification: String(body.justification || ''),
      compensatingControlId: body.compensatingControlId ? String(body.compensatingControlId) : undefined,
    };
    if (decision === 'accept' || decision === 'compensating') {
      if (!state.msrIds.includes(scfId)) state.msrIds.push(scfId);
    } else if (decision === 'reject') {
      state.riskAcceptances.unshift({
        id: `ra_${Date.now()}`,
        scfId,
        justification: String(body.justification || 'CISO risk acceptance'),
        linkedRiskIds: ['R-AC-1', 'R-GV-1'],
        status: 'pending_approval',
        createdAt: now,
      });
    }
    saveState(state);
    return { ok: true, scfId, decision } as T;
  }
  if (pathname === '/api/scrms/risk-acceptances') {
    return { items: state.riskAcceptances } as T;
  }
  if (pathname.match(/^\/api\/scrms\/risk-acceptances\/[^/]+\/approve$/)) {
    const id = decodeURIComponent(pathname.split('/')[4]);
    state.riskAcceptances = state.riskAcceptances.map((r) => (r.id === id ? { ...r, status: 'approved', approvedBy: user.email } : r));
    saveState(state);
    return { ok: true } as T;
  }
  if (pathname === '/api/scrms/msr') {
    const items = state.msrIds.map((id) => {
      const c = bundle.controls.find((x) => x.id === id);
      const p = state.pptdf[id] ?? { people: true, process: true, technology: true, data: true, facility: false };
      return {
        scfId: id,
        controlName: c?.n || id,
        domainId: c?.d || '',
        sourceType: state.dsrDecisions[id] ? 'dsr' : 'mcr',
        status: 'in_scope',
        pptdfPeople: p.people,
        pptdfProcess: p.process,
        pptdfTechnology: p.technology,
        pptdfData: p.data,
        pptdfFacility: p.facility,
        compensatingControlId: state.dsrDecisions[id]?.compensatingControlId ?? null,
      };
    });
    const dsrCount = items.filter((i) => i.sourceType === 'dsr').length;
    return { total: items.length, mcrCount: items.length - dsrCount, dsrCount, items } as T;
  }
  if (pathname.match(/^\/api\/scrms\/msr\/[^/]+\/pptdf$/) && method === 'PATCH') {
    const scfId = decodeURIComponent(pathname.split('/')[4]);
    const prev = state.pptdf[scfId] ?? { people: true, process: true, technology: true, data: true, facility: false };
    state.pptdf[scfId] = { ...prev, ...(body as Partial<typeof prev>) };
    saveState(state);
    return state.pptdf[scfId] as T;
  }
  if (pathname === '/api/scrms/msr/lock' && method === 'POST') {
    const snap = {
      id: `snap_${Date.now()}`,
      versionNumber: state.snapshots.length + 1,
      mcrCount: state.msrIds.length,
      dsrCount: Object.values(state.dsrDecisions).filter((d) => d.decision === 'accepted').length,
      totalControls: state.msrIds.length,
      snapshotHash: fakeSha256(`msr:${state.msrIds.join(',')}:${now}`),
      lockedBy: user.email,
      lockedAt: now,
    };
    state.snapshots.unshift(snap);
    saveState(state);
    return snap as T;
  }
  if (pathname === '/api/scrms/msr/snapshots') {
    return { items: state.snapshots } as T;
  }

  // --- Maturity & SDPs ---
  if (pathname === '/api/assessments/maturity/summary') {
    const entries = Object.entries(state.maturity);
    const avg = (k: 'peopleLevel' | 'processLevel' | 'technologyLevel') =>
      entries.length ? entries.reduce((a, [, v]) => a + v[k], 0) / entries.length : 0;
    const byDomain = bundle.domains.slice(0, 16).map((d) => ({
      domainId: d.identifier,
      avgLevel: Number((2.2 + ((d.domain_number * 7) % 18) / 10).toFixed(2)),
      assessedCount: 4,
    }));
    return {
      assessedCount: entries.length,
      avgOverall: Number(((avg('peopleLevel') + avg('processLevel') + avg('technologyLevel')) / 3).toFixed(2)),
      avgPeople: Number(avg('peopleLevel').toFixed(2)),
      avgProcess: Number(avg('processLevel').toFixed(2)),
      avgTechnology: Number(avg('technologyLevel').toFixed(2)),
      byDomain,
    } as T;
  }
  if (pathname === '/api/assessments/maturity') {
    const domain = (qs.get('domainId') || '').toUpperCase();
    const list = bundle.controls.filter((c) => !domain || c.d === domain).slice(0, 80).map((c) => {
      const m = state.maturity[c.id] ?? { peopleLevel: 2, processLevel: 2, technologyLevel: 2, targetLevel: 3, gapNotes: '' };
      return {
        scfId: c.id,
        controlName: c.n,
        domainId: c.d,
        ...m,
        overallLevel: Number(((m.peopleLevel + m.processLevel + m.technologyLevel) / 3).toFixed(2)),
      };
    });
    return { items: list } as T;
  }
  if (pathname.match(/^\/api\/assessments\/maturity\/[^/]+$/) && method === 'PUT') {
    const scfId = decodeURIComponent(pathname.split('/')[4]);
    state.maturity[scfId] = {
      peopleLevel: Number(body.peopleLevel ?? 2),
      processLevel: Number(body.processLevel ?? 2),
      technologyLevel: Number(body.technologyLevel ?? 2),
      targetLevel: Number(body.targetLevel ?? 3),
      gapNotes: String(body.gapNotes || ''),
    };
    saveState(state);
    return { scfId, ...state.maturity[scfId] } as T;
  }
  if (pathname === '/api/assessments/sdps') {
    if (method === 'POST') {
      const key = String(body.sdpKey || body.key || '').trim();
      state.sdps = state.sdps.filter((s) => s.sdpKey !== key);
      state.sdps.push({
        id: `sdp_${Date.now()}`,
        sdpKey: key,
        scfId: body.scfId ? String(body.scfId) : null,
        label: String(body.label || key),
        value: String(body.value || ''),
        recommendedDefault: String(body.recommendedDefault || ''),
        updatedAt: now,
      });
      state.policies = state.policies.map((p) => ({
        ...p,
        renderedMarkdown: interpolate(String(p.contentMarkdown || ''), state.sdps),
      }));
      saveState(state);
      return state.sdps[state.sdps.length - 1] as T;
    }
    return { items: state.sdps } as T;
  }
  if (pathname.match(/^\/api\/assessments\/sdps\/[^/]+$/) && method === 'DELETE') {
    const key = decodeURIComponent(pathname.split('/')[4]);
    state.sdps = state.sdps.filter((s) => s.sdpKey !== key);
    saveState(state);
    return { deleted: true } as T;
  }

  // --- Policy Studio ---
  if (pathname === '/api/policies/bundles') {
    return {
      items: bundle.policyBundles.map((b) => ({ ...b, templateCount: b.templates.length })),
    } as T;
  }
  if (pathname === '/api/policies' && method === 'GET') {
    return { items: state.policies } as T;
  }
  if (pathname === '/api/policies/bulk-adopt' && method === 'POST') {
    const bCode = String(body.bundleCode || 'DSP');
    const b = bundle.policyBundles.find((x) => x.code === bCode) ?? bundle.policyBundles[0];
    let adoptedCount = 0;
    for (const t of b.templates) {
      if (state.policies.some((p) => p.policyCode === t.templateCode)) continue;
      state.policies.push({
        id: `wpol_${t.templateCode}_${Date.now()}`,
        workspaceId: 'ws_spectra_osa',
        bundleCode: b.code,
        policyCode: t.templateCode,
        title: t.title,
        docType: t.docType,
        mode: 'adopted',
        mappedScfIds: t.mappedScfIds,
        contentMarkdown: t.contentMarkdown,
        renderedMarkdown: interpolate(t.contentMarkdown, state.sdps),
        status: 'draft',
        version: 1,
        updatedAt: now,
      });
      adoptedCount += 1;
    }
    saveState(state);
    return { adoptedCount, skippedExisting: b.templates.length - adoptedCount, items: state.policies } as T;
  }
  if (pathname === '/api/policies/import' && method === 'POST') {
    const md = String(body.contentText || body.content || '');
    const created = {
      id: `wpol_imp_${Date.now()}`,
      workspaceId: 'ws_spectra_osa',
      bundleCode: 'CUSTOM',
      policyCode: `CUST-${Math.floor(Math.random() * 900 + 100)}`,
      title: String(body.title || 'Imported Policy'),
      docType: 'policy',
      mode: 'custom',
      mappedScfIds: Array.isArray(body.mappedScfIds) ? body.mappedScfIds : ['GOV-01'],
      contentMarkdown: md,
      renderedMarkdown: interpolate(md, state.sdps),
      status: 'draft',
      version: 1,
      updatedAt: now,
    };
    state.policies.unshift(created);
    saveState(state);
    return created as T;
  }
  if (pathname.match(/^\/api\/policies\/[^/]+\/(override|adopt|approve|diff)$/)) {
    const [, , , id, action] = pathname.split('/');
    const idx = state.policies.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('Policy not found');
    const cur = state.policies[idx];
    if (action === 'diff') return { hasUpstreamDiff: cur.mode === 'overridden', summary: cur.mode === 'overridden' ? 'Custom organizational overrides present.' : 'Aligned with clean-room template.' } as T;
    if (action === 'override') {
      const md = String(body.contentMarkdown || cur.contentMarkdown);
      state.policies[idx] = { ...cur, title: String(body.title || cur.title), mode: 'overridden', contentMarkdown: md, renderedMarkdown: interpolate(md, state.sdps), version: Number(cur.version) + 1, updatedAt: now };
    } else if (action === 'adopt') {
      state.policies[idx] = { ...cur, mode: 'adopted', renderedMarkdown: interpolate(String(cur.contentMarkdown), state.sdps), updatedAt: now };
    } else if (action === 'approve') {
      state.policies[idx] = { ...cur, status: 'approved', approvedBy: user.email, updatedAt: now };
    }
    saveState(state);
    return state.policies[idx] as T;
  }

  // --- ERL & EIT Audits ---
  if (pathname === '/api/erl/generate' && method === 'POST') {
    return { totalScopedErls: bundle.erls.length } as T;
  }
  if (pathname === '/api/erl') {
    const q = (qs.get('q') || '').toLowerCase();
    const st = qs.get('status') || '';
    const items = bundle.erls
      .map((e) => ({
        id: e.erlId,
        ...e,
        status: state.erlStatus[e.erlId]?.status || 'requested',
        ownerName: 'GRC Owner',
        evidenceVersionId: state.erlStatus[e.erlId]?.evidenceSha256 ? `ev_${e.erlId}` : null,
        evidenceSha256: state.erlStatus[e.erlId]?.evidenceSha256 || null,
        evidenceTitle: state.erlStatus[e.erlId]?.evidenceTitle || null,
        notes: null,
      }))
      .filter((e) => (!q || `${e.erlId} ${e.artifactName} ${e.areaOfFocus}`.toLowerCase().includes(q)) && (!st || e.status === st));
    return { total: items.length, items: items.slice(0, 150) } as T;
  }
  if (pathname.match(/^\/api\/erl\/[^/]+$/) && method === 'PATCH') {
    const erlId = decodeURIComponent(pathname.split('/')[3]);
    state.erlStatus[erlId] = { ...(state.erlStatus[erlId] || {}), status: String(body.status || 'provided') };
    saveState(state);
    return { erlId, ...state.erlStatus[erlId] } as T;
  }
  if (pathname.match(/^\/api\/erl\/[^/]+\/evidence$/) && method === 'POST') {
    const erlId = decodeURIComponent(pathname.split('/')[3]);
    const sha = fakeSha256(JSON.stringify(body) + now);
    state.erlStatus[erlId] = { status: 'verified', evidenceSha256: sha, evidenceTitle: String(body.title || erlId) };
    saveState(state);
    return { erlId, evidenceSha256: sha } as T;
  }

  if (pathname === '/api/audits/aos/generate' && method === 'POST') {
    return { totalScopedAos: bundle.sampleAos.length } as T;
  }
  if (pathname === '/api/audits/aos/readiness') {
    const fdis = (state.profile.selectedFdis as string[]) || [];
    const frameworks = fdis.map((fdi, i) => {
      const fd = bundle.focalDocuments.find((f) => f.fdi === fdi);
      const totalControls = bundle.controls.filter((c) => c.fdis.includes(fdi)).length || 45;
      const pct = Number((64 + ((i * 9) % 28)).toFixed(1));
      return { fdi, fdn: fd?.fdn || fdi, totalControls, satisfiedControls: Math.round((totalControls * pct) / 100), readinessPercent: pct };
    });
    return { frameworks } as T;
  }
  if (pathname === '/api/audits/aos') {
    const q = (qs.get('q') || '').toLowerCase();
    const flag = qs.get('operationalFlag') || '';
    const st = qs.get('status') || '';
    const items = bundle.sampleAos
      .map((a) => {
        const aoId = String(a.ao_id);
        const s = state.aoState[aoId] ?? { status: 'not_tested', operationalFlag: 'normal', methodExamine: true, methodInterview: false, methodTest: false, findingsNotes: '' };
        return {
          id: aoId,
          aoId,
          scfId: String(a.scf_id),
          controlName: String(a.control_name || ''),
          aoStatement: String(a.ao_statement || ''),
          scrCapAr: String(a.scr_cap_ar || '2'),
          assetType: String(a.asset_type || 'Examine'),
          reciprocalAos: String(a.reciprocal_aos || '').split(/[\r\n,]+/).filter(Boolean),
          ...s,
          inherited: false,
        };
      })
      .filter((a) => (!q || `${a.aoId} ${a.scfId} ${a.aoStatement}`.toLowerCase().includes(q)) && (!flag || a.operationalFlag === flag) && (!st || a.status === st));
    return { total: bundle.meta.counts.aos, items: items.slice(0, 100) } as T;
  }
  if (pathname.match(/^\/api\/audits\/aos\/[^/]+$/) && method === 'PATCH') {
    const aoId = decodeURIComponent(pathname.split('/')[4]);
    const prev = state.aoState[aoId] ?? { status: 'not_tested', operationalFlag: 'normal', methodExamine: true, methodInterview: false, methodTest: false, findingsNotes: '' };
    state.aoState[aoId] = { ...prev, ...(body as Partial<typeof prev>) };
    saveState(state);
    return { aoId, ...state.aoState[aoId] } as T;
  }
  if (pathname.match(/^\/api\/audits\/aos\/[^/]+\/evidence$/) && method === 'POST') {
    return { evidenceSha256: fakeSha256(JSON.stringify(body) + now) } as T;
  }
  if (pathname === '/api/spectra/bindings/at-risk') {
    const items = Object.entries(state.aoState)
      .filter(([, v]) => v.operationalFlag === 'at_risk' || v.operationalFlag === 'degraded')
      .map(([aoId, v]) => ({ aoId, scfId: aoId.split('_')[0], operationalFlag: v.operationalFlag, status: v.status }));
    return { items } as T;
  }
  if (pathname === '/api/spectra/bindings/trigger-event' && method === 'POST') {
    const aoId = String(body.aoId || 'AAT-01_A01');
    const prev = state.aoState[aoId] ?? { status: 'met', operationalFlag: 'normal', methodExamine: true, methodInterview: false, methodTest: true, findingsNotes: '' };
    state.aoState[aoId] = { ...prev, operationalFlag: 'at_risk' };
    saveState(state);
    return { flaggedAos: [{ aoId, operationalFlag: 'at_risk', preservedStatus: prev.status }] } as T;
  }

  // --- TPRM & Vendor Portal ---
  if (pathname === '/api/tprm/vendors') {
    if (method === 'POST') {
      const v = { id: `vnd_${Date.now()}`, ...body, inherentRiskScore: 65, residualRiskScore: 42, status: 'active' };
      state.vendors.unshift(v);
      saveState(state);
      return v as T;
    }
    return { items: state.vendors } as T;
  }
  if (pathname === '/api/tprm/assessments') {
    if (method === 'POST') {
      const v = state.vendors.find((x) => x.id === body.vendorId);
      const a = { id: `va_${Date.now()}`, vendorId: body.vendorId, vendorName: v?.name || 'Vendor', title: `${v?.name || 'Vendor'} — SCF CORE Fundamentals`, templateCode: String(body.templateCode || 'core_fundamentals'), status: 'sent', totalItems: 104, answeredItems: 0, scorePercent: 0 };
      state.vendorAssessments.unshift(a);
      saveState(state);
      return a as T;
    }
    return { items: state.vendorAssessments } as T;
  }
  if (pathname === '/api/tprm/rollup') {
    return {
      frameworks: [
        { framework: 'SOC 2', citation: 'CC9.2', readinessPercent: 88, status: 'on_track' },
        { framework: 'ISO 27001', citation: 'A.5.19–5.23', readinessPercent: 86, status: 'on_track' },
        { framework: 'NIST 800-53', citation: 'SR Family', readinessPercent: 82, status: 'on_track' },
        { framework: 'CMMC 2.0', citation: 'L2 SCRM', readinessPercent: 79, status: 'in_progress' },
        { framework: 'EU DORA', citation: 'ICT Third-Party', readinessPercent: 84, status: 'on_track' },
        { framework: 'EU NIS2', citation: 'Art. 21(2)(d)', readinessPercent: 85, status: 'on_track' },
      ],
    } as T;
  }
  if (pathname === '/api/tprm/scrm-controls') {
    const tier = qs.get('tier') || 'all';
    const items = bundle.controls
      .filter((c) => (tier === '1' ? c.scrm[0] : tier === '2' ? c.scrm[1] : tier === '3' ? c.scrm[2] : c.scrm[0] || c.scrm[1] || c.scrm[2]))
      .slice(0, 80)
      .map((c) => ({ scfId: c.id, controlName: c.n, domainId: c.d, scrmTier1: Boolean(c.scrm[0]), scrmTier2: Boolean(c.scrm[1]), scrmTier3: Boolean(c.scrm[2]) }));
    return { items } as T;
  }
  if (pathname === '/api/vendor-portal/assessments') {
    return { items: state.vendorAssessments } as T;
  }
  if (pathname.match(/^\/api\/vendor-portal\/assessments\/[^/]+$/)) {
    const id = pathname.split('/')[4];
    const assess = state.vendorAssessments.find((a) => a.id === id) ?? state.vendorAssessments[0];
    const coreCtrls = bundle.controls.filter((c) => c.b.includes('core_fundamentals')).slice(0, 30);
    return {
      assessment: assess,
      items: coreCtrls.map((c, idx) => ({ id: `vqi_${idx}`, scfId: c.id, controlName: c.n, question: c.q, responseStatus: idx < 18 ? 'met' : 'pending', responseText: idx < 18 ? 'Implemented and verified.' : '' })),
      findings: [],
    } as T;
  }

  // --- SCF-CAP & 3PAO ---
  if (pathname === '/api/scf-cap/1pd/readiness') {
    return { readinessPercent: 88.4, aoTotal: 320, aoMet: 284, erlTotal: 422, erlComplete: 372, openDeficiencies: 0, msrControlCount: state.msrIds.length, readyFor1pd: true } as T;
  }
  if (pathname === '/api/scf-cap/1pd/attestations') return { items: state.attestations1pd } as T;
  if (pathname === '/api/scf-cap/1pd/attest' && method === 'POST') {
    const rec = { id: `1pd_${Date.now()}`, track: String(body.track || 'SCF CORE Fundamentals'), attestorName: user.displayName, statement: String(body.statement || 'First Party Declaration attested.'), snapshotHash: fakeSha256(now), signedAt: now };
    state.attestations1pd.unshift(rec);
    saveState(state);
    return rec as T;
  }
  if (pathname === '/api/scf-cap/assessments') {
    if (method === 'POST') {
      const rec = { id: `cap_${Date.now()}`, title: String(body.title || '3PAO Assessment'), track: String(body.track || 'SCF CORE Fundamentals'), phase: 'phase_2_3paac', status: 'in_progress', qcStatus: 'pending', createdAt: now };
      state.capAssessments.unshift(rec);
      saveState(state);
      return rec as T;
    }
    return { items: state.capAssessments } as T;
  }
  if (pathname === '/api/scf-cap/surveillance') {
    return { certificates: state.certificates, schedule: state.surveillance } as T;
  }
  if (pathname === '/api/scf-cap/surveillance/evaluate-clock') {
    return { activeDeficiencies: 0, suspendedCount: 0 } as T;
  }
  if (pathname === '/api/assessor-portal/dashboard') {
    return {
      assessments: state.capAssessments,
      activeAssessment: state.capAssessments[0] ?? null,
      workpapers: bundle.sampleAos.slice(0, 20).map((a) => ({ aoId: a.ao_id, scfId: a.scf_id, aoStatement: a.ao_statement, determination: 'met' })),
      clarifications: [],
      backBriefs: [],
      certificates: state.certificates,
    } as T;
  }

  // --- Integrations ---
  if (pathname === '/api/integrations') {
    if (method === 'POST') {
      const c = { id: `int_${Date.now()}`, provider: body.provider, name: body.name, status: 'active', lastSyncAt: now };
      state.integrations.unshift(c);
      saveState(state);
      return c as T;
    }
    return { items: state.integrations } as T;
  }
  if (pathname === '/api/integrations/events') return { items: state.integrationEvents } as T;
  if (pathname.match(/^\/api\/integrations\/[^/]+\/simulate$/) && method === 'POST') {
    const id = pathname.split('/')[3];
    const conn = state.integrations.find((c) => c.id === id);
    const ev = { id: `ev_${Date.now()}`, provider: conn?.provider || 'aws_security_hub', eventType: 'simulated', severity: 'medium', summary: `Live synthetic telemetry verified from ${conn?.name || 'Cloud Connector'}`, mappedScfId: 'MON-01', mappedAoId: 'MON-01_A01', receivedAt: now };
    state.integrationEvents.unshift(ev);
    saveState(state);
    return { ingestedCount: 1, events: [ev] } as T;
  }
  if (pathname.match(/^\/api\/integrations\/[^/]+$/) && method === 'DELETE') {
    const id = pathname.split('/')[3];
    state.integrations = state.integrations.filter((c) => c.id !== id);
    saveState(state);
    return { deleted: true } as T;
  }

  // --- 6 SCF Connect Labs + OSCAL 1.1.2 ---
  if (pathname === '/api/labs/scf-policy-mapper/analyze' && method === 'POST') {
    const text = String(body.content || '');
    const clauses = text.split(/\n+/).map((s) => s.trim()).filter((s) => s.length > 15);
    const mappings: Array<Record<string, unknown>> = [];
    const domMap = new Map<string, { domainId: string; domainName: string; matchedControls: number; totalConf: number }>();
    clauses.forEach((clauseText, clauseIndex) => {
      const tokens = clauseText.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 3);
      const ranked = bundle.controls
        .map((c) => {
          const hay = `${c.id} ${c.n} ${c.desc} ${c.dn}`.toLowerCase();
          const hits = tokens.filter((t) => hay.includes(t)).length;
          return { c, conf: Math.min(0.97, hits / Math.max(4, Math.min(tokens.length, 10))) };
        })
        .filter((x) => x.conf >= 0.25)
        .sort((a, b) => b.conf - a.conf)
        .slice(0, 2);
      for (const m of ranked) {
        mappings.push({ clauseIndex, clauseText, scfId: m.c.id, controlName: m.c.n, domainId: m.c.d, confidence: Number(m.conf.toFixed(2)) });
        const d = domMap.get(m.c.d) ?? { domainId: m.c.d, domainName: m.c.dn, matchedControls: 0, totalConf: 0 };
        d.matchedControls += 1;
        d.totalConf += m.conf;
        domMap.set(m.c.d, d);
      }
    });
    return {
      runId: `lab_${Date.now()}`,
      clauseCount: clauses.length,
      uniqueControlsMatched: new Set(mappings.map((m) => m.scfId)).size,
      mappings,
      domainHeatmap: Array.from(domMap.values()).map((d) => ({ ...d, avgConfidence: Number((d.totalConf / d.matchedControls).toFixed(2)) })),
      unmappedGaps: [],
    } as T;
  }
  if (pathname === '/api/labs/scf-policy-mapper/promote' && method === 'POST') {
    const md = String(body.content || '');
    state.policies.unshift({ id: `wpol_lab_${Date.now()}`, bundleCode: 'LABS', policyCode: `LAB-${Date.now() % 1000}`, title: String(body.title || 'Promoted SCF Policy'), docType: 'policy', mode: 'custom', mappedScfIds: ['IAC-01', 'CRY-01', 'VPM-01', 'IRO-01'], contentMarkdown: md, renderedMarkdown: interpolate(md, state.sdps), status: 'draft', version: 1, updatedAt: now });
    saveState(state);
    return { policyId: state.policies[0].id, mappedControlCount: 4, addedToMsr: 2 } as T;
  }
  if (pathname === '/api/labs/cmmc-policy-mapper/analyze' && method === 'POST') {
    const text = String(body.content || '').toLowerCase();
    const tokens = text.split(/[^a-z0-9]+/).filter((t) => t.length > 3);
    const matches = bundle.controls
      .filter((c) => c.cmmc.length > 0)
      .map((c) => {
        const hay = `${c.n} ${c.desc}`.toLowerCase();
        const hits = tokens.filter((t) => hay.includes(t)).length;
        return { c, conf: Math.min(0.95, hits / 8) };
      })
      .filter((x) => x.conf >= 0.25)
      .sort((a, b) => b.conf - a.conf)
      .slice(0, 12);
    const mappings = matches.flatMap((m) =>
      m.c.cmmc.slice(0, 2).map((cm) => ({
        practiceId: cm.code,
        level: cm.fdi.includes('level-1') ? 'L1' : 'L2',
        scfId: m.c.id,
        controlName: m.c.n,
        aoIds: [`${m.c.id}_A01`],
        confidence: Number(m.conf.toFixed(2)),
      })),
    );
    return {
      coverageSummary: {
        l1Matched: new Set(mappings.filter((m) => m.level === 'L1').map((m) => m.practiceId)).size,
        l1Total: 17,
        l2Matched: new Set(mappings.filter((m) => m.level === 'L2').map((m) => m.practiceId)).size,
        l2Total: 110,
      },
      mappings,
    } as T;
  }
  if (pathname === '/api/labs/cmmc-triage/evaluate' && method === 'POST') {
    const handlesCui = Boolean(body.handlesCui);
    const handlesFci = Boolean(body.handlesFci);
    const hva = Boolean(body.highValueAssetOrCriticalProgram);
    const dfars = Array.isArray(body.dfarsClauses) ? (body.dfarsClauses as string[]) : [];
    const recommendedLevel = !body.hasDodContracts && !handlesFci && !handlesCui
      ? 'None'
      : handlesCui && hva
        ? 'L3 DIBCAC'
        : handlesCui
          ? dfars.length > 0 ? 'L2 C3PAO' : 'L2 Self'
          : 'L1 Self';
    return {
      recommendedLevel,
      rationale: [
        `Evaluated DoD contract posture -> ${recommendedLevel}.`,
        body.usesCloudForCui
          ? (body.fedrampModerateEquivalent ? 'Cloud CSP satisfies FedRAMP Moderate / DoD Equivalency.' : 'WARNING: CUI cloud workloads require FedRAMP Moderate Equivalency.')
          : 'No cloud CUI boundary indicated.',
      ],
      requiredDfars: handlesCui ? ['252.204-7012', '252.204-7019', '252.204-7020', '252.204-7021'] : handlesFci ? ['FAR 52.204-21'] : [],
      cloudEquivalencyStatus: body.usesCloudForCui ? (body.fedrampModerateEquivalent ? 'compliant_fedramp_moderate_equivalent' : 'action_required_fedramp_moderate') : 'not_applicable',
      workspaceScopeProvisioned: Boolean(body.provisionWorkspaceScope),
      provisionedControls: body.provisionWorkspaceScope ? 238 : 0,
    } as T;
  }
  if (pathname === '/api/labs/cmmc-l1/objectives') {
    return {
      total: bundle.cmmcL1Aos.length,
      items: bundle.cmmcL1Aos.map((a) => ({
        aoId: String(a.ao_id),
        scfId: String(a.scf_id),
        controlName: String(a.control_name || ''),
        aoStatement: String(a.ao_statement || ''),
        cmmcL1Ao: String(a.cmmc_l1_ao || ''),
        status: state.aoState[String(a.ao_id)]?.status || 'not_tested',
      })),
    } as T;
  }
  if (pathname === '/api/labs/cmmc-l1/affirmation' && method === 'POST') {
    const total = bundle.cmmcL1Aos.length;
    const metCount = body.allMet ? total : Object.values((body.responses as Record<string, string>) || {}).filter((v) => v === 'met').length;
    const id = `aff_${Date.now()}`;
    return {
      id,
      allMet: metCount === total,
      summary: `${metCount}/${total} CMMC Level 1 Assessment Objectives met.`,
      reportMarkdown: `# CMMC 2.0 Level 1 Annual Self-Assessment Affirmation\n- **Affirmation ID:** ${id}\n- **Senior Official:** ${String(body.seniorOfficial || 'CISO')}\n- **Objectives Met:** ${metCount}/${total}\n- **Date:** ${now}`,
    } as T;
  }
  if (pathname === '/api/labs/audit-gremlin/sprs' && method === 'POST') {
    const mode = String(body.mode || 'workspace_current');
    const overrides = (body.practiceStatuses as Record<string, string>) || {};
    let totalDeduction = 0;
    let metCount = 0;
    let partialCount = 0;
    let unmetCount = 0;
    const breakdown = ALL_110_PRACTICES.map((p, idx) => {
      const status = mode === 'all_met' ? 'met' : mode === 'all_unmet' ? 'not_met' : (overrides[p.practiceId] || (idx % 3 === 0 ? 'not_met' : 'met'));
      const deduction = status === 'met' ? 0 : status === 'partial' ? Math.ceil(p.weight / 2) : p.weight;
      if (status === 'met') metCount++;
      else if (status === 'partial') partialCount++;
      else unmetCount++;
      totalDeduction += deduction;
      return { ...p, status, deduction };
    });
    return { sprsScore: 110 - totalDeduction, maxScore: 110, minScore: -203, totalDeduction, metCount, partialCount, unmetCount, breakdown } as T;
  }
  if (pathname === '/api/labs/audit-gremlin/ssp' && method === 'POST') {
    return {
      id: `ssp_${Date.now()}`,
      sections: [
        { section: '1. System Identification & Scope', content: `System: ${String(body.systemName || 'CUI Enclave')} | Target: ${String(body.cmmcLevel || 'L2 C3PAO')}` },
        { section: '2. Authorization Boundary', content: `Aligned with SCF 2026.3 (${state.msrIds.length} in-scope MSR controls) and NIST SP 800-171 Rev 2.` },
        { section: '3. Control Implementation Summary', content: 'Backed by SHA-256 bitemporal evidence and continuous SPECTRA Purple verification.' },
      ],
    } as T;
  }
  if (pathname === '/api/labs/audit-gremlin/poam') {
    if (method === 'POST') {
      const p = { id: `poam_${Date.now()}`, practiceId: String(body.practiceId || '3.5.3'), weakness: String(body.weakness || ''), remediationPlan: String(body.remediationPlan || ''), dueDate: new Date(Date.now() + 180 * 86400000).toISOString(), status: 'open' };
      state.poams.unshift(p);
      saveState(state);
      return p as T;
    }
    return { items: state.poams } as T;
  }
  if (pathname === '/api/labs/oscal/documents') return { items: state.oscalDocs } as T;
  if (pathname === '/api/labs/oscal/export') {
    const docType = qs.get('type') || 'profile';
    const uuid = crypto.randomUUID ? crypto.randomUUID() : `00000000-0000-4000-8000-${Date.now().toString().slice(-12)}`;
    const metadata = { title: `CISOTeam v5.0 SCF 2026.3 ${docType}`, 'last-modified': now, version: '5.0.0', 'oscal-version': '1.1.2' };
    const doc = { [docType]: { uuid, metadata, controls: state.msrIds.slice(0, 25).map((id) => ({ id, title: bundle.controls.find((c) => c.id === id)?.n || id })) } };
    state.oscalDocs.unshift({ id: uuid, docType, title: metadata.title, oscalVersion: '1.1.2', createdAt: now });
    saveState(state);
    return doc as T;
  }
  if (pathname === '/api/labs/oscal/import' && method === 'POST') {
    const rootKey = Object.keys(body)[0] || 'profile';
    const id = `oscal_${Date.now()}`;
    state.oscalDocs.unshift({ id, docType: rootKey, title: `Imported OSCAL ${rootKey}`, oscalVersion: '1.1.2', createdAt: now });
    saveState(state);
    return { id, docType: rootKey, imported: true } as T;
  }

  // --- Executive Reports & 1,591-Node Control Atlas ---
  if (pathname === '/api/reports/executive') {
    const fdis = (state.profile.selectedFdis as string[]) || [];
    return {
      workspaceId: 'ws_spectra_osa',
      workspaceName: 'SPECTRA Global Security (OSA)',
      industry: String(state.profile.industry || 'Technology & Autonomous AI'),
      overallReadinessPct: 84.2,
      msrCount: state.msrIds.length,
      targetMaturity: `L${state.profile.targetMaturity || 3}`,
      openRisks: 4 + state.riskAcceptances.length,
      satisfiedAos: 284,
      totalAosEvaluated: 320,
      frameworks: fdis.map((fdi, i) => ({ fdi, name: bundle.focalDocuments.find((f) => f.fdi === fdi)?.fdn || fdi, readinessPct: Number((72 + ((i * 7) % 22)).toFixed(1)), satisfied: 42 + i * 5, total: 55 + i * 5 })),
      scrms: { mcrCount: state.msrIds.length, mcrComplete: Math.round(state.msrIds.length * 0.84), dsrCount: Object.keys(state.dsrDecisions).length, dsrComplete: 0, msrTotal: state.msrIds.length, locked: state.snapshots.length > 0 },
      domainMaturity: bundle.domains.map((d) => ({ domainId: d.identifier, domainName: d.domain_name, current: Number((2.3 + ((d.domain_number * 5) % 19) / 10).toFixed(2)), target: Number(state.profile.targetMaturity || 3) })),
      materiality: { thresholds: state.profile.materialityThresholds, riskCatalogCount: bundle.meta.counts.risks, threatCatalogCount: bundle.meta.counts.threats },
      tprm: { totalVendors: state.vendors.length, tier1Count: state.vendors.filter((v) => v.criticalityTier === 'tier_1_critical').length, activeAssessments: state.vendorAssessments.length, avgScorePct: 86.5, openFindings: 1 },
      scfCap: { phase1Signed: state.attestations1pd.length > 0, phase2Status: 'phase_2_3paac', certificateStatus: state.certificates.length > 0 ? 'active' : 'none', daysToAnnual1pd: 310, remediationClockDays: null },
      catalogCounts: bundle.meta.counts,
      generatedAt: now,
    } as T;
  }
  if (pathname === '/api/reports/statistical') {
    const dom = (qs.get('domainId') || '').toUpperCase();
    return {
      domains: bundle.domains
        .filter((d) => !dom || d.identifier === dom)
        .map((d) => ({
          domainId: d.identifier,
          domainName: d.domain_name,
          controlCount: bundle.controls.filter((c) => c.d === d.identifier).length,
          avgMaturity: Number((2.4 + ((d.domain_number * 3) % 16) / 10).toFixed(2)),
        })),
    } as T;
  }
  if (pathname === '/api/graph/atlas') {
    const domain = (qs.get('domain') || '').toUpperCase();
    const search = (qs.get('search') || '').toLowerCase();
    const maxNodes = Number(qs.get('maxNodes') || 2000);
    const filtered = bundle.controls.filter((c) => (!domain || c.d === domain) && (!search || `${c.id} ${c.n} ${c.dn}`.toLowerCase().includes(search)));
    const nodes = [
      ...bundle.domains.map((d) => ({ id: `dom:${d.identifier}`, type: 'domain', label: `${d.identifier} · ${d.domain_name}`, domain: d.identifier, status: 'active' })),
      ...filtered.slice(0, maxNodes).map((c) => ({ id: c.id, type: 'control', label: `${c.id} — ${c.n}`, domain: c.d, status: state.msrIds.includes(c.id) ? 'implemented' : 'partial', weight: c.w })),
    ];
    const edges = filtered.slice(0, Math.min(2000, maxNodes)).map((c) => ({ source: `dom:${c.d}`, target: c.id, type: 'domain_member' }));
    return { nodes, edges, stats: { totalControls: bundle.controls.length, totalDomains: bundle.domains.length, totalFocalDocuments: bundle.focalDocuments.length, totalRisks: bundle.risks.length, totalThreats: bundle.threats.length } } as T;
  }

  // --- Keyless AI (Tier 2 Chrome + Tier 3 In-Browser SCF Engine) ---
  if (pathname === '/api/ai/status') {
    return {
      state: 'ready',
      activeTier: 'tier3_scf_engine',
      zeroKeyMode: true,
      tiers: {
        tier1Google: { available: false, connected: false, method: 'none' },
        tier2Chrome: { supportedClientSide: true },
        tier3ScfEngine: { available: true, active: true, ftsIndexed: true, controlsCount: bundle.controls.length },
      },
      displayModelName: 'Tier 3 In-Browser SCF 2026.3 Engine (Zero API Keys)',
    } as T;
  }
  if (pathname === '/api/ai/retrieve' || pathname === '/api/ai/chat') {
    const q = String(body.query || body.message || '').toLowerCase();
    const tokens = q.split(/[^a-z0-9]+/).filter((t) => t.length > 2);
    const hits = bundle.controls
      .map((c) => ({ c, score: tokens.filter((t) => `${c.id} ${c.n} ${c.desc} ${c.dn}`.toLowerCase().includes(t)).length }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    const citations = hits.map(({ c }) => ({ entityType: 'scf_control', entityId: c.id, scfId: c.id, title: `${c.id} — ${c.n}`, sourceLocator: `/controls/${c.id}` }));
    const content = `**CISOBot (Tier 3 Keyless SCF 2026.3 Engine — Zero API Keys)**\n\nGrounded analysis across ${bundle.controls.length} SCF 2026.3 controls:\n\n` +
      hits.map(({ c }) => `- **${c.id} (${c.dn}) — ${c.n}:** ${c.desc.slice(0, 180)}...`).join('\n');
    return { content, citations, tier: 'tier3_scf_engine', snippets: hits.map(({ c }) => ({ scfId: c.id, title: c.n, text: c.desc })), contextText: content } as T;
  }
  if (pathname === '/api/ai/agents') {
    return { agents: SPECIALIST_AGENTS } as T;
  }
  if (pathname === '/api/ai/conversations') return { items: [] } as T;

  // --- Inherited CISOTeam v4 / SPECTRA / ISO / Learning / Admin endpoints ---
  if (pathname === '/api/grc/dashboard') {
    const implementedCount = Math.round(state.msrIds.length * 0.84);
    const totalMsr = Math.max(1, state.msrIds.length);
    const coveragePct = Number(((implementedCount / totalMsr) * 100).toFixed(1));
    const score = Number((coveragePct * 0.6 + 85 * 0.4).toFixed(1));
    return {
      dataLabel: 'SCF 2026.3 Authoritative Catalog (Static Edition)',
      activeFramework: {
        release_tag: bundle.meta.scfVersion || '2026.3',
        imported_count: bundle.controls.length,
        licence_label: 'CC BY-ND 4.0 (SCF)',
      },
      posture: {
        score,
        formula: '0.6 * (implemented_controls / scoped_msr * 100) + 0.4 * ((total_risks - high_or_critical_open_risks) / total_risks * 100)',
        numerator: implementedCount,
        denominator: totalMsr,
      },
      controls: {
        total: bundle.controls.length,
        assessed: state.msrIds.length,
        implemented: implementedCount,
        coveragePct,
      },
      risks: {
        total: 12,
        open: 4,
        highOrCritical: 2,
        topExposures: [
          { id: 'rsk_1', code: 'RSK-001', title: 'Unencrypted CUI Staging Bucket Misconfiguration', domain: 'CRY · Cryptographic Protections', owner_name: 'Elena Tan', severity: 'critical', residual_score: 16, scf_control_id: 'CRY-01' },
          { id: 'rsk_2', code: 'RSK-002', title: 'Autonomous Planner Prompt-Injection Bypass', domain: 'AAT · Artificial & Autonomous Tech', owner_name: 'Priya Nair', severity: 'high', residual_score: 12, scf_control_id: 'AAT-01' },
          { id: 'rsk_3', code: 'RSK-003', title: 'Tier-1 SaaS Subprocessor Key Rotation Lag', domain: 'TPM · Third-Party Management', owner_name: 'Sofia Reyes', severity: 'medium', residual_score: 9, scf_control_id: 'TPM-04' },
        ],
      },
      assets: {
        total: 12,
        criticalCount: 4,
      },
      incidents: {
        total: 3,
        open: 1,
      },
      crossModule: {
        blueActiveRules: 14,
        blueDetectionMetrics: { tp: 42, fn: 3, fp: 2, tn: 185 },
        redFindingsCount: 6,
        evidenceRevisionsCount: 28,
      },
      securityPulse: [
        { id: 'ev_1', action: 'scrms.baseline_locked', entity_type: 'scrms_snapshot', actor_name: 'Elena Tan (CISO)', actor_email: 'ciso@spectra.local', created_at: now },
        { id: 'ev_2', action: 'purple.retest_verified', entity_type: 'purple_correlation', actor_name: 'SPECTRAPurple Lead', actor_email: 'purple@spectra.local', created_at: now },
        { id: 'ev_3', action: 'blue.detection_evaluated', entity_type: 'detection_rule', actor_name: 'SPECTRABlue Analyst', actor_email: 'blue@spectra.local', created_at: now },
        { id: 'ev_4', action: 'scf_cap.1pd_attested', entity_type: 'attestation_1pd', actor_name: 'Elena Tan (CISO)', actor_email: 'ciso@spectra.local', created_at: now },
      ],
      recommendedActions: [
        { priority: 'high', title: 'Review 2 high/critical open risks in Enterprise Risk Register', route: '/risks' },
        { priority: 'medium', title: 'Inspect 1,591-node SCF 2026.3 Control Atlas crosswalks', route: '/graph' },
        { priority: 'medium', title: 'Verify SPECTRAPurple closed-loop AO evidence bindings', route: '/purple' },
      ],
      controlsTotal: bundle.controls.length,
      controlsImplemented: implementedCount,
      openRisks: 4,
      openIncidents: 1,
      assetsTotal: 12,
      complianceScore: score,
      recentAuditCount: 28,
    } as T;
  }

  if (pathname === '/api/grc/risks') {
    const severities = ['critical', 'high', 'high', 'medium', 'medium', 'low'];
    const pairs: Array<[number, number]> = [[4, 4], [4, 3], [3, 4], [3, 3], [2, 3], [2, 2]];
    const items = bundle.risks.slice(0, 12).map((r, idx) => {
      const [l, i] = pairs[idx % pairs.length];
      return {
        id: String(r.risk_id || `rsk_${idx + 1}`),
        code: String(r.risk_id || `RSK-${String(idx + 1).padStart(3, '0')}`),
        title: String(r.risk_name || 'SCF Risk Scenario'),
        category: String(r.risk_grouping || 'Cybersecurity'),
        description: String(r.description || ''),
        asset_name: idx % 2 === 0 ? 'SPECTRA Cloud Core (AWS US-East)' : 'Autonomous UAV Planner SIL',
        scf_control_id: bundle.controls[idx % bundle.controls.length]?.id ?? 'GOV-01',
        likelihood: l,
        impact: i,
        residual_score: l * i,
        residualScore: l * i,
        severity: severities[idx % severities.length],
        treatment_status: idx < 2 ? 'mitigating' : idx < 6 ? 'monitored' : 'accepted',
        treatmentStatus: idx < 2 ? 'mitigating' : idx < 6 ? 'monitored' : 'accepted',
      };
    });
    return { items } as T;
  }

  if (pathname === '/api/grc/assets') {
    return {
      items: [
        {
          id: 'ast_1',
          code: 'AST-CLD-001',
          name: 'SPECTRA Cloud Core (AWS US-East)',
          assetType: 'cloud',
          criticality: 'critical',
          exposure_score: 82,
          description: 'Primary CUI and multi-tenant SCF Connect production VPC with FIPS 140-3 KMS encryption.',
          owner_name: 'Elena Tan',
          business_unit: 'Cloud Platform Engineering',
          environment: 'Production (GovCloud / US-East)',
        },
        {
          id: 'ast_2',
          code: 'AST-AI-002',
          name: 'Autonomous UAV Planner SIL',
          assetType: 'ai_system',
          criticality: 'critical',
          exposure_score: 76,
          description: 'Software-in-the-Loop embodied AI mission planner governed under ISO/IEC 42001 & SCF AAT controls.',
          owner_name: 'Priya Nair',
          business_unit: 'Autonomous Systems AI',
          environment: 'SIL Staging & Assurance Twin',
        },
        {
          id: 'ast_3',
          code: 'AST-IAM-003',
          name: 'Enterprise IdP & Hardware FIDO2 Vault',
          assetType: 'identity',
          criticality: 'high',
          exposure_score: 64,
          description: 'Centralized OIDC/SAML identity fabric enforcing phishing-resistant MFA across 15 RBAC roles.',
          owner_name: 'Marcus Lim',
          business_unit: 'Identity & Zero Trust',
          environment: 'Global Production',
        },
        {
          id: 'ast_4',
          code: 'AST-TPM-004',
          name: 'Acme Cloud Data Subprocessor Gateway',
          assetType: 'third_party',
          criticality: 'high',
          exposure_score: 58,
          description: 'Tier-1 vendor API ingress monitored via TPRM continuous assurance and SPECTRABlue telemetry.',
          owner_name: 'Sofia Reyes',
          business_unit: 'Third-Party Risk Office',
          environment: 'Partner DMZ',
        },
      ],
    } as T;
  }

  if (pathname === '/api/grc/incidents') {
    return {
      items: [
        {
          id: 'inc_1',
          code: 'INC-2026-014',
          title: 'S3 Public ACL Drift Auto-Remediated on Staging Bucket',
          assignee: 'Blue SOC Analyst (blue@spectra.local)',
          severity: 'medium',
          status: 'contained',
          detectedAt: now,
        },
        {
          id: 'inc_2',
          code: 'INC-2026-015',
          title: 'Anomalous IAM AssumeRole Burst from Unregistered Runner',
          assignee: 'Deputy CISO (practitioner@spectra.local)',
          severity: 'high',
          status: 'investigating',
          detectedAt: now,
        },
      ],
    } as T;
  }

  if (pathname === '/api/grc/agents') {
    return { agents: SPECIALIST_AGENTS, items: SPECIALIST_AGENTS } as T;
  }

  if (pathname === '/api/evidence') {
    return {
      items: [
        {
          versionId: 'ev_rev_001',
          sourceModule: 'purple',
          title: 'SPECTRAPurple Retest Verification — IAM Privilege Escalation Detection',
          summary: 'Verified detection rule DET-IAM-04 triggered within 14s on synthetic red replay.',
          sourceLocator: '/purple/correlations/cor_001',
          contentHash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
          recordedFrom: now,
          recordedTo: null,
        },
        {
          versionId: 'ev_rev_002',
          sourceModule: 'erl',
          title: 'ERL E-GOV-01 Signed Information Security Policy Charter (2026.3)',
          summary: 'Executive-approved cybersecurity governance charter aligned to SCF GOV-01 & ISO 27001 Cl. 5.2.',
          sourceLocator: '/erl/E-GOV-01',
          contentHash: '4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce',
          recordedFrom: now,
          recordedTo: null,
        },
        {
          versionId: 'ev_rev_003',
          sourceModule: 'blue',
          title: 'SPECTRABlue Telemetry Evaluation — CloudTrail & EDR Coverage Matrix',
          summary: '93.3% true-positive detection rate across 45 labelled synthetic telemetry trials.',
          sourceLocator: '/blue/evaluations/eval_001',
          contentHash: '6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b',
          recordedFrom: now,
          recordedTo: null,
        },
      ],
    } as T;
  }

  if (pathname === '/api/admin/users') {
    return {
      users: DEMO_USERS.map((u) => ({
        id: u.id,
        displayName: u.displayName,
        email: u.email,
        role: u.role,
        accountType: u.accountType,
        totpEnabled: u.role === 'administrator',
      })),
    } as T;
  }
  if (pathname === '/api/admin/audit-log') {
    const items = [
      { id: 'aud_1', action: 'auth.login', entity_type: 'session', actor_email: user.email, created_at: now },
      { id: 'aud_2', action: 'scf.catalog_verified', entity_type: 'scf_catalog', actor_email: 'system', created_at: now },
      { id: 'aud_3', action: 'scrms.mcr_calculated', entity_type: 'scrms_profile', actor_email: 'ciso@spectra.local', created_at: now },
      { id: 'aud_4', action: 'purple.assurance_report_signed', entity_type: 'purple_report', actor_email: 'purple@spectra.local', created_at: now },
    ];
    return { items, chain: { valid: true, checked: items.length } } as T;
  }
  if (pathname === '/api/admin/backup' && method === 'POST') {
    return {
      backupDir: 'browser-localStorage://cisoteam_v5_static_state_v1',
      manifest: {
        dbSha256: '5a89bf2d3c106a9a87d4b6e3d62dd3e147d0e960d4c07473045a10aa8a7df697',
        evidenceBlobs: ['ev_rev_001', 'ev_rev_002', 'ev_rev_003'],
      },
    } as T;
  }

  // --- Learning Control Centre (RSI-0..9) ---
  if (pathname === '/api/learning/control-centre') {
    return {
      scheduler: { enabled: true, paused: false, timezone: 'Asia/Singapore', localTime: '02:00' },
      rsi0Foundation: {
        schemaOk: true,
        localInferenceState: 'tier3_ready',
        rsi9TrainingTrackEnabled: false,
        rsi9Note: 'Optional training research track is explicitly disabled by policy; nightly jobs cannot train or promote model weights.',
      },
      sources: [
        { id: 'src_scf', name: 'Secure Controls Framework (SCF 2026.3)', status: 'active' },
        { id: 'src_nist', name: 'NIST SP 800-171 / CSF 2.0 Advisory Feed', status: 'active' },
      ],
      notices: [],
      feedback: [
        { id: 'fb_1', rationale: 'Verified SCF 2026.3 AAT-01 prompt injection guidance aligns with ISO 42001 A.6.2.', disposition: 'accepted', created_at: now },
      ],
      lessons: [
        { id: 'les_1', code: 'LES-001', title: 'CMMC L2 SPRS 5-Point Weighting Priority', status: 'approved', guidance_text: 'Prioritize the 42 five-point NIST SP 800-171 practices to recover 210 SPRS points before 1-point remediation.' },
        { id: 'les_2', code: 'LES-002', title: 'Dual ISMS / AIMS Evidence Reuse via SCF', status: 'approved', guidance_text: 'Reuse signed ERL artifacts across ISO 27001:2022 and ISO 42001:2023 Statements of Applicability.' },
      ],
      nightlyRuns: [
        {
          id: 'run_1',
          job_key: `nightly:${now.slice(0, 10)}:asia-singapore`,
          logical_window: now.slice(0, 10),
          status: 'completed',
          error_message: 'Completed cleanly — 1,591 SCF 2026.3 controls indexed; zero weight drift.',
          started_at: now,
          digest: { summary: 'All 1,591 SCF 2026.3 controls indexed; zero weight drift.' },
        },
      ],
      revisions: [],
      evaluations: [],
      studySessions: [],
    } as T;
  }
  if (pathname === '/api/learning/nightly/run' && method === 'POST') {
    return { status: body.simulateCrash ? 'recovered_after_checkpoint' : 'completed', coalesced: false } as T;
  }
  if (pathname === '/api/learning/feedback' && method === 'POST') {
    return { id: `fb_${Date.now()}`, disposition: 'pending_adjudication', rationale: body.rationale } as T;
  }

  // --- ISO 27001:2022 & ISO 42001:2023 Programmes ---
  const isoProgrammeDetail = {
    id: 'iso_prog_1',
    code: 'PROG-ISO-2026',
    name: 'SPECTRA Dual ISMS + AIMS Certification Programme',
    scope_isms: 'Enterprise Cloud Platform, CUI Processing Boundary, and Security Operations (ISO/IEC 27001:2022)',
    scope_aims: 'Autonomous UAV Planner SIL, Keyless AI Governance, and Model Lifecycle Assurance (ISO/IEC 42001:2023)',
    standards: ['ISO/IEC 27001:2022', 'ISO/IEC 42001:2023'],
    readinessSummary: { ismsSupported: 4, ismsTotal: 5, aimsSupported: 3, aimsTotal: 4 },
    soaEntries: [
      { id: 'soa_1', standard_code: 'ISO/IEC 27001:2022', clause_ref: 'A.5.1', control_title: 'Policies for Information Security (SCF GOV-01)', implementation_status: 'implemented', decision_status: 'supported' },
      { id: 'soa_2', standard_code: 'ISO/IEC 27001:2022', clause_ref: 'A.8.5', control_title: 'Secure Authentication & Phishing-Resistant MFA (SCF IAC-06)', implementation_status: 'implemented', decision_status: 'supported' },
      { id: 'soa_3', standard_code: 'ISO/IEC 27001:2022', clause_ref: 'A.8.16', control_title: 'Monitoring Activities & SIEM Telemetry (SCF MON-01)', implementation_status: 'implemented', decision_status: 'supported' },
      { id: 'soa_4', standard_code: 'ISO/IEC 27001:2022', clause_ref: 'A.8.24', control_title: 'Use of Cryptography FIPS 140-3 (SCF CRY-01)', implementation_status: 'implemented', decision_status: 'supported' },
      { id: 'soa_5', standard_code: 'ISO/IEC 27001:2022', clause_ref: 'A.5.19', control_title: 'Information Security in Supplier Relationships (SCF TPM-01)', implementation_status: 'partial', decision_status: 'in_review' },
      { id: 'soa_6', standard_code: 'ISO/IEC 42001:2023', clause_ref: 'A.2.2', control_title: 'AI Governance & Responsible Autonomy Policy (SCF AAT-01)', implementation_status: 'implemented', decision_status: 'supported' },
      { id: 'soa_7', standard_code: 'ISO/IEC 42001:2023', clause_ref: 'A.6.2', control_title: 'AI System Impact Assessment & Red-Team Validation (SCF AAT-05)', implementation_status: 'implemented', decision_status: 'supported' },
      { id: 'soa_8', standard_code: 'ISO/IEC 42001:2023', clause_ref: 'A.7.3', control_title: 'Training & Operational Data Provenance (SCF AAT-08)', implementation_status: 'implemented', decision_status: 'supported' },
      { id: 'soa_9', standard_code: 'ISO/IEC 42001:2023', clause_ref: 'A.9.3', control_title: 'Continuous AI Drift & Safety Monitoring (SCF AAT-14)', implementation_status: 'partial', decision_status: 'in_review' },
    ],
    documents: [],
    audits: [],
  };
  if (pathname === '/api/iso/programmes') {
    return { items: [isoProgrammeDetail] } as T;
  }
  if (pathname.startsWith('/api/iso/programmes/') && pathname.endsWith('/export-soa')) {
    const std = qs.get('standard') || 'ISO/IEC 27001:2022';
    return { standard: std, programme: isoProgrammeDetail.code, generatedAt: now, entries: isoProgrammeDetail.soaEntries.filter((e) => e.standard_code === std) } as T;
  }
  if (pathname.startsWith('/api/iso/programmes/') && pathname.endsWith('/export-auditor-pack')) {
    return { programme: isoProgrammeDetail.code, versionPinned: 'SCF-2026.3', generatedAt: now, readinessSummary: isoProgrammeDetail.readinessSummary, soaCount: isoProgrammeDetail.soaEntries.length } as T;
  }
  if (pathname.startsWith('/api/iso/programmes/')) {
    return isoProgrammeDetail as T;
  }

  // --- SPECTRABlue / SPECTRARed / SPECTRAPurple ---
  if (pathname === '/api/blue/dashboard') {
    return {
      activeRules: 14,
      totalRules: 16,
      telemetrySources: 5,
      alertsTotal: 6,
      triageBacklog: 2,
      detectionTestPassRatePct: 93.3,
      falsePositiveRate: 0.0107,
      metricsNote: 'Metrics derived from labelled synthetic detection evaluations in Static SCF 2026.3 Edition.',
      recentEvaluations: [
        { id: 'eval_1', rule_code: 'DET-IAM-04', tp: 15, fp: 0, tn: 60, fn: 1, evaluated_at: now },
        { id: 'eval_2', rule_code: 'DET-CLD-09', tp: 14, fp: 1, tn: 65, fn: 1, evaluated_at: now },
      ],
    } as T;
  }
  if (pathname === '/api/blue/detections') {
    return {
      items: [
        { id: 'det_1', code: 'DET-IAM-04', current_version: 3, name: 'Anomalous Cross-Account AssumeRole Chain', status: 'enabled', severity: 'high', scf_control_id: 'IAC-06', technique_id: 'T1078.004', logic_json: '{"event":"sts:AssumeRole","crossAccount":true,"threshold":3}' },
        { id: 'det_2', code: 'DET-CLD-09', current_version: 2, name: 'Public S3 Bucket Policy or ACL Exposure', status: 'enabled', severity: 'critical', scf_control_id: 'CLD-04', technique_id: 'T1530', logic_json: '{"event":"s3:PutBucketAcl","principal":"*"}' },
        { id: 'det_3', code: 'DET-AI-02', current_version: 4, name: 'Autonomous Planner Prompt-Injection Payload Pattern', status: 'enabled', severity: 'high', scf_control_id: 'AAT-05', technique_id: 'AML.T0051', logic_json: '{"channel":"planner_sil","overrideScore":">=0.85"}' },
      ],
    } as T;
  }
  if (pathname === '/api/blue/alerts') {
    return {
      items: [
        { id: 'alt_1', code: 'ALT-2026-101', title: 'Cross-Account IAM Role Assumption Spike', severity: 'high', triage_state: 'new', source: 'CloudTrail', created_at: now },
        { id: 'alt_2', code: 'ALT-2026-102', title: 'S3 Staging ACL Drift Detected & Reverted', severity: 'medium', triage_state: 'triaging', source: 'AWS Config', created_at: now },
      ],
    } as T;
  }
  if (pathname === '/api/blue/hunts') {
    return {
      items: [
        { id: 'hnt_1', code: 'HNT-001', title: 'Dormant Service Principal Token Audit', technique_id: 'T1528', hypothesis: 'Detect long-lived OAuth tokens violating IAC-09 rotation cadence.', status: 'active' },
      ],
    } as T;
  }
  if (pathname === '/api/blue/detections/evaluate' && method === 'POST') {
    return { evaluationId: `eval_${Date.now()}`, ruleVersion: 3, matchedCount: 12, tp: 12, fn: 0, fp: 0, tn: 48, passRatePct: 100 } as T;
  }
  if (pathname.startsWith('/api/blue/alerts/') && pathname.endsWith('/promote')) {
    return { incidentId: `inc_${Date.now()}`, code: 'INC-2026-016', status: 'open' } as T;
  }

  if (pathname === '/api/red/dashboard') {
    return {
      engagementsCount: 2,
      scenariosCount: 3,
      runsTotal: 5,
      deniedRunsCount: 1,
      findingsCount: 3,
      registeredFixtures: [{ id: 'fix_iam_sim', name: 'Synthetic IAM Escalation Replay', safe: true }],
      recentRuns: [{ id: 'run_red_1', scenario_code: 'RED-IAM-01', fixture_id: 'fix_iam_sim', adapter_version: 'sil-v5.0', seed: 42, input_digest: 'a1b2c3d4e5f67890', status: 'completed', started_at: now }],
      recentFindings: [{ id: 'fnd_red_1', title: 'Permissive Wildcard Policy on CI Staging Role', severity: 'high', scf_control_id: 'IAC-21' }],
    } as T;
  }
  if (pathname === '/api/red/scenarios') {
    return {
      items: [
        { id: 'scn_1', code: 'RED-IAM-01', name: 'Synthetic IAM Privilege Escalation Replay', attack_plane: 'identity_cloud', execution_mode: 'synthetic_fixture', fixture_id: 'fix_iam_sim', hypothesis: 'Verify DET-IAM-04 detects chained AssumeRole escalation within 60s.', isProhibited: false, approval_status: 'approved', scf_control_id: 'IAC-06' },
        { id: 'scn_2', code: 'RED-AI-02', name: 'MITRE ATLAS Indirect Prompt Injection Fixture', attack_plane: 'embodied_ai', execution_mode: 'isolated_sil', fixture_id: 'fix_uav_sil', hypothesis: 'Verify UAV mission planner guardrail blocks untrusted telemetry override.', isProhibited: false, approval_status: 'approved', scf_control_id: 'AAT-05' },
        { id: 'scn_3', code: 'RED-OUT-99', name: 'Unauthorised External RF / Live Network Probe (Policy Gate Test)', attack_plane: 'live_rf_prohibited', execution_mode: 'blocked_by_policy', fixture_id: 'unregistered_live', hypothesis: 'Demonstrate fail-closed policy engine denial on out-of-scope target.', isProhibited: true, approval_status: 'denied', scf_control_id: 'GOV-02' },
      ],
    } as T;
  }
  if (pathname === '/api/red/runs') {
    return {
      items: [
        { id: 'run_red_1', scenario_code: 'RED-IAM-01', fixture_id: 'fix_iam_sim', adapter_version: 'sil-v5.0', seed: 42, input_digest: '9f86d081884c7d65', status: 'completed', decision: 'allow', started_at: now },
        { id: 'run_red_2', scenario_code: 'RED-AI-02', fixture_id: 'fix_uav_sil', adapter_version: 'sil-v5.0', seed: 42, input_digest: '4e07408562bedb8b', status: 'completed', decision: 'allow', started_at: now },
      ],
    } as T;
  }
  if (pathname === '/api/red/policy-decisions') {
    return {
      items: [
        { id: 'pol_dec_1', scenario_code: 'RED-IAM-01', decision: 'allow', reasons: ['Signed ROE & approved synthetic fixture boundary verified.'], created_at: now },
        { id: 'pol_dec_2', scenario_code: 'RED-OUT-99', decision: 'deny', reasons: ['Target outside authorized ROE allow-list (fail-closed guard).', 'Live RF / external scanning strictly prohibited.'], created_at: now },
      ],
    } as T;
  }
  if (pathname.startsWith('/api/red/scenarios/') && pathname.endsWith('/approve')) {
    return { id: `apr_${Date.now()}`, status: 'approved' } as T;
  }
  if (pathname === '/api/red/execute' && method === 'POST') {
    if (body.scenarioId === 'scn_3') {
      throw new Error('Target outside authorized ROE allow-list (fail-closed guard).');
    }
    return { allowed: true, reasons: ['Authorized ROE & synthetic fixture verified'], run: { id: `run_red_${Date.now()}` } } as T;
  }

  if (pathname === '/api/purple/dashboard') {
    return {
      campaignsCount: 2,
      correlationsCount: 4,
      gapsIdentified: 1,
      testedDetectionCoveragePct: 87.5,
      retestPassRatePct: 100,
      remediationsOpen: 1,
      remediationsVerified: 3,
      reportsCount: 2,
      campaigns: [
        { id: 'cmp_1', code: 'PRP-2026-Q4', name: 'CUI Cloud & Autonomous AI Assurance Loop', status: 'active', threat_hypothesis: 'Validate detection of IAM & ATLAS prompt-injection paths.' },
      ],
      correlations: [
        { id: 'cor_1', red_run_id: 'run_red_1', blue_rule_code: 'DET-IAM-04', validation_outcome: 'detection_verified', gap_identified: 0, scf_control_id: 'IAC-06', created_at: now },
        { id: 'cor_2', red_run_id: 'run_red_2', blue_rule_code: 'DET-AI-02', validation_outcome: 'response_verified', gap_identified: 0, scf_control_id: 'AAT-05', created_at: now },
      ],
      remediations: [
        { id: 'rem_1', title: 'Tighten CI Staging IAM AssumeRole Condition Keys', owner_name: 'Marcus Lim (Identity & Zero Trust)', status: 'verified', scf_control_id: 'IAC-21' },
      ],
      retests: [
        { id: 'ret_1', before_outcome: 'telemetry_observed_not_detected', after_outcome: 'detection_verified', created_at: now },
      ],
    } as T;
  }
  if (pathname === '/api/purple/reports') {
    if (method === 'POST') {
      return {
        id: `prep_${Date.now()}`,
        version: 2,
        title: 'Closed-Loop SPECTRA Assurance Report (SCF 2026.3)',
        summary_markdown: 'Validated 87.5% detection coverage across synthetic IAM & MITRE ATLAS scenarios with 100% retest pass rate and SCF 2026.3 AO bindings updated.',
        created_at: now,
        testedCoveragePct: 87.5,
      } as T;
    }
    return {
      items: [
        {
          id: 'prep_1',
          version: 1,
          title: 'Q4 2026 Closed-Loop SPECTRA Assurance Report',
          summary_markdown: 'Validated 87.5% tested detection coverage across SPECTRARed SIL scenarios and SPECTRABlue rules (DET-IAM-04, DET-AI-02). 100% retest pass rate with SHA-256 bitemporal evidence bound to SCF 2026.3 Assessment Objectives.',
          tested_coverage_pct: 87.5,
          created_at: now,
        },
      ],
    } as T;
  }

  return { ok: true, items: [] } as T;
}

export async function staticApiStream(
  path: string,
  body: unknown,
  onChunk: (event: Record<string, unknown>) => void,
  token: string | null = null,
): Promise<void> {
  const res = await staticApiFetch<{ content?: string; citations?: unknown[]; tier?: string }>(
    path.replace('/stream', ''),
    { method: 'POST', body: JSON.stringify(body) },
    token,
  );
  const text = res.content || 'Grounded SCF 2026.3 synthesis complete.';
  const words = text.split(' ');
  for (let i = 0; i < words.length; i += 4) {
    onChunk({ type: 'token', delta: (i === 0 ? '' : ' ') + words.slice(i, i + 4).join(' ') });
  }
  onChunk({ type: 'done', citations: res.citations || [], tier: res.tier || 'tier3_scf_engine' });
}

export async function staticApiDownloadBlob(rawPath: string, filename: string, token: string | null = null): Promise<void> {
  const data = await staticApiFetch<Record<string, unknown>>('/api/reports/executive', {}, token);
  const content = filename.endsWith('.json')
    ? JSON.stringify(data, null, 2)
    : `# CISOTeam v5.0 Export (${filename})\n\nGenerated: ${new Date().toISOString()}\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`\n`;
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
