#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"
[ -f .env ] && set -a && source .env && set +a
echo "[CISOTeam] Starting API (http://127.0.0.1:${PORT:-4100}) and Web (http://127.0.0.1:${WEB_PORT:-5179})..."
pnpm dev
