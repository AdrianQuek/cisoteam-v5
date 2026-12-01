import fs from 'node:fs';
import { loadConfig } from '../config.js';
import { openDatabase } from './connection.js';
import { runMigrations } from './migrations.js';
import { seedDatabase } from './seed.js';

async function main() {
  const cmd = process.argv[2] || 'migrate';
  const config = loadConfig();

  if (cmd === 'reset') {
    if (fs.existsSync(config.databasePath)) fs.rmSync(config.databasePath, { force: true });
    if (fs.existsSync(`${config.databasePath}-wal`)) fs.rmSync(`${config.databasePath}-wal`, { force: true });
    if (fs.existsSync(`${config.databasePath}-shm`)) fs.rmSync(`${config.databasePath}-shm`, { force: true });
    if (fs.existsSync(config.evidenceDir)) fs.rmSync(config.evidenceDir, { recursive: true, force: true });
    console.log('[db] Cleared disposable local database and evidence blobs.');
  }

  const db = openDatabase(config.databasePath);
  try {
    const mig = runMigrations(db);
    console.log(`[db] Migrations applied: ${mig.applied.length > 0 ? mig.applied.join(', ') : 'none (up to date)'}`);
    if (cmd === 'seed' || cmd === 'reset') {
      const res = await seedDatabase(db, config);
      console.log(`[db] Seeded=${res.seeded}`, res.summary);
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
