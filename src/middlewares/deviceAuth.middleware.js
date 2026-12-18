import crypto from 'node:crypto';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { SENSOR_DEVICE_STATUS } from '../constants/iot.js';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * Generates a cryptographically secure random device API token.
 */
export const generateDeviceToken = () => {
  return `aqx_dev_${crypto.randomBytes(24).toString('hex')}`;
};

/**
 * Computes a deterministic SHA-256 hex digest of a device token.
 */
export const hashDeviceToken = (token) => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

/**
 * Timing-safe string equality check.
 */
const safeCompareHex = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
};

/**
 * Single-process in-memory nonce cache and per-device rate limiter.
 * Limitation: Only provides replay protection and rate limiting within a single Node.js process.
 * Multi-instance production deployments should replace these with shared Redis storage.
 */
const seenNonces = new Map();
const rateBuckets = new Map();

const pruneExpiredNonces = (nowMs) => {
  if (seenNonces.size < 2000) {
    return;
  }
  for (const [key, expiresAt] of seenNonces.entries()) {
    if (expiresAt <= nowMs) {
      seenNonces.delete(key);
    }
  }
};

/**
 * Optional HMAC-SHA256 signature verification when x-device-signature / timestamp / nonce headers are present.
 */
const verifyOptionalHmac = (req, deviceToken, assetId) => {
  const signature = req.headers['x-device-signature'];
  const timestamp = req.headers['x-device-timestamp'];
  const nonce = req.headers['x-device-nonce'];

  const providedCount = [signature, timestamp, nonce].filter(Boolean).length;
  if (providedCount === 0) {
    return;
  }
  if (providedCount < 3) {
    throw ApiError.unauthorized(
      'Incomplete signed device request headers (x-device-timestamp, x-device-nonce, x-device-signature required)'
    );
  }

  const parsedTs = Number(timestamp);
  const tsMs = Number.isFinite(parsedTs)
    ? parsedTs < 1e12
      ? parsedTs * 1000
      : parsedTs
    : Date.parse(String(timestamp));

  if (Number.isNaN(tsMs)) {
    throw ApiError.unauthorized('Invalid x-device-timestamp header');
  }

  const nowMs = Date.now();
  const windowMs = env.iot.replayWindowSeconds * 1000;
  if (Math.abs(nowMs - tsMs) > windowMs) {
    throw ApiError.unauthorized('Signed device request timestamp expired or outside replay window');
  }

  pruneExpiredNonces(nowMs);
  const nonceKey = `${assetId}:${String(nonce)}`;
  const existingExpiry = seenNonces.get(nonceKey);
  if (existingExpiry && existingExpiry > nowMs) {
    throw ApiError.unauthorized('Replayed device request nonce detected');
  }

  const canonicalPayload = `${timestamp}.${nonce}.${JSON.stringify(req.body || {})}`;
  const expectedSig = crypto
    .createHmac('sha256', deviceToken)
    .update(canonicalPayload)
    .digest('hex');

  if (!safeCompareHex(String(signature).toLowerCase(), expectedSig.toLowerCase())) {
    throw ApiError.unauthorized('Invalid device request HMAC signature');
  }

  seenNonces.set(nonceKey, nowMs + windowMs);
};

/**
 * Authenticates physical ESP32 / IoT devices using x-device-id and x-device-token.
 */
export const authenticateDevice = asyncHandler(async (req, res, next) => {
  const assetId = req.headers['x-device-id'];
  const deviceToken = req.headers['x-device-token'];

  if (!assetId || !deviceToken) {
    throw ApiError.unauthorized(API_MESSAGES.DEVICE_AUTH_REQUIRED);
  }

  const device = await prisma.sensorDevice.findUnique({
    where: { assetId: String(assetId).trim() },
    include: {
      locality: {
        select: {
          id: true,
          name: true,
          localityHeadId: true,
        },
      },
    },
  });

  if (!device) {
    throw ApiError.unauthorized(API_MESSAGES.DEVICE_AUTH_INVALID);
  }

  const presentedHash = hashDeviceToken(String(deviceToken));
  if (!safeCompareHex(presentedHash, device.deviceTokenHash)) {
    throw ApiError.unauthorized(API_MESSAGES.DEVICE_AUTH_INVALID);
  }

  if (device.deviceStatus === SENSOR_DEVICE_STATUS.MAINTENANCE) {
    throw ApiError.forbidden(API_MESSAGES.DEVICE_MAINTENANCE);
  }

  if (!device.isActive || device.deviceStatus === SENSOR_DEVICE_STATUS.INACTIVE) {
    throw ApiError.forbidden(API_MESSAGES.DEVICE_INACTIVE);
  }

  // Verify optional HMAC signed headers if supplied
  verifyOptionalHmac(req, String(deviceToken), device.assetId);

  // Prevent one device from submitting readings for another sensor
  if (req.body?.sensorId !== undefined && Number(req.body.sensorId) !== device.id) {
    throw ApiError.forbidden(API_MESSAGES.DEVICE_SENSOR_MISMATCH);
  }
  if (req.body?.assetId !== undefined && String(req.body.assetId) !== device.assetId) {
    throw ApiError.forbidden(API_MESSAGES.DEVICE_SENSOR_MISMATCH);
  }

  req.device = device;
  return next();
});

/**
 * Single-process sliding-window rate limiter for authenticated IoT devices.
 */
export const iotDeviceRateLimit = (req, res, next) => {
  const key = req.device?.id ? `dev:${req.device.id}` : `ip:${req.ip}`;
  const now = Date.now();
  const windowStart = now - 60_000;
  const maxRequests = env.iot.rateLimitMaxPerMinute;

  const timestamps = (rateBuckets.get(key) || []).filter((ts) => ts > windowStart);
  if (timestamps.length >= maxRequests) {
    return next(ApiError.tooManyRequests?.(API_MESSAGES.DEVICE_RATE_LIMITED) || new ApiError(429, API_MESSAGES.DEVICE_RATE_LIMITED));
  }

  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  return next();
};
