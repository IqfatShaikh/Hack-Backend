# AQUANEX Phase 3 — User & Locality Management API Documentation

Base URL: `/api/v1`

All endpoints below require `Authorization: Bearer <accessToken>`.

---

## Profile Endpoints (`/api/v1/users/me`)

| Method & Path | Allowed Roles | Description |
|---|---|---|
| `GET /api/v1/users/me` | All 4 roles | Returns the authenticated user's profile and assigned/headed locality |
| `PATCH /api/v1/users/me` | All 4 roles | Updates permitted self-service fields (`name`, `phone`). Attempting to pass `role`, `isActive`, or `localityId` returns `403 Forbidden`. |

---

## User Management Endpoints (`/api/v1/users`)

| Method & Path | Allowed Roles | Behavior & Filters |
|---|---|---|
| `GET /api/v1/users` | `ADMIN`, `LOCALITY_HEAD` | Supports `?role=`, `?localityId=`, `?isActive=`, and `?search=` (name, email, phone). `LOCALITY_HEAD` is strictly scoped to their own locality (`403` for other localities). |
| `POST /api/v1/users` | `ADMIN` | Controlled creation of `ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM`, and `CITIZEN` accounts (`localityId` required for `LOCALITY_HEAD` and `GROUND_TEAM`). |
| `GET /api/v1/users/:id` | `ADMIN`, `LOCALITY_HEAD` (same locality), Self | Fetches single user profile (`403` if Citizen/Ground Team requests another user or Locality Head requests another locality). |
| `PATCH /api/v1/users/:id` | `ADMIN` | Updates permitted user details (`name`, `phone`, `localityId`, `role`) inside a MySQL transaction and syncs `localities.localityHeadId` when needed. |
| `PATCH /api/v1/users/:id/status` | `ADMIN` | Activates or deactivates an account (`{ isActive }`). Deactivation revokes all active refresh tokens. Self-deactivation is blocked (`400`). |
| `PATCH /api/v1/users/:id/role` | `ADMIN` | Controlled role and locality reassignment inside a transaction. Self-downgrade is blocked (`400`). |

---

## Locality Management Endpoints (`/api/v1/localities`)

| Method & Path | Allowed Roles | Behavior & Data Visibility |
|---|---|---|
| `GET /api/v1/localities` | All 4 roles | `ADMIN`: all localities (supports `?search=`). Non-Admin roles: only their assigned/headed locality. |
| `POST /api/v1/localities` | `ADMIN` | Creates a new locality (`name`, `description?`, `localityHeadId?`). |
| `GET /api/v1/localities/:id` | All 4 roles (scoped) | `403` if non-Admin requests another locality. `ADMIN`/`LOCALITY_HEAD` see full member list; `GROUND_TEAM` sees basic locality info + active Ground Team roster (no emails/phones); `CITIZEN` sees basic locality info only. |
| `PATCH /api/v1/localities/:id` | `ADMIN` | Updates `name` and/or `description`. |
| `PATCH /api/v1/localities/:id/assign-head` | `ADMIN` | Transactionally assigns (or unassigns with `null`) an active `LOCALITY_HEAD` user to the locality and updates their `localityId`. |
