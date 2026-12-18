# AQUANEX Backend — Production Deployment Guide (Render + Managed MySQL)

**Project:** AQUANEX — AI-Powered Water Intelligence & Management  
**Target Platform:** Render Web Service (Node.js >= 20) + Managed Cloud MySQL 8.x  
**API Base Path:** `/api/v1`

---

## 1. Pre-Deployment Checklist

1. Ensure your Git repository (`main` branch) does **not** track `.env` or `uploads/` (verified via `.gitignore`).
2. Provision a managed MySQL 8.0+ database (e.g., Aiven, Railway, PlanetScale MySQL, AWS RDS, or Azure Database for MySQL) with TLS/SSL enabled and a non-root least-privilege database user.
3. Provision a Cloudinary account for persistent incident photo/video storage (required for production durability because Render's container filesystem is ephemeral).
4. Generate strong, distinct cryptographic secrets for JWT access and refresh signing:
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
   Run twice so `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are **unique** and >= 32 characters.

---

## 2. Render Web Service Configuration

A starter blueprint is included at repository root ([render.yaml](../../render.yaml)), or configure a Render Web Service manually using these exact values:

| Setting | Value |
|---|---|
| **Environment / Runtime** | `Node` (>= 20.0.0) |
| **Root Directory** | `backend` |
| **Build Command** | `npm ci && npm run prisma:generate && npm run prisma:deploy` |
| **Start Command** | `npm start` |
| **Health Check Path** | `/api/v1/health/ready` |
| **Auto-Deploy** | Enabled (`main` branch) after CI tests pass |

> **Important:** `npm run prisma:deploy` executes `prisma migrate deploy`, which applies pending SQL migrations safely without dropping tables or resetting data. Never configure `prisma migrate reset` or `prisma db push --force-reset` in production scripts.

---

## 3. Required Production Environment Variables

Configure these keys in the Render **Environment** dashboard (never commit secrets to Git):

### Required Core Variables
- `NODE_ENV=production`
- `PORT=5000` *(Render injects `PORT` dynamically; `env.js` reads `process.env.PORT` automatically)*
- `API_PREFIX=/api/v1`
- `TRUST_PROXY=1` *(Required behind Render's reverse proxy for accurate client IP rate limiting)*
- `DATABASE_URL="mysql://<APP_USER>:<STRONG_PASSWORD>@<MYSQL_HOST>:<PORT>/<DB_NAME>?sslaccept=strict"`
- `CORS_ORIGIN=https://<your-frontend-domain.example>` *(Comma-separated allowed origins; wildcard `*` is rejected by startup validation in production)*
- `JWT_ACCESS_SECRET=<64+ hex chars unique secret>`
- `JWT_REFRESH_SECRET=<64+ hex chars different secret>`
- `JWT_ACCESS_EXPIRES_IN=15m`
- `JWT_REFRESH_EXPIRES_IN=7d`
- `BCRYPT_SALT_ROUNDS=12`

### Persistent Media Storage (Recommended for Production)
- `CLOUDINARY_CLOUD_NAME=<cloud_name>`
- `CLOUDINARY_API_KEY=<api_key>`
- `CLOUDINARY_API_SECRET=<api_secret>`
- `CLOUDINARY_FOLDER=aquanex/incidents`

### Security, Rate Limiting & IoT Tuning
- `RATE_LIMIT_WINDOW_MS=900000` (15 minutes)
- `RATE_LIMIT_MAX_REQUESTS=300`
- `AUTH_RATE_LIMIT_WINDOW_MS=900000`
- `AUTH_RATE_LIMIT_MAX_REQUESTS=30`
- `IOT_HEARTBEAT_TIMEOUT_SECONDS=300`
- `IOT_REPLAY_WINDOW_SECONDS=300`
- `IOT_MAX_FUTURE_SKEW_SECONDS=120`
- `IOT_RATE_LIMIT_MAX_PER_MINUTE=120`

### Optional Future Integrations (Blank if unused)
- `RESEND_API_KEY=`
- `GEMINI_API_KEY=`

---

## 4. Database Initialization & Bootstrap Admin

1. Deploy or run migrations from CI/local against the production MySQL URL:
   ```bash
   cd backend
   npx prisma migrate deploy
   npx prisma migrate status
   ```
2. **Do NOT run `prisma/seed.js` directly with demo passwords in production** (`Aquanex@123` is strictly for local development). Instead, create the initial `ADMIN` account using a strong password hashed via bcrypt, then use the Admin API (`POST /api/v1/localities`, `POST /api/v1/users`) to onboard real Locality Heads and Ground Team staff.

---

## 5. ESP32 / Hardware Production Guidelines

1. Always point ESP32 firmware to `https://<your-render-service>.onrender.com/api/v1/iot/readings` over **HTTPS/TLS** (verify server certificate or root CA bundle on ESP32; never use plaintext HTTP on public networks).
2. Store each device's `x-device-token` and `assetId` (`x-device-id`) securely on the device (e.g., ESP32 NVS / Preferences) and never hardcode secrets into committed firmware repositories.
3. Prefer HMAC mode (`x-device-timestamp`, `x-device-nonce`, `x-device-signature` over `${timestamp}.${nonce}.${JSON.stringify(body)}`) and synchronize device RTC via NTP so timestamps stay within `IOT_REPLAY_WINDOW_SECONDS` (`300s`).
4. Keep single-instance scaling on Render unless replacing the in-memory `seenNonces` and rate-limit stores with Redis.

---

## 6. Post-Deployment Verification Steps

1. Confirm live health and DB readiness:
   - `GET https://<api-host>/api/v1/health` -> `200 OK` (`{ "success": true, "message": "AQUANEX backend is running" }`)
   - `GET https://<api-host>/api/v1/health/ready` -> `200 OK` (`{ "success": true, "data": { "status": "ok", "database": "connected", "environment": "production", ... } }`)
2. Verify `GET /api/v1/auth/me` without a token returns `401 Unauthorized` with an `X-Request-Id` header and `X-Content-Type-Options: nosniff`.
3. Verify disallowed CORS preflight/origin is blocked (`403`) while the production frontend origin succeeds.
4. Rotate any temporary setup credentials and confirm automated MySQL backups are active (see [DATABASE_BACKUP_RECOVERY.md](DATABASE_BACKUP_RECOVERY.md)).
