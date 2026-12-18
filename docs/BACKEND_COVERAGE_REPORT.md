# AQUANEX — Backend Test Coverage Report

**Coverage Basis:** Executed `node:test` integration, security, concurrency, and regression test cases (no external code-coverage instrumentation package is installed in `package.json`, so no synthetic percentage is claimed).

---

## 1. Executed Test Suite Breakdown (39 Total Test Cases)

| Test File | Phase / Scope | Test Cases | Passed | Failed | Skipped |
|---|---|---|---|---|---|
| `tests/health.test.js` | Phase 0 Health & 404 | 2 | 2 | 0 | 0 |
| `tests/auth.test.js` | Phase 2 Auth & RBAC | 7 | 7 | 0 | 0 |
| `tests/phase3.test.js` | Phase 3 Users & Localities | 4 | 4 | 0 | 0 |
| `tests/phase4.test.js` | Phase 4 Incidents, Assignments & Media | 3 | 3 | 0 | 0 |
| `tests/phase5.test.js` | Phase 5 Tankers & Bookings | 3 | 3 | 0 | 0 |
| `tests/phase6.test.js` | Phase 6 Notifications & Announcements | 3 | 3 | 0 | 0 |
| `tests/phase7.test.js` | Phase 7 IoT Devices, Readings & Alerts | 3 | 3 | 0 | 0 |
| `tests/phase8.test.js` | Phase 8 Role Dashboards & Analytics | 2 | 2 | 0 | 0 |
| `tests/phase9.test.js` | Phase 9 Security, Rate Limit & Upload Hardening | 6 | 6 | 0 | 0 |
| `tests/qa_e2e_regression.test.js` | Full QA E2E, Concurrency Locks, 9 IoT Params & Perf | 6 | 6 | 0 | 0 |
| **Total** | **Phases 0–9 + QA Regression** | **39** | **39** | **0** | **0** |

---

## 2. Functional & Risk Coverage Summary

- **API Route Coverage:** All **14 route modules** mounted under `/api/v1` (`health`, `auth`, `users`, `localities`, `incidents`, `assignments`, `tankers`, `bookings`, `notifications`, `sensors`, `iot`, `readings`, `sensor-alerts`, `analytics`) are exercised with live MySQL queries.
- **Role-Based Access Coverage:** Every role (`ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM`, `CITIZEN`) + device authentication (`x-device-id` / `x-device-token` + optional HMAC) verified for both positive access and cross-role / cross-locality / cross-user denial.
- **Business Logic & State Machine Coverage:**
  - Incident transitions across `SUBMITTED`, `UNDER_REVIEW`, `ASSIGNED`, `IN_PROGRESS`, `AWAITING_VERIFICATION`, `RESOLVED`, `CLOSED`, `REJECTED`, and `DUPLICATE` + `StatusHistory`.
  - Booking transitions across `PENDING`, `APPROVED`, `DISPATCHED`, `DELIVERED`, `CANCELLED`, `REJECTED`, paired coordinate checks, `hasCoordinates` metadata, and tanker availability release.
  - Notification lifecycle (`read`, `read-all`, `archive`, announcement preview, targeting, and 60-second duplicate prevention).
  - IoT ingestion across **all 9** `SensorParameter` enum values (`PH`, `TURBIDITY`, `TDS`, `CHLORINE`, `FLOW_RATE`, `PRESSURE`, `WATER_LEVEL`, `TEMPERATURE`, `DISSOLVED_OXYGEN`), `ACTUAL` vs `SIMULATED` isolation, threshold warning/critical escalation, recovery resolution, and confirmation of zero auto-created incidents.
- **Concurrency & Database Integrity Coverage:**
  - Prisma transaction commit & rollback atomicity, FK constraint errors (`P2003`), unique constraint conflicts (`P2002`), MySQL index presence checks (`INFORMATION_SCHEMA.STATISTICS`), and idempotent re-execution of `prisma/seed.js`.
  - Row-level `FOR UPDATE` serialization verified under concurrent requests for incident assignment, incident status transitions, and double-tanker booking allocation.
- **Error Handling & Resilience Coverage:** Validation errors (`400`), malformed JSON (`400`), oversized payload (`413`), rate limits (`429`), conflict locks (`409`), DB outage readiness check (`503` without DB URL leak), and production startup rejection on weak JWT secrets / wildcard CORS.

---

## 3. Remaining Coverage Gaps / External Boundaries

1. **Line/Branch Instrumentation:** No `c8` or `istanbul/nyc` coverage threshold runner is configured in `package.json`; coverage metrics above reflect functional scenario execution rather than V8 line coverage percentages.
2. **External Third-Party Live Calls:** Live Cloudinary upload/destroy network calls, Resend email dispatch, Gemini API calls, physical ESP32 hardware transmission, and live Render cloud hosting cannot be executed in this offline local MySQL environment and remain unverified externally.
3. **Multi-Instance Horizontal Scaling:** Rate limiting and HMAC replay nonces are stored per Node.js process (`Map`), so multi-node distributed race/rate-limit behavior was not tested (single-process only).
