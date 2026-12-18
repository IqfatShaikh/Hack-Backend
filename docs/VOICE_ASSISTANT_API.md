# AQUANEX AI Voice Assistant — API Reference

Base Prefix: `/api/v1/voice` (All routes require `Authorization: Bearer <JWT>`).

---

## 1. Initialize Voice Session
- **POST** `/api/v1/voice/sessions`
- **Body:** `{ "language": "en" | "hi", "requireRealtime": false }`
- **Response (`201`):** Returns `{ conversation, sessionConfig: { language, role, allowedTools, tools, mode: "REALTIME_WEBRTC" | "TEXT_FALLBACK", realtime } }`.
- **Note:** Never exposes permanent `OPENAI_API_KEY`; returns short-lived `clientSecret` when OpenAI Realtime succeeds, or `503` if `requireRealtime: true` and OpenAI is unreachable.

## 2. Execute Authorized Voice Tool
- **POST** `/api/v1/voice/tools/execute`
- **Body:** `{ "conversationId": 1, "toolName": "report_incident", "args": { ... }, "confirmed": false }`
- **Security Checks:**
  1. Verifies JWT `req.user` (never trusts client/AI-supplied user IDs or roles).
  2. Verifies optional `conversationId` ownership, `ACTIVE` status, and `expiresAt`.
  3. Checks `VOICE_TOOLS_BY_ROLE[req.user.role]` (`403` if disallowed).
  4. Validates `args` with strict per-tool Zod schemas (`400` on invalid args).
  5. Enforces `confirmed: true` for consequential mutations (`400` with `errors.confirmationRequired: true` and `confirmationPrompt` if unconfirmed).
- **Supported Tools:**
  - Citizen: `report_incident`, `get_my_incidents`, `get_incident_status`, `get_nearby_incidents`, `create_tanker_booking`, `get_booking_status`, `cancel_booking`, `get_notifications`, `get_locality_water_data`, `get_dashboard_statistics`
  - Ground Team: `get_assigned_tasks`, `get_incident_status`, `update_task_status`, `submit_inspection`, `update_incident_status`, `get_booking_status`, `get_notifications`, `get_dashboard_statistics`
  - Locality Head: `get_my_incidents`, `get_incident_status`, `get_nearby_incidents`, `assign_incident_team`, `update_incident_status`, `get_assigned_tasks`, `get_booking_status`, `cancel_booking`, `get_notifications`, `get_latest_sensor_readings`, `get_active_sensor_alerts`, `get_dashboard_statistics`, `get_locality_water_data`, `get_ai_incident_summary`
  - Admin: All operational tools above except Ground-Team-specific `update_task_status`/`submit_inspection`

## 3. Conversation History & Turn Logging
- **GET** `/api/v1/voice/conversations` — Lists authenticated user's conversations (`200`).
- **GET** `/api/v1/voice/conversations/:id` — Fetches owned conversation & transcript messages (`403` cross-user).
- **POST** `/api/v1/voice/conversations/:id/messages` — Appends `VOICE`/`TEXT` transcript turn and executes fallback text response for `TEXT` user messages (`201`).
- **POST** `/api/v1/voice/conversations/:id/end` — Marks conversation `ENDED` (`200`), preventing further tool execution with that session ID (`401`).
