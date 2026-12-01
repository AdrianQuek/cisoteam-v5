#!/usr/bin/env bash
set -euo pipefail
PORT="${PORT:-4100}"
OMLX_URL="${OMLX_BASE_URL:-http://127.0.0.1:8000/v1}"

echo "[Health] Checking CISOTeam API at http://127.0.0.1:${PORT}/api/health ..."
curl -fsS "http://127.0.0.1:${PORT}/api/health" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(JSON.stringify(d, null, 2));"

echo "[Health] Checking local oMLX endpoint at ${OMLX_URL}/models ..."
if curl -fsS --max-time 3 "${OMLX_URL}/models" >/dev/null 2>&1; then
  echo "[Health] oMLX loopback endpoint is reachable."
else
  echo "[Health] oMLX loopback endpoint is not running (CISOTeam operates in degraded local retrieval mode)."
fi
