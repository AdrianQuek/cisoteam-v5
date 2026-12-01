# CISOTeam v4.0

Integrated cybersecurity operations and assurance system uniting **CISOTeam GRC**, **SPECTRABlue**, **SPECTRARed**, **SPECTRAPurple**, **ISO/IEC 27001:2022 & ISO/IEC 42001:2023** readiness, **Bitemporal Evidence Provenance**, **Continuous Learning (RSI-0..9)**, and a local **oMLX / Qwen 3.8 Flash Next** AI Assistant.

## Quick Start (Apple Silicon macOS & Linux)

```bash
# 1. Install dependencies, build, migrate & seed clean-install synthetic data
./scripts/setup-macos.sh

# 2. Launch API (http://127.0.0.1:4100) and Web UI (http://127.0.0.1:5179)
./scripts/dev-macos.sh

# 3. Run the automated integration test suite (Gates A–E & all 6 acceptance journeys)
pnpm test

# 4. Run the 6-journey local demonstration against a running API
pnpm demo
```

## Synthetic Demo Accounts

All local demo accounts use password `CISOTeam2026!`:
- `ciso@spectra.local` (Administrator / CISO)
- `blue@spectra.local` (SPECTRABlue Analyst)
- `red@spectra.local` (SPECTRARed Operator)
- `purple@spectra.local` (SPECTRAPurple Lead)
- `auditor@spectra.local` (External Auditor — Read-Only)
- `restricted@spectra.local` (Restricted Viewer — Denied Evidence/Exports)

## Local AI Inference (oMLX + Qwen 3.8 Flash Next)

CISOTeam connects exclusively to a local OpenAI-compatible loopback endpoint (`http://127.0.0.1:8000/v1` by default) with `AI_CLOUD_FALLBACK=false` enforced in code.
- Start oMLX locally serving Qwen 3.8 Flash Next on port `8000`.
- Click **Runs on this Mac** in the topbar or **Run Synthetic Connectivity Probe** in `/assistant` to discover the served model ID via `GET /v1/models`.
- When oMLX is stopped, CISOTeam degrades gracefully to permission-filtered SQLite retrieval while all GRC, Blue, Red, Purple, Atlas, ISO, and Learning workflows remain fully operational.

## Operational Scripts

- `./scripts/setup-macos.sh` — Install dependencies, build, migrate, seed.
- `./scripts/dev-macos.sh` — Start API & Web dev servers bound to `127.0.0.1`.
- `./scripts/start-macos.sh` / `./scripts/stop-macos.sh` — Background production start/stop.
- `./scripts/healthcheck-macos.sh` — Probe API and local oMLX status.
- `./scripts/backup-macos.sh` / `./scripts/restore-macos.sh` — Consistent SQLite online backup and SHA-256 + `foreign_key_check` verified restore.
- `scripts/setup-windows.ps1` — Secondary Windows compatibility entry point (untested on live Windows host).

## Documentation

- [Build Progress Register](docs/build-register.md)
- [Architecture & Module Responsibility Matrix](docs/architecture.md)
