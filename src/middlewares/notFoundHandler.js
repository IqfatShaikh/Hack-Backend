import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Catch-all middleware for unmatched API routes.
 */
export const notFoundHandler = (req, res, next) => {
  next(
    ApiError.notFound(`${API_MESSAGES.ROUTE_NOT_FOUND}: ${req.method} ${req.originalUrl}`)
  );
};
