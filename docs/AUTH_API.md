# AQUANEX Phase 2 — Authentication & Authorization API Documentation

Base URL: `/api/v1`

---

## Authentication Endpoints (`/api/v1/auth`)

### 1. Register Citizen (Public)
- **POST** `/api/v1/auth/register`
- **Auth**: Public
- **Security**: Always creates `CITIZEN` role. Passing privileged `role` values (`ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM`) is rejected (`400 Bad Request`).
- **Body**:
  ```json
  {
    "name": "Priya Menon",
    "email": "priya@example.com",
    "password": "Password@123",
    "phone": "+919876543210",
    "localityId": 1
  }
  ```
- **Response (`201 Created`)**:
  ```json
  {
    "success": true,
    "message": "Citizen account registered successfully",
    "data": {
      "user": { "id": 8, "name": "Priya Menon", "email": "priya@example.com", "role": "CITIZEN", "isActive": true },
      "tokens": { "accessToken": "...", "refreshToken": "...", "tokenType": "Bearer", "expiresIn": "15m" }
    }
  }
  ```

### 2. Login
- **POST** `/api/v1/auth/login`
- **Auth**: Public
- **Body**: `{ "email": "admin@aquanex.io", "password": "Aquanex@123" }`
- **Response (`200 OK`)**: Returns sanitized `user` and `tokens` (`accessToken`, `refreshToken`). Deactivated accounts return `403 Forbidden`.

### 3. Refresh Access Token
- **POST** `/api/v1/auth/refresh`
- **Auth**: Public (validates signed refresh token + DB hash check)
- **Body**: `{ "refreshToken": "<refresh_token>" }`
- **Behavior**: Rotates the refresh token in a database transaction (old token marked revoked, new pair issued). Replay of a revoked token invalidates all active tokens for that user.

### 4. Logout
- **POST** `/api/v1/auth/logout`
- **Auth**: `Bearer <accessToken>`
- **Body**: `{ "refreshToken": "<refresh_token>" }` or `{ "allDevices": true }`
- **Response (`200 OK`)**: `{ "success": true, "message": "Logged out successfully" }`

### 5. Get Current User Profile
- **GET** `/api/v1/auth/me`
- **Auth**: `Bearer <accessToken>`
- **Response (`200 OK`)**: Returns the authenticated user's profile and locality metadata.

### 6. Change Password
- **PATCH** `/api/v1/auth/change-password`
- **Auth**: `Bearer <accessToken>`
- **Body**: `{ "currentPassword": "...", "newPassword": "..." }`
- **Behavior**: Verifies current password with `bcrypt`, hashes new password, updates `users.password_hash`, and revokes all active refresh tokens inside a transaction.

---

## Role-Based & Scoped User Access Endpoints (`/api/v1/users`)

| Method & Path | Allowed Roles | Scope / Purpose |
|---|---|---|
| `POST /api/v1/users` | `ADMIN` | Controlled creation of `ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM`, `CITIZEN` accounts |
| `GET /api/v1/users` | `ADMIN`, `LOCALITY_HEAD` | Lists users (`LOCALITY_HEAD` restricted to own locality) |
| `GET /api/v1/users/:id` | Self, `LOCALITY_HEAD` (same locality), `ADMIN` | Single user lookup |
| `PATCH /api/v1/users/:id/status` | `ADMIN` | Activate/deactivate account (`isActive`); revokes tokens on deactivation |
| `PATCH /api/v1/users/:id/role` | `ADMIN` | Controlled role and locality assignment |
| `GET /api/v1/users/localities/:localityId/members` | `ADMIN`, `LOCALITY_HEAD` (own locality only) | Locality-scoped user directory |
| `GET /api/v1/users/me/tasks` | `GROUND_TEAM` | Lists assignments belonging strictly to the logged-in team member |
| `GET /api/v1/users/tasks/:assignmentId` | `ADMIN`, `LOCALITY_HEAD` (own locality), `GROUND_TEAM` (own task only) | Task-scoped access check |
