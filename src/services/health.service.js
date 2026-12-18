import { checkDatabaseHealth } from '../config/database.js';
import { env } from '../config/env.js';
import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

/**
 * Checks application and database readiness without leaking connection details.
 *
 * @returns {Promise<{ status: string, database: string, environment: string, timestamp: string, uptimeSeconds: number }>}
 */
export const getReadinessStatus = async () => {
  try {
    await checkDatabaseHealth();
    return {
      status: 'ok',
      database: 'connected',
      environment: env.nodeEnv,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
  } catch (error) {
    logger.error('Readiness database health check failed', { message: error.message });
    throw new ApiError(HTTP_STATUS.SERVICE_UNAVAILABLE, API_MESSAGES.DATABASE_UNAVAILABLE);
  }
};
