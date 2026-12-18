import app from './app.js';
import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { logger } from './utils/logger.js';

let server;

/**
 * Bootstraps database connectivity and starts the HTTP server.
 */
const startServer = async () => {
  try {
    await connectDatabase();

    server = app.listen(env.port, () => {
      logger.info(
        `AQUANEX backend listening on http://localhost:${env.port}${env.apiPrefix} (${env.nodeEnv})`
      );
    });
  } catch (error) {
    logger.error('Failed to start AQUANEX backend', { message: error.message });
    process.exit(1);
  }
};

/**
 * Gracefully shuts down the HTTP server and Prisma database pool.
 *
 * @param {string} signal
 */
const shutdown = async (signal) => {
  logger.warn(`Received ${signal}. Shutting down gracefully...`);

  if (server) {
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  } else {
    await disconnectDatabase();
    process.exit(0);
  }
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
  });
  shutdown('unhandledRejection');
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception', { message: error.message, stack: error.stack });
  process.exit(1);
});

startServer();
