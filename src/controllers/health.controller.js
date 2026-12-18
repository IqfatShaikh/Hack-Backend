import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import { getReadinessStatus } from '../services/health.service.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * GET /api/v1/health
 * Liveness probe confirming the Express server is operational.
 */
export const getHealth = (req, res) => {
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.HEALTH_OK,
  });
};

/**
 * GET /api/v1/health/ready
 * Readiness probe verifying active MySQL connectivity via Prisma.
 */
export const getReadiness = asyncHandler(async (req, res) => {
  const status = await getReadinessStatus();
  return sendSuccess(res, {
    statusCode: HTTP_STATUS.OK,
    message: API_MESSAGES.DATABASE_READY,
    data: status,
  });
});
