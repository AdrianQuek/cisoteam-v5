# CISOTeam v5.0 — Build & Gate Verification Register

**Repository:** `AdrianQuek/cisoteam-v5` (`/home/antigravity/AdrianQuek/cisoteam-v5`)  
**Baseline Seed:** Strictly read-only `/home/antigravity/AdrianQuek/cisoteam-v4` (zero modifications)  
**Updated:** 2026-12-01  
**Authoritative Catalog:** `secure-controls-framework-scf-2026-3.xlsx` (SHA-256 `5a89bf2d3c106a9a87d4b6e3d62dd3e147d0e960d4c07473045a10aa8a7df697`)

## Runtime & Toolchain

| Item | Value | Notes |
|---|---|---|
| Host OS / Runtime | Ubuntu 24.04 Linux x86_64 · Node v22.23.5 · pnpm 12 | SQLite via Node 22 built-in `node:sqlite` (WAL, Foreign Keys, FTS5 + BM25) |
| API Server | Express 4 REST + SSE (`127.0.0.1:4100`) | Daemonized in Antigravity VM |
| Web Frontend | React 19 + Vite 6 + TailwindCSS v4 (`0.0.0.0:5179`) | `allowedHosts: true`, `/api/*` proxied to `127.0.0.1:4100` |
| AI Architecture | 3-Tier Keyless (`NO GEMINI_API_KEY`) | Tier 1 Google OAuth/ADC, Tier 2 Chrome `window.LanguageModel`, Tier 3 Always-On FTS5+BM25+TF-IDF+STRM Synthesis Engine |

## Authoritative SCF 2026.3 Ingestion Counts

- **Master Controls (`SCF 2026.3`, 431 cols `A..PO`):** `1,591`
- **SCF Domains (`SCF Domains & Principles`):** `34`
- **Focal Documents (`Focal Documents (FD)`):** `270` (`157` STRM Errata)
- **Evidence Request List (`Evidence Request List 2026.3`):** `422`
- **Assessment Objectives (`Assessment Objectives 2026.3`):** `6,446` (`58` CMMC Level 1 AOs)
- **Risk Catalog / Threat Catalog:** `65` Risks / `45` Threats
- **Data Privacy Mgmt Principles:** `263` rows
- **Legacy Control Lineage (`READ THIS` / `Change Overview`):** `1,591` lineage entries + `23` merged controls
- **SCF CORE Fundamentals (Col `AQ`):** `104` authoritative SCF 2026.3 controls (stored verbatim per CC BY-ND 4.0; expanded from 68 in prior editions)

## Gate Verification Matrix (Gates A–J)

| Gate | Scope | Status | Automated Verification |
|---|---|---|---|
| **Gates A–E** | Preserved CISOTeam v4 core: Auth/Argon2id/TOTP/RBAC, Bitemporal Evidence, SPECTRABlue/Red/Purple, Dual ISO 27001/42001, Continuous Learning RSI-0..9, hash-chained audit logs | **PASSED** | `tests/cisoteam.integration.test.ts` (7/7) |
| **Gate F** | `cisoteam-v5` repo bootstrap (`cisoteam-v4` untouched), SHA-256 verified SCF 2026.3 download, lossless 12-sheet/431-col ingestion, Legacy SCF # lineage preview/apply/rollback, multi-workspace tenancy | **PASSED** | `tests/gate-f.scf-ingestion.test.ts` (14/14) |
| **Gate G** | 4-Step SCRMS (`MCR + DSR = MSR`), 5-factor DSR ranking, Risk Acceptances, Compensating Controls, PPTDF, MSR lock, SCR-CMM L0–L5 & SDPs, Policy Studio (5 clean-room bundles, SDP interpolation, `.docx`/`.md`/`.html` export & import) | **PASSED** | `tests/gate-g.scrms-policy.test.ts` (6/6) |
| **Gate H** | Auto-scoped ERL & AO EIT workbench, bitemporal SHA-256 evidence, Reciprocal AO multi-framework rollup, SPECTRA closed-loop AO degradation (`at_risk` without overwriting human attestation), 6 Cloud Integrations + simulator, TPRM & isolated `/vendor-portal` | **PASSED** | `tests/gate-h.erl-spectra-tprm.test.ts` (5/5) |
| **Gate I** | SCF-CAP Phase 1 `1PD`, Phase 2 `3PAAC` EIT/Clarifications/Back-Briefs, enforced SoD `3pao_qc_reviewer` gate, 3-Year `SCF Certified™` certificate & 180-day clock; 100% keyless AI (zero `GEMINI_API_KEY`); all 6 `/labs/*` apps incl. exact `-203..+110` SPRS & NIST OSCAL 1.1.2 7-model hub | **PASSED** | `tests/gate-i.scfcap-ai-labs.test.ts` (5/5) |
| **Opaque-Box E2E** | 45 end-to-end tests across Tiers 1–4 (all 18 feature inventory items, negative/security boundaries, cross-feature combinations, multi-persona enterprise workloads) | **PASSED** | `vitest.e2e.config.ts` (45/45) |
| **Gate J** | Full `pnpm typecheck && pnpm build && pnpm test`, 10 seeded demo accounts across all 4 portals, clean push to `AdrianQuek/cisoteam-v5`, daemonized `:4100` + `:5179` with HTTP 200 verification, `CISOTeam v5 SCF Connect Online.url.json` preview artifact | **PASSED** | Live HTTP 200 health + route probe & GitHub push verified |
