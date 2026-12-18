# AQUANEX Phase 5 — Water Tanker Booking Management API Documentation

Base URL: `/api/v1`

All endpoints require `Authorization: Bearer <accessToken>`.

---

## 1. Reused Database Models & Approved Schema Change

- **Reused Models**: `TankerResource` (`tanker_resources`), `TankerBooking` (`tanker_bookings`), `StatusHistory` (`status_history` using `TANKER_BOOKING` & `TANKER_RESOURCE`), `Notification` (`notifications` using `TANKER_BOOKED`, `TANKER_DISPATCHED`, `TANKER_DELIVERED`, `SYSTEM`).
- **Approved Additive Change** (migration `20261215123800_phase5_tanker_ground_team_assignment`):
  - Added `assignedGroundTeamId Int? @map("assigned_ground_team_id")` on `TankerBooking` referencing `User(id)` (`ON DELETE SET NULL ON UPDATE CASCADE`), indexed by `idx_tanker_bookings_team_status`, with inverse relation `assignedTankerDeliveries` on `User`.

---

## 2. Booking Lifecycle & Controlled Transitions

```text
PENDING ──► APPROVED ──► DISPATCHED ──► DELIVERED (terminal)
   │           │             │
   ├──► REJECTED (terminal)  └──► CANCELLED (Admin only, terminal)
   └──► CANCELLED (terminal)
```

| Current Status | Next Status | Authorized Role(s) |
|---|---|---|
| `PENDING` | `APPROVED` | `LOCALITY_HEAD` (own locality), `ADMIN` |
| `PENDING` | `REJECTED` | `LOCALITY_HEAD` (own locality), `ADMIN` |
| `PENDING` | `CANCELLED` | Booking `CITIZEN`, `ADMIN` |
| `APPROVED` | `DISPATCHED` | `LOCALITY_HEAD` (own locality), `ADMIN`, Assigned `GROUND_TEAM` |
| `APPROVED` | `CANCELLED` | Booking `CITIZEN`, `LOCALITY_HEAD` (own locality), `ADMIN` |
| `DISPATCHED` | `DELIVERED` | Assigned `GROUND_TEAM` only |
| `DISPATCHED` | `CANCELLED` | `ADMIN` only (with reason) |

---

## 3. Tanker Fleet Endpoints (`/api/v1/tankers`)

| Method & Path | Allowed Roles | Description |
|---|---|---|
| `POST /api/v1/tankers` | `ADMIN` | Register a tanker (`tankerName` unique, `capacity > 0`, `tankerType`, `localityId`, `availabilityStatus?`). Logs `TANKER_RESOURCE` history. |
| `GET /api/v1/tankers` | `ADMIN`, `LOCALITY_HEAD` | List tankers (`LOCALITY_HEAD` scoped to own locality). Supports `?localityId=`, `?tankerType=`, `?availabilityStatus=`, `?allocatedOnly=true`, `?search=`. |
| `GET /api/v1/tankers/availability` | All 4 roles (scoped) | Lists `AVAILABLE` tankers without overlapping active bookings. Supports `?localityId=`, `?tankerType=`, `?minCapacity=`. |
| `GET /api/v1/tankers/:id` | `ADMIN`, `LOCALITY_HEAD` (own locality) | Tanker details, recent bookings, and `TANKER_RESOURCE` status history. |
| `PATCH /api/v1/tankers/:id` | `ADMIN` | Updates `tankerName`, `capacity`, `tankerType`, or `localityId` (blocks locality change/insufficient capacity while actively allocated). |
| `PATCH /api/v1/tankers/:id/status` | `ADMIN` | Updates `availabilityStatus` (`AVAILABLE`, `DISPATCHED`, `MAINTENANCE`, `INACTIVE`). Blocks disabling an actively allocated tanker (`409`). |

### Example: Register Tanker (`POST /api/v1/tankers`)
```json
{
  "tankerName": "AQX-TANKER-05",
  "capacity": 10000,
  "tankerType": "POTABLE",
  "localityId": 1
}
```

---

## 4. Booking Endpoints (`/api/v1/bookings`)

| Method & Path | Allowed Roles | Description |
|---|---|---|
| `POST /api/v1/bookings` | `CITIZEN`, `ADMIN` | Creates booking in `PENDING` status (`quantity`, `tankerType`, `deliveryAddress`, `requestedDate`, `requestedTime`, `reason`, optional `latitude`/`longitude`, `localityId`). Logs `TANKER_BOOKING` history and notifies Locality Head. |
| `GET /api/v1/bookings` | All 4 roles (scoped) | `CITIZEN`: own bookings; `LOCALITY_HEAD`: own locality; `GROUND_TEAM`: assigned deliveries; `ADMIN`: all localities. Supports `?localityId=`, `?status=`, `?requestedDate=`, `?search=`. |
| `GET /api/v1/bookings/:id` | Scoped owner/assignee/Head/Admin | Full booking details + ordered `statusHistory` + `bookingReference`. |
| `PATCH /api/v1/bookings/:id` | `CITIZEN` (own), `ADMIN` | Updates address, coordinates, date, time, quantity, or reason while `PENDING`. |
| `POST /api/v1/bookings/:id/approve` | `LOCALITY_HEAD` (own locality), `ADMIN` | Transitions `PENDING -> APPROVED` and notifies Citizen. |
| `POST /api/v1/bookings/:id/reject` | `LOCALITY_HEAD` (own locality), `ADMIN` | Transitions `PENDING -> REJECTED` with required `reason`. Never reserves a tanker. |
| `POST /api/v1/bookings/:id/assign` | `LOCALITY_HEAD` (own locality), `ADMIN` | Transactionally allocates an `AVAILABLE` same-locality tanker (`quantity <= capacity`, no overlapping active booking, atomic conditional update) and optionally assigns an active same-locality `GROUND_TEAM` user. |
| `POST /api/v1/bookings/:id/dispatch` | `LOCALITY_HEAD`, `ADMIN`, Assigned `GROUND_TEAM` | Transitions `APPROVED -> DISPATCHED` (requires allocated tanker) and notifies Citizen. |
| `POST /api/v1/bookings/:id/delivery` | Assigned `GROUND_TEAM` only | Validates `deliveredQuantity` (`> 0`, `<= requested quantity` & `<= capacity`) and `remarks`, transitions `DISPATCHED -> DELIVERED`, releases tanker availability if no other active booking holds it, and notifies Citizen + Locality Head. |
| `POST /api/v1/bookings/:id/cancel` | `CITIZEN`, `LOCALITY_HEAD`, `ADMIN` | Cancels eligible booking with required `reason` and releases tanker availability if unused elsewhere. |
| `GET /api/v1/bookings/:id/history` | Scoped owner/assignee/Head/Admin | Returns ordered `StatusHistory` entries (`recordType = TANKER_BOOKING`). |

### Example: Create Booking (`POST /api/v1/bookings`)
```json
{
  "tankerType": "POTABLE",
  "quantity": 4500,
  "deliveryAddress": "88, 1st Stage, Indiranagar Zone 4",
  "latitude": 12.9788,
  "longitude": 77.6411,
  "requestedDate": "2026-12-22",
  "requestedTime": "14:00",
  "reason": "Emergency household potable water supply."
}
```

### Example: Confirm Delivery (`POST /api/v1/bookings/:id/delivery`)
```json
{
  "deliveredQuantity": 4500,
  "remarks": "Delivered full 4500L into rooftop sump; citizen acknowledged."
}
```

---

## 5. Error Responses & Business Rules

- `400 Bad Request`: Validation failures (negative/zero quantities, invalid date/time/coordinates, invalid status transition, quantity exceeding tanker capacity, excessive delivered quantity, cross-locality Ground Team).
- `401 Unauthorized`: Missing or invalid JWT access token.
- `403 Forbidden`: Cross-locality access, unauthorized Citizen/Ground Team actions, or accessing another user's booking.
- `404 Not Found`: Missing tanker, booking, locality, or user.
- `409 Conflict`: Duplicate tanker name, double allocation on the same booking, overlapping active booking on the same tanker, or disabling an actively allocated tanker.
