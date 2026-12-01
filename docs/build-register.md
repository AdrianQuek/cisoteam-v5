# CISOTeam v4.0 — Build Progress Register

**Project Root:** `/home/antigravity/cisoteam`  
**Updated:** 2026-11-27  
**Baseline:** Greenfield workspace (master spec attached at `/home/antigravity/CISOTeam_v4.0_Antigravity_Neon_Master_Build.md`; Drive folder `CISOTeam/` empty).

## Environment & Model Binding Observation

| Item | Observed Value | Notes |
|---|---|---|
| Host OS / Arch | Linux 6.18.57 x86_64 (remote devbox) | Primary deployment target is Apple Silicon macOS (ARM64). All macOS scripts (`setup`, `dev`, `start`, `stop`, `healthcheck`, `backup`, `restore`) are delivered; native Apple Silicon Mac verification remains **PENDING (target Mac)**. |
| Node.js / pnpm | Node v22.23.5 / pnpm 12.21.0 | Workspace builds, typechecks, and runs cleanly. |
| Host Model Binding | Unobservable from inside agent runtime | Per Build Contract: host model selection and allowance-based model switching (e.g., Gemini <-> Opus 5.5) are controlled by the operator in the Antigravity UI. This register enables seamless continuation across model switches or fresh sessions. |
| Local oMLX Endpoint | Not running in remote Linux devbox | Adapter implements `GET /v1/models` discovery, `POST /v1/chat/completions`, cancellation, telemetry, `AI_CLOUD_FALLBACK=false`, and degraded retrieval. Loopback mock contract tests **PASSED**; live Qwen 3.8 Flash Next acceptance remains **PENDING (macOS + oMLX)**. |

## Gate Status & Verification Matrix

| Gate | Scope | Status | Automated Verification | Pending External / Hardware Checks |
|---|---|---|---|---|
| **Gate A · Foundation** | Monorepo (`@cisoteam/shared`, `@cisoteam/api`, `@cisoteam/web`), Argon2id auth, sessions, RBAC, TOTP MFA + recovery codes, SQLite WAL + FK migrations, online backup & verified restore, hash-chained audit, oMLX adapter, macOS scripts | **VERIFIED (Local)** | `pnpm typecheck`, `pnpm build`, `pnpm test` (Gate A test), `pnpm db:reset` | Native macOS ARM64 execution & live oMLX probe |
| **Gate B · Core Assurance** | GRC dashboard/controls/risks/assets/incidents/agents, SCF numeric updater + staging/preview/apply/rollback, Control Atlas 3D/2D/Table, SPECTRABlue evaluator + alert promotion, SPECTRARed default-deny policy gate + isolated SIL runner, SPECTRAPurple correlation/remediation/retest/reports | **VERIFIED (Local)** | `pnpm test` (Journeys 1, 2, 3) | Live oMLX Qwen 3.8 Flash Next streaming; optional PX4 SITL external simulator |
| **Gate C · Evidence & ISO** | Bitemporal evidence revisions, recorded corrections, half-open eligibility queries, deterministic verification gate + human review, March 12/15/20/21 test, revoked-access regression, ISO/IEC 27001:2022 & 42001:2023 programmes, controlled docs, dual SoA & auditor pack | **VERIFIED (Local)** | `pnpm test` (Journeys 4 & 5) | Real client licensed ISO/SCF workbooks (never bundled) |
| **Gate D · Learning** | RSI-0..8 source observatory, practitioner feedback/adjudication, institutional memory, nightly consolidation (Asia/Singapore, crash recovery, coalescing), Dream Engine paired evaluation + zero-tolerance regression block, release & rollback, RSI-9 disabled track | **VERIFIED (Local)** | `pnpm test` (Journey 6) | Live practitioner study participants (RSI-8 field sessions) |
| **Gate E · Verification & Handoff** | All Section 15 routes + `/purpleteam/*` redirects, dark-navy WCAG AA UI + high-contrast + reduced-motion + `Cmd/Ctrl+K`, 6-journey demo runner, README & guides | **VERIFIED (Local)** | `pnpm build`, `pnpm test`, `scripts/demo-journeys.mjs` | 1,600-control / 5,000-edge browser FPS benchmark on Apple Silicon Mac; Windows PowerShell live test |

## Key Commands

- **Install & Seed:** `./scripts/setup-macos.sh` (or `pnpm install && pnpm build && pnpm db:reset`)
- **Run Dev:** `./scripts/dev-macos.sh` (or `pnpm dev`)
- **Run Tests:** `pnpm test`
- **Run 6-Journey Demo:** `pnpm demo` (with API running on `http://127.0.0.1:4100`)
- **Backup & Restore:** `./scripts/backup-macos.sh` and `./scripts/restore-macos.sh <backup-dir>`

## Resumption Next Actions (for next session or on Apple Silicon Mac)

1. On Apple Silicon Mac with oMLX serving Qwen 3.8 Flash Next on `http://127.0.0.1:8000/v1`, run `./scripts/setup-macos.sh`, `./scripts/start-macos.sh`, and `./scripts/healthcheck-macos.sh`, then execute Journey 1 with external network blocked.
2. Run the 1,600-control / 5,000-edge Control Atlas browser performance trace (cold/warm load, p95 click-to-inspector, 10s orbit FPS, 375px & 1440px screenshots).
3. Optionally integrate external PX4 SITL alongside the built-in isolated UAV SIL runner if full flight-stack simulation is desired for Stage 8.
