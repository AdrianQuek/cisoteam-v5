import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';

export interface PreparedStmt {
  run: (...params: unknown[]) => { changes: number; lastInsertRowid: number | bigint };
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
}

export interface Db {
  raw: DatabaseSync;
  exec: (sql: string) => void;
  prepare: (sql: string) => PreparedStmt;
  pragma: (statement: string) => unknown[];
  transaction: <T>(fn: () => T) => () => T;
  backup: (targetPath: string) => Promise<void>;
  close: () => void;
}

function normalizeParam(p: unknown): string | number | bigint | Uint8Array | null {
  if (p === undefined || p === null) return null;
  if (typeof p === 'boolean') return p ? 1 : 0;
  if (typeof p === 'string' || typeof p === 'number' || typeof p === 'bigint' || p instanceof Uint8Array) {
    return p;
  }
  return String(p);
}

export function openDatabase(dbPath: string): Db {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const raw = new DatabaseSync(dbPath);
  let txDepth = 0;

  const db: Db = {
    raw,
    exec(sql: string) {
      raw.exec(sql);
    },
    prepare(sql: string): PreparedStmt {
      const stmt = raw.prepare(sql);
      return {
        run(...params: unknown[]) {
          const res = stmt.run(...params.map(normalizeParam));
          return {
            changes: Number(res.changes),
            lastInsertRowid: res.lastInsertRowid,
          };
        },
        get(...params: unknown[]) {
          return stmt.get(...params.map(normalizeParam));
        },
        all(...params: unknown[]) {
          return stmt.all(...params.map(normalizeParam));
        },
      };
    },
    pragma(statement: string): unknown[] {
      return raw.prepare(`PRAGMA ${statement}`).all();
    },
    transaction<T>(fn: () => T): () => T {
      return () => {
        const isOuter = txDepth === 0;
        const spName = `sp_${txDepth}`;
        txDepth += 1;
        raw.exec(isOuter ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${spName}`);
        try {
          const result = fn();
          raw.exec(isOuter ? 'COMMIT' : `RELEASE SAVEPOINT ${spName}`);
          return result;
        } catch (err) {
          try {
            raw.exec(isOuter ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${spName}`);
          } catch {
            // ignore secondary rollback failure
          }
          throw err;
        } finally {
          txDepth -= 1;
        }
      };
    },
    async backup(targetPath: string): Promise<void> {
      await sqliteBackup(raw, targetPath);
    },
    close() {
      raw.close();
    },
  };

  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
  }
  return db;
}

export interface BackupManifest {
  createdAt: string;
  dbFile: string;
  dbSha256: string;
  evidenceBlobs: Array<{ relativePath: string; sha256: string; bytes: number }>;
  foreignKeyCheck: 'ok';
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export async function createConsistentBackup(
  db: Db,
  evidenceDir: string,
  backupDir: string
): Promise<BackupManifest> {
  fs.mkdirSync(backupDir, { recursive: true });
  const targetDbPath = path.join(backupDir, 'cisoteam.db');
  await db.backup(targetDbPath);

  const fkIssues = db.pragma('foreign_key_check');
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key integrity check failed before backup: ${JSON.stringify(fkIssues)}`);
  }

  const evidenceBlobs: BackupManifest['evidenceBlobs'] = [];
  const targetEvidenceDir = path.join(backupDir, 'evidence');
  if (fs.existsSync(evidenceDir)) {
    fs.mkdirSync(targetEvidenceDir, { recursive: true });
    for (const entry of fs.readdirSync(evidenceDir)) {
      const src = path.join(evidenceDir, entry);
      const stat = fs.statSync(src);
      if (stat.isFile()) {
        const dest = path.join(targetEvidenceDir, entry);
        fs.copyFileSync(src, dest);
        evidenceBlobs.push({
          relativePath: path.join('evidence', entry),
          sha256: sha256File(dest),
          bytes: stat.size,
        });
      }
    }
  }

  const manifest: BackupManifest = {
    createdAt: new Date().toISOString(),
    dbFile: 'cisoteam.db',
    dbSha256: sha256File(targetDbPath),
    evidenceBlobs,
    foreignKeyCheck: 'ok',
  };
  fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export function restoreAndVerifyBackup(
  backupDir: string,
  restoreDir: string
): { restoredDbPath: string; restoredEvidenceDir: string; verifiedBlobs: number } {
  const manifestPath = path.join(backupDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Backup manifest not found at ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
  const srcDb = path.join(backupDir, manifest.dbFile);
  if (sha256File(srcDb) !== manifest.dbSha256) {
    throw new Error('Backup database SHA-256 mismatch — backup may be corrupted');
  }

  fs.mkdirSync(restoreDir, { recursive: true });
  const restoredDbPath = path.join(restoreDir, 'cisoteam.db');
  fs.copyFileSync(srcDb, restoredDbPath);

  const restoredEvidenceDir = path.join(restoreDir, 'evidence');
  fs.mkdirSync(restoredEvidenceDir, { recursive: true });
  for (const blob of manifest.evidenceBlobs) {
    const srcBlob = path.join(backupDir, blob.relativePath);
    const actualHash = sha256File(srcBlob);
    if (actualHash !== blob.sha256) {
      throw new Error(`Evidence blob hash mismatch for ${blob.relativePath}`);
    }
    const destBlob = path.join(restoreDir, blob.relativePath);
    fs.mkdirSync(path.dirname(destBlob), { recursive: true });
    fs.copyFileSync(srcBlob, destBlob);
  }

  const verifyDb = openDatabase(restoredDbPath);
  try {
    const fkIssues = verifyDb.pragma('foreign_key_check');
    if (fkIssues.length > 0) {
      throw new Error(`Restored database failed foreign_key_check: ${JSON.stringify(fkIssues)}`);
    }
    const integrity = verifyDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (!integrity[0] || integrity[0].integrity_check !== 'ok') {
      throw new Error(`Restored database failed integrity_check: ${JSON.stringify(integrity)}`);
    }
  } finally {
    verifyDb.close();
  }

  return {
    restoredDbPath,
    restoredEvidenceDir,
    verifiedBlobs: manifest.evidenceBlobs.length,
  };
}
