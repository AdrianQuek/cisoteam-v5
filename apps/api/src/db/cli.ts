import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { openDatabase } from './connection.js';
import { runMigrations } from './migrations.js';
import { seedDatabase } from './seed.js';
import { AuditService } from '../services/audit.service.js';
import { EvidenceService } from '../services/evidence.service.js';
import { Scf20263ImporterService } from '../services/scf-2026-3-importer.js';
import { ScrmsService } from '../services/scrms.service.js';
import { PolicyStudioService } from '../services/policy-studio.service.js';
import { ErlAoService } from '../services/erl-ao.service.js';
import { SpectraBindingService } from '../services/spectra-binding.service.js';
import { IntegrationsService } from '../services/integrations.service.js';
import { TprmService } from '../services/tprm.service.js';
import type { AuthUser } from '../services/auth.service.js';

async function main() {
  const cmd = process.argv[2] || 'migrate';
  const config = loadConfig();

  if (cmd === 'reset') {
    if (fs.existsSync(config.databasePath)) fs.rmSync(config.databasePath, { force: true });
    if (fs.existsSync(`${config.databasePath}-wal`)) fs.rmSync(`${config.databasePath}-wal`, { force: true });
    if (fs.existsSync(`${config.databasePath}-shm`)) fs.rmSync(`${config.databasePath}-shm`, { force: true });
    if (fs.existsSync(config.evidenceDir)) fs.rmSync(config.evidenceDir, { recursive: true, force: true });
    console.log('[db] Cleared disposable local database and evidence blobs.');
  }

  const db = openDatabase(config.databasePath);
  try {
    const mig = runMigrations(db);
    console.log(`[db] Migrations applied: ${mig.applied.length > 0 ? mig.applied.join(', ') : 'none (up to date)'}`);
    if (cmd === 'seed' || cmd === 'reset') {
      const res = await seedDatabase(db, config);
      console.log(`[db] Seeded=${res.seeded}`, res.summary);

      const workbookPath = path.resolve(
        import.meta.dirname,
        '../../../../data/catalogs/secure-controls-framework-scf-2026-3.xlsx',
      );
      if (fs.existsSync(workbookPath)) {
        const cisoRow = db
          .prepare("SELECT id, email, display_name, role, account_type FROM users WHERE email = 'ciso@spectra.local'")
          .get() as { id: string; email: string; display_name: string; role: string; account_type: string } | undefined;

        const audit = new AuditService(db);
        const importer = new Scf20263ImporterService(db, audit);
        const existingControls = Number(
          (db.prepare('SELECT COUNT(*) AS c FROM scf_controls_v5').get() as { c: number })?.c ?? 0,
        );
        if (existingControls < 1591) {
          console.log('[db] Ingesting authoritative SCF 2026.3 workbook (12 sheets / 431 columns)...');
          const counts = await importer.importFromFile(workbookPath, { actorUserId: cisoRow?.id });
          console.log('[db] SCF 2026.3 ingested:', counts.counts);
        }

        // Seed rich live workspace showcase state for ws_spectra_osa so online preview is immediately populated
        if (cisoRow) {
          const cisoUser: AuthUser = {
            id: cisoRow.id,
            email: cisoRow.email,
            displayName: cisoRow.display_name,
            role: 'administrator',
            accountType: 'administrator',
            totpEnabled: false,
            isActive: true,
            accessPolicyRev: 1,
            permissions: [],
          };
          const msrExisting = Number(
            (db.prepare("SELECT COUNT(*) AS c FROM workspace_msr_controls WHERE workspace_id = 'ws_spectra_osa'").get() as { c: number })?.c ?? 0,
          );
          if (msrExisting === 0) {
            const scrms = new ScrmsService(db, audit);
            scrms.upsertProfile(
              'ws_spectra_osa',
              {
                industry: 'Technology & Autonomous AI',
                geographies: ['USA', 'EU', 'Singapore'],
                blsSizeTier: 'large',
                pretaxIncome: 50_000_000,
                totalAssets: 400_000_000,
                totalEquity: 200_000_000,
                totalRevenue: 250_000_000,
                riskAppetite: 'moderate',
                targetMaturity: 3,
                selectedFdis: [
                  'general-aicpa-tsc-2017-2022',
                  'general-iso-27001-v2022',
                  'general-nist-csf-2-0',
                  'usa-federal-dow-cmmc-2-level-2',
                  'emea-eu-ai-act',
                ],
                selectedCoreBundles: ['core_fundamentals', 'core_ai_enabled_ops'],
              },
              cisoUser,
            );
            scrms.calculateMcr('ws_spectra_osa', cisoUser);
            scrms.calculateDsr('ws_spectra_osa', cisoUser);
            scrms.upsertSdp('ws_spectra_osa', 'password_length', { scfId: 'IAC-06', label: 'Minimum Password Length', value: '16 characters' }, cisoUser);
            scrms.upsertSdp('ws_spectra_osa', 'session_timeout_minutes', { scfId: 'IAC-11', label: 'Idle Session Timeout', value: '15 minutes' }, cisoUser);
            scrms.upsertMaturity('ws_spectra_osa', 'GOV-01', { peopleLevel: 4, processLevel: 4, technologyLevel: 3, targetLevel: 4, gapNotes: 'Board-approved charter active.' }, cisoUser);
            scrms.upsertMaturity('ws_spectra_osa', 'IAC-01', { peopleLevel: 4, processLevel: 4, technologyLevel: 4, targetLevel: 4, gapNotes: 'FIDO2 hardware MFA enforced.' }, cisoUser);
            scrms.upsertMaturity('ws_spectra_osa', 'AAT-01', { peopleLevel: 3, processLevel: 3, technologyLevel: 2, targetLevel: 4, gapNotes: 'Guardrail telemetry integration in progress.' }, cisoUser);

            const policies = new PolicyStudioService(db, audit, scrms);
            policies.bulkAdoptBundle('ws_spectra_osa', 'DSP', cisoUser);

            const evidence = new EvidenceService(db, config.evidenceDir, audit);
            const erlAo = new ErlAoService(db, audit, evidence);
            erlAo.generateScopedErls('ws_spectra_osa', cisoUser);
            erlAo.generateScopedAos('ws_spectra_osa', cisoUser);

            const spectraBinding = new SpectraBindingService(db, audit, evidence);
            const integrations = new IntegrationsService(db, audit, spectraBinding);
            const awsConn = integrations.createIntegration(
              'ws_spectra_osa',
              { provider: 'aws_security_hub', name: 'AWS Prod US-East Security Hub', status: 'active' },
              cisoUser,
            ) as { id: string };
            integrations.simulateFeed('ws_spectra_osa', awsConn.id, 3, cisoUser);

            const tprm = new TprmService(db, audit, evidence);
            const vendor = tprm.createVendor(
              'ws_spectra_osa',
              {
                name: 'Acme Cloud Services',
                contactEmail: 'vendor@acme-cloud.local',
                vendorWorkspaceId: 'ws_vendor_acme',
                criticalityTier: 'tier_1_critical',
                isCommonControlProvider: true,
                dataClassification: 'Confidential / Telemetry',
                scrmTier: 'tier_1_strategic',
              },
              cisoUser,
            ) as { id: string };
            tprm.addDependency(
              'ws_spectra_osa',
              vendor.id,
              { fourthPartyName: 'Global Hyperscaler East', serviceType: 'Tier-0 Cloud Compute', criticality: 'critical' },
              cisoUser,
            );
            tprm.createAssessment('ws_spectra_osa', { vendorId: vendor.id, templateCode: 'core_fundamentals' }, cisoUser);
            console.log('[db] Seeded rich v5.0 live showcase state for ws_spectra_osa.');
          }
        }
      } else {
        console.log(`[db] Note: SCF 2026.3 workbook not cached at ${workbookPath}. Run "node scripts/fetch-scf-2026-3.mjs" first.`);
      }
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
