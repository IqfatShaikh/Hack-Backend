import { env } from '../config/env.js';
import { HTTP_STATUS } from '../constants/httpStatus.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';
import { sendError } from '../utils/ApiResponse.js';
import { logger } from '../utils/logger.js';

/**
 * Maps known Prisma & Express errors into normalized ApiError instances.
 *
 * @param {Error} err
 * @returns {ApiError}
 */
const normalizeError = (err) => {
  if (err instanceof ApiError) {
    return err;
  }

  // Express body-parser malformed JSON error
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return ApiError.badRequest(API_MESSAGES.INVALID_JSON);
  }

  // Multer file upload errors
  if (err?.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return ApiError.badRequest('Uploaded file exceeds maximum allowed size limit');
    }
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      return ApiError.badRequest('Invalid or excessive upload file fields');
    }
    return ApiError.badRequest(err.message);
  }

  // Prisma known request errors
  if (err?.name === 'PrismaClientKnownRequestError') {
    switch (err.code) {
      case 'P2002':
        return ApiError.conflict(API_MESSAGES.DUPLICATE_RESOURCE);
      case 'P2025':
        return ApiError.notFound(API_MESSAGES.RECORD_NOT_FOUND);
      case 'P2003':
        return ApiError.badRequest(API_MESSAGES.FOREIGN_KEY_ERROR);
      case 'P2034':
        return ApiError.conflict('Concurrent write conflict detected. Please retry the operation.');
      default:
        return new ApiError(HTTP_STATUS.BAD_REQUEST, err.message);
    }
  }

  if (err?.name === 'PrismaClientValidationError') {
    return ApiError.badRequest(API_MESSAGES.VALIDATION_ERROR);
  }

  if (err?.name === 'PrismaClientInitializationError') {
    return ApiError.serviceUnavailable(API_MESSAGES.DATABASE_UNAVAILABLE);
  }

  return new ApiError(
    err?.statusCode || HTTP_STATUS.INTERNAL_SERVER_ERROR,
    err?.message || API_MESSAGES.INTERNAL_ERROR,
    null,
    false
  );
};

/**
 * Centralized Express error-handling middleware.
 */
// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
  const normalized = normalizeError(err);

  if (normalized.statusCode >= 500) {
    logger.error(`${req.method} ${req.originalUrl} -> ${normalized.message}`, {
      stack: err?.stack,
    });
  } else {
    logger.warn(`${req.method} ${req.originalUrl} -> ${normalized.statusCode} ${normalized.message}`);
  }

  const message =
    env.isProduction && !normalized.isOperational
      ? API_MESSAGES.INTERNAL_ERROR
      : normalized.message;

  const payload = {
    statusCode: normalized.statusCode,
    message,
    errors: normalized.errors,
  };

  if (!env.isProduction && err?.stack && normalized.statusCode >= 500) {
    payload.errors = payload.errors || { stack: err.stack };
  }

  return sendError(res, payload);
};
