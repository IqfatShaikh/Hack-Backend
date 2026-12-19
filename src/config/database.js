import { PrismaClient } from '@prisma/client';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

/**
 * Singleton PrismaClient instance to prevent exhausting MongoDB connections during dev hot-reloads.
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

const isTransientMongoWriteConflict = (err) => {
  if (!err) return false;
  if (err.code === 'P2034') return true;
  const msg = String(err.message || '');
  return (
    msg.includes('WriteConflict') ||
    msg.includes('TransientTransactionError') ||
    msg.includes('Please retry your transaction')
  );
};

/**
 * Executes a Prisma interactive transaction with automatic retry on MongoDB
 * write conflicts (`P2034` / `TransientTransactionError`).
 *
 * @template T
 * @param {(tx: import('@prisma/client').Prisma.TransactionClient) => Promise<T>} fn
 * @param {{ maxRetries?: number, timeout?: number, maxWait?: number }} [options]
 * @returns {Promise<T>}
 */
export const runTransaction = async (fn, options = {}) => {
  const maxRetries = options.maxRetries ?? 4;
  const txOptions = {
    ...(options.timeout !== undefined ? { timeout: options.timeout } : { timeout: 15000 }),
    ...(options.maxWait !== undefined ? { maxWait: options.maxWait } : { maxWait: 5000 }),
  };

  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await prisma.$transaction(fn, txOptions);
    } catch (err) {
      attempt += 1;
      if (!isTransientMongoWriteConflict(err) || attempt > maxRetries) {
        throw err;
      }
      const backoffMs = 25 * 2 ** (attempt - 1) + Math.floor(Math.random() * 20);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
};

/**
 * Establishes and verifies the MongoDB Atlas connection via Prisma.
 *
 * @returns {Promise<void>}
 */
export const connectDatabase = async () => {
  await prisma.$connect();
  await prisma.$runCommandRaw({ ping: 1 });
  logger.info('MongoDB database connection established via Prisma');
};

/**
 * Checks whether MongoDB Atlas is reachable.
 *
 * @returns {Promise<boolean>}
 */
export const checkDatabaseHealth = async () => {
  const res = await prisma.$runCommandRaw({ ping: 1 });
  return res?.ok === 1;
};

/**
 * Gracefully disconnects Prisma from MongoDB.
 *
 * @returns {Promise<void>}
 */
export const disconnectDatabase = async () => {
  await prisma.$disconnect();
  logger.info('MongoDB database connection closed');
};
