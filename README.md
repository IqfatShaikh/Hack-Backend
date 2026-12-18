# AQUANEX Backend

AI-Powered Water Intelligence & Management Platform — REST API Backend.

## Implemented Phases

- **Phase 0:** Express.js foundation, Helmet, CORS, centralized error handling, standardized `ApiResponse`, and health endpoints.
- **Phase 1:** Normalized 12-table MySQL relational database via Prisma ORM + transactional `seed.js`.
- **Phase 2:** JWT access & refresh-token authentication, `bcrypt` password hashing, Zod validation, and RBAC/scope middleware.
- **Phase 3:** Role-scoped User, Profile, and Locality management APIs.
- **Phase 4:** Leakage & Damaged Pipeline Incident Management, controlled status workflow, Ground Team assignments & inspections, and protected image/video uploads (Cloudinary / local fallback).
- **Phase 5:** Water Tanker Fleet & Booking Management, transactional allocation & overlap prevention, Ground Team delivery confirmation, availability release, and audit/notification integration.
- **Phase 6:** Centralized Notification Management, pagination/filtering/search, unread counts, soft-archiving, and Admin audience-targeted announcements.
- **Phase 7:** Hardware & IoT Sensor Integration with ESP32 API-key/HMAC device auth, token rotation, ACTUAL/SIMULATED ingestion, configurable thresholds, deduplicated alert lifecycle, and inferred heartbeat health monitoring.
- **Phase 8:** Role-Based Dashboard & Analytics across Incidents, Tankers, IoT Sensors, Water Monitoring, Locality Comparisons, and UTC Period Trends.
- **Phase 9:** Final Security Hardening, Auth & API Rate Limiting, Magic-Byte Upload Verification, Log Redaction, Production Env Enforcement, and Render Deployment Readiness.

## Tech Stack

- **Runtime:** Node.js (ES6+ Modules)
- **Framework:** Express.js
- **Database:** MySQL
- **ORM:** Prisma ORM
- **Auth & Validation:** `jsonwebtoken`, `bcrypt`, `zod`
- **Upload & Storage:** `multer`, `cloudinary` (optional)

## Project Structure

```text
backend/
├── docs/                # Architecture & API documentation
├── prisma/
│   ├── migrations/      # MySQL Prisma migrations
│   ├── schema.prisma    # 12-table normalized MySQL schema
│   └── seed.js          # Transactional development seed
├── src/
│   ├── config/          # Environment, CORS, and Prisma/MySQL database setup
│   ├── constants/       # HTTP status codes, roles, and standardized messages
│   ├── controllers/     # Thin HTTP request handlers
│   ├── middlewares/     # auth, role/scope, Zod validation, error & 404 handlers
│   ├── routes/          # Versioned API route definitions (/api/v1)
│   ├── services/        # Business logic & transactional Prisma operations
│   ├── utils/           # ApiError, ApiResponse, asyncHandler, jwt, password, logger
│   ├── validations/     # Zod request schemas
│   ├── app.js           # Express app & middleware pipeline
│   └── server.js        # Server bootstrap & graceful shutdown
├── tests/               # Automated integration tests (node --test)
├── .env
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

## Setup & Installation

```bash
cd backend
npm install
cp .env.example .env
```

Update `DATABASE_URL` and JWT secrets in `.env`, then apply migrations and seed development data:

```bash
npm run prisma:generate
npx prisma migrate deploy
npm run prisma:seed
```

## Running the Server

```bash
# Development mode (auto-reload with nodemon)
npm run dev

# Production mode
npm start
```

## Documentation

- [Database Architecture](docs/DATABASE_ARCHITECTURE.md)
- [Phase 2 Authentication API](docs/AUTH_API.md)
- [Phase 3 User & Locality Management API](docs/USER_LOCALITY_API.md)
- [Phase 4 Leakage & Damaged Pipe API](docs/INCIDENT_API.md)
- [Phase 5 Water Tanker Booking API](docs/TANKER_BOOKING_API.md)
- [Phase 6 Notification Management API](docs/NOTIFICATION_API.md)
- [Phase 7 IoT Sensor Integration API](docs/IOT_SENSOR_API.md)
- [Phase 8 Dashboard & Analytics API](docs/ANALYTICS_API.md)
- [Phase 9 Security Audit Report](docs/SECURITY_AUDIT.md)
- [Phase 9 Production Deployment Guide](docs/PRODUCTION_DEPLOYMENT.md)
- [Phase 9 Database Backup & Recovery](docs/DATABASE_BACKUP_RECOVERY.md)
- [Phase 9 Production Readiness Checklist](docs/PRODUCTION_READINESS_CHECKLIST.md)
- [Backend Testing & QA Report](docs/BACKEND_TESTING_REPORT.md)
- [API Testing Matrix](docs/API_TESTING_MATRIX.md)
- [Security Testing Report](docs/SECURITY_TESTING_REPORT.md)
- [Backend Coverage Report](docs/BACKEND_COVERAGE_REPORT.md)
- [New Features Implementation](docs/NEW_FEATURES_IMPLEMENTATION.md)
- [New API Documentation](docs/NEW_API_DOCUMENTATION.md)
- [New Database Changes](docs/NEW_DATABASE_CHANGES.md)
- [New Features Test Report](docs/NEW_FEATURE_TEST_REPORT.md)
- [Voice Assistant Architecture](docs/VOICE_ASSISTANT_ARCHITECTURE.md)
- [Voice Assistant API](docs/VOICE_ASSISTANT_API.md)
- [Voice Assistant Setup](docs/VOICE_ASSISTANT_SETUP.md)
- [Voice Assistant Test Report](docs/VOICE_ASSISTANT_TEST_REPORT.md)

## Testing

```bash
npm test
```
