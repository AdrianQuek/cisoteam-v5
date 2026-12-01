# CISOTeam v5.0 — SCF Connect + SPECTRA Unified Online Platform

Production-grade cybersecurity governance, conformity assessment, and purple-team assurance platform unifying the authoritative **Secure Controls Framework (SCF) 2026.3** workbook (1,591 controls, 34 domains, 270 Focal Documents, 422 ERLs, 6,446 Assessment Objectives, 65 Risks, 45 Threats, 263 Privacy Principles) with **SCRMS (`MCR + DSR = MSR`)**, **Policy Studio**, **TPRM/SCRM**, **SCF-CAP 3PAO Certification**, **6 SCF Connect Labs**, **NIST OSCAL 1.1.2 Hub**, **SPECTRABlue / SPECTRARed / SPECTRAPurple**, **Bitemporal Evidence Provenance**, **Dual ISO/IEC 27001:2022 & 42001:2023**, and **3-Tier Keyless AI (`NO GEMINI_API_KEY`)**.

## Key Architecture Highlights

- **Zero API Keys (`NO GEMINI_API_KEY`):**
  - **Tier 1:** Sanctioned keyless Google Account OAuth 2.0 PKCE / Application Default Credentials (`@google/genai` Vertex AI identity).
  - **Tier 2:** Browser-native Chrome `window.LanguageModel` paired with server-side RBAC retrieval & citation verification (`/api/ai/retrieve`).
  - **Tier 3 (Always-On Default):** Zero-auth in-process SQLite FTS5 + BM25 + TF-IDF/n-gram cosine similarity + SCF STRM graph traversal & synthesis engine (plus optional loopback `oMLX` connector).
- **CC BY-ND 4.0 Integrity:** Verbatim SCF 2026.3 catalog text is stored in immutable `scf_*` reference tables with full attribution to the Secure Controls Framework Council, LLC. Organizational tailoring, SDPs, policies, and assessments reside in separate `workspace_*` / `program_*` overlay tables.
- **Authoritative SCF 2026.3 Workbook:** Automatically downloaded & SHA-256 verified (`5a89bf2d3c106a9a87d4b6e3d62dd3e147d0e960d4c07473045a10aa8a7df697`) into gitignored `data/catalogs/secure-controls-framework-scf-2026-3.xlsx` via `scripts/fetch-scf-2026-3.mjs`. Note: `SCF CORE Fundamentals` (Column `AQ`) contains all **104** authoritative controls in SCF 2026.3 (expanded from 68 in prior editions).

## Quick Start

```bash
# 1. Install dependencies & fetch authoritative SCF 2026.3 workbook
pnpm install
node scripts/fetch-scf-2026-3.mjs

# 2. Typecheck, build, migrate & seed full SCF 2026.3 + multi-workspace demo data
pnpm typecheck && pnpm build
pnpm --filter @cisoteam/api db:reset

# 3. Launch API (127.0.0.1:4100) and Web UI (0.0.0.0:5179 proxying /api/* -> :4100)
pnpm dev

# 4. Run full automated verification suites (Gates A–I + 45 Opaque-Box E2E Tests)
pnpm test
pnpm --filter @cisoteam/api exec vitest run --config vitest.e2e.config.ts
```

## Role-Scoped Portals & Seeded Demo Accounts

All local demo accounts use password `CISOTeam2026!`:

| Email | Role | Default Portal / Scope |
|---|---|---|
| `ciso@spectra.local` | Administrator / CISO | `/dashboard` (Full OSA + all workspaces) |
| `practitioner@spectra.local` | vCISO / SCF Practitioner | `/practitioner` (Multi-client switcher & benchmarking) |
| `vendor@acme-cloud.local` | External Vendor User | `/vendor-portal` (Strictly isolated to vendor workspace) |
| `assessor@cyber3pao.local` | 3PAO Assessor | `/assessor-portal` (Phase 2 EIT, clarifications, back-briefs) |
| `qc@cyber3pao.local` | 3PAO QC Reviewer | `/assessor-portal` (Enforced Separation-of-Duties QC Gate) |
| `blue@spectra.local` | SPECTRABlue Analyst | `/blue` (Detections, telemetry, alert promotion) |
| `red@spectra.local` | SPECTRARed Operator | `/redteam` (Policy-gated adversarial SIL runner) |
| `purple@spectra.local` | SPECTRAPurple Lead | `/purple` (Closed-loop AO correlation, remediation, retest) |
| `auditor@spectra.local` | External Auditor | `/dashboard` (Read-only across OSA + Auditor Binders) |
| `restricted@spectra.local` | Restricted Viewer | `/dashboard` (Denied evidence & exports) |

## Feature Modules

- **SCRMS Scoping Engine (`/scrms`):** 4-step `MCR + DSR = MSR` workflow across 270 Focal Documents & 10 SCF CORE bundles, 5-factor DSR scoring `[0..100]`, Risk Acceptances, Compensating Controls, PPTDF tailoring, and SHA-256 locked MSR snapshots.
- **Gap, SCR-CMM Maturity & SDPs (`/assessments`):** People/Process/Technology L0–L5 scoring against verbatim `AC1..AH1` criteria + centralized `{{sdp.*}}` parameter governance.
- **Policy, Standard & Procedure Studio (`/policies`):** 5 clean-room SCF-mapped bundles (DSP, DSP+CSOP, NIST 800-171/CMMC, NIST CSF 2.0, Dual ISO 27001/42001), bulk adopt, adopt/override, SDP interpolation, diff/merge, `.docx`/`.md`/`.html` export & `.md`/`.docx` import.
- **ERL & EIT Audit Workbench (`/erl`, `/audits`):** Auto-scoped 422 ERLs & 6,446 AOs, bitemporal SHA-256 evidence revisions, Reciprocal AO multi-framework rollup, and live SPECTRA closed-loop AO degradation without overwriting human attestations.
- **TPRM & SCRM (`/tprm`, `/vendor-portal`):** Vendor & 4th-party registry, CCP control inheritance, 104-control `SCF CORE Fundamentals` assessments, SCRM Tiers 1–3, and cross-framework compliance rollup.
- **SCF-CAP 3PAO Certification (`/scf-cap`, `/assessor-portal`):** Phase 1 `1PD` signing, Phase 2 `3PAAC` EIT/Clarifications/Back-Briefs, enforced SoD QC Gate, 3-Year `SCF Certified™` credentials, and 180-day surveillance remediation clock.
- **SCF Connect Labs Suite (`/labs/*`):** SCF Policy Mapper, CMMC Policy Mapper, CMMC Triage Buddy, CMMC Level 1 Tool (58 AOs), AuditGremlin (exact `-203..+110` DoD SPRS calculator + SSP + 180-day POA&M), and NIST OSCAL 1.1.2 Bidirectional Hub (7 document types).
- **1,591-Node Control Atlas (`/graph`) & Executive Reports (`/reports`):** Interactive atlas across 1,591 controls, 34 domains, 270 frameworks, 65 risks, and 45 threats + 6-format Auditor Evidence Binder (`ZIP`, `XLSX`, `CSV`, `JSON`, `MD`, `HTML`).

## Documentation

- [Build & Gate Verification Register](docs/build-register.md)
- [Architecture & Module Responsibility Matrix](docs/architecture.md)
