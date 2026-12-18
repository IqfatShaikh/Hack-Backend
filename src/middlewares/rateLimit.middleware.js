import { ApiError } from '../utils/ApiError.js';

const MAX_TRACKED_KEYS = 10000;

/**
 * Extracts client IP safely, normalizing IPv6-mapped IPv4 addresses.
 * Relies on Express `trust proxy` setting in production behind Render's proxy.
 */
export const getClientIp = (req) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
};

/**
 * Creates a reusable fixed-window in-memory rate limiter middleware.
 *
 * NOTE: This in-memory Map tracks counters per Node.js process. It is effective for a
 * single backend instance (e.g. standard Render deployment). For multi-instance horizontal
 * scaling, replace the backing store with a shared Redis store or upstream edge rate limiting.
 *
 * @param {object} options
 * @param {number} options.windowMs - Window duration in milliseconds.
 * @param {number} options.maxRequests - Max allowed requests per window per key.
 * @param {(req: import('express').Request) => string} [options.keyGenerator]
 * @param {string} [options.message]
 * @param {(req: import('express').Request) => boolean} [options.skip]
 */
export const createRateLimiter = ({
  windowMs,
  maxRequests,
  keyGenerator = (req) => getClientIp(req),
  message = 'Too many requests. Please wait and try again later.',
  skip = () => false,
}) => {
  const buckets = new Map();

  const pruneExpiredBuckets = (now) => {
    if (buckets.size < MAX_TRACKED_KEYS) {
      return;
    }
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
    // Hard cap safeguard against IP-spray memory growth
    if (buckets.size >= MAX_TRACKED_KEYS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) {
        buckets.delete(oldestKey);
      }
    }
  };

  return (req, res, next) => {
    if (skip(req)) {
      return next();
    }

    const now = Date.now();
    pruneExpiredBuckets(now);

    const key = String(keyGenerator(req) || 'unknown');
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;

    const remaining = Math.max(0, maxRequests - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(maxRequests));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (bucket.count > maxRequests) {
      res.setHeader('Retry-After', String(resetSeconds));
      return next(ApiError.tooManyRequests(message));
    }

    return next();
  };
};
