# AQUANEX Phase 6 — Advanced Notification Management API Documentation

Base URL: `/api/v1`

All endpoints require `Authorization: Bearer <accessToken>`.

---

## 1. Architecture & Database Reuse

- **Reused Model**: `Notification` (`notifications` table) and `NotificationEventType` enum (`INCIDENT_REPORTED`, `INCIDENT_STATUS_CHANGED`, `ASSIGNMENT_CREATED`, `ASSIGNMENT_UPDATED`, `TANKER_BOOKED`, `TANKER_DISPATCHED`, `TANKER_DELIVERED`, `SENSOR_ALERT`, `SYSTEM`).
- **Approved Additive Schema Changes** (migration `20261215125000_phase6_notification_management`):
  - `archivedAt` (`archived_at DATETIME(3) NULL`): Soft-archives notifications while preserving audit history.
  - `announcementKey` (`announcement_key VARCHAR(64) NULL`): Groups Admin broadcast rows and strictly isolates announcements (`announcementKey != NULL`) from private operational `SYSTEM` notifications (`announcementKey = NULL`).
  - `createdById` (`created_by_id INT NULL` -> `User`): Records which Admin created an announcement (`NULL` for automated operational alerts).
  - Supporting indexes: `idx_notifications_recipient_archive_read_time` and `idx_notifications_announcement_key`.

---

## 2. Centralized Notification Service (`src/services/notification.service.js`)

- `createNotification(params, db)` — Validates recipient, eventType, title, and message; supports an external Prisma transaction client `tx` so incident, assignment, and booking mutations remain atomic.
- `createBulkNotifications(params, db)` — Deduplicates `recipientIds` and inserts in batches of `500` via `createMany`.
- Integrated across `incident.service.js`, `assignment.service.js`, and `booking.service.js` without changing existing event types, titles, or transaction behavior.

---

## 3. Endpoints (`/api/v1/notifications`)

| Method & Path | Allowed Roles | Description |
|---|---|---|
| `GET /api/v1/notifications` | All 4 roles | Paginated (`page=1`, `limit=20`, max `100`), latest first, non-archived notifications owned by `req.user.id`. Filters: `isRead`, `type`, `startDate`, `endDate`, `search` (title/message). |
| `GET /api/v1/notifications/unread-count` | All 4 roles | Database `count()` of unread, non-archived notifications for `req.user.id`. |
| `GET /api/v1/notifications/:id` | All 4 roles | Single owned, non-archived notification (`404` if missing, archived, or owned by another user). |
| `PATCH /api/v1/notifications/:id/read` | All 4 roles | Marks owned notification as read (`400` if archived, `404` if not owned/missing). |
| `PATCH /api/v1/notifications/read-all` | All 4 roles | Single `updateMany` marking all unread non-archived notifications for `req.user.id` as read. |
| `DELETE /api/v1/notifications/:id` | All 4 roles | Soft-archives (`archivedAt = now()`) one owned notification without deleting the DB row or affecting other recipients. |
| `POST /api/v1/notifications/announcements` | `ADMIN` only | Previews (`previewOnly: true`) or broadcasts an announcement to `ALL`, `ROLES`, `LOCALITIES`, or `ROLES_AND_LOCALITIES`. |
| `GET /api/v1/notifications/announcements` | `ADMIN` only | Paginated announcement delivery summaries (`announcementKey`, `title`, `message`, `createdBy`, `recipientCount`, `readCount`, `createdAt`). Excludes private `SYSTEM` notifications. |

### Example: Create / Preview Announcement (`POST /api/v1/notifications/announcements`)
```json
{
  "title": "Planned Maintenance Notice",
  "message": "Scheduled overhead tank cleaning tomorrow 6 AM - 9 AM.",
  "targetAudience": "ROLES_AND_LOCALITIES",
  "roles": ["CITIZEN", "GROUND_TEAM"],
  "localityIds": [1],
  "previewOnly": false
}
```

### Example: Listing Response (`GET /api/v1/notifications`)
```json
{
  "success": true,
  "message": "Notifications retrieved successfully",
  "data": {
    "notifications": [],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 0,
      "totalPages": 0
    }
  }
}
```

---

## 4. Known Limitations (Phase 6 Scope)

- Notification preferences (per-user opt-in/opt-out toggles) are omitted because no preferences table/columns exist in the approved schema.
- Delivery is persisted in MySQL (`notifications` table) for REST polling; WebSockets, email, SMS, and push channels are out of scope for Phase 6.
