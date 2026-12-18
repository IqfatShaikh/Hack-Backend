# AQUANEX Database Architecture (Phase 1)

Normalized MySQL relational schema managed with Prisma ORM.

## Entity-Relationship Diagram

```mermaid
erDiagram
    localities ||--o{ users : "contains (locality_id)"
    users ||--o{ localities : "heads (locality_head_id)"
    localities ||--o{ incidents : "has"
    users ||--o{ incidents : "reports (reporter_id)"
    incidents ||--o{ incident_media : "has"
    users ||--o{ incident_media : "uploads (uploaded_by_id)"
    localities ||--o{ sensor_devices : "hosts"
    sensor_devices ||--o{ sensor_readings : "emits"
    incidents ||--o{ assignments : "dispatched via"
    users ||--o{ assignments : "assigned to (ground_team_id)"
    users ||--o{ assignments : "assigned by (assigned_by)"
    localities ||--o{ tanker_resources : "stations"
    localities ||--o{ tanker_bookings : "receives"
    users ||--o{ tanker_bookings : "requests (citizen_id)"
    tanker_resources ||--o{ tanker_bookings : "fulfills (allocated_tanker_id)"
    users ||--o{ notifications : "receives"
    users ||--o{ status_history : "logs (changed_by)"
    users ||--o{ refresh_tokens : "owns"
```

---

## Tables & Relationships Summary

| # | Table (`MySQL`) | Prisma Model | Primary Purpose | Key Foreign Keys |
|---|---|---|---|---|
| 1 | `users` | `User` | Stores accounts across all 4 roles (`ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM`, `CITIZEN`) | `locality_id -> localities.id` (`SET NULL`) |
| 2 | `localities` | `Locality` | Geographic water management zones | `locality_head_id -> users.id` (`SET NULL`) |
| 3 | `incidents` | `Incident` | Water leaks, contamination, pressure, or supply issues | `reporter_id -> users.id` (`RESTRICT`), `locality_id -> localities.id` (`RESTRICT`) |
| 4 | `incident_media` | `IncidentMedia` | Photos/videos/documents attached to an incident | `incident_id -> incidents.id` (`CASCADE`), `uploaded_by_id -> users.id` (`SET NULL`) |
| 5 | `sensor_devices` | `SensorDevice` | Registered IoT water quality & flow hardware | `locality_id -> localities.id` (`RESTRICT`) |
| 6 | `sensor_readings` | `SensorReading` | Time-series telemetry emitted by IoT devices | `device_id -> sensor_devices.id` (`CASCADE`) |
| 7 | `assignments` | `Assignment` | Field dispatch linking incidents to ground teams | `incident_id -> incidents.id` (`CASCADE`), `ground_team_id -> users.id` (`RESTRICT`), `assigned_by -> users.id` (`RESTRICT`) |
| 8 | `tanker_resources` | `TankerResource` | Water tanker fleet inventory and availability | `locality_id -> localities.id` (`RESTRICT`) |
| 9 | `tanker_bookings` | `TankerBooking` | Citizen water tanker delivery requests & allocations | `citizen_id -> users.id` (`RESTRICT`), `locality_id -> localities.id` (`RESTRICT`), `allocated_tanker_id -> tanker_resources.id` (`SET NULL`) |
| 10 | `notifications` | `Notification` | User alerts for incident, dispatch, tanker & sensor events | `recipient_id -> users.id` (`CASCADE`) |
| 11 | `status_history` | `StatusHistory` | Immutable audit log of workflow status transitions | `changed_by -> users.id` (`RESTRICT`) |
| 12 | `refresh_tokens` | `RefreshToken` | Hashed JWT refresh sessions with revocation support | `user_id -> users.id` (`CASCADE`) |

---

## Data Types, Integrity & Cascade Rules

### Precision & Temporal Types
- **GPS Coordinates (`latitude`, `longitude`)**: `DECIMAL(10, 7)` (~1.1 cm precision, avoids floating-point rounding drift).
- **Sensor Values (`sensor_readings.value`)**: `DECIMAL(12, 4)` (handles pH, turbidity, TDS, chlorine, flow rates, and pressure cleanly).
- **Tanker Volumes (`capacity`, `quantity`)**: `DECIMAL(10, 2)` (liters).
- **Dates & Times**:
  - `tanker_bookings.requested_date`: `DATE`
  - `tanker_bookings.requested_time`: `TIME(0)`
  - Lifecycle timestamps (`created_at`, `updated_at`, `recorded_at`, `received_at`, `assigned_at`, `completed_at`, `expires_at`, `revoked_at`): `DATETIME(3)` (millisecond precision without the 2038 limit of MySQL `TIMESTAMP`).

### Cascade Strategy
- **`CASCADE`**: Owned child data with no independent existence (`incident_media`, `sensor_readings`, `assignments` when an incident is deleted, `notifications`, `refresh_tokens`).
- **`SET NULL`**: Optional or decoupled associations (`users.locality_id`, `localities.locality_head_id`, `tanker_bookings.allocated_tanker_id`, `incident_media.uploaded_by_id`).
- **`RESTRICT`**: Historical/audit-critical parents (`incidents.reporter_id`, `assignments.ground_team_id`, `assignments.assigned_by`, `tanker_bookings.citizen_id`, `status_history.changed_by`, `localities` referenced by active operations). Accounts should be deactivated via `users.is_active = false` instead of hard deletion.

### Transactional Guarantees
Multi-step operations—such as updating an incident or tanker booking status while writing to `status_history` and dispatching `notifications`, or seeding interdependent records—must execute inside `prisma.$transaction(...)` so partial writes never leave inconsistent state.
