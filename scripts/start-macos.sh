#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"
[ -f .env ] && set -a && source .env && set +a
mkdir -p data/run

if [ ! -f apps/api/dist/index.js ]; then
  pnpm build
fi

nohup node apps/api/dist/index.js > data/run/api.log 2>&1 &
echo $! > data/run/api.pid

nohup pnpm --filter @cisoteam/web preview --host 127.0.0.1 --port "${WEB_PORT:-5179}" > data/run/web.log 2>&1 &
echo $! > data/run/web.pid

echo "[CISOTeam] Started in background. Run ./scripts/healthcheck-macos.sh to verify."
