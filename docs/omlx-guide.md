# CISOTeam v4.0 — Local oMLX & Qwen 3.8 Flash Next Integration Guide

## Overview

CISOTeam v4.0 routes all CISOBot, Specialist Agent, and Nightly Learning inference through one shared server-side AI gateway (`apps/api/src/services/ai-gateway.service.ts`) connected to a local OpenAI-compatible oMLX server on loopback (`http://127.0.0.1:8000/v1`).

- **Cloud fallback:** Hard-disabled (`AI_CLOUD_FALLBACK=false`).
- **Model discovery:** Queries `GET /v1/models` and never hard-codes the display name (`Qwen 3.8 Flash Next`) as the API model ID.
- **Explicit binding:** If multiple models are served by oMLX, set `OMLX_MODEL_BINDING=<exact-model-id>` in `.env`.
- **Degraded mode:** If oMLX is stopped or unreachable, CISOTeam marks inference `unavailable` and falls back to permission-filtered SQLite retrieval while keeping all GRC, Blue, Red, Purple, Control Atlas, ISO, and Learning workflows operational.

## Authority Boundary

The local model is strictly an advisor. It has **read-scoped retrieval** filtered by the caller's current RBAC permissions and access classes. It has zero access to SQL execution, shell commands, test approvals, or the SPECTRARed executor.

## Verification Steps on Apple Silicon Mac

1. Start oMLX locally serving Qwen 3.8 Flash Next on `127.0.0.1:8000`.
2. Start CISOTeam (`./scripts/start-macos.sh`) with Antigravity closed.
3. Run `./scripts/healthcheck-macos.sh` to verify API and loopback oMLX reachability.
4. Open `/assistant` and click **Run Synthetic Connectivity Probe** to confirm `local_model_verified` and the resolved model ID.
5. Enable **Offline Demonstration Mode** (or block external network traffic while keeping loopback open) and click **Citation-Backed Sample Question**.
6. Stop oMLX and confirm `/graph`, `/controls`, and `/purple` remain functional; restart oMLX and re-probe to verify recovery.

## Compatibility with Ollama / LM Studio

Any local OpenAI-compatible loopback endpoint can be configured via `OMLX_BASE_URL` (e.g., `http://127.0.0.1:11434/v1` for Ollama or `http://127.0.0.1:1234/v1` for LM Studio) with `OMLX_MODEL_BINDING` set to the served model identifier.
