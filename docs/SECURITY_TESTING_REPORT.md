# AQUANEX — Security Testing Report

**Scope:** Authentication, Authorization, Input/Query Security, File Uploads, IoT Device Security, Rate Limiting, CORS, Error Handling & Production Hardening (`tests/phase9.test.js`, `tests/qa_e2e_regression.test.js`, `tests/auth.test.js`, `tests/phase7.test.js`).

---

## 1. Authentication & Session Security Testing

- **Password Hashing:** `bcrypt` (`saltRounds: 12` in non-test environments) verified via `auth.service.js`; `passwordHash` is omitted in all response selects (`USER_SAFE_SELECT`) and verified absent from `/api/v1/users` and `/api/v1/auth/me` JSON payloads.
- **Public Registration Lock:** Attempting `POST /api/v1/auth/register` with `role: 'ADMIN'` is blocked (`400`/`403`) with zero account rows inserted.
- **JWT Verification & Tampering:** Missing Bearer headers, malformed tokens, expired tokens, and signature-tampered JWTs all return `401 Unauthorized`.
- **Refresh Token Rotation & Reuse Detection:** Presenting an already-rotated refresh token triggers `401` and revokes the user's remaining active refresh token family; changing password revokes active refresh sessions immediately.
- **Account Deactivation Enforcement:** Deactivated users (`isActive: false`) fail both `POST /api/v1/auth/login` and active Bearer-token requests (`403 Forbidden`).

---

## 2. Authorization & Data Isolation Testing

- **Four-Role RBAC Verification:** `ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM`, and `CITIZEN` permissions tested across Users, Localities, Incidents, Assignments, Tankers, Bookings, Notifications, Sensors, IoT Simulation, and Analytics endpoints (`403 Forbidden` on privilege boundary crossings).
- **Cross-Locality & IDOR Isolation:**
  - `LOCALITY_HEAD` blocked (`403`) from viewing/modifying users, localities, incidents, bookings, sensors, alerts, or analytics outside their headed locality.
  - `GROUND_TEAM` blocked (`403`) from accessing unassigned incidents, unrelated assignment tasks, or unrelated tanker deliveries.
  - `CITIZEN` blocked from reading/updating other citizens' incidents (`403`), bookings (`403`), and private notifications (`404`).
  - Self-privilege modification (`PATCH /api/v1/users/me` with `role`/`isActive`/`localityId`) rejected (`403`).

---

## 3. Input Validation & SQL Injection Safety

- **SQL Injection Neutralization:** All database access uses Prisma ORM builders or parameterized `Prisma.sql` tagged template literals. A static search across `backend/src/**/*.js` confirmed zero `$queryRawUnsafe` or `$executeRawUnsafe` usages. Injection payloads such as `' OR '1'='1'; DROP TABLE users;--` in search queries execute safely as literal filter parameters (`200 OK` without SQL errors).
- **Zod Strict Request Schemas:** Reject empty bodies `{}` (`400`), oversized pagination limits (`limit=500` -> `400`), invalid IDs (`abc`, `-5`, `0` -> `400`), invalid dates (`2026-02-30`), unpaired coordinates (`400`), and disallowed body fields (`.strict()`).

---

## 4. File Upload & Media Security

- **Magic-Byte Signature Enforcement:** Verified rejection (`400`) of spoofed `image/png` containing `<script>alert(1)</script>` and spoofed `image/jpeg` containing PE executable (`MZ`) header bytes.
- **Filename & Extension Validation:** Verified rejection (`400`) of extension mismatch (`malware.exe` declared as `image/png`) and path-traversal/null-byte filenames (`../../evil.png`, `sub\evil.png`, `null\0byte.png`).
- **Rollback Safety:** `incident.service.js` rolls back stored assets via `deleteStoredAsset()` if the MySQL `incidentMedia` transaction fails; `deleteStoredAsset()` uses `path.basename()` for safe local cleanup.

---

## 5. IoT / ESP32 Authentication & Ingestion Security

- **Credential Secrecy:** `deviceTokenHash` is stored as SHA-256 hex digest and verified via `crypto.timingSafeEqual`; never returned in sensor read endpoints (`GET /api/v1/sensors`, `GET /api/v1/sensors/:id`). Raw tokens are returned once at provisioning and rotation.
- **Sensor Binding & Status Checks:** Cross-sensor spoofing (`x-device-id` A submitting for `sensorId` B) fails (`403`); `INACTIVE` and `MAINTENANCE` sensors fail (`403`); rotated old token fails immediately (`401`).
- **Replay & Separation:** Replaying an HMAC-signed request with the same `x-device-nonce` fails (`401`); unreasonable future timestamps (`recordedAt` +24h) fail (`400`); duplicate `idempotencyKey` requests return `200 duplicate: true` without extra rows. Hardware endpoint rejects `SIMULATED` source (`400`); Admin simulation rejects `ACTUAL` source (`400`).

---

## 6. Rate Limiting, CORS, Logging & Production Guardrails

- **Rate Limiting:** Auth brute-force attempts exceeding threshold trigger `429 Too Many Requests` with `Retry-After` and `RateLimit-*` headers (`phase9.test.js`). *(Single-process in-memory store limitation documented in [SECURITY_AUDIT.md](SECURITY_AUDIT.md).)*
- **CORS & Security Headers:** Disallowed browser origins blocked (`403`), configured origins allowed (`http://localhost:3000`); `helmet()` sets `X-Content-Type-Options: nosniff` and omits `X-Powered-By`.
- **Log Redaction & Correlation IDs:** `X-Request-Id` sanitized against CRLF/invalid tokens; `sanitizeLogMeta()` masks `password`, `accessToken`, `deviceToken`, `apiSecret`, and `databaseUrl` as `[REDACTED]`.
- **Production Startup Guard:** `assertProductionConfig()` rejects missing `DATABASE_URL`, `<32`-char or placeholder or identical JWT secrets, and wildcard `CORS_ORIGIN=*` when `NODE_ENV=production` (verified via child process exit non-zero check and live `NODE_ENV=production` health probe).
