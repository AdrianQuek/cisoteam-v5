#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

if [ $# -lt 1 ]; then
  echo "Usage: $0 <backup-dir> [restore-target-dir]"
  exit 1
fi
BACKUP_DIR="$1"
RESTORE_DIR="${2:-$ROOT_DIR/data/restored-$(date -u +%Y%m%dT%H%M%SZ)}"

pnpm --filter @cisoteam/api exec tsx -e "
  import { restoreAndVerifyBackup } from './src/db/connection.js';
  const out = restoreAndVerifyBackup('$BACKUP_DIR', '$RESTORE_DIR');
  console.log('[Restore] Verified hashes, foreign keys & integrity_check:', JSON.stringify(out, null, 2));
"
