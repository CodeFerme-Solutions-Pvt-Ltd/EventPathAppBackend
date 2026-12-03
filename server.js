import app from './src/app.js';
import { config } from './src/config/envConfig.js';
import { closePool } from './src/config/db.js';

const PORT = config.port;
const SHUTDOWN_TIMEOUT_MS = parseInt(process.env.SHUTDOWN_TIMEOUT_MS || '10000', 10);

let isShuttingDown = false;

const server = app.listen(PORT, () => {
  console.log(`🚀 EventPath AWS Backend is running on port ${PORT}...`);
  console.log(`📡 Environment: ${config.nodeEnv}`);
});

// Prevent keep-alive sockets from hanging beyond reasonable limits
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

async function shutdown(reason, exitCode = 0) {
  if (isShuttingDown) {
    console.log(`[Shutdown] Already shutting down (ignoring ${reason}).`);
    return;
  }
  isShuttingDown = true;
  console.log(`\n🛑 Initiating graceful shutdown (${reason})...`);

  const forceTimer = setTimeout(async () => {
    console.error(`⚠️ Shutdown timed out after ${SHUTDOWN_TIMEOUT_MS}ms. Forcing close...`);
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    try {
      await closePool();
    } catch (poolErr) {
      console.error('[Shutdown] Error closing PostgreSQL pool on timeout:', poolErr.message);
    }
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();

  try {
    // Stop accepting new connections and close idle keep-alive connections
    server.close(async (closeErr) => {
      clearTimeout(forceTimer);
      if (closeErr) {
        console.error('[Shutdown] HTTP server close error:', closeErr.message);
      } else {
        console.log('🌐 HTTP server closed.');
      }

      try {
        await closePool();
        console.log('🔒 Database pool closed. Server terminated.');
        process.exit(closeErr ? 1 : exitCode);
      } catch (poolErr) {
        console.error('[Shutdown] Failed to close database pool:', poolErr.message);
        process.exit(1);
      }
    });

    if (typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
  } catch (err) {
    clearTimeout(forceTimer);
    console.error('[Shutdown] Unexpected error during shutdown:', err);
    process.exit(1);
  }
}

server.on('error', (err) => {
  console.error(`❌ HTTP server error on port ${PORT}:`, err.message);
  if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
    closePool().finally(() => process.exit(1));
  }
});

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));

process.on('unhandledRejection', (reason) => {
  console.error('❌ Unhandled Promise Rejection:', reason);
  shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (err) => {
  console.error('❌ Uncaught Exception:', err);
  shutdown('uncaughtException', 1);
});
