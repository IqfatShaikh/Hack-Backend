# AQUANEX Phase 4 — Leakage & Damaged Pipe Management API Documentation

Base URL: `/api/v1`

All endpoints require `Authorization: Bearer <accessToken>`.

---

## Incident Status Workflow

Controlled transitions enforced server-side with `StatusHistory` audit logs:

```text
SUBMITTED ──► UNDER_REVIEW ──► ASSIGNED ──► IN_PROGRESS ──► AWAITING_VERIFICATION ──► RESOLVED ──► CLOSED
    │              │               │                               │
    ├──────────────┴───────────────┴──► REJECTED / DUPLICATE       └──► IN_PROGRESS (rework)
    └──► ASSIGNED (direct dispatch)
```

---

## Incident Endpoints (`/api/v1/incidents`)

| Method & Path | Allowed Roles | Description |
|---|---|---|
| `POST /api/v1/incidents` | All 4 roles | Submits a leakage/damaged-pipe report (`category`, `description`, `latitude`, `longitude`, `address`, `locationSource`: `GPS` \| `MANUAL`, `localityId?`). Media is optional. Records `SUBMITTED` history and notifies Locality Head. |
| `GET /api/v1/incidents` | All 4 roles (scoped) | `CITIZEN`: own reports only; `LOCALITY_HEAD`: own locality only; `GROUND_TEAM`: assigned incidents only; `ADMIN`: all incidents. Filters: `?localityId=`, `?status=`, `?priority=`, `?category=`, `?unresolvedOnly=true`, `?search=`. |
| `GET /api/v1/incidents/:id` | Scoped owner/assignee/Head/Admin | Full details including media, assignments, and complete `statusHistory`. Citizens do not see `internalNotes`. |
| `PATCH /api/v1/incidents/:id` | Citizen (pre-review), Locality Head (own locality), Admin | Citizen may edit basic fields only while `SUBMITTED` (`403` on priority/internalNotes/duplicateOfId). Locality Head/Admin can set `priority`, `internalNotes`, and `duplicateOfId`. |
| `PATCH /api/v1/incidents/:id/status` | `ADMIN`, `LOCALITY_HEAD` (own locality), `GROUND_TEAM` (assigned, `IN_PROGRESS` / `AWAITING_VERIFICATION` only) | Enforces valid transitions, records `StatusHistory`, and notifies Citizen on `RESOLVED` / `CLOSED` / `REJECTED` / `DUPLICATE`. |
| `POST /api/v1/incidents/:id/assign` | `ADMIN`, `LOCALITY_HEAD` (own locality) | Assigns an active `GROUND_TEAM` member from the same locality (`409` on duplicate active assignment). Updates incident status to `ASSIGNED` and notifies Ground Team. |
| `POST /api/v1/incidents/:id/media` | Scoped owner/assignee/Head/Admin | Multipart upload (`file`, `files`, or `media`). Supports JPEG/PNG/WEBP (max 10 MB) and MP4/MOV/WEBM (max 50 MB). Uses Cloudinary when configured, with local dev fallback and automatic asset rollback on DB failure. |

---

## Assignment & Field Inspection Endpoints (`/api/v1/assignments`)

| Method & Path | Allowed Roles | Description |
|---|---|---|
| `GET /api/v1/assignments` | `ADMIN`, `LOCALITY_HEAD` (own locality), `GROUND_TEAM` (own tasks) | Lists assignments with optional `?taskStatus=`, `?incidentId=`, `?groundTeamId=`, `?localityId=`. |
| `GET /api/v1/assignments/:id` | Scoped (`authorizeTaskAccess`) | Returns full assignment details, incident location/media, and inspection notes. |
| `PATCH /api/v1/assignments/:id/status` | Scoped (`authorizeTaskAccess`) | Controlled transitions (`ASSIGNED` -> `ACCEPTED` -> `EN_ROUTE` -> `ON_SITE` -> `COMPLETED` or `CANCELLED` by Head/Admin). Syncs incident status (`IN_PROGRESS` / `AWAITING_VERIFICATION` / `UNDER_REVIEW`) in a transaction. |
| `POST /api/v1/assignments/:id/inspection` | Scoped (`authorizeTaskAccess`) | Records `inspectionNotes`, optional `repairSummary`, `inspectedAt`, and optionally marks task `COMPLETED` (`markCompleted: true`) to move incident to `AWAITING_VERIFICATION` and notify Locality Head. |
