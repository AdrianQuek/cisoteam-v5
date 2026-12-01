import type { Db } from './connection.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: '001_foundation_identity_evidence_grc',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        account_type TEXT NOT NULL DEFAULT 'standard',
        role TEXT NOT NULL DEFAULT 'grc_analyst',
        permissions_json TEXT NOT NULL DEFAULT '[]',
        is_active INTEGER NOT NULL DEFAULT 1,
        totp_secret TEXT,
        totp_enabled INTEGER NOT NULL DEFAULT 0,
        recovery_codes_json TEXT NOT NULL DEFAULT '[]',
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        access_policy_rev INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        mfa_verified INTEGER NOT NULL DEFAULT 1,
        revoked_at TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        user_agent TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        outcome TEXT NOT NULL DEFAULT 'success',
        details_json TEXT NOT NULL DEFAULT '{}',
        prev_hash TEXT,
        event_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);

      CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_by TEXT,
        updated_at TEXT NOT NULL
      );

      -- Framework & SCF Release Versioning
      CREATE TABLE IF NOT EXISTS framework_versions (
        id TEXT PRIMARY KEY,
        framework_code TEXT NOT NULL,
        provider TEXT NOT NULL,
        release_tag TEXT NOT NULL,
        artifact_name TEXT NOT NULL,
        artifact_sha256 TEXT NOT NULL,
        licence_label TEXT NOT NULL,
        is_synthetic INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 0,
        expected_count INTEGER,
        imported_count INTEGER NOT NULL DEFAULT 0,
        schema_profile TEXT NOT NULL DEFAULT 'synthetic-v1',
        published_at TEXT,
        imported_at TEXT NOT NULL,
        notes TEXT,
        UNIQUE(framework_code, release_tag)
      );

      CREATE TABLE IF NOT EXISTS scf_controls (
        internal_id TEXT PRIMARY KEY,
        framework_version_id TEXT NOT NULL REFERENCES framework_versions(id) ON DELETE CASCADE,
        control_id TEXT NOT NULL,
        legacy_id TEXT,
        domain TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        assessment_question TEXT NOT NULL,
        weight INTEGER NOT NULL DEFAULT 5,
        pptdf_json TEXT NOT NULL DEFAULT '["People","Process","Technology"]',
        mappings_json TEXT NOT NULL DEFAULT '{}',
        row_locator TEXT NOT NULL,
        review_status TEXT NOT NULL DEFAULT 'aligned',
        UNIQUE(framework_version_id, control_id)
      );
      CREATE INDEX IF NOT EXISTS idx_scf_controls_ver ON scf_controls(framework_version_id, domain);

      CREATE TABLE IF NOT EXISTS scf_control_lineage (
        id TEXT PRIMARY KEY,
        from_internal_id TEXT REFERENCES scf_controls(internal_id) ON DELETE SET NULL,
        to_internal_id TEXT REFERENCES scf_controls(internal_id) ON DELETE SET NULL,
        from_control_id TEXT NOT NULL,
        to_control_id TEXT,
        change_type TEXT NOT NULL,
        source_ref TEXT NOT NULL,
        resolution_status TEXT NOT NULL DEFAULT 'resolved',
        resolved_by TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scf_staging_releases (
        id TEXT PRIMARY KEY,
        release_tag TEXT NOT NULL,
        source_url TEXT,
        artifact_sha256 TEXT NOT NULL,
        expected_active_version_id TEXT,
        diff_summary_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'staged',
        created_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS control_assessments (
        id TEXT PRIMARY KEY,
        control_internal_id TEXT NOT NULL REFERENCES scf_controls(internal_id) ON DELETE CASCADE,
        framework_version_id TEXT NOT NULL REFERENCES framework_versions(id) ON DELETE CASCADE,
        implementation_status TEXT NOT NULL DEFAULT 'not_assessed',
        maturity_level INTEGER NOT NULL DEFAULT 0,
        owner_name TEXT NOT NULL,
        cadence_days INTEGER NOT NULL DEFAULT 90,
        evidence_request_id TEXT,
        notes TEXT NOT NULL DEFAULT '',
        assessed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        assessed_at TEXT NOT NULL,
        review_state TEXT NOT NULL DEFAULT 'current'
      );
      CREATE INDEX IF NOT EXISTS idx_ctrl_assess_ctrl ON control_assessments(control_internal_id);

      -- Canonical GRC Entities
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        asset_type TEXT NOT NULL,
        business_unit TEXT NOT NULL,
        owner_name TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'simulation',
        classification TEXT NOT NULL DEFAULT 'internal',
        criticality TEXT NOT NULL DEFAULT 'high',
        exposure_score REAL NOT NULL DEFAULT 0,
        exposure_inputs_json TEXT NOT NULL DEFAULT '{}',
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS asset_dependencies (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        depends_on_asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        relationship TEXT NOT NULL DEFAULT 'DEPENDS_ON',
        UNIQUE(asset_id, depends_on_asset_id)
      );

      CREATE TABLE IF NOT EXISTS threats (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        framework TEXT NOT NULL DEFAULT 'MITRE ATT&CK',
        technique_id TEXT NOT NULL,
        attack_plane TEXT NOT NULL DEFAULT 'it_network',
        description TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS risks (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        domain TEXT NOT NULL,
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        control_internal_id TEXT REFERENCES scf_controls(internal_id) ON DELETE SET NULL,
        threat_id TEXT REFERENCES threats(id) ON DELETE SET NULL,
        likelihood INTEGER NOT NULL CHECK(likelihood BETWEEN 1 AND 5),
        impact INTEGER NOT NULL CHECK(impact BETWEEN 1 AND 5),
        residual_score INTEGER NOT NULL,
        severity TEXT NOT NULL,
        treatment_status TEXT NOT NULL DEFAULT 'open',
        owner_name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        last_decision_by TEXT,
        last_decision_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        assignee TEXT NOT NULL,
        promoted_from_alert_id TEXT,
        playbook_steps_json TEXT NOT NULL DEFAULT '[]',
        comments_json TEXT NOT NULL DEFAULT '[]',
        timeline_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- Shared Bitemporal Evidence & Provenance (Sections 11 & 24)
      CREATE TABLE IF NOT EXISTS evidence_revisions (
        version_id TEXT PRIMARY KEY,
        logical_id TEXT NOT NULL,
        organisation TEXT NOT NULL DEFAULT 'SPECTRA Synthetic Org',
        source_module TEXT NOT NULL,
        source_entity_type TEXT NOT NULL,
        source_entity_id TEXT NOT NULL,
        scope_id TEXT NOT NULL DEFAULT 'default',
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        content_json TEXT NOT NULL,
        source_locator TEXT NOT NULL,
        blob_path TEXT,
        content_hash TEXT NOT NULL,
        hash_algorithm TEXT NOT NULL DEFAULT 'SHA-256',
        collector TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        acquired_at TEXT NOT NULL,
        valid_from TEXT,
        valid_to TEXT,
        validity_known INTEGER NOT NULL DEFAULT 1,
        recorded_from TEXT NOT NULL,
        recorded_to TEXT,
        source_rights TEXT NOT NULL DEFAULT 'synthetic-open',
        access_class TEXT NOT NULL DEFAULT 'internal',
        permitted_roles_json TEXT NOT NULL DEFAULT '["administrator","ciso","grc_analyst","blue_analyst","red_operator","purple_lead","auditor_readonly"]',
        retention_policy TEXT NOT NULL DEFAULT '7-years',
        review_status TEXT NOT NULL DEFAULT 'unreviewed',
        is_tombstoned INTEGER NOT NULL DEFAULT 0,
        supersedes_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ev_logical ON evidence_revisions(logical_id, recorded_from);
      CREATE INDEX IF NOT EXISTS idx_ev_entity ON evidence_revisions(source_entity_type, source_entity_id);
      CREATE INDEX IF NOT EXISTS idx_ev_bitemporal ON evidence_revisions(valid_from, valid_to, recorded_from, recorded_to);

      CREATE TABLE IF NOT EXISTS evidence_claims (
        id TEXT PRIMARY KEY,
        control_internal_id TEXT NOT NULL REFERENCES scf_controls(internal_id) ON DELETE CASCADE,
        scope_id TEXT NOT NULL,
        valid_at TEXT NOT NULL,
        known_at TEXT NOT NULL,
        label TEXT NOT NULL,
        rationale TEXT NOT NULL,
        relied_evidence_json TEXT NOT NULL,
        contrary_evidence_json TEXT NOT NULL DEFAULT '[]',
        assumptions_json TEXT NOT NULL DEFAULT '[]',
        applicability_rationale TEXT,
        manifest_hash TEXT NOT NULL,
        model_revision TEXT,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS evidence_decisions (
        id TEXT PRIMARY KEY,
        claim_id TEXT NOT NULL REFERENCES evidence_claims(id) ON DELETE CASCADE,
        idempotency_key TEXT NOT NULL UNIQUE,
        gate_passed INTEGER NOT NULL,
        gate_reasons_json TEXT NOT NULL,
        human_decision TEXT NOT NULL DEFAULT 'pending',
        human_rationale TEXT,
        reviewer_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        decided_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        pinned_manifest_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      -- Shared Knowledge Graph (Section 10)
      CREATE TABLE IF NOT EXISTS graph_nodes (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        label TEXT NOT NULL,
        domain TEXT,
        module TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        access_class TEXT NOT NULL DEFAULT 'internal',
        permitted_roles_json TEXT NOT NULL DEFAULT '["administrator","ciso","grc_analyst","blue_analyst","red_operator","purple_lead","auditor_readonly","restricted_viewer"]',
        valid_from TEXT NOT NULL,
        valid_to TEXT,
        recorded_at TEXT NOT NULL,
        UNIQUE(entity_type, entity_id)
      );

      CREATE TABLE IF NOT EXISTS graph_edges (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        source_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
        target_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
        relationship TEXT NOT NULL,
        source_revision TEXT NOT NULL,
        confidence REAL,
        valid_from TEXT NOT NULL,
        valid_to TEXT,
        recorded_from TEXT NOT NULL,
        recorded_to TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_graph_edges_src ON graph_edges(source_node_id);
      CREATE INDEX IF NOT EXISTS idx_graph_edges_tgt ON graph_edges(target_node_id);

      -- Local AI Gateway (Section 5)
      CREATE TABLE IF NOT EXISTS ai_providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        provider_type TEXT NOT NULL,
        base_url TEXT NOT NULL,
        display_model_name TEXT NOT NULL,
        resolved_model_id TEXT,
        status TEXT NOT NULL DEFAULT 'local_endpoint_configured',
        capabilities_json TEXT NOT NULL DEFAULT '{}',
        last_verified_at TEXT,
        last_error TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL DEFAULT 'ciso',
        title TEXT NOT NULL,
        context_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        telemetry_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: '002_blue_red_purple_iso_learning',
    sql: `
      -- SPECTRABlue (Section 7)
      CREATE TABLE IF NOT EXISTS telemetry_sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'synthetic_replay',
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        schema_version TEXT NOT NULL DEFAULT '1.0',
        status TEXT NOT NULL DEFAULT 'active',
        last_ingested_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telemetry_events (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES telemetry_sources(id) ON DELETE CASCADE,
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        run_id TEXT,
        trial_label TEXT NOT NULL DEFAULT 'unknown',
        event_type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'info',
        payload_json TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        ingested_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tel_events_run ON telemetry_events(run_id);

      CREATE TABLE IF NOT EXISTS detection_rules (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        author TEXT NOT NULL,
        current_version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'enabled',
        executable INTEGER NOT NULL DEFAULT 1,
        data_source_type TEXT NOT NULL DEFAULT 'synthetic_replay',
        technique_id TEXT NOT NULL,
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        logic_json TEXT NOT NULL,
        expected_observables_json TEXT NOT NULL DEFAULT '[]',
        false_positive_notes TEXT NOT NULL DEFAULT '',
        last_tested_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS detection_rule_versions (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL REFERENCES detection_rules(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        logic_json TEXT NOT NULL,
        change_note TEXT NOT NULL,
        created_by TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(rule_id, version)
      );

      CREATE TABLE IF NOT EXISTS detection_evaluations (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL REFERENCES detection_rules(id) ON DELETE CASCADE,
        rule_version INTEGER NOT NULL,
        dataset_name TEXT NOT NULL,
        run_id TEXT,
        total_events INTEGER NOT NULL,
        matched_count INTEGER NOT NULL,
        tp INTEGER NOT NULL DEFAULT 0,
        fp INTEGER NOT NULL DEFAULT 0,
        tn INTEGER NOT NULL DEFAULT 0,
        fn INTEGER NOT NULL DEFAULT 0,
        inconclusive INTEGER NOT NULL DEFAULT 0,
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        evaluated_by TEXT,
        evaluated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS security_alerts (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        rule_id TEXT REFERENCES detection_rules(id) ON DELETE SET NULL,
        evaluation_id TEXT REFERENCES detection_evaluations(id) ON DELETE SET NULL,
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        triage_state TEXT NOT NULL DEFAULT 'new',
        false_positive INTEGER NOT NULL DEFAULT 0,
        analyst_notes TEXT NOT NULL DEFAULT '',
        promoted_incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL,
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threat_hunts (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        hypothesis TEXT NOT NULL,
        technique_id TEXT NOT NULL,
        query_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        findings_summary TEXT NOT NULL DEFAULT '',
        analyst_name TEXT NOT NULL,
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- SPECTRARed (Section 8)
      CREATE TABLE IF NOT EXISTS red_engagements (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        purpose TEXT NOT NULL,
        sponsor TEXT NOT NULL,
        asset_owner TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        terminal_outcome TEXT,
        scope_revision INTEGER NOT NULL DEFAULT 1,
        allowed_targets_json TEXT NOT NULL DEFAULT '[]',
        excluded_targets_json TEXT NOT NULL DEFAULT '[]',
        rules_of_engagement TEXT NOT NULL,
        approved_environment TEXT NOT NULL DEFAULT 'isolated_sil',
        safety_constraints_json TEXT NOT NULL DEFAULT '[]',
        phase_records_json TEXT NOT NULL DEFAULT '{}',
        operator_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        approver_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS red_scenarios (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        engagement_id TEXT NOT NULL REFERENCES red_engagements(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        hypothesis TEXT NOT NULL,
        attack_plane TEXT NOT NULL,
        technique_id TEXT NOT NULL,
        target_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        fixture_id TEXT NOT NULL,
        fixture_version TEXT NOT NULL DEFAULT '1.0.0',
        execution_mode TEXT NOT NULL DEFAULT 'fixture_replay',
        parameters_json TEXT NOT NULL DEFAULT '{}',
        expected_observables_json TEXT NOT NULL DEFAULT '[]',
        safety_constraints_json TEXT NOT NULL DEFAULT '[]',
        control_internal_id TEXT REFERENCES scf_controls(internal_id) ON DELETE SET NULL,
        is_prohibited INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS red_approvals (
        id TEXT PRIMARY KEY,
        engagement_id TEXT NOT NULL REFERENCES red_engagements(id) ON DELETE CASCADE,
        scenario_id TEXT NOT NULL REFERENCES red_scenarios(id) ON DELETE CASCADE,
        scope_revision INTEGER NOT NULL,
        fixture_id TEXT NOT NULL,
        fixture_version TEXT NOT NULL,
        parameters_hash TEXT NOT NULL,
        environment TEXT NOT NULL,
        approver_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        is_demo_self_approval INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS red_policy_decisions (
        id TEXT PRIMARY KEY,
        scenario_id TEXT NOT NULL REFERENCES red_scenarios(id) ON DELETE CASCADE,
        approval_id TEXT REFERENCES red_approvals(id) ON DELETE SET NULL,
        decision TEXT NOT NULL,
        reasons_json TEXT NOT NULL,
        requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS red_test_runs (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE,
        engagement_id TEXT NOT NULL REFERENCES red_engagements(id) ON DELETE CASCADE,
        scenario_id TEXT NOT NULL REFERENCES red_scenarios(id) ON DELETE CASCADE,
        approval_id TEXT REFERENCES red_approvals(id) ON DELETE SET NULL,
        policy_decision_id TEXT REFERENCES red_policy_decisions(id) ON DELETE SET NULL,
        execution_mode TEXT NOT NULL,
        status TEXT NOT NULL,
        adapter_version TEXT NOT NULL,
        input_digest TEXT NOT NULL,
        seed INTEGER NOT NULL DEFAULT 42,
        manifest_json TEXT NOT NULL DEFAULT '{}',
        telemetry_summary_json TEXT NOT NULL DEFAULT '{}',
        invariant_observations_json TEXT NOT NULL DEFAULT '[]',
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE TABLE IF NOT EXISTS red_findings (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        engagement_id TEXT NOT NULL REFERENCES red_engagements(id) ON DELETE CASCADE,
        scenario_id TEXT NOT NULL REFERENCES red_scenarios(id) ON DELETE CASCADE,
        run_id TEXT REFERENCES red_test_runs(id) ON DELETE SET NULL,
        asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
        control_internal_id TEXT REFERENCES scf_controls(internal_id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        observed_outcome TEXT NOT NULL,
        severity TEXT NOT NULL,
        confidence TEXT NOT NULL DEFAULT 'high',
        limitations TEXT NOT NULL DEFAULT 'Observed in isolated synthetic simulation.',
        suggested_mitigation TEXT NOT NULL,
        review_status TEXT NOT NULL DEFAULT 'open',
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      -- SPECTRAPurple (Section 9)
      CREATE TABLE IF NOT EXISTS purple_campaigns (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        threat_hypothesis TEXT NOT NULL,
        engagement_id TEXT NOT NULL REFERENCES red_engagements(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'active',
        outcome_summary TEXT NOT NULL DEFAULT '',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purple_correlations (
        id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL REFERENCES purple_campaigns(id) ON DELETE CASCADE,
        scenario_id TEXT NOT NULL REFERENCES red_scenarios(id) ON DELETE CASCADE,
        red_run_id TEXT NOT NULL REFERENCES red_test_runs(id) ON DELETE CASCADE,
        blue_rule_id TEXT REFERENCES detection_rules(id) ON DELETE SET NULL,
        blue_rule_version INTEGER,
        blue_evaluation_id TEXT REFERENCES detection_evaluations(id) ON DELETE SET NULL,
        validation_outcome TEXT NOT NULL,
        gap_identified INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purple_remediations (
        id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL REFERENCES purple_campaigns(id) ON DELETE CASCADE,
        correlation_id TEXT NOT NULL REFERENCES purple_correlations(id) ON DELETE CASCADE,
        finding_id TEXT REFERENCES red_findings(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        owner_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        remediation_change TEXT NOT NULL DEFAULT '',
        history_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purple_retests (
        id TEXT PRIMARY KEY,
        remediation_id TEXT NOT NULL REFERENCES purple_remediations(id) ON DELETE CASCADE,
        original_correlation_id TEXT NOT NULL REFERENCES purple_correlations(id) ON DELETE CASCADE,
        retest_run_id TEXT NOT NULL REFERENCES red_test_runs(id) ON DELETE CASCADE,
        retest_evaluation_id TEXT REFERENCES detection_evaluations(id) ON DELETE SET NULL,
        before_outcome TEXT NOT NULL,
        after_outcome TEXT NOT NULL,
        improvement_category TEXT NOT NULL DEFAULT 'detection',
        reviewer_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        reviewer_decision TEXT NOT NULL DEFAULT 'pending',
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purple_assurance_reports (
        id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL REFERENCES purple_campaigns(id) ON DELETE CASCADE,
        version INTEGER NOT NULL DEFAULT 1,
        title TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        summary_markdown TEXT NOT NULL,
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        published_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      -- ISO/IEC 27001 & ISO/IEC 42001 Programmes (Section 25)
      CREATE TABLE IF NOT EXISTS iso_programmes (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        service_name TEXT NOT NULL,
        ai_use_case TEXT NOT NULL,
        ai_org_role TEXT NOT NULL DEFAULT 'deployer',
        standards_json TEXT NOT NULL DEFAULT '["ISO/IEC 27001:2022","ISO/IEC 42001:2023"]',
        scope_isms TEXT NOT NULL,
        scope_aims TEXT NOT NULL,
        interested_parties_json TEXT NOT NULL DEFAULT '[]',
        suppliers_json TEXT NOT NULL DEFAULT '[]',
        permitted_roles_json TEXT NOT NULL DEFAULT '["administrator","ciso","grc_analyst","auditor_readonly"]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS iso_controlled_documents (
        id TEXT PRIMARY KEY,
        programme_id TEXT NOT NULL REFERENCES iso_programmes(id) ON DELETE CASCADE,
        doc_code TEXT NOT NULL,
        title TEXT NOT NULL,
        standard_code TEXT NOT NULL,
        purpose TEXT NOT NULL,
        owner_name TEXT NOT NULL,
        author_name TEXT NOT NULL,
        reviewer_name TEXT NOT NULL,
        current_version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'draft',
        content_markdown TEXT NOT NULL,
        effective_date TEXT,
        next_review_date TEXT,
        source_attribution TEXT NOT NULL DEFAULT 'Independently authored synthetic template',
        revisions_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS iso_soa_entries (
        id TEXT PRIMARY KEY,
        programme_id TEXT NOT NULL REFERENCES iso_programmes(id) ON DELETE CASCADE,
        standard_code TEXT NOT NULL,
        clause_ref TEXT NOT NULL,
        control_title TEXT NOT NULL,
        included INTEGER NOT NULL DEFAULT 1,
        justification TEXT NOT NULL,
        implementation_status TEXT NOT NULL DEFAULT 'planned',
        owner_name TEXT NOT NULL,
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        decision_status TEXT NOT NULL DEFAULT 'pending',
        updated_at TEXT NOT NULL,
        UNIQUE(programme_id, standard_code, clause_ref)
      );

      CREATE TABLE IF NOT EXISTS iso_audits (
        id TEXT PRIMARY KEY,
        programme_id TEXT NOT NULL REFERENCES iso_programmes(id) ON DELETE CASCADE,
        audit_type TEXT NOT NULL,
        standard_code TEXT NOT NULL,
        auditor_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'planned',
        samples_json TEXT NOT NULL DEFAULT '[]',
        findings_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- Learning & RSI-0..9 (Section 26)
      CREATE TABLE IF NOT EXISTS learning_sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        publisher TEXT NOT NULL,
        url TEXT NOT NULL,
        jurisdiction TEXT NOT NULL DEFAULT 'SG/APAC',
        licence TEXT NOT NULL DEFAULT 'public-official',
        polling_hours INTEGER NOT NULL DEFAULT 24,
        owner_name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_checked_at TEXT,
        last_digest TEXT,
        last_status TEXT NOT NULL DEFAULT 'never_checked'
      );

      CREATE TABLE IF NOT EXISTS learning_source_notices (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES learning_sources(id) ON DELETE CASCADE,
        digest TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        effective_date TEXT,
        retrieved_at TEXT NOT NULL,
        locator TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'staged',
        UNIQUE(source_id, digest)
      );

      CREATE TABLE IF NOT EXISTS practitioner_feedback (
        id TEXT PRIMARY KEY,
        target_entity_type TEXT NOT NULL,
        target_entity_id TEXT NOT NULL,
        target_version TEXT NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'medium',
        practitioner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        practitioner_role TEXT NOT NULL,
        consent_granted INTEGER NOT NULL DEFAULT 1,
        rationale TEXT NOT NULL,
        disposition TEXT NOT NULL DEFAULT 'open',
        adjudication_notes TEXT,
        adjudicated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS institutional_lessons (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        scope TEXT NOT NULL,
        source_class TEXT NOT NULL DEFAULT 'operator_observation',
        guidance_text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'proposed',
        version INTEGER NOT NULL DEFAULT 1,
        owner_name TEXT NOT NULL,
        confidence_rationale TEXT NOT NULL,
        permitted_roles_json TEXT NOT NULL DEFAULT '["administrator","ciso","grc_analyst","blue_analyst","red_operator","purple_lead"]',
        supersedes_id TEXT REFERENCES institutional_lessons(id) ON DELETE SET NULL,
        reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS nightly_runs (
        id TEXT PRIMARY KEY,
        job_key TEXT NOT NULL UNIQUE,
        logical_window TEXT NOT NULL,
        timezone TEXT NOT NULL DEFAULT 'Asia/Singapore',
        status TEXT NOT NULL,
        cursor_json TEXT NOT NULL DEFAULT '{}',
        digest_json TEXT NOT NULL DEFAULT '{}',
        error_message TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE TABLE IF NOT EXISTS dream_evaluations (
        id TEXT PRIMARY KEY,
        candidate_revision_id TEXT NOT NULL,
        fixture_digest TEXT NOT NULL,
        model_id TEXT NOT NULL,
        baseline_score REAL NOT NULL,
        candidate_score REAL NOT NULL,
        delta REAL NOT NULL,
        sample_size INTEGER NOT NULL,
        integrity_regression INTEGER NOT NULL DEFAULT 0,
        cases_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS improvement_revisions (
        id TEXT PRIMARY KEY,
        target_type TEXT NOT NULL,
        target_ref TEXT NOT NULL,
        scope TEXT NOT NULL,
        baseline_revision TEXT NOT NULL,
        proposed_content_json TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'proposed',
        evaluation_id TEXT REFERENCES dream_evaluations(id) ON DELETE SET NULL,
        reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        review_note TEXT,
        released_at TEXT,
        rolled_back_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS practitioner_study_sessions (
        id TEXT PRIMARY KEY,
        participant_alias TEXT NOT NULL,
        role TEXT NOT NULL,
        is_synthetic_dry_run INTEGER NOT NULL DEFAULT 1,
        consent_recorded INTEGER NOT NULL DEFAULT 1,
        task_name TEXT NOT NULL,
        completed INTEGER NOT NULL DEFAULT 1,
        elapsed_seconds INTEGER NOT NULL,
        citation_correctness REAL NOT NULL,
        usefulness_rating INTEGER NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: '003_scf_2026_3_catalog',
    sql: `
      -- Immutable CC BY-ND 4.0 SCF 2026.3 Reference Catalog Tables
      CREATE TABLE IF NOT EXISTS scf_catalog_imports (
        id TEXT PRIMARY KEY,
        version_tag TEXT NOT NULL,
        workbook_sha256 TEXT NOT NULL,
        workbook_bytes INTEGER NOT NULL DEFAULT 0,
        sheet_counts_json TEXT NOT NULL DEFAULT '{}',
        imported_at TEXT NOT NULL,
        imported_by TEXT,
        status TEXT NOT NULL DEFAULT 'completed',
        license_attribution TEXT NOT NULL DEFAULT 'Secure Controls Framework (SCF) 2026.3 — Copyright © Secure Controls Framework Council, LLC. Licensed under Creative Commons Attribution-NoDerivatives 4.0 International (CC BY-ND 4.0).'
      );

      CREATE TABLE IF NOT EXISTS scf_domains (
        identifier TEXT PRIMARY KEY,
        domain_number INTEGER NOT NULL,
        domain_name TEXT NOT NULL,
        scr_principles TEXT NOT NULL DEFAULT '',
        principle_intent TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS scf_focal_documents (
        fdi TEXT PRIMARY KEY,
        col_index INTEGER NOT NULL,
        geography TEXT NOT NULL DEFAULT '',
        scf_column_header TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        fdn TEXT NOT NULL,
        fds TEXT NOT NULL DEFAULT '',
        strm_url TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_scf_fd_col_index ON scf_focal_documents(col_index);
      CREATE INDEX IF NOT EXISTS idx_scf_fd_geo ON scf_focal_documents(geography);

      CREATE TABLE IF NOT EXISTS scf_strm_errata (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fdn TEXT NOT NULL,
        fdi TEXT NOT NULL,
        errata TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_scf_strm_errata_fdi ON scf_strm_errata(fdi);

      CREATE TABLE IF NOT EXISTS scf_controls_v5 (
        scf_id TEXT PRIMARY KEY,
        domain_name TEXT NOT NULL,
        domain_id TEXT NOT NULL,
        control_name TEXT NOT NULL,
        control_description TEXT NOT NULL,
        legacy_scf_id TEXT NOT NULL DEFAULT '',
        validation_cadence TEXT NOT NULL DEFAULT '',
        erl_ids_json TEXT NOT NULL DEFAULT '[]',
        bls_micro_small TEXT NOT NULL DEFAULT '',
        bls_small TEXT NOT NULL DEFAULT '',
        bls_medium TEXT NOT NULL DEFAULT '',
        bls_large TEXT NOT NULL DEFAULT '',
        bls_enterprise TEXT NOT NULL DEFAULT '',
        control_question TEXT NOT NULL DEFAULT '',
        relative_weighting INTEGER NOT NULL DEFAULT 5,
        pptdf_applicability TEXT NOT NULL DEFAULT '',
        nist_csf_function TEXT NOT NULL DEFAULT '',
        scrm_tier1 INTEGER NOT NULL DEFAULT 0,
        scrm_tier2 INTEGER NOT NULL DEFAULT 0,
        scrm_tier3 INTEGER NOT NULL DEFAULT 0,
        risk_if_not_implemented TEXT NOT NULL DEFAULT '',
        comp1_id TEXT NOT NULL DEFAULT '',
        comp1_name TEXT NOT NULL DEFAULT '',
        comp1_description TEXT NOT NULL DEFAULT '',
        comp1_justification TEXT NOT NULL DEFAULT '',
        comp2_id TEXT NOT NULL DEFAULT '',
        comp2_name TEXT NOT NULL DEFAULT '',
        comp2_description TEXT NOT NULL DEFAULT '',
        comp2_justification TEXT NOT NULL DEFAULT '',
        cmm_l0 TEXT NOT NULL DEFAULT '',
        cmm_l1 TEXT NOT NULL DEFAULT '',
        cmm_l2 TEXT NOT NULL DEFAULT '',
        cmm_l3 TEXT NOT NULL DEFAULT '',
        cmm_l4 TEXT NOT NULL DEFAULT '',
        cmm_l5 TEXT NOT NULL DEFAULT '',
        is_orphaned INTEGER NOT NULL DEFAULT 0,
        community_derived_ticket TEXT NOT NULL DEFAULT '',
        core_scrms INTEGER NOT NULL DEFAULT 0,
        core_ai_enabled_ops INTEGER NOT NULL DEFAULT 0,
        core_ai_model_deploy INTEGER NOT NULL DEFAULT 0,
        core_esp_l1 INTEGER NOT NULL DEFAULT 0,
        core_esp_l2 INTEGER NOT NULL DEFAULT 0,
        core_esp_l3 INTEGER NOT NULL DEFAULT 0,
        core_fundamentals INTEGER NOT NULL DEFAULT 0,
        core_mad INTEGER NOT NULL DEFAULT 0,
        core_mso_l1 INTEGER NOT NULL DEFAULT 0,
        core_mso_l2 INTEGER NOT NULL DEFAULT 0,
        core_mso_l3 INTEGER NOT NULL DEFAULT 0,
        errata_2026_3 TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_scf_controls_v5_domain ON scf_controls_v5(domain_id);
      CREATE INDEX IF NOT EXISTS idx_scf_controls_v5_fundamentals ON scf_controls_v5(core_fundamentals);
      CREATE INDEX IF NOT EXISTS idx_scf_controls_v5_csf ON scf_controls_v5(nist_csf_function);

      CREATE TABLE IF NOT EXISTS scf_control_mappings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        framework_version_id TEXT NOT NULL DEFAULT 'scf_2026_3',
        scf_id TEXT NOT NULL,
        fdi TEXT NOT NULL,
        citation_code TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_scf_mappings_fdi_scf ON scf_control_mappings(fdi, scf_id);
      CREATE INDEX IF NOT EXISTS idx_scf_mappings_scf_fdi ON scf_control_mappings(scf_id, fdi);

      CREATE TABLE IF NOT EXISTS scf_risk_catalog (
        risk_id TEXT PRIMARY KEY,
        risk_grouping TEXT NOT NULL,
        old_risk_id TEXT NOT NULL DEFAULT '',
        risk_name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        nist_csf_function TEXT NOT NULL DEFAULT '',
        mat_pretax_income TEXT NOT NULL DEFAULT '',
        mat_total_assets TEXT NOT NULL DEFAULT '',
        mat_total_equity TEXT NOT NULL DEFAULT '',
        mat_total_revenue TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS scf_threat_catalog (
        threat_id TEXT PRIMARY KEY,
        threat_grouping TEXT NOT NULL,
        threat_name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        mat_pretax_income TEXT NOT NULL DEFAULT '',
        mat_total_assets TEXT NOT NULL DEFAULT '',
        mat_total_equity TEXT NOT NULL DEFAULT '',
        mat_total_revenue TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS scf_control_risks (
        scf_id TEXT NOT NULL,
        risk_id TEXT NOT NULL,
        likelihood TEXT NOT NULL CHECK (likelihood IN ('Unlikely', 'Possible', 'Likely')),
        PRIMARY KEY (scf_id, risk_id)
      );
      CREATE INDEX IF NOT EXISTS idx_scf_control_risks_risk ON scf_control_risks(risk_id, likelihood, scf_id);

      CREATE TABLE IF NOT EXISTS scf_control_threats (
        scf_id TEXT NOT NULL,
        threat_id TEXT NOT NULL,
        likelihood TEXT NOT NULL CHECK (likelihood IN ('Unlikely', 'Possible', 'Likely')),
        PRIMARY KEY (scf_id, threat_id)
      );
      CREATE INDEX IF NOT EXISTS idx_scf_control_threats_threat ON scf_control_threats(threat_id, likelihood, scf_id);

      CREATE TABLE IF NOT EXISTS scf_erls (
        erl_id TEXT PRIMARY KEY,
        seq_num INTEGER NOT NULL,
        area_of_focus TEXT NOT NULL DEFAULT '',
        artifact_name TEXT NOT NULL,
        artifact_description TEXT NOT NULL DEFAULT '',
        scf_control_mappings_json TEXT NOT NULL DEFAULT '[]',
        legacy_scf_mappings_json TEXT NOT NULL DEFAULT '[]',
        cmmc_l2_control TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_scf_erls_focus ON scf_erls(area_of_focus);

      CREATE TABLE IF NOT EXISTS scf_assessment_objectives (
        ao_id TEXT PRIMARY KEY,
        scf_id TEXT NOT NULL,
        ao_statement TEXT NOT NULL,
        reciprocal_aos TEXT NOT NULL DEFAULT '',
        sdp_recommended TEXT NOT NULL DEFAULT '',
        pptdf_applicability TEXT NOT NULL DEFAULT '',
        scr_cap_ar TEXT NOT NULL DEFAULT '',
        ao_origins TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        legacy_scf_id TEXT NOT NULL DEFAULT '',
        cmmc_l1_ao TEXT NOT NULL DEFAULT '',
        nist_800_53a TEXT NOT NULL DEFAULT '',
        nist_800_171a TEXT NOT NULL DEFAULT '',
        nist_800_171a_r3 TEXT NOT NULL DEFAULT '',
        nist_800_172a TEXT NOT NULL DEFAULT '',
        asset_type TEXT NOT NULL DEFAULT '',
        assessment_procedure TEXT NOT NULL DEFAULT '',
        expected_results TEXT NOT NULL DEFAULT '',
        assessment_status_default TEXT NOT NULL DEFAULT '',
        inherited_default TEXT NOT NULL DEFAULT '',
        assessment_frequency_default TEXT NOT NULL DEFAULT '',
        last_date_assessed_default TEXT NOT NULL DEFAULT '',
        performed_by_default TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_scf_aos_scf_id ON scf_assessment_objectives(scf_id);
      CREATE INDEX IF NOT EXISTS idx_scf_aos_rigor ON scf_assessment_objectives(scr_cap_ar);
      CREATE INDEX IF NOT EXISTS idx_scf_aos_cmmc_l1 ON scf_assessment_objectives(cmmc_l1_ao);

      CREATE TABLE IF NOT EXISTS scf_privacy_principles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seq_num TEXT NOT NULL DEFAULT '',
        principle_name TEXT NOT NULL,
        principle_description TEXT NOT NULL DEFAULT '',
        scf_domain TEXT NOT NULL DEFAULT '',
        scf_control TEXT NOT NULL DEFAULT '',
        scf_id TEXT NOT NULL DEFAULT '',
        control_description TEXT NOT NULL DEFAULT '',
        framework_mappings_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_scf_privacy_scf_id ON scf_privacy_principles(scf_id);

      CREATE TABLE IF NOT EXISTS scf_lists (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        list_name TEXT NOT NULL,
        item_value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scf_change_overview (
        scf_id TEXT PRIMARY KEY,
        scf_domain TEXT NOT NULL DEFAULT '',
        scf_control TEXT NOT NULL DEFAULT '',
        control_description TEXT NOT NULL DEFAULT '',
        legacy_scf_id TEXT NOT NULL DEFAULT '',
        errata_2026_3 TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS scf_lineage_v5 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        new_scf_id TEXT NOT NULL,
        legacy_scf_id TEXT NOT NULL,
        scf_control_name TEXT NOT NULL DEFAULT '',
        deprecated_control_name TEXT NOT NULL DEFAULT '',
        change_type TEXT NOT NULL CHECK (change_type IN ('unchanged', 'renumbered', 'merged', 'new')),
        errata_2026_3 TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_scf_lineage_v5_legacy ON scf_lineage_v5(legacy_scf_id);
      CREATE INDEX IF NOT EXISTS idx_scf_lineage_v5_new ON scf_lineage_v5(new_scf_id);

      CREATE TABLE IF NOT EXISTS scf_lineage_migrations (
        migration_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'previewed',
        preview_json TEXT NOT NULL DEFAULT '{}',
        applied_snapshot_json TEXT NOT NULL DEFAULT '{}',
        applied_by TEXT,
        applied_at TEXT,
        rolled_back_by TEXT,
        rolled_back_at TEXT
      );

      -- Native SQLite FTS5 Virtual Tables for <10ms Full-Text + BM25 Search
      CREATE VIRTUAL TABLE IF NOT EXISTS scf_controls_fts USING fts5(
        scf_id,
        domain_name,
        control_name,
        control_description,
        control_question,
        legacy_scf_id
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS scf_aos_fts USING fts5(
        ao_id,
        scf_id,
        ao_statement,
        assessment_procedure,
        expected_results
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS scf_erls_fts USING fts5(
        erl_id,
        area_of_focus,
        artifact_name,
        artifact_description
      );
    `,
  },
  {
    version: 4,
    name: '004_workspaces_and_portals',
    sql: `
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        workspace_type TEXT NOT NULL CHECK (workspace_type IN ('osa', 'client', 'vendor_portal', '3pao_assessment')),
        parent_workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        industry TEXT NOT NULL DEFAULT 'Technology & AI',
        bls_size_tier TEXT NOT NULL DEFAULT 'medium',
        status TEXT NOT NULL DEFAULT 'active',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_memberships (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        is_primary INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(workspace_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_ws_memberships_user ON workspace_memberships(user_id);
      CREATE INDEX IF NOT EXISTS idx_ws_memberships_ws ON workspace_memberships(workspace_id);

      CREATE TABLE IF NOT EXISTS workspace_invitations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        role TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending',
        invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 5,
    name: '005_scrms_policy_erl_ao',
    sql: `
      -- SCRMS Scoping Engine (MCR + DSR = MSR)
      CREATE TABLE IF NOT EXISTS workspace_scrms_profiles (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,
        industry TEXT NOT NULL DEFAULT 'Technology & AI',
        geographies_json TEXT NOT NULL DEFAULT '["USA","EU","SG"]',
        bls_size_tier TEXT NOT NULL DEFAULT 'medium',
        pretax_income REAL NOT NULL DEFAULT 10000000,
        total_assets REAL NOT NULL DEFAULT 50000000,
        total_equity REAL NOT NULL DEFAULT 25000000,
        total_revenue REAL NOT NULL DEFAULT 40000000,
        risk_appetite TEXT NOT NULL DEFAULT 'moderate',
        target_maturity INTEGER NOT NULL DEFAULT 3,
        selected_fdis_json TEXT NOT NULL DEFAULT '[]',
        selected_core_bundles_json TEXT NOT NULL DEFAULT '[]',
        updated_by TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_msr_controls (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        scf_id TEXT NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('mcr', 'dsr', 'manual_override', 'compensating')),
        status TEXT NOT NULL DEFAULT 'in_scope',
        provenance_fdis_json TEXT NOT NULL DEFAULT '[]',
        override_justification TEXT NOT NULL DEFAULT '',
        compensating_control_id TEXT NOT NULL DEFAULT '',
        compensating_justification TEXT NOT NULL DEFAULT '',
        pptdf_people INTEGER NOT NULL DEFAULT 1,
        pptdf_process INTEGER NOT NULL DEFAULT 1,
        pptdf_technology INTEGER NOT NULL DEFAULT 1,
        pptdf_data INTEGER NOT NULL DEFAULT 1,
        pptdf_facility INTEGER NOT NULL DEFAULT 0,
        owner_name TEXT NOT NULL DEFAULT '',
        locked INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE(workspace_id, scf_id)
      );
      CREATE INDEX IF NOT EXISTS idx_ws_msr_ws ON workspace_msr_controls(workspace_id);

      CREATE TABLE IF NOT EXISTS workspace_dsr_evaluations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        scf_id TEXT NOT NULL,
        total_score REAL NOT NULL,
        domain_gap_score REAL NOT NULL,
        industry_bls_score REAL NOT NULL,
        risk_materiality_score REAL NOT NULL,
        relative_weight_score REAL NOT NULL,
        maturity_alignment_score REAL NOT NULL,
        rationale_json TEXT NOT NULL DEFAULT '{}',
        decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'accepted', 'rejected', 'compensating')),
        decided_by TEXT,
        decided_at TEXT,
        UNIQUE(workspace_id, scf_id)
      );

      CREATE TABLE IF NOT EXISTS workspace_risk_acceptances (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        scf_id TEXT NOT NULL,
        linked_risk_ids_json TEXT NOT NULL DEFAULT '[]',
        justification TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_ciso_signoff',
        requested_by TEXT,
        approved_by TEXT,
        approved_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_msr_snapshots (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL DEFAULT 1,
        mcr_count INTEGER NOT NULL DEFAULT 0,
        dsr_accepted_count INTEGER NOT NULL DEFAULT 0,
        dsr_rejected_count INTEGER NOT NULL DEFAULT 0,
        compensating_count INTEGER NOT NULL DEFAULT 0,
        total_msr_count INTEGER NOT NULL DEFAULT 0,
        snapshot_hash TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        locked_by TEXT,
        locked_at TEXT NOT NULL
      );

      -- SDPs & SCR-CMM Maturity
      CREATE TABLE IF NOT EXISTS workspace_sdps (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        sdp_key TEXT NOT NULL,
        scf_id TEXT NOT NULL DEFAULT '',
        label TEXT NOT NULL,
        value TEXT NOT NULL,
        recommended_default TEXT NOT NULL DEFAULT '',
        updated_by TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(workspace_id, sdp_key)
      );

      CREATE TABLE IF NOT EXISTS workspace_maturity_assessments (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        scf_id TEXT NOT NULL,
        people_level INTEGER NOT NULL DEFAULT 0 CHECK (people_level BETWEEN 0 AND 5),
        process_level INTEGER NOT NULL DEFAULT 0 CHECK (process_level BETWEEN 0 AND 5),
        technology_level INTEGER NOT NULL DEFAULT 0 CHECK (technology_level BETWEEN 0 AND 5),
        overall_level REAL NOT NULL DEFAULT 0,
        target_level INTEGER NOT NULL DEFAULT 3 CHECK (target_level BETWEEN 0 AND 5),
        gap_notes TEXT NOT NULL DEFAULT '',
        assessed_by TEXT,
        assessed_at TEXT NOT NULL,
        UNIQUE(workspace_id, scf_id)
      );

      -- Policy Studio
      CREATE TABLE IF NOT EXISTS policy_bundles (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '5.0.0',
        license_notice TEXT NOT NULL DEFAULT 'Clean-room open CISOTeam v5 template bundle',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS policy_templates (
        id TEXT PRIMARY KEY,
        bundle_id TEXT NOT NULL REFERENCES policy_bundles(id) ON DELETE CASCADE,
        template_code TEXT NOT NULL,
        title TEXT NOT NULL,
        doc_type TEXT NOT NULL DEFAULT 'policy',
        scf_domain TEXT NOT NULL DEFAULT '',
        mapped_scf_ids_json TEXT NOT NULL DEFAULT '[]',
        content_markdown TEXT NOT NULL,
        template_version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_policies (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        template_id TEXT REFERENCES policy_templates(id) ON DELETE SET NULL,
        bundle_code TEXT NOT NULL DEFAULT 'CUSTOM',
        policy_code TEXT NOT NULL,
        title TEXT NOT NULL,
        doc_type TEXT NOT NULL DEFAULT 'policy',
        mode TEXT NOT NULL DEFAULT 'adopted' CHECK (mode IN ('adopted', 'overridden', 'custom')),
        mapped_scf_ids_json TEXT NOT NULL DEFAULT '[]',
        content_markdown TEXT NOT NULL,
        rendered_markdown TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft',
        version INTEGER NOT NULL DEFAULT 1,
        approved_by TEXT,
        approved_at TEXT,
        updated_by TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ws_policies_ws ON workspace_policies(workspace_id);

      -- ERL & Assessment Objective (EIT) Workbench
      CREATE TABLE IF NOT EXISTS workspace_erls (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        erl_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'requested',
        owner_name TEXT NOT NULL DEFAULT '',
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        UNIQUE(workspace_id, erl_id)
      );

      CREATE TABLE IF NOT EXISTS workspace_ao_assessments (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        ao_id TEXT NOT NULL,
        scf_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'not_tested',
        operational_flag TEXT NOT NULL DEFAULT 'normal',
        inherited INTEGER NOT NULL DEFAULT 0,
        ccp_vendor_id TEXT,
        method_examine INTEGER NOT NULL DEFAULT 0,
        method_interview INTEGER NOT NULL DEFAULT 0,
        method_test INTEGER NOT NULL DEFAULT 0,
        findings_notes TEXT NOT NULL DEFAULT '',
        assessor_name TEXT NOT NULL DEFAULT '',
        assessed_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(workspace_id, ao_id)
      );
      CREATE INDEX IF NOT EXISTS idx_ws_ao_ws_scf ON workspace_ao_assessments(workspace_id, scf_id);

      CREATE TABLE IF NOT EXISTS ao_evidence_links (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        ao_id TEXT NOT NULL,
        evidence_version_id TEXT NOT NULL REFERENCES evidence_revisions(version_id) ON DELETE CASCADE,
        linked_by TEXT,
        linked_at TEXT NOT NULL,
        UNIQUE(workspace_id, ao_id, evidence_version_id)
      );

      -- SPECTRA Closed-Loop Binding & Cloud Integrations
      CREATE TABLE IF NOT EXISTS spectra_ao_bindings (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        spectra_module TEXT NOT NULL CHECK (spectra_module IN ('blue', 'red', 'purple')),
        spectra_entity_type TEXT NOT NULL,
        spectra_entity_id TEXT NOT NULL,
        scf_id TEXT NOT NULL,
        ao_id TEXT NOT NULL DEFAULT '',
        created_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS integrations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'configured',
        config_json TEXT NOT NULL DEFAULT '{}',
        last_sync_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS integration_events (
        id TEXT PRIMARY KEY,
        integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        event_type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'medium',
        normalized_scf_id TEXT NOT NULL DEFAULT '',
        normalized_ao_id TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'ingested',
        payload_json TEXT NOT NULL DEFAULT '{}',
        received_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 6,
    name: '006_tprm_and_scf_cap',
    sql: `
      -- TPRM & Supply Chain Risk Management (SCRM)
      CREATE TABLE IF NOT EXISTS vendors (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        vendor_workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        contact_email TEXT NOT NULL DEFAULT '',
        criticality_tier TEXT NOT NULL DEFAULT 'tier_2_important',
        is_common_control_provider INTEGER NOT NULL DEFAULT 0,
        data_classification TEXT NOT NULL DEFAULT 'confidential',
        scrm_tier TEXT NOT NULL DEFAULT 'tier_2_operational',
        status TEXT NOT NULL DEFAULT 'active',
        inherent_risk_score REAL NOT NULL DEFAULT 50,
        residual_risk_score REAL NOT NULL DEFAULT 50,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vendor_dependencies (
        id TEXT PRIMARY KEY,
        vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
        fourth_party_name TEXT NOT NULL,
        service_type TEXT NOT NULL DEFAULT '',
        criticality TEXT NOT NULL DEFAULT 'important',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vendor_assessments (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
        template_code TEXT NOT NULL DEFAULT 'core_fundamentals',
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'assigned',
        score_percent REAL NOT NULL DEFAULT 0,
        submitted_at TEXT,
        attested_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vendor_questionnaire_items (
        id TEXT PRIMARY KEY,
        assessment_id TEXT NOT NULL REFERENCES vendor_assessments(id) ON DELETE CASCADE,
        scf_id TEXT NOT NULL,
        question_text TEXT NOT NULL,
        response_status TEXT NOT NULL DEFAULT 'unanswered',
        response_text TEXT NOT NULL DEFAULT '',
        evidence_version_id TEXT REFERENCES evidence_revisions(version_id) ON DELETE SET NULL,
        reviewer_status TEXT NOT NULL DEFAULT 'pending',
        updated_at TEXT NOT NULL,
        UNIQUE(assessment_id, scf_id)
      );

      CREATE TABLE IF NOT EXISTS vendor_findings (
        id TEXT PRIMARY KEY,
        assessment_id TEXT NOT NULL REFERENCES vendor_assessments(id) ON DELETE CASCADE,
        vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
        scf_id TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'medium',
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        remediation_due_date TEXT,
        vendor_response TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- SCF-CAP 3PAO Conformity Assessment & Certification
      CREATE TABLE IF NOT EXISTS scf_cap_assessments (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        assessment_workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        certification_track TEXT NOT NULL DEFAULT 'SCF CORE Fundamentals',
        phase TEXT NOT NULL DEFAULT 'phase_1_1pd',
        target_frameworks_json TEXT NOT NULL DEFAULT '[]',
        lead_assessor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        qc_reviewer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scf_cap_1pd_attestations (
        id TEXT PRIMARY KEY,
        cap_assessment_id TEXT NOT NULL REFERENCES scf_cap_assessments(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        readiness_percent REAL NOT NULL,
        ao_total INTEGER NOT NULL,
        ao_met INTEGER NOT NULL,
        erl_total INTEGER NOT NULL,
        erl_complete INTEGER NOT NULL,
        open_deficiencies INTEGER NOT NULL DEFAULT 0,
        snapshot_hash TEXT NOT NULL,
        signature_hash TEXT NOT NULL,
        attested_by TEXT NOT NULL,
        attested_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scf_cap_ao_workpapers (
        id TEXT PRIMARY KEY,
        cap_assessment_id TEXT NOT NULL REFERENCES scf_cap_assessments(id) ON DELETE CASCADE,
        ao_id TEXT NOT NULL,
        scf_id TEXT NOT NULL,
        examine_notes TEXT NOT NULL DEFAULT '',
        interview_notes TEXT NOT NULL DEFAULT '',
        test_notes TEXT NOT NULL DEFAULT '',
        determination TEXT NOT NULL DEFAULT 'not_tested',
        assessor_user_id TEXT NOT NULL REFERENCES users(id),
        updated_at TEXT NOT NULL,
        UNIQUE(cap_assessment_id, ao_id)
      );

      CREATE TABLE IF NOT EXISTS scf_cap_clarifications (
        id TEXT PRIMARY KEY,
        cap_assessment_id TEXT NOT NULL REFERENCES scf_cap_assessments(id) ON DELETE CASCADE,
        ao_id TEXT NOT NULL DEFAULT '',
        question TEXT NOT NULL,
        response TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        raised_by TEXT NOT NULL,
        resolved_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scf_cap_backbriefs (
        id TEXT PRIMARY KEY,
        cap_assessment_id TEXT NOT NULL REFERENCES scf_cap_assessments(id) ON DELETE CASCADE,
        cadence TEXT NOT NULL DEFAULT 'daily',
        summary TEXT NOT NULL,
        findings_count INTEGER NOT NULL DEFAULT 0,
        logged_by TEXT NOT NULL,
        logged_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scf_cap_qc_reviews (
        id TEXT PRIMARY KEY,
        cap_assessment_id TEXT NOT NULL REFERENCES scf_cap_assessments(id) ON DELETE CASCADE,
        qc_reviewer_user_id TEXT NOT NULL REFERENCES users(id),
        decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'revisions_required')),
        notes TEXT NOT NULL DEFAULT '',
        reviewed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scf_cap_certificates (
        id TEXT PRIMARY KEY,
        cap_assessment_id TEXT NOT NULL REFERENCES scf_cap_assessments(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        certificate_number TEXT NOT NULL UNIQUE,
        certification_track TEXT NOT NULL,
        issued_to TEXT NOT NULL,
        issued_by_3pao TEXT NOT NULL DEFAULT 'Cyber3PAO Accredited Assessor',
        issued_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        verification_hash TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scf_cap_surveillance (
        id TEXT PRIMARY KEY,
        certificate_id TEXT NOT NULL REFERENCES scf_cap_certificates(id) ON DELETE CASCADE,
        year_number INTEGER NOT NULL CHECK (year_number BETWEEN 1 AND 3),
        due_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'scheduled',
        deficiency_detected_at TEXT,
        remediation_deadline TEXT,
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 7,
    name: '007_labs_and_ai_tiers',
    sql: `
      CREATE TABLE IF NOT EXISTS labs_runs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        lab_type TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        input_json TEXT NOT NULL DEFAULT '{}',
        output_json TEXT NOT NULL DEFAULT '{}',
        promoted_to_workspace INTEGER NOT NULL DEFAULT 0,
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_labs_runs_ws_type ON labs_runs(workspace_id, lab_type);

      CREATE TABLE IF NOT EXISTS oscal_documents (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        doc_type TEXT NOT NULL,
        oscal_version TEXT NOT NULL DEFAULT '1.1.2',
        title TEXT NOT NULL,
        content_json TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        created_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_tier_settings (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
        preferred_tier TEXT NOT NULL DEFAULT 'tier_3_inprocess_scf',
        google_project_id TEXT,
        google_location TEXT DEFAULT 'us-central1',
        chrome_builtin_enabled INTEGER NOT NULL DEFAULT 1,
        omlx_enabled INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_google_oauth_tokens (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        project_id TEXT,
        scopes TEXT NOT NULL DEFAULT '',
        expires_at TEXT,
        connected_at TEXT NOT NULL
      );
    `,
  },
];

export function runMigrations(db: Db): { applied: number[] } {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const appliedSet = new Set(appliedRows.map((r) => r.version));
  const newlyApplied: number[] = [];

  for (const m of MIGRATIONS) {
    if (appliedSet.has(m.version)) continue;
    const tx = db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        m.version,
        m.name,
        new Date().toISOString()
      );
    });
    tx();
    newlyApplied.push(m.version);
  }

  return { applied: newlyApplied };
}
