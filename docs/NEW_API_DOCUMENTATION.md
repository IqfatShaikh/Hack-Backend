# AQUANEX — New API Documentation (Milestones 1–5)

Base URL: `/api/v1` (All endpoints below require `Authorization: Bearer <JWT>`).

---

## 1. AI Risk Analysis (`/api/v1/ai`)

| Method | Endpoint | Roles | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/ai/incidents/:incidentId/analyze` | `ADMIN`, scoped `LOCALITY_HEAD` | Analyzes incident text/context via Gemini (or safe fallback) and saves an `AiRiskAnalysis` record (`201`). |
| `GET` | `/api/v1/ai/incidents/:incidentId/analysis` | `ADMIN`, scoped `LOCALITY_HEAD` | Lists AI risk analysis history for an incident (`200`). |
| `POST` | `/api/v1/ai/sensors/:sensorId/analyze` | `ADMIN`, scoped `LOCALITY_HEAD` | Analyzes recent telemetry & active alerts for unusual sensor patterns (`201`). |
| `GET` | `/api/v1/ai/analyses` | `ADMIN`, scoped `LOCALITY_HEAD` | Paginated AI analysis listing filtered by `incidentId`, `sensorDeviceId`, `reviewStatus`, `riskLevel`, `scope`. |
| `PATCH` | `/api/v1/ai/analyses/:analysisId/review` | `ADMIN` | Accepts/rejects an AI recommendation (`{ reviewStatus: "ACCEPTED"|"REJECTED", reviewNote, applySuggestedPriority }`). |

---

## 2. Public Pipeline Complaint Assistance (`/api/v1/public-complaints`)

| Method | Endpoint | Roles | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/public-complaints/authorities` | Authenticated | Returns verified official civic/water authority portals (`BWSSB`, `CPGRAMS`, `BMC_WATER`, `DJB`). |
| `POST` | `/api/v1/public-complaints` | `CITIZEN`, `ADMIN` | Creates tracking record linked optionally to owned `incidentId` (`201`; `409` duplicate). |
| `GET` | `/api/v1/public-complaints/my` | Authenticated | Lists citizen's own records (or all for Admin) filtered by `status`, `authorityCode`, `incidentId`. |
| `GET` | `/api/v1/public-complaints/:id` | Owner, scoped `LOCALITY_HEAD`, `ADMIN` | Fetches single public complaint record (`200` / `403`). |
| `PATCH` | `/api/v1/public-complaints/:id/reference` | Owner `CITIZEN`, `ADMIN` | Records user-submitted `externalReferenceNumber` (`NOT_SUBMITTED` -> `SUBMITTED`). |
| `PATCH` | `/api/v1/public-complaints/:id/follow-up` | Owner `CITIZEN`, `ADMIN` | Appends timestamped follow-up remarks and updates `lastFollowUpAt`. |
| `PATCH` | `/api/v1/public-complaints/:id/status` | Owner `CITIZEN`, `ADMIN` | Updates `submissionStatus` (requires `externalReferenceNumber` beyond `NOT_SUBMITTED`). |

---

## 3. Advanced Leakage Detection Extensions (`/api/v1/sensor-alerts`)

| Method | Endpoint | Roles | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/sensor-alerts/anomalies/history` | `ADMIN`, scoped `LOCALITY_HEAD` | Lists alert/anomaly history filtered by `anomalyType`, `humanReviewStatus`, `sensorId`, `localityId`, `severity`, `status`. |
| `GET` | `/api/v1/sensor-alerts/:id/suggested-incidents` | `ADMIN`, scoped `LOCALITY_HEAD` | Returns candidate open incidents in the same locality sorted by `distanceKm` (advisory only). |
| `PATCH` | `/api/v1/sensor-alerts/:id/review` | `ADMIN`, scoped `LOCALITY_HEAD` | Records human verification (`PENDING_REVIEW`, `CONFIRMED_ANOMALY`, `FALSE_POSITIVE`, `LINKED_TO_INCIDENT`), optional `suggestedIncidentId`, and `reviewNote`. |

---

## 4. Live Monitoring Dashboard (`/api/v1/monitoring`)

| Method | Endpoint | Roles | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/monitoring/overview` | `ADMIN`, `LOCALITY_HEAD`, `CITIZEN` | Unified polling snapshot (`pollIntervalSeconds: 15`) with sensor health, active alerts, and activity feed (`CITIZEN` receives sanitized locality summary). |
| `GET` | `/api/v1/monitoring/sensors/latest` | `ADMIN`, scoped `LOCALITY_HEAD` | Latest reading per sensor/parameter separating `latestActualReadings` and `latestSimulatedReadings`. |
| `GET` | `/api/v1/monitoring/alerts/active` | `ADMIN`, scoped `LOCALITY_HEAD` | Active `warningAlerts` and `criticalAlerts` counts and lists. |
| `GET` | `/api/v1/monitoring/activity` | `ADMIN`, scoped `LOCALITY_HEAD` | Unified chronological feed across incidents, assignments, and sensor alerts. |
| `GET` | `/api/v1/monitoring/localities/:localityId` | `ADMIN`, scoped `LOCALITY_HEAD` | Single-locality live monitoring snapshot (`403` across unauthorized localities). |

---

## 5. Nearby Community Reports (`/api/v1/incidents/nearby`)

- **GET** `/api/v1/incidents/nearby?latitude=12.9781&longitude=77.6409&radiusKm=5&category=PIPE_LEAK&limit=20`
- **Authorization:** Authenticated (non-Admin users restricted to permitted/assigned locality; cross-locality `localityId` returns `403`).
- **Response Data:** Sanitized public fields (`id`, `localityId`, `locality`, `category`, `priority`, `status`, `latitude`, `longitude`, `address`, `locationSource`, `createdAt`, `updatedAt`, `distanceKm`). Never includes `reporterId`, `internalNotes`, `media`, or `assignments`.
