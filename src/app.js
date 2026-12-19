import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { corsOptions } from './config/cors.js';
import apiRouter from './routes/index.js';
import { createRateLimiter, getClientIp } from './middlewares/rateLimit.middleware.js';
import { requestContextMiddleware } from './middlewares/requestContext.middleware.js';
import { notFoundHandler } from './middlewares/notFoundHandler.js';
import { errorHandler } from './middlewares/errorHandler.js';

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_INCIDENT_UPLOADS_DIR = path.resolve(__dirname, '../uploads/incidents');

if (env.trustProxy !== false) {
  app.set('trust proxy', env.trustProxy);
}

// Assign correlation ID early so all downstream logs and errors include X-Request-Id
app.use(requestContextMiddleware);

// Security HTTP headers
app.use(helmet());

// Cross-Origin Resource Sharing (including explicit OPTIONS preflight)
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Request payload parsing
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Global API rate limiting (single-process in-memory window; opt-in test header during NODE_ENV=test)
const apiRateLimiter = createRateLimiter({
  windowMs: env.rateLimit.windowMs,
  maxRequests: env.rateLimit.maxRequests,
  keyGenerator: (req) =>
    env.isTest && req.headers['x-test-rate-limit-key']
      ? String(req.headers['x-test-rate-limit-key'])
      : getClientIp(req),
  skip: (req) => env.isTest && req.headers['x-test-rate-limit'] !== 'true',
});
app.use(env.apiPrefix, apiRateLimiter);

// HTTP request logging with correlation ID (disabled during automated tests)
if (!env.isTest) {
  morgan.token('request-id', (req) => req.requestId || '-');
  app.use(
    morgan(
      env.isDevelopment
        ? 'dev'
        : ':remote-addr :method :url :status :res[content-length] - :response-time ms reqId=:request-id'
    )
  );
}

// Root service status & Render health-check probes (GET / and HEAD /)
app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    service: 'AQUANEX Backend API',
    status: 'ok',
    apiPrefix: env.apiPrefix,
  });
});

app.head('/', (req, res) => {
  res.status(200).end();
});

// Mount versioned REST API routes
app.use(env.apiPrefix, apiRouter);

// Serve local fallback uploaded incident media safely when Cloudinary is disabled
app.use(
  '/uploads/incidents',
  (req, res, next) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  },
  express.static(LOCAL_INCIDENT_UPLOADS_DIR, {
    dotfiles: 'deny',
    index: false,
    maxAge: '1h',
  })
);

// Unmatched routes & centralized error handler
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
