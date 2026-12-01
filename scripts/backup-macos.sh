#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="${1:-$ROOT_DIR/data/backups/backup-$STAMP}"

pnpm --filter @cisoteam/api exec tsx -e "
  import { loadConfig } from './src/config.js';
  import { openDatabase, createConsistentBackup } from './src/db/connection.js';
  const cfg = loadConfig();
  const db = openDatabase(cfg.databasePath);
  const manifest = await createConsistentBackup(db, cfg.evidenceDir, '$OUT_DIR');
  db.close();
  console.log('[Backup] Verified online snapshot:', JSON.stringify(manifest, null, 2));
"
