import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { seedDatabase } from './db/seed.js';

async function main() {
  const config = loadConfig();
  const ctx = createApp(config);
  const seedRes = await seedDatabase(ctx.db, config);
  if (seedRes.seeded) {
    console.log('[cisoteam] Initialized clean-install synthetic seed data:', seedRes.summary);
  }

  const server = ctx.app.listen(config.port, config.host, () => {
    console.log(`[cisoteam] API listening on http://${config.host}:${config.port} (demoMode=${config.demoMode})`);
  });

  const shutdown = () => {
    console.log('[cisoteam] Shutting down gracefully...');
    server.close(() => {
      ctx.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[cisoteam] Fatal startup error:', err);
  process.exit(1);
});
