import { env } from './env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Reusable CORS configuration options.
 */
export const corsOptions = {
  origin(origin, callback) {
    // Allow non-browser clients (e.g., curl, Postman, server-to-server) with no Origin header
    if (!origin) {
      return callback(null, true);
    }

    if (env.corsOrigins === '*' || env.corsOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(ApiError.forbidden(`CORS policy blocked origin: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'X-Request-Id',
    'X-Device-Id',
    'X-Device-Token',
    'X-Device-Timestamp',
    'X-Device-Signature',
    'X-Device-Nonce',
  ],
  exposedHeaders: [
    'X-Request-Id',
    'RateLimit-Limit',
    'RateLimit-Remaining',
    'RateLimit-Reset',
    'Retry-After',
  ],
  optionsSuccessStatus: 204,
};
