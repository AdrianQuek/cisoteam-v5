#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"
for svc in api web; do
  if [ -f "data/run/${svc}.pid" ]; then
    PID="$(cat "data/run/${svc}.pid")"
    if kill -0 "$PID" 2>/dev/null; then
      kill "$PID" && echo "[CISOTeam] Stopped $svc (PID $PID)"
    fi
    rm -f "data/run/${svc}.pid"
  fi
done
