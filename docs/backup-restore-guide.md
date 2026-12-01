# CISOTeam v4.0 — Consistent Backup & Verified Restore Guide

## Why Online Backup Matters

CISOTeam uses SQLite in WAL mode (`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`). Copying `cisoteam.db` directly while the application is running can omit committed WAL frames.

CISOTeam uses Node's built-in `node:sqlite` Online Backup API (`backup()`) combined with an external evidence-blob SHA-256 manifest (`manifest.json`).

## Creating a Consistent Snapshot

```bash
./scripts/backup-macos.sh
# Or specify a custom target directory:
./scripts/backup-macos.sh /path/to/backup-dir
```

This produces:
- `cisoteam.db` — Consistent online SQLite snapshot.
- `evidence/` — Copy of all managed evidence blobs.
- `manifest.json` — SHA-256 digests for `cisoteam.db` and every evidence blob, plus pre-backup `foreign_key_check` confirmation.

## Verifying & Restoring into a Clean Directory

```bash
./scripts/restore-macos.sh /path/to/backup-dir /path/to/clean-restore-dir
```

Restore automatically verifies:
1. `cisoteam.db` matches `manifest.json` `dbSha256`.
2. Every evidence blob matches its recorded SHA-256 digest.
3. Restored SQLite passes `PRAGMA foreign_key_check` and `PRAGMA integrity_check` (`ok`).
