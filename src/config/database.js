import { PrismaClient } from '@prisma/client';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

/**
 * Singleton PrismaClient instance to prevent exhausting MySQL connections during dev hot-reloads.
 */
const globalForPrisma = globalThis;

export const prisma =
  globalForPrisma.__aquanexPrisma ||
  new PrismaClient({
    ...(env.databaseUrl ? { datasources: { db: { url: env.databaseUrl } } } : {}),
    log: env.isDevelopment ? ['warn', 'error'] : ['error'],
  });

if (!env.isProduction) {
  globalForPrisma.__aquanexPrisma = prisma;
}

/**
 * Establishes and verifies the MySQL database connection via Prisma.
 *
 * @returns {Promise<void>}
 */
export const connectDatabase = async () => {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  logger.info('MySQL database connection established via Prisma');
};

/**
 * Checks whether the MySQL database is reachable.
 *
 * @returns {Promise<boolean>}
 */
export const checkDatabaseHealth = async () => {
  await prisma.$queryRaw`SELECT 1`;
  return true;
};

/**
 * Gracefully disconnects Prisma from MySQL.
 *
 * @returns {Promise<void>}
 */
export const disconnectDatabase = async () => {
  await prisma.$disconnect();
  logger.info('MySQL database connection closed');
};
