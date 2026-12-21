const { createApp } = require('./app');
const { pool, taskRepo, checkDb, waitForDb, migrate } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const VERSION = process.env.APP_VERSION || 'dev';

async function main() {
  await waitForDb();
  await migrate();

  const app = createApp({ taskRepo, checkDb, version: VERSION });
  const server = app.listen(PORT, () => {
    console.log(`TaskBoard API ${VERSION} listening on port ${PORT}`);
  });

  // Graceful shutdown: Docker sends SIGTERM on `docker stop` / redeploy
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down gracefully...`);
    server.close(async () => {
      await pool.end();
      console.log('Shutdown complete');
      process.exit(0);
    });
    // Force exit if connections do not close in time
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
