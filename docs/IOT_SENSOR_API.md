# AQUANEX Phase 7 — Hardware & IoT Sensor Integration API Documentation

Base URL: `/api/v1`

---

## 1. Architecture & Reused / Added Database Models

- **Reused Models & Enums**:
  - `SensorDevice` (`sensor_devices`) — extended additively with `sensorType` (`WATER_FLOW`, `WATER_LEVEL`, `WATER_QUALITY`, `MULTI_PARAMETER`), `deviceStatus` (`ACTIVE`, `INACTIVE`, `MAINTENANCE`), `defaultUnit`, `tankHeightCm`, `tankCapacityLiters`, and `lastSeenAt`.
  - `SensorReading` (`sensor_readings`) — extended additively with `idempotencyKey` (`@unique`) and `ReadingSource` values `ACTUAL` and `SIMULATED` (preserving `MQTT`, `HTTP_WEBHOOK`, `MANUAL_CALIBRATION`, `SIMULATOR`).
  - `SensorParameter` (`PH`, `TURBIDITY`, `TDS`, `CHLORINE`, `FLOW_RATE`, `PRESSURE`, `WATER_LEVEL`, `TEMPERATURE`, `DISSOLVED_OXYGEN`) and `NotificationEventType.SENSOR_ALERT`.
- **New Models** (migration `20261215130500_phase7_iot_sensor_integration`):
  - `SensorThreshold` (`sensor_thresholds`) — Per-sensor, per-parameter operational thresholds (`minWarning`, `maxWarning`, `minCritical`, `maxCritical`, `maxDelta`, `continuousMinutes`, `unit`, `isActive`).
  - `SensorAlert` (`sensor_alerts`) — Deduplicated alert lifecycle (`ACTIVE` -> `ACKNOWLEDGED` -> `RESOLVED`), severity (`WARNING` | `CRITICAL`), `occurrenceCount`, `firstDetectedAt`, `lastDetectedAt`, `acknowledgedById`, `resolvedAt`.

---

## 2. ESP32 Device Authentication & Token Rotation

Device ingestion uses separate hardware credentials (never user JWTs):
- Required headers:
  - `x-device-id`: Registered `SensorDevice.assetId`
  - `x-device-token`: Raw device API token (verified via `crypto.timingSafeEqual` against SHA-256 `deviceTokenHash` in MySQL)
- Optional HMAC-SHA256 replay protection headers:
  - `x-device-timestamp`: Unix epoch seconds or ISO timestamp (must fall within `±IOT_REPLAY_WINDOW_SECONDS`, default `300s`)
  - `x-device-nonce`: Unique per-request nonce
  - `x-device-signature`: `HMAC_SHA256(deviceToken, "${timestamp}.${nonce}.${JSON.stringify(body)}")`
- **Token Rotation**: `POST /api/v1/sensors/:id/rotate-token` (Admin only) generates a new `aqx_dev_*` token, stores only its SHA-256 hash, returns the plaintext token once, and immediately invalidates the old token.

### Sample ESP32 Ingestion Flow (HTTPS POST `/api/v1/iot/readings`)
```json
{
  "sensorId": 1,
  "parameter": "FLOW_RATE",
  "value": 12.5,
  "unit": "LPM",
  "recordedAt": "2026-12-15T10:30:00Z",
  "source": "ACTUAL",
  "idempotencyKey": "esp32-001-1765794600"
}
```
> **Note:** Never hardcode production device tokens in firmware repositories. Store credentials in device NVS/flash provisioning and always use HTTPS in deployment.

---

## 3. ACTUAL vs SIMULATED Data & Hardware Notes

- `POST /api/v1/iot/readings` accepts only physical authenticated device readings (`ACTUAL`, `MQTT`, `HTTP_WEBHOOK`) and updates `lastSeenAt`.
- `POST /api/v1/iot/readings/simulate` (Admin JWT only) accepts `SIMULATED` / `SIMULATOR` readings without modifying physical `lastSeenAt`.
- **Tinkercad Limitation**: Tinkercad Circuits does not natively simulate ESP32 boards; use Arduino Uno for circuit logic verification and submit test values tagged `SIMULATED` via the simulation endpoint.
- **Operational Disclaimers**:
  - Flow measurements alone do not pinpoint the exact leaking pipe segment; they alert operators using the sensor's registered installation location and asset ID.
  - Basic water-quality indicators (`PH`, `TURBIDITY`, `TDS`, `CHLORINE`, `TEMPERATURE`, `DISSOLVED_OXYGEN`) do not certify drinking-water safety; alerts use `Warning reading` / `Critical reading` / `Requires inspection` wording and never auto-create confirmed leakage incidents.

---

## 4. API Endpoints

### Sensor Management (`/api/v1/sensors`) — JWT Protected
- `POST /api/v1/sensors` (`ADMIN`) — Register sensor & return one-time `deviceToken`.
- `GET /api/v1/sensors` (`ADMIN`, `LOCALITY_HEAD` own locality) — List sensors with computed `healthState`.
- `GET /api/v1/sensors/health/summary` (`ADMIN`) — System-wide connectivity summary.
- `GET /api/v1/sensors/:id` (`ADMIN`, `LOCALITY_HEAD` own locality) — Sensor details + thresholds.
- `PATCH /api/v1/sensors/:id` (`ADMIN`) — Update sensor config & tank dimensions.
- `PATCH /api/v1/sensors/:id/status` (`ADMIN`) — Set `ACTIVE` | `INACTIVE` | `MAINTENANCE` (syncs `isActive`).
- `POST /api/v1/sensors/:id/rotate-token` (`ADMIN`) — Rotate device token.
- `PUT /api/v1/sensors/:id/thresholds` (`ADMIN`) — Configure per-parameter warning/critical/delta/duration thresholds.
- `GET /api/v1/sensors/:id/readings` (`ADMIN`, `LOCALITY_HEAD`) — Paginated sensor reading history.
- `GET /api/v1/sensors/:id/latest` (`ADMIN`, `LOCALITY_HEAD`) — Latest reading.
- `GET /api/v1/sensors/:id/health` (`ADMIN`, `LOCALITY_HEAD`) — `ONLINE` | `OFFLINE` | `INACTIVE` | `MAINTENANCE` | `NEVER_CONNECTED` (inferred from `lastSeenAt` and `IOT_HEARTBEAT_TIMEOUT_SECONDS`).

### IoT Ingestion & Global Reading History
- `POST /api/v1/iot/readings` (Device Auth + Rate Limit) — Physical device reading ingestion with `idempotencyKey`.
- `POST /api/v1/iot/readings/simulate` (`ADMIN` JWT) — Controlled simulated reading ingestion.
- `GET /api/v1/readings` (`ADMIN`, `LOCALITY_HEAD` own locality) — Filter by `sensorId`, `localityId`, `parameter`, `source`, `startDate`, `endDate`, `page`, `limit`.

### Sensor Alerts (`/api/v1/sensor-alerts`)
- `GET /api/v1/sensor-alerts` (`ADMIN`, `LOCALITY_HEAD` own locality) — Filter by `sensorId`, `localityId`, `parameter`, `severity`, `status`.
- `GET /api/v1/sensor-alerts/:id` (`ADMIN`, `LOCALITY_HEAD` own locality) — Alert details.
- `PATCH /api/v1/sensor-alerts/:id/acknowledge` (`ADMIN`, `LOCALITY_HEAD` own locality) — Transitions `ACTIVE -> ACKNOWLEDGED`.

---

## 5. Known Limitations

- In-memory HMAC nonce replay cache and per-device sliding-window rate limiter are single-process only; horizontal scaling across multiple Node.js instances requires shared Redis storage.
- `ONLINE`/`OFFLINE` connectivity is inferred dynamically on query from `lastSeenAt` vs `IOT_HEARTBEAT_TIMEOUT_SECONDS`; proactive background offline notifications would require a scheduled worker/cron outside Phase 7 scope.
- Actual physical ESP32 hardware was not attached during automated verification; device requests were exercised via HTTP tests simulating authenticated ESP32 payloads.
