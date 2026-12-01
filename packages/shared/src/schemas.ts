import { z } from 'zod';

export const ClaimLabelSchema = z.enum([
  'SATISFIED',
  'NOT_SATISFIED',
  'INSUFFICIENT_EVIDENCE',
  'CONFLICTING_EVIDENCE',
  'NOT_APPLICABLE',
]);
export type ClaimLabel = z.infer<typeof ClaimLabelSchema>;

export const EngagementStatusSchema = z.enum([
  'draft',
  'scope_review',
  'approved',
  'ready',
  'running',
  'paused',
  'completed',
  'aborted',
  'reviewed',
  'closed',
]);
export type EngagementStatus = z.infer<typeof EngagementStatusSchema>;

export const TestRunStatusSchema = z.enum([
  'queued',
  'denied',
  'running',
  'paused',
  'completed',
  'failed',
  'timed_out',
  'aborted',
]);
export type TestRunStatus = z.infer<typeof TestRunStatusSchema>;

export const DetectionValidationOutcomeSchema = z.enum([
  'not_tested',
  'no_telemetry',
  'telemetry_observed_not_detected',
  'detection_triggered',
  'detection_verified',
  'response_verified',
  'inconclusive',
]);
export type DetectionValidationOutcome = z.infer<typeof DetectionValidationOutcomeSchema>;

export const RemediationStatusSchema = z.enum([
  'open',
  'assigned',
  'in_progress',
  'ready_for_retest',
  'verified',
  'closed',
]);
export type RemediationStatus = z.infer<typeof RemediationStatusSchema>;

export const AttackPlaneSchema = z.enum([
  'it_network',
  'ot_middleware',
  'rf_sensor',
  'ml_ai',
  'kinetic_safety',
]);
export type AttackPlane = z.infer<typeof AttackPlaneSchema>;

export const ControlledDocStatusSchema = z.enum([
  'draft',
  'in_review',
  'approved',
  'published',
  'archived',
]);
export type ControlledDocStatus = z.infer<typeof ControlledDocStatusSchema>;

export const LocalInferenceStateSchema = z.enum([
  'local_endpoint_configured',
  'local_model_verified',
  'unavailable',
  'test_fixture',
]);
export type LocalInferenceState = z.infer<typeof LocalInferenceStateSchema>;

export const SpecialistAgentIdSchema = z.enum([
  'ciso',
  'deputy_ciso',
  'threat_intel',
  'soc_director',
  'compliance_officer',
  'iam_architect',
  'cloud_security',
  'dpo',
  'security_awareness',
]);
export type SpecialistAgentId = z.infer<typeof SpecialistAgentIdSchema>;

export interface SpecialistAgentPersona {
  id: SpecialistAgentId;
  name: string;
  title: string;
  module: 'grc' | 'blue' | 'red' | 'purple' | 'shared';
  focus: string;
  suggestedPrompts: string[];
}

export const SPECIALIST_AGENTS: SpecialistAgentPersona[] = [
  {
    id: 'ciso',
    name: 'CISO Advisor',
    title: 'Chief Information Security Officer',
    module: 'grc',
    focus: 'Board posture, residual risk acceptance, programme investment and assurance narrative.',
    suggestedPrompts: [
      'Which critical risks have weak supporting evidence?',
      'Explain what SPECTRARed tested, what SPECTRABlue detected, what SPECTRAPurple validated, and whether our risk exposure improved.',
    ],
  },
  {
    id: 'deputy_ciso',
    name: 'Deputy CISO',
    title: 'Security Operations & Programme Delivery',
    module: 'purple',
    focus: 'Cross-team execution, remediation velocity, Red–Blue–Purple alignment and overdue actions.',
    suggestedPrompts: [
      'Which red-team findings were detected by Blue, and which remained undetected?',
      'Summarise open Purple remediations awaiting retest.',
    ],
  },
  {
    id: 'threat_intel',
    name: 'Threat Intelligence Analyst',
    title: 'ATT&CK / ATLAS Threat Modelling',
    module: 'red',
    focus: 'Adversary techniques, embodied-AI attack planes and threat-to-control mapping.',
    suggestedPrompts: [
      'Which approved scenarios have not been evaluated for this engagement?',
      'Map active threats on UAV and AI support assets to SCF controls.',
    ],
  },
  {
    id: 'soc_director',
    name: 'SOC Director',
    title: 'Defensive Detection & Response Lead',
    module: 'blue',
    focus: 'Detection engineering, telemetry coverage, alert triage and threat hunting.',
    suggestedPrompts: [
      'Which detection rules cover the threats associated with this asset?',
      'Highlight telemetry gaps affecting high-criticality assets.',
    ],
  },
  {
    id: 'compliance_officer',
    name: 'Compliance Officer',
    title: 'SCF, ISO/IEC 27001 & 42001 Lead',
    module: 'grc',
    focus: 'Control maturity, bitemporal evidence sufficiency, dual-standard Statements of Applicability.',
    suggestedPrompts: [
      'Which ISO 27001 and ISO 42001 requirements lack operating evidence?',
      'Summarise SCF release lineage and controls requiring review.',
    ],
  },
  {
    id: 'iam_architect',
    name: 'IAM Architect',
    title: 'Identity, MFA & Access Control',
    module: 'grc',
    focus: 'Authentication, MFA enforcement, RBAC segregation of duties and session governance.',
    suggestedPrompts: [
      'Review MFA control evidence and any historical corrections.',
      'Check privileged access controls across critical assets.',
    ],
  },
  {
    id: 'cloud_security',
    name: 'Cloud & Platform Security Engineer',
    title: 'Infrastructure & AI Pipeline Hardening',
    module: 'blue',
    focus: 'Configuration baselines, middleware isolation, API security and supplier model boundaries.',
    suggestedPrompts: [
      'Which hardening baselines have unverified controls?',
      'Assess supplier change impacts on our AI customer-support service.',
    ],
  },
  {
    id: 'dpo',
    name: 'Data Protection Officer',
    title: 'Privacy & AI Governance',
    module: 'grc',
    focus: 'Data classification, retention, AI impact assessments and rights compliance.',
    suggestedPrompts: [
      'Review AIMS impact assessments affected by model supplier changes.',
      'List evidence records with restricted access classes.',
    ],
  },
  {
    id: 'security_awareness',
    name: 'Security Awareness Lead',
    title: 'Practitioner Enablement & Culture',
    module: 'shared',
    focus: 'Practitioner feedback trends, institutional memory lessons and human-factor controls.',
    suggestedPrompts: [
      'Summarise recently accepted institutional memory lessons.',
      'Which practitioner feedback items remain in adjudication?',
    ],
  },
];

// ============================================================================
// CISOTeam v5.0 Schemas (Workspaces, SCF 2026.3, SCRMS, Policies, TPRM, SCF-CAP, OSCAL, 3-Tier Keyless AI)
// ============================================================================

export const WorkspaceTypeSchema = z.enum([
  'osa',
  'client',
  'vendor_portal',
  '3pao_assessment',
]);
export type WorkspaceType = z.infer<typeof WorkspaceTypeSchema>;

export const BlsFirmSizeTierSchema = z.enum([
  'micro_small',
  'small',
  'medium',
  'large',
  'enterprise',
]);
export type BlsFirmSizeTier = z.infer<typeof BlsFirmSizeTierSchema>;

export const CreateWorkspaceSchema = z.object({
  slug: z.string().min(2).max(64).regex(/^[a-z0-9-]+$/),
  name: z.string().min(2).max(120),
  workspaceType: WorkspaceTypeSchema.default('osa'),
  parentWorkspaceId: z.string().optional().nullable(),
  industry: z.string().max(120).optional(),
  blsSizeTier: BlsFirmSizeTierSchema.default('medium'),
});
export type CreateWorkspaceInput = z.infer<typeof CreateWorkspaceSchema>;

export const ScfCoreBundleKeySchema = z.enum([
  'core_scrms',
  'core_ai_enabled_ops',
  'core_ai_model_deploy',
  'core_esp_l1',
  'core_esp_l2',
  'core_esp_l3',
  'core_fundamentals',
  'core_mad',
  'core_mso_l1',
  'core_mso_l2',
  'core_mso_l3',
]);
export type ScfCoreBundleKey = z.infer<typeof ScfCoreBundleKeySchema>;

export const ScfCatalogControlsQuerySchema = z.object({
  q: z.string().optional(),
  domain: z.string().optional(),
  coreBundle: ScfCoreBundleKeySchema.optional(),
  fdi: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type ScfCatalogControlsQuery = z.infer<typeof ScfCatalogControlsQuerySchema>;

export const LineagePreviewInputSchema = z.object({
  workspaceId: z.string().min(1).optional(),
  legacyControlIds: z.array(z.string().min(1)).min(1),
});
export type LineagePreviewInput = z.infer<typeof LineagePreviewInputSchema>;

export const RiskAppetiteSchema = z.enum(['conservative', 'moderate', 'aggressive']);
export type RiskAppetite = z.infer<typeof RiskAppetiteSchema>;

export const LikelihoodLevelSchema = z.enum(['Unlikely', 'Possible', 'Likely']);
export type LikelihoodLevel = z.infer<typeof LikelihoodLevelSchema>;

export const DsrDecisionSchema = z.enum([
  'pending',
  'accepted',
  'rejected',
  'compensating',
]);
export type DsrDecision = z.infer<typeof DsrDecisionSchema>;

export const PolicyBundleCodeSchema = z.enum([
  'DSP',
  'DSP_CSOP',
  'NIST_800_171_CMMC',
  'NIST_CSF_2_0',
  'ISO_27001_42001_DUAL',
]);
export type PolicyBundleCode = z.infer<typeof PolicyBundleCodeSchema>;

export const VendorCriticalityTierSchema = z.enum([
  'tier_1_critical',
  'tier_2_important',
  'tier_3_low',
]);
export type VendorCriticalityTier = z.infer<typeof VendorCriticalityTierSchema>;

export const ScfCapPhaseSchema = z.enum([
  'phase_1_1pd',
  'phase_2_3paac',
  'qc_review',
  'certified',
  'surveillance',
  'remediation_180d',
  'suspended',
]);
export type ScfCapPhase = z.infer<typeof ScfCapPhaseSchema>;

export const OscalDocumentTypeSchema = z.enum([
  'catalog',
  'profile',
  'component-definition',
  'system-security-plan',
  'assessment-plan',
  'assessment-results',
  'plan-of-action-and-milestones',
]);
export type OscalDocumentType = z.infer<typeof OscalDocumentTypeSchema>;

export const KeylessAiTierSchema = z.enum([
  'tier_1_google_oauth_adc',
  'tier_2_chrome_builtin',
  'tier_3_inprocess_scf',
  'optional_local_omlx',
]);
export type KeylessAiTier = z.infer<typeof KeylessAiTierSchema>;

export const KeylessAiStatusSchema = z.object({
  activeTier: KeylessAiTierSchema,
  zeroApiKeyEnforced: z.literal(true),
  tiers: z.object({
    tier1GoogleOAuthAdc: z.object({
      available: z.boolean(),
      connected: z.boolean(),
      projectId: z.string().nullable(),
    }),
    tier2ChromeBuiltIn: z.object({
      supported: z.boolean(),
      retrievalEndpoint: z.string(),
    }),
    tier3InProcessScf: z.object({
      available: z.literal(true),
      indexedControls: z.number().int(),
      indexedAos: z.number().int(),
      indexedErls: z.number().int(),
    }),
    optionalLocalOmlx: z.object({
      available: z.boolean(),
      state: LocalInferenceStateSchema,
    }),
  }),
});
export type KeylessAiStatus = z.infer<typeof KeylessAiStatusSchema>;

