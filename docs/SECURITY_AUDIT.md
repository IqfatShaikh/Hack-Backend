# AQUANEX Backend — Security Audit Report (Phase 9)

**Project:** AQUANEX — AI-Powered Water Intelligence & Management (Team QUBIX)  
**Scope:** Complete Backend Security & Production-Readiness Audit (`backend/`)  
**Stack:** Node.js (ESM JavaScript), Express.js, MySQL, Prisma ORM, JWT, bcrypt, Zod, Helmet, Multer, Cloudinary (optional)

---

## 1. Executive Summary

A full source-level security and reliability audit was conducted across authentication, authorization, Express middleware, MySQL/Prisma queries, IoT/ESP32 device ingestion, multipart file uploads, logging, and deployment configuration.

**Key Findings & Remediations Implemented in Phase 9:**
- **Rate Limiting Gap (High -> Fixed):** Previously only `POST /api/v1/iot/readings` had rate limiting. Added `src/middlewares/rateLimit.middleware.js` protecting all `/api/v1/*` routes (`RATE_LIMIT_MAX_REQUESTS`, default `300/15m`) and stricter throttling on `/api/v1/auth/register`, `/login`, `/refresh`, `/change-password` (`AUTH_RATE_LIMIT_MAX_REQUESTS`, default `30/15m`). Configured `app.set('trust proxy', 1)` in production for Render's reverse proxy.
- **Upload Signature Spoofing (High -> Fixed):** Previously `mediaStorage.service.js` relied solely on `file.mimetype` and Multer file size limits. Added magic-byte signature verification (`hasValidMagicBytes` for JPEG, PNG, WEBP, MP4/MOV `ftyp`, WEBM), original-filename path-traversal checks, extension-vs-MIME verification, non-empty buffer checks, and `path.basename` sanitization during local rollback deletion.
- **Production Startup Secret Enforcement (High -> Fixed):** Added `assertProductionConfig()` in `src/config/env.js` to fail startup when `NODE_ENV=production` is missing `DATABASE_URL`, uses `<32`-char JWT secrets, uses identical access/refresh secrets, contains placeholder secret strings (`replace_with_*`, `dev_*`, `test_*`), or configures wildcard `CORS_ORIGIN=*` with `credentials: true`.
- **Log Redaction & Correlation IDs (Medium -> Fixed):** Added `src/middlewares/requestContext.middleware.js` (`X-Request-Id` validation/generation) and recursive key redaction (`sanitizeLogMeta` in `src/utils/logger.js`) so passwords, JWTs, device tokens, API secrets, and database URLs are masked as `[REDACTED]` in logs.
- **Readiness Endpoint Sanitization (Medium -> Fixed):** Updated `src/services/health.service.js` so `GET /api/v1/health/ready` reports `{ status, database, environment, timestamp, uptimeSeconds }` and maps database failures to `503 Service Unavailable` without leaking connection strings or stack traces.

---

## 2. Vulnerability & Risk Classification Matrix

| Area | Control Inspected | Risk Before Fix | Remediation / Current Status | Verification Scope |
|---|---|---|---|---|
| **Auth** | Password hashing | Low (Verified) | `bcrypt` hashing via `src/utils/password.js`; plain passwords never persisted or logged. | Verified in `auth.service.js` + automated tests. |
| **Auth** | JWT & refresh rotation | Low (Verified) | Short-lived access tokens (`15m`), SHA-256 hashed refresh tokens in `refresh_tokens`, family revocation on token reuse and password change. | Verified in `auth.test.js` & `phase9.test.js`. |
| **Auth** | Brute-force & credential stuffing | **High** | Added `authRateLimiter` (`429 Too Many Requests` + `Retry-After`) on register/login/refresh/change-password. | Verified in `phase9.test.js` (single-process). |
| **Auth** | Production secret strength | **High** | `assertProductionConfig()` enforces `>=32` chars, distinctness, and non-placeholder JWT secrets when `NODE_ENV=production`. | Verified via unit assertions & `spawnSync` failure check. |
| **AuthZ** | RBAC & locality/ownership scoping | Low (Verified) | Server-side `req.user` (`authenticate`) + `authorizeRoles`, `authorizeLocalityScope`, `authorizeTaskAccess`, `preventSelfPrivilegeChange`, plus service-level scoping across Phases 3–8. | Verified across Phases 2–9 integration tests. |
| **API** | Headers, CORS, body size, errors | **Medium** | `helmet()` enabled, `X-Powered-By` disabled, `1mb` JSON/URL-encoded cap, explicit CORS origins enforced in prod, stack traces hidden in prod. | Verified in `phase9.test.js`. |
| **API** | Traceability & log hygiene | **Medium** | `X-Request-Id` correlation header + `sanitizeLogMeta()` log scrubbing. | Verified in `phase9.test.js`. |
| **Database** | SQL injection & query safety | Low (Verified) | Prisma ORM + parameterized `Prisma.sql` tagged template literals in analytics & `FOR UPDATE` IoT lock; zero `$queryRawUnsafe`/`$executeRawUnsafe`. | Static scan across `backend/src/**/*.js` + `phase9.test.js`. |
| **IoT / ESP32** | Device auth, spoofing, replay, SIM separation | Low (Verified) | SHA-256 `deviceTokenHash` (`crypto.timingSafeEqual`), sensor-to-device binding, optional HMAC-SHA256 + timestamp/nonce replay window, idempotency keys, `ACTUAL` vs `SIMULATED` endpoint split. | Verified in `phase7.test.js` & `phase9.test.js`. |
| **Uploads** | Spoofed MIME & path traversal | **High** | Added binary magic-byte header validation, extension matching, filename traversal rejection, 10 MB image / 50 MB video caps, rollback on DB failure. | Verified in `phase4.test.js` & `phase9.test.js`. |

---

## 3. Known Architectural & Operational Limitations (Documented)

1. **Single-Process In-Memory Rate Limiter & HMAC Nonce Cache:** Both `src/middlewares/rateLimit.middleware.js` and `src/middlewares/deviceAuth.middleware.js` (`seenNonces`, `rateBuckets`) store state in process memory. This works reliably for a single Render web service instance, but does **not** synchronize counters or replay protection across multiple horizontal instances. For multi-instance scaling, introduce Redis or upstream edge throttling.
2. **Ephemeral Local Filesystem on Cloud Hosts (Render):** When `CLOUDINARY_*` env vars are unset, `mediaStorage.service.js` falls back to `backend/uploads/incidents/`. Render's local disk is ephemeral across deploys/restarts. Configure Cloudinary in production so incident media persists safely.
3. **Resend & Gemini Optional Integrations:** Currently neither email delivery (`RESEND_API_KEY`) nor AI services (`GEMINI_API_KEY`) are wired into active controllers/dependencies. Optional env placeholders are documented in `.env.example` for future integration without bloating runtime dependencies.
4. **Formal Testing Boundary:** Verification consists of automated `node --test` integration tests against local MySQL (`localhost:3306`) and Node startup checks. No external manual penetration test or physical ESP32 hardware load test has been executed inside this audit environment.
