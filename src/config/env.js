import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from backend/.env
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const stripOuterQuotes = (val) =>
  String(val || '')
    .trim()
    .replace(/^(['"])([\s\S]*)\1$/, '$2')
    .trim();

/**
 * Normalizes DATABASE_URL from .env or Render/cloud dashboards:
 * - Strips accidental outer quotes/whitespace
 * - Validates mongodb+srv://, mongodb://, or mysql:// schemes and numeric ports
 * - Safely percent-encodes unescaped special characters in database username/password
 */
export const normalizeDatabaseUrl = (rawUrl) => {
  const cleaned = stripOuterQuotes(rawUrl);
  if (!cleaned) {
    return '';
  }

  const schemeMatch = cleaned.match(/^(mongodb\+srv|mongodb|mysqls?):\/\/([\s\S]+)$/i);
  if (!schemeMatch) {
    throw new Error(
      'Invalid DATABASE_URL format. Must begin with mongodb+srv://, mongodb://, or mysql://.'
    );
  }

  const scheme = schemeMatch[1].toLowerCase();
  const remainder = schemeMatch[2];
  const atIdx = remainder.lastIndexOf('@');
  const userInfo = atIdx >= 0 ? remainder.slice(0, atIdx) : '';
  const hostAndPath = atIdx >= 0 ? remainder.slice(atIdx + 1) : remainder;

  const hpMatch = hostAndPath.match(/^([^/?]+)([\s\S]*)$/);
  const hostPortList = hpMatch ? hpMatch[1] : '';
  const pathAndQuery = hpMatch ? hpMatch[2] : '';

  if (!hostPortList) {
    throw new Error('Invalid DATABASE_URL: missing database host.');
  }

  // MongoDB seedlists may contain multiple comma-separated host[:port] entries
  const hosts = hostPortList.split(',').map((h) => h.trim()).filter(Boolean);
  if (hosts.length === 0) {
    throw new Error('Invalid DATABASE_URL: missing database host.');
  }

  for (const hostPort of hosts) {
    if (hostPort.includes(':')) {
      if (scheme === 'mongodb+srv') {
        throw new Error('Invalid DATABASE_URL: mongodb+srv:// URIs must not include a port number.');
      }
      const lastColon = hostPort.lastIndexOf(':');
      const hostPart = hostPort.slice(0, lastColon);
      const portPart = hostPort.slice(lastColon + 1);
      const portNum = Number.parseInt(portPart, 10);
      const defaultPortHint = scheme.startsWith('mongo') ? '27017' : '3306';
      if (!hostPart || !/^\d+$/.test(portPart) || portNum < 1 || portNum > 65535) {
        throw new Error(
          `Invalid port "${portPart}" in DATABASE_URL. Provide a numeric port (e.g. ${defaultPortHint}) without placeholders or outer quotes.`
        );
      }
    }
  }

  if (!userInfo) {
    return `${scheme}://${hostPortList}${pathAndQuery}`;
  }

  const encodeCredential = (rawCred) => {
    // Only encode when unescaped reserved URL characters exist so pre-encoded passwords stay intact
    if (/[@#/?:\s]/.test(rawCred)) {
      let decoded = rawCred;
      try {
        decoded = decodeURIComponent(rawCred);
      } catch {
        decoded = rawCred;
      }
      return encodeURIComponent(decoded);
    }
    return rawCred;
  };

  const colonIdx = userInfo.indexOf(':');
  const encodedAuth =
    colonIdx >= 0
      ? `${encodeCredential(userInfo.slice(0, colonIdx))}:${encodeCredential(userInfo.slice(colonIdx + 1))}`
      : encodeCredential(userInfo);

  return `${scheme}://${encodedAuth}@${hostPortList}${pathAndQuery}`;
};

const nodeEnv = process.env.NODE_ENV || 'development';
const port = Number.parseInt(process.env.PORT || '5000', 10);
const bcryptSaltRounds = Number.parseInt(process.env.BCRYPT_SALT_ROUNDS || '12', 10);

if (Number.isNaN(port) || port <= 0) {
  throw new Error('Invalid PORT environment variable. Must be a positive integer.');
}

if (Number.isNaN(bcryptSaltRounds) || bcryptSaltRounds < 4 || bcryptSaltRounds > 20) {
  throw new Error('Invalid BCRYPT_SALT_ROUNDS. Must be between 4 and 20.');
}

const rawPrimaryDbUrl = stripOuterQuotes(process.env.DATABASE_URL || '');
const rawFallbackMongoUri = stripOuterQuotes(process.env.MONGODB_URI || '');
const shouldUseMongoFallback =
  /^mongodb(\+srv)?:\/\//i.test(rawFallbackMongoUri) &&
  (!rawPrimaryDbUrl || /^mysqls?:\/\//i.test(rawPrimaryDbUrl));

const databaseUrl = normalizeDatabaseUrl(
  shouldUseMongoFallback ? rawFallbackMongoUri : rawPrimaryDbUrl
);
if (databaseUrl) {
  process.env.DATABASE_URL = databaseUrl;
}

if (nodeEnv !== 'test' && !databaseUrl) {
  throw new Error('Missing required environment variable: DATABASE_URL');
}

if (nodeEnv !== 'test' && /^mysqls?:\/\//i.test(databaseUrl)) {
  throw new Error(
    'DATABASE_URL uses mysql://, but Prisma datasource provider is "mongodb". Update DATABASE_URL in Render Environment Variables to your MongoDB Atlas URI (mongodb+srv://... or mongodb://.../aquanex).'
  );
}

const jwtAccessSecret =
  stripOuterQuotes(process.env.JWT_ACCESS_SECRET) ||
  (nodeEnv === 'test' ? 'test_access_secret_key' : '');
const jwtRefreshSecret =
  stripOuterQuotes(process.env.JWT_REFRESH_SECRET) ||
  (nodeEnv === 'test' ? 'test_refresh_secret_key' : '');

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

const normalizeOrigin = (rawOrigin) =>
  stripOuterQuotes(rawOrigin).replace(/\/+$/, '');

const rawOrigins = stripOuterQuotes(process.env.CORS_ORIGIN || 'http://localhost:3000');
const parsedCorsOrigins =
  rawOrigins === '*'
    ? '*'
    : Array.from(
        new Set(
          [
            ...rawOrigins.split(',').map(normalizeOrigin),
            ...(process.env.FRONTEND_BASE_URL ? [normalizeOrigin(process.env.FRONTEND_BASE_URL)] : []),
            ...(process.env.RENDER === 'true' ? ['https://hack-frontend-flax.vercel.app'] : []),
          ].filter(Boolean)
        )
      );
const corsOrigins = parsedCorsOrigins;

const parsePositiveInt = (rawValue, fallback) => {
  const parsed = Number.parseInt(rawValue || String(fallback), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

assertProductionConfig({
  nodeEnv,
  databaseUrl,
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
  databaseUrl,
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
