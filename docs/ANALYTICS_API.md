# AQUANEX Phase 8 — Dashboard & Analytics API Documentation

Base URL: `/api/v1/analytics`

All endpoints require `Authorization: Bearer <accessToken>` and enforce strict role and locality authorization.

---

## 1. Architecture & Database Reuse

Phase 8 requires **zero database schema changes**. All statistics are computed directly from existing MySQL tables via Prisma `count`, `groupBy`, `aggregate`, and parameterized `prisma.$queryRaw` queries:
- `User`, `Locality`
- `Incident`, `Assignment`, `StatusHistory`
- `TankerResource`, `TankerBooking`
- `SensorDevice`, `SensorReading`, `SensorThreshold`, `SensorAlert`, `Notification`

---

## 2. Timezone, Period Comparison & Data Accuracy Policies

- **Timezone**: All `DAILY`, `WEEKLY`, `MONTHLY`, and `CUSTOM` calendar windows and date buckets (`YYYY-MM-DD`) are evaluated in **UTC**.
- **Period-over-Period Comparison**: Computes `current`, `previous`, `difference`, and `percentageChange`. When `previous === 0`:
  - `current === 0` -> `percentageChange = 0`
  - `current > 0` -> `percentageChange = null` (avoids division by zero).
- **Incident Average Resolution Time**: Measured from `incidents.created_at` to the earliest `status_history.created_at` where `record_type = 'INCIDENT'` and `new_status = 'RESOLVED'` (excluding `REJECTED`, `DUPLICATE`, and incidents without a `RESOLVED` history row).
- **Tanker Delivered Quantity Limitation**: `TankerBooking` stores requested `quantity`; actual delivered volume is logged as text remarks in `StatusHistory.note` rather than a dedicated numeric column. Accordingly, analytics expose `totalRequestedQuantityLiters`, `deliveredBookingsRequestedQuantityLiters`, and `{ actualDeliveredQuantity: { available: false, reason: ... } }` rather than guessing from unstructured text.
- **Sensor Unit & Source Integrity**: Readings are always grouped by `(parameter, unit, source)`. `ACTUAL` and `SIMULATED` readings are tracked separately (`source=ACTUAL|SIMULATED|ALL`), and incompatible measurement units (`LPM` vs `M3/H`, `%` vs `CM`) are never averaged together. No combined drinking-water safety score is produced.

---

## 3. Endpoints by Role

### Admin (`/api/v1/analytics/admin/*`) — `ADMIN` only
- `GET /overview` — Users by role, localities, incident/tanker/sensor/alert counts, and water monitoring summary.
- `GET /incidents` — Status/type/locality distributions, repeated categories, resolution metrics, `reportedOverTime` & `resolvedOverTime` charts, paginated recent incidents.
- `GET /tankers` — Fleet availability, capacity, booking status/locality breakdowns, and time-series charts.
- `GET /sensors` — Connectivity states (`ONLINE`, `OFFLINE`, `NEVER_CONNECTED`, `INACTIVE`, `MAINTENANCE`), reading counts by source, and alert analytics (`topAlertingSensors`, `alertsOverTime`).
- `GET /water` — Water flow, water level, pressure, and individual water-quality indicator summaries + trends.
- `GET /localities` — Factual cross-locality comparison (incidents, bookings, sensor health, active alerts, and source/unit-separated reading summaries without subjective rankings).
- `GET /trends` — Period-over-period comparisons (`DAILY` | `WEEKLY` | `MONTHLY` | `CUSTOM`).

### Locality Head (`/api/v1/analytics/locality/*`) — `LOCALITY_HEAD` only (own locality)
- `GET /overview`, `GET /incidents`, `GET /tankers`, `GET /sensors`, `GET /water`, `GET /trends`
- Attempting to query another `?localityId=` returns `403 Forbidden`.

### Ground Team (`/api/v1/analytics/ground-team/*`) — `GROUND_TEAM` only
- `GET /overview` — Personal assignment counts, incident work status, and tanker delivery counts.
- `GET /assignments` — Paginated assigned incident tasks.
- `GET /performance` — `completedAssignments`, `averageCompletionHours` (`assigned_at` -> `completed_at`), `completedTankerDeliveries`, and `pendingWorkload` (no misleading peer rankings).
- `GET /deliveries` — Paginated assigned tanker deliveries.

### Citizen (`/api/v1/analytics/citizen/*`) — `CITIZEN` only
- `GET /overview` — Personal incident/booking counts, unread notifications count, and recent activity.
- `GET /incidents` — Paginated own incidents (excludes `internalNotes`).
- `GET /bookings` — Paginated own tanker bookings.
- `GET /locality-water` — Safe public water-monitoring summary strictly for the citizen's registered locality (excludes device credentials, internal acknowledgements, and safety certification claims).

---

## 4. Common Query Filters
`startDate`, `endDate`, `period` (`DAILY|WEEKLY|MONTHLY|CUSTOM`), `localityId`, `status`, `incidentType`, `parameter`, `source` (`ACTUAL|SIMULATED|ALL`), `page` (`1`), `limit` (`20`, max `100`).
