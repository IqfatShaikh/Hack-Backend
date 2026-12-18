# AQUANEX Backend — Production Readiness Checklist

## Security & Authentication
- [x] `bcrypt` password hashing (`BCRYPT_SALT_ROUNDS=12` outside test env); no plaintext password storage.
- [x] JWT access (`15m`) and refresh (`7d`) signing via dedicated env secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`).
- [x] Production startup validation (`assertProductionConfig`) rejects missing, `<32` char, identical, or placeholder secrets.
- [x] Refresh token SHA-256 hashing, rotation, reuse detection, logout revocation, and password-change session invalidation.
- [x] Deactivated accounts blocked at login and on active-request verification (`authenticate` checks MySQL `isActive`).
- [x] Role-based and locality/ownership-scoped access control enforced server-side across all 4 roles.
- [x] Rate limiting configured for `/api/v1/*` and stricter limits for `/api/v1/auth/*` + `/api/v1/iot/readings`.

## API & Express Hardening
- [x] `helmet()` security HTTP headers enabled (`X-Powered-By` disabled).
- [x] Strict `CORS_ORIGIN` validation (blocks `*` in production with credentials enabled).
- [x] Request body size limits (`1mb` JSON/URL-encoded; `10 MB` images / `50 MB` videos in Multer).
- [x] Magic-byte binary signature, extension, and path-traversal validation on file uploads.
- [x] `X-Request-Id` correlation headers + recursive sensitive-key log redaction (`sanitizeLogMeta`).
- [x] Production error handler suppresses stack traces and internal DB error messages.
- [x] `app.set('trust proxy', 1)` enabled in production for reverse-proxy deployments (Render).

## Database & Migrations
- [x] All queries use Prisma ORM or parameterized `Prisma.sql` templates (no dynamic string SQL concatenation).
- [x] All 5 Prisma migrations up to date; `npx prisma validate` and `npx prisma migrate status` clean.
- [x] Foreign keys, unique constraints, indexes, and transactional multi-table updates verified.
- [ ] **Operational Action Required on Go-Live:** Enable automated daily MySQL snapshots/PITR and create non-demo production Admin credentials.
- [ ] **Operational Action Required on Go-Live:** Configure `CLOUDINARY_*` credentials in Render so incident media does not rely on ephemeral container disk.

## IoT & Operations
- [x] Device tokens stored as SHA-256 hashes and verified with timing-safe comparison.
- [x] Device token rotation endpoint immediately invalidates prior tokens.
- [x] Optional HMAC-SHA256 timestamp + nonce replay validation implemented (single-process memory store).
- [x] `ACTUAL` hardware readings strictly separated from `SIMULATED`/`SIMULATOR` endpoints.
- [x] Readiness endpoint `GET /api/v1/health/ready` checks MySQL connectivity without exposing connection secrets.
- [x] Render blueprint (`render.yaml`) and deployment/backup docs prepared.
