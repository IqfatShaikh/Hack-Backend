import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from backend/.env
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const port = Number.parseInt(process.env.PORT || '5000', 10);
const bcryptSaltRounds = Number.parseInt(process.env.BCRYPT_SALT_ROUNDS || '12', 10);

if (Number.isNaN(port) || port <= 0) {
  throw new Error('Invalid PORT environment variable. Must be a positive integer.');
}

if (Number.isNaN(bcryptSaltRounds) || bcryptSaltRounds < 4 || bcryptSaltRounds > 20) {
  throw new Error('Invalid BCRYPT_SALT_ROUNDS. Must be between 4 and 20.');
}

if (nodeEnv !== 'test' && !process.env.DATABASE_URL) {
  throw new Error('Missing required environment variable: DATABASE_URL');
}

const jwtAccessSecret =
  process.env.JWT_ACCESS_SECRET || (nodeEnv === 'test' ? 'test_access_secret_key' : '');
const jwtRefreshSecret =
  process.env.JWT_REFRESH_SECRET || (nodeEnv === 'test' ? 'test_refresh_secret_key' : '');

if (nodeEnv !== 'test' && (!jwtAccessSecret || !jwtRefreshSecret)) {
  throw new Error(
    'Missing required JWT secrets: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET'
  );
}

const WEAK_SECRET_PATTERNS = [
  'replace_with_',
  'changeme',
  'dev_access_secret',
  'dev_refresh_secret',
  'test_access_secret',
  'test_refresh_secret',
  'secret',
  'password',
];

/**
 * Validates production-critical environment invariants at startup.
 *
 * @param {{ nodeEnv: string, databaseUrl: string, jwtAccessSecret: string, jwtRefreshSecret: string, corsOrigins: string|string[] }} config
 */
export const assertProductionConfig = (config) => {
  if (config.nodeEnv !== 'production') {
    return;
  }

  if (!config.databaseUrl) {
    throw new Error('Missing required environment variable in production: DATABASE_URL');
  }

  if (!config.jwtAccessSecret || !config.jwtRefreshSecret) {
    throw new Error(
      'Missing required JWT secrets in production: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET'
    );
  }

  if (config.jwtAccessSecret.length < 32 || config.jwtRefreshSecret.length < 32) {
    throw new Error(
      'Production JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must each be at least 32 characters.'
    );
  }

  if (config.jwtAccessSecret === config.jwtRefreshSecret) {
    throw new Error(
      'Production JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct values.'
    );
  }

  const lowerAccess = config.jwtAccessSecret.toLowerCase();
  const lowerRefresh = config.jwtRefreshSecret.toLowerCase();
  if (
    WEAK_SECRET_PATTERNS.some(
      (pattern) =>
        lowerAccess === pattern ||
        lowerAccess.startsWith('replace_with_') ||
        lowerAccess.startsWith('dev_') ||
        lowerAccess.startsWith('test_') ||
        lowerRefresh === pattern ||
        lowerRefresh.startsWith('replace_with_') ||
        lowerRefresh.startsWith('dev_') ||
        lowerRefresh.startsWith('test_')
    )
  ) {
    throw new Error(
      'Insecure placeholder JWT secrets are not permitted when NODE_ENV=production.'
    );
  }

  if (config.corsOrigins === '*' || (Array.isArray(config.corsOrigins) && config.corsOrigins.length === 0)) {
    throw new Error(
      'Wildcard CORS_ORIGIN=* is disallowed in production with credentials enabled. Configure explicit allowed origins.'
    );
  }
};

const rawOrigins = process.env.CORS_ORIGIN || 'http://localhost:3000';
const corsOrigins =
  rawOrigins === '*'
    ? '*'
    : rawOrigins
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);

const parsePositiveInt = (rawValue, fallback) => {
  const parsed = Number.parseInt(rawValue || String(fallback), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

assertProductionConfig({
  nodeEnv,
  databaseUrl: process.env.DATABASE_URL || '',
  jwtAccessSecret,
  jwtRefreshSecret,
  corsOrigins,
});

const rawTrustProxy = process.env.TRUST_PROXY;
const trustProxy =
  rawTrustProxy !== undefined
    ? rawTrustProxy === 'true'
      ? 1
      : rawTrustProxy === 'false'
        ? false
        : Number.isNaN(Number(rawTrustProxy))
          ? rawTrustProxy
          : Number(rawTrustProxy)
    : nodeEnv === 'production'
      ? 1
      : false;

/**
 * Frozen application configuration derived from environment variables.
 */
export const env = Object.freeze({
  nodeEnv,
  isProduction: nodeEnv === 'production',
  isDevelopment: nodeEnv === 'development',
  isTest: nodeEnv === 'test',
  port,
  apiPrefix: process.env.API_PREFIX || '/api/v1',
  corsOrigins,
  databaseUrl: process.env.DATABASE_URL || '',
  jwtAccessSecret,
  jwtRefreshSecret,
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  bcryptSaltRounds: nodeEnv === 'test' ? 6 : bcryptSaltRounds,
  cloudinary: Object.freeze({
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
    folder: process.env.CLOUDINARY_FOLDER || 'aquanex/incidents',
    isConfigured: Boolean(
      process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
    ),
  }),
  iot: Object.freeze({
    heartbeatTimeoutSeconds: Number.parseInt(
      process.env.IOT_HEARTBEAT_TIMEOUT_SECONDS || '300',
      10
    ),
    replayWindowSeconds: Number.parseInt(
      process.env.IOT_REPLAY_WINDOW_SECONDS || '300',
      10
    ),
    maxFutureSkewSeconds: Number.parseInt(
      process.env.IOT_MAX_FUTURE_SKEW_SECONDS || '120',
      10
    ),
    rateLimitMaxPerMinute: Number.parseInt(
      process.env.IOT_RATE_LIMIT_MAX_PER_MINUTE || '120',
      10
    ),
  }),
  trustProxy,
  rateLimit: Object.freeze({
    windowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    maxRequests: parsePositiveInt(process.env.RATE_LIMIT_MAX_REQUESTS, 300),
    authWindowMs: parsePositiveInt(process.env.AUTH_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    authMaxRequests: parsePositiveInt(process.env.AUTH_RATE_LIMIT_MAX_REQUESTS, 30),
  }),
  ai: Object.freeze({
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    geminiLiveModel: process.env.GEMINI_LIVE_MODEL || 'gemini-2.5-flash-native-audio-preview-12-2025',
    geminiLiveVoice: process.env.GEMINI_LIVE_VOICE || 'Puck',
    geminiTimeoutMs: parsePositiveInt(process.env.GEMINI_TIMEOUT_MS, 12000),
    isGeminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiRealtimeModel: process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime',
    openaiRealtimeVoice: process.env.OPENAI_REALTIME_VOICE || 'marin',
    voiceSessionTtlSeconds: parsePositiveInt(process.env.VOICE_SESSION_TTL_SECONDS, 600),
    isOpenAiConfigured: Boolean(process.env.OPENAI_API_KEY),
  }),
});
