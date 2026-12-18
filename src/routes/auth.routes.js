import { Router } from 'express';
import { env } from '../config/env.js';
import {
  REFRESH_COOKIE_NAME,
  changePassword,
  getMe,
  login,
  logout,
  refresh,
  register,
} from '../controllers/auth.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { createRateLimiter, getClientIp } from '../middlewares/rateLimit.middleware.js';
import { validate } from '../middlewares/validation.middleware.js';
import {
  changePasswordSchema,
  loginSchema,
  logoutSchema,
  refreshTokenSchema,
  registerSchema,
} from '../validations/auth.validation.js';

const router = Router();

const authRateLimiter = createRateLimiter({
  windowMs: env.rateLimit.authWindowMs,
  maxRequests: env.rateLimit.authMaxRequests,
  message: 'Too many authentication attempts. Please wait before trying again.',
  keyGenerator: (req) =>
    env.isTest && req.headers['x-test-rate-limit-key']
      ? `auth:${req.headers['x-test-rate-limit-key']}`
      : `auth:${getClientIp(req)}`,
  skip: (req) => env.isTest && req.headers['x-test-rate-limit'] !== 'true',
});

/**
 * Hydrates req.body.refreshToken from the HttpOnly refresh cookie when a browser
 * session restores or logs out without keeping the refresh token in JS memory.
 */
const hydrateRefreshTokenFromCookie = (req, res, next) => {
  const rawCookieHeader = req.headers.cookie;
  if (!rawCookieHeader || (req.body && req.body.refreshToken)) {
    return next();
  }

  const pairs = rawCookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) {
      continue;
    }
    const name = pair.slice(0, idx).trim();
    if (name === REFRESH_COOKIE_NAME) {
      const value = decodeURIComponent(pair.slice(idx + 1).trim());
      if (value) {
        req.body = { ...(req.body || {}), refreshToken: value };
      }
      break;
    }
  }
  return next();
};

// Public authentication endpoints
router.post('/register', authRateLimiter, validate(registerSchema), register);
router.post('/login', authRateLimiter, validate(loginSchema), login);
router.post(
  '/refresh',
  authRateLimiter,
  hydrateRefreshTokenFromCookie,
  validate(refreshTokenSchema),
  refresh
);

// Protected authentication endpoints
router.post(
  '/logout',
  authenticate,
  hydrateRefreshTokenFromCookie,
  validate(logoutSchema),
  logout
);
router.get('/me', authenticate, getMe);
router.patch(
  '/change-password',
  authenticate,
  authRateLimiter,
  validate(changePasswordSchema),
  changePassword
);

export default router;
