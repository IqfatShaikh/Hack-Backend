# AQUANEX — Complete API Testing Matrix

Base Prefix: `/api/v1` (except `POST /api/v1/iot/readings`, all protected endpoints use `Authorization: Bearer <JWT>`).

| Module | API Endpoint | Method | Allowed Roles | Validation / Middleware | Expected Result | Tested Status & Suite |
|---|---|---|---|---|---|---|
| **Health** | `/api/v1/health` | `GET` | Public | `requestContext`, `apiRateLimiter` | `200` liveness JSON | **PASS** (`health`, `phase9`) |
| **Health** | `/api/v1/health/ready` | `GET` | Public | DB `SELECT 1` probe | `200` connected / `503` DB down | **PASS** (`phase9`, `qa_e2e`, `task-877`) |
| **Auth** | `/api/v1/auth/register` | `POST` | Public (Citizen only) | `authRateLimiter`, `registerSchema` | `201` Citizen + tokens; `400/403` role escalation | **PASS** (`auth`, `phase9`) |
| **Auth** | `/api/v1/auth/login` | `POST` | Public (All active roles) | `authRateLimiter`, `loginSchema` | `200` tokens; `401/403` invalid/inactive | **PASS** (`auth`, `phase9`) |
| **Auth** | `/api/v1/auth/refresh` | `POST` | Public (Valid refresh token) | `authRateLimiter`, `refreshTokenSchema` | `200` rotated pair; `401` reuse/revoked | **PASS** (`auth`, `phase9`) |
| **Auth** | `/api/v1/auth/logout` | `POST` | Authenticated | `authenticate`, `logoutSchema` | `200` revokes session(s) | **PASS** (`auth`) |
| **Auth** | `/api/v1/auth/me` | `GET` | Authenticated | `authenticate` | `200` safe profile; `401/403` bad/inactive | **PASS** (`auth`, `phase9`, `qa_e2e`) |
| **Auth** | `/api/v1/auth/change-password` | `PATCH` | Authenticated | `authenticate`, `authRateLimiter`, `changePasswordSchema` | `200` + revokes refresh tokens | **PASS** (`auth`, `qa_e2e`) |
| **Users** | `/api/v1/users/me` | `GET` | Authenticated | `authenticate` | `200` profile + locality | **PASS** (`phase3`) |
| **Users** | `/api/v1/users/me` | `PATCH` | Authenticated | `preventSelfPrivilegeChange`, `updateMyProfileSchema` | `200` updates safe fields; `403` role/status/locality | **PASS** (`phase3`, `phase9`) |
| **Users** | `/api/v1/users/me/tasks` | `GET` | `GROUND_TEAM` | `authorizeRoles(GROUND_TEAM)` | `200` own tasks | **PASS** (`auth`) |
| **Users** | `/api/v1/users/tasks/:assignmentId` | `GET` | `ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM` | `authorizeTaskAccess` | `200` scoped task; `403` unrelated | **PASS** (`auth`) |
| **Users** | `/api/v1/users/localities/:localityId/members` | `GET` | `ADMIN`, `LOCALITY_HEAD` | `authorizeLocalityScope` | `200` locality members; `403` cross-locality | **PASS** (`auth`, `phase3`) |
| **Users** | `/api/v1/users` | `POST` | `ADMIN` | `adminCreateUserSchema` | `201` creates Head/Team/Citizen | **PASS** (`auth`, `phase3`) |
| **Users** | `/api/v1/users` | `GET` | `ADMIN`, `LOCALITY_HEAD` | `listUsersQuerySchema` | `200` role/locality/search filtered list | **PASS** (`phase3`, `phase9`) |
| **Users** | `/api/v1/users/:id/status` | `PATCH` | `ADMIN` | `updateUserStatusSchema` | `200` activates/deactivates account | **PASS** (`phase3`, `phase9`) |
| **Users** | `/api/v1/users/:id/role` | `PATCH` | `ADMIN` | `updateUserRoleSchema` | `200` updates role; `403` non-Admin | **PASS** (`auth`) |
| **Users** | `/api/v1/users/:id` | `PATCH` | `ADMIN` | `updateUserSchema` | `200` updates permitted fields | **PASS** (`phase3`) |
| **Users** | `/api/v1/users/:id` | `GET` | Self, `LOCALITY_HEAD`, `ADMIN` | `authorizeSelfOrRoles` | `200` safe user details; `403` unauthorized | **PASS** (`phase3`) |
| **Localities** | `/api/v1/localities` | `GET` | Authenticated | `listLocalitiesQuerySchema` | `200` scoped localities | **PASS** (`phase3`) |
| **Localities** | `/api/v1/localities` | `POST` | `ADMIN` | `createLocalitySchema` | `201` created; `403` non-Admin | **PASS** (`phase3`) |
| **Localities** | `/api/v1/localities/:id` | `GET` | Scoped | `authorizeLocalityScope` | `200` own locality; `403` other locality | **PASS** (`phase3`, `phase9`) |
| **Localities** | `/api/v1/localities/:id` | `PATCH` | `ADMIN` | `updateLocalitySchema` | `200` updated | **PASS** (`phase3`) |
| **Localities** | `/api/v1/localities/:id/assign-head` | `PATCH` | `ADMIN` | `assignLocalityHeadSchema` | `200` transactional Head assignment | **PASS** (`phase3`) |
| **Incidents** | `/api/v1/incidents` | `POST` | Authenticated | `createIncidentSchema` | `201` `SUBMITTED` + StatusHistory + Head notification | **PASS** (`phase4`, `qa_e2e`) |
| **Incidents** | `/api/v1/incidents` | `GET` | Authenticated (scoped) | `listIncidentsQuerySchema` | `200` role-scoped & filtered incidents | **PASS** (`phase4`) |
| **Incidents** | `/api/v1/incidents/:id` | `GET` | Scoped | `incidentIdParamSchema` | `200` details + history; `403` cross-user/locality | **PASS** (`phase4`, `qa_e2e`) |
| **Incidents** | `/api/v1/incidents/:id` | `PATCH` | Owner (`SUBMITTED`), Head, Admin | `updateIncidentSchema` | `200` updated; `403` citizen priority/notes | **PASS** (`phase4`) |
| **Incidents** | `/api/v1/incidents/:id/status` | `PATCH` | `ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM` | `updateIncidentStatusSchema`, `FOR UPDATE` | `200` valid transition; `400/409` invalid/concurrent | **PASS** (`phase4`, `qa_e2e`) |
| **Incidents** | `/api/v1/incidents/:id/assign` | `POST` | `ADMIN`, `LOCALITY_HEAD` | `assignIncidentSchema`, `FOR UPDATE` | `201` assignment; `409` duplicate/concurrent | **PASS** (`phase4`, `qa_e2e`) |
| **Incidents** | `/api/v1/incidents/:id/media` | `POST` | Permitted incident users | `uploadIncidentMedia`, magic-byte check | `201` stored metadata; `400` spoofed/traversal; `403` unauthorized | **PASS** (`phase4`, `phase9`) |
| **Assignments** | `/api/v1/assignments` | `GET` | `ADMIN`, `LOCALITY_HEAD`, `GROUND_TEAM` | `listAssignmentsQuerySchema` | `200` role/task-scoped list | **PASS** (`phase4`) |
| **Assignments** | `/api/v1/assignments/:id` | `GET` | `ADMIN`, `LOCALITY_HEAD`, assigned `GROUND_TEAM` | `authorizeTaskAccess` | `200` details; `403` unrelated team | **PASS** (`phase4`) |
| **Assignments** | `/api/v1/assignments/:id/status` | `PATCH` | `ADMIN`, `LOCALITY_HEAD`, assigned `GROUND_TEAM` | `authorizeTaskAccess`, `FOR UPDATE` | `200` syncs incident; `403` cross-team | **PASS** (`phase4`) |
| **Assignments** | `/api/v1/assignments/:id/inspection` | `POST` | `ADMIN`, `LOCALITY_HEAD`, assigned `GROUND_TEAM` | `authorizeTaskAccess`, `FOR UPDATE` | `200` saves inspection & completes task | **PASS** (`phase4`) |
| **Tankers** | `/api/v1/tankers/availability` | `GET` | Authenticated | `checkTankerAvailabilityQuerySchema` | `200` non-busy `AVAILABLE` tankers | **PASS** (`phase5`) |
| **Tankers** | `/api/v1/tankers` | `POST` | `ADMIN` | `createTankerSchema` | `201` created; `409` duplicate name | **PASS** (`phase5`) |
| **Tankers** | `/api/v1/tankers` | `GET` | `ADMIN`, `LOCALITY_HEAD` | `listTankersQuerySchema` | `200` filtered fleet list | **PASS** (`phase5`) |
| **Tankers** | `/api/v1/tankers/:id` | `GET` | `ADMIN`, `LOCALITY_HEAD` | `tankerIdParamSchema` | `200` details + active bookings | **PASS** (`phase5`) |
| **Tankers** | `/api/v1/tankers/:id` | `PATCH` | `ADMIN` | `updateTankerSchema` | `200` updated; guards active tankers | **PASS** (`phase5`) |
| **Tankers** | `/api/v1/tankers/:id/status` | `PATCH` | `ADMIN` | `updateTankerStatusSchema` | `200` status + StatusHistory | **PASS** (`phase5`) |
| **Bookings** | `/api/v1/bookings` | `POST` | `CITIZEN`, `ADMIN` | `createBookingSchema` (paired coords) | `201` `PENDING` + `hasCoordinates`; `400` partial/invalid | **PASS** (`phase5`, `qa_e2e`) |
| **Bookings** | `/api/v1/bookings` | `GET` | Authenticated (scoped) | `listBookingsQuerySchema` | `200` scoped list | **PASS** (`phase5`) |
| **Bookings** | `/api/v1/bookings/:id` | `GET` | Scoped | `bookingIdParamSchema` | `200` details; `403` unauthorized | **PASS** (`phase5`) |
| **Bookings** | `/api/v1/bookings/:id` | `PATCH` | `CITIZEN`, `ADMIN` (`PENDING`) | `updateBookingSchema` | `200` updated while `PENDING` | **PASS** (`phase5`) |
| **Bookings** | `/api/v1/bookings/:id/approve` | `POST` | `ADMIN`, `LOCALITY_HEAD` | `approveBookingSchema`, `FOR UPDATE` | `200` `APPROVED` + citizen notification | **PASS** (`phase5`, `qa_e2e`) |
| **Bookings** | `/api/v1/bookings/:id/reject` | `POST` | `ADMIN`, `LOCALITY_HEAD` | `rejectBookingSchema`, `FOR UPDATE` | `200` `REJECTED` without reserving tanker | **PASS** (`phase5`) |
| **Bookings** | `/api/v1/bookings/:id/assign` | `POST` | `ADMIN`, `LOCALITY_HEAD` | `assignBookingSchema`, `FOR UPDATE` | `200` allocates tanker+team; `409` concurrent/overlap | **PASS** (`phase5`, `qa_e2e`) |
| **Bookings** | `/api/v1/bookings/:id/dispatch` | `POST` | `ADMIN`, `LOCALITY_HEAD`, assigned `GROUND_TEAM` | `dispatchBookingSchema`, `FOR UPDATE` | `200` `DISPATCHED`; `403` wrong team | **PASS** (`phase5`, `qa_e2e`) |
| **Bookings** | `/api/v1/bookings/:id/delivery` | `POST` | Assigned `GROUND_TEAM` | `confirmDeliverySchema`, `FOR UPDATE` | `200` `DELIVERED` + releases tanker | **PASS** (`phase5`, `qa_e2e`) |
| **Bookings** | `/api/v1/bookings/:id/cancel` | `POST` | `CITIZEN`, `LOCALITY_HEAD`, `ADMIN` | `cancelBookingSchema`, `FOR UPDATE` | `200` `CANCELLED` + releases tanker | **PASS** (`phase5`) |
| **Bookings** | `/api/v1/bookings/:id/history` | `GET` | Scoped | `bookingIdParamSchema` | `200` ordered audit trail | **PASS** (`phase5`) |
| **Notifications** | `/api/v1/notifications/unread-count` | `GET` | Authenticated | `authenticate` | `200` DB unread non-archived count | **PASS** (`phase6`) |
| **Notifications** | `/api/v1/notifications/read-all` | `PATCH` | Authenticated | `authenticate` | `200` marks own unread notifications read | **PASS** (`phase6`) |
| **Notifications** | `/api/v1/notifications/announcements` | `POST` | `ADMIN` | `createAnnouncementSchema`, dup guard | `200` preview / `201` broadcast; `409` duplicate | **PASS** (`phase6`, `qa_e2e`) |
| **Notifications** | `/api/v1/notifications/announcements` | `GET` | `ADMIN` | `listAnnouncementsQuerySchema` | `200` announcement summaries | **PASS** (`phase6`) |
| **Notifications** | `/api/v1/notifications` | `GET` | Authenticated | `listNotificationsQuerySchema` | `200` paginated own notifications | **PASS** (`phase6`, `phase9`) |
| **Notifications** | `/api/v1/notifications/:id` | `GET` | Owner | `notificationIdParamSchema` | `200` own; `404` other user / archived | **PASS** (`phase6`) |
| **Notifications** | `/api/v1/notifications/:id/read` | `PATCH` | Owner | `notificationIdParamSchema` | `200` marks read; `400` if archived | **PASS** (`phase6`) |
| **Notifications** | `/api/v1/notifications/:id` | `DELETE` | Owner | `notificationIdParamSchema` | `200` soft-archives (`archivedAt`) | **PASS** (`phase6`) |
| **IoT Sensors** | `/api/v1/sensors/health/summary` | `GET` | `ADMIN` | `authorizeRoles(ADMIN)` | `200` online/offline fleet summary | **PASS** (`phase7`) |
| **IoT Sensors** | `/api/v1/sensors` | `POST` | `ADMIN` | `createSensorSchema` | `201` sensor + one-time token | **PASS** (`phase7`, `qa_e2e`) |
| **IoT Sensors** | `/api/v1/sensors` | `GET` | `ADMIN`, `LOCALITY_HEAD` | `listSensorsQuerySchema` | `200` scoped list (no token hashes) | **PASS** (`phase7`, `phase9`) |
| **IoT Sensors** | `/api/v1/sensors/:id` | `GET` | `ADMIN`, scoped `LOCALITY_HEAD` | `sensorIdParamSchema` | `200` details + thresholds + health | **PASS** (`phase7`) |
| **IoT Sensors** | `/api/v1/sensors/:id` | `PATCH` | `ADMIN` | `updateSensorSchema` | `200` updated config | **PASS** (`phase7`) |
| **IoT Sensors** | `/api/v1/sensors/:id/status` | `PATCH` | `ADMIN` | `updateSensorStatusSchema` | `200` syncs `isActive` & `deviceStatus` | **PASS** (`phase7`) |
| **IoT Sensors** | `/api/v1/sensors/:id/rotate-token` | `POST` | `ADMIN` | `sensorIdParamSchema` | `200` revokes old token & returns new once | **PASS** (`phase7`, `phase9`) |
| **IoT Sensors** | `/api/v1/sensors/:id/thresholds` | `PUT` | `ADMIN` | `upsertThresholdSchema` | `200` configures device threshold | **PASS** (`phase7`, `qa_e2e`) |
| **IoT Sensors** | `/api/v1/sensors/:id/readings` | `GET` | `ADMIN`, scoped `LOCALITY_HEAD` | `sensorReadingsQuerySchema` | `200` historical readings (`ACTUAL`/`SIMULATED` filtered) | **PASS** (`phase7`) |
| **IoT Sensors** | `/api/v1/sensors/:id/latest` | `GET` | `ADMIN`, scoped `LOCALITY_HEAD` | `sensorIdParamSchema` | `200` latest reading per parameter | **PASS** (`phase7`) |
| **IoT Sensors** | `/api/v1/sensors/:id/health` | `GET` | `ADMIN`, scoped `LOCALITY_HEAD` | `sensorIdParamSchema` | `200` computed connectivity state | **PASS** (`phase7`) |
| **IoT Ingestion** | `/api/v1/iot/readings` | `POST` | Physical Device (`x-device-*`) | `authenticateDevice`, `iotDeviceRateLimit`, `ingestDeviceReadingSchema` | `201` reading + alert eval; `200` idempotent; `401/403/429` | **PASS** (`phase7`, `phase9`, `qa_e2e`) |
| **IoT Ingestion** | `/api/v1/iot/readings/simulate` | `POST` | `ADMIN` | `simulateReadingSchema` | `201` `SIMULATED` (never sets `lastSeenAt`) | **PASS** (`phase7`, `phase9`, `qa_e2e`) |
| **IoT Readings** | `/api/v1/readings` | `GET` | `ADMIN`, `LOCALITY_HEAD` | `listReadingsQuerySchema` | `200` scoped cross-sensor readings | **PASS** (`phase7`) |
| **Sensor Alerts** | `/api/v1/sensor-alerts` | `GET` | `ADMIN`, `LOCALITY_HEAD` | `listAlertsQuerySchema` | `200` scoped alerts | **PASS** (`phase7`) |
| **Sensor Alerts** | `/api/v1/sensor-alerts/:id` | `GET` | `ADMIN`, scoped `LOCALITY_HEAD` | `alertIdParamSchema` | `200` alert details | **PASS** (`phase7`) |
| **Sensor Alerts** | `/api/v1/sensor-alerts/:id/acknowledge` | `PATCH` | `ADMIN`, scoped `LOCALITY_HEAD` | `alertIdParamSchema` | `200` transitions `ACTIVE` -> `ACKNOWLEDGED` | **PASS** (`phase7`) |
| **Analytics** | `/api/v1/analytics/admin/*` (7 endpoints) | `GET` | `ADMIN` | `analyticsQuerySchema` / domain schemas | `200` DB-verified aggregates (`403` non-Admin) | **PASS** (`phase8`, `qa_e2e`) |
| **Analytics** | `/api/v1/analytics/locality/*` (6 endpoints) | `GET` | `LOCALITY_HEAD` | `analyticsQuerySchema` / domain schemas | `200` own locality (`403` cross-locality) | **PASS** (`phase8`, `phase9`) |
| **Analytics** | `/api/v1/analytics/ground-team/*` (4 endpoints) | `GET` | `GROUND_TEAM` | `analyticsQuerySchema` | `200` own assignments & deliveries | **PASS** (`phase8`) |
| **Analytics** | `/api/v1/analytics/citizen/*` (4 endpoints) | `GET` | `CITIZEN` | `analyticsQuerySchema` / domain schemas | `200` personal + safe locality summary | **PASS** (`phase8`) |
