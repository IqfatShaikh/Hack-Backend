# AQUANEX — Additive Database Changes (Migration `20261215111552_phase10_enhancements_and_voice_assistant`)

All changes preserve existing tables, columns, enums, and seeded/operational records without resetting MySQL.

---

## 1. Extended Existing Table: `sensor_alerts` (`SensorAlert`)

Added 6 nullable columns + 2 indexes + 2 foreign keys (`ON DELETE SET NULL`):
- `anomaly_type` (`VARCHAR(60) NULL`)
- `human_review_status` (`VARCHAR(40) NULL`)
- `reviewed_by_id` (`INT NULL`, FK -> `users.id`)
- `review_note` (`TEXT NULL`)
- `reviewed_at` (`DATETIME(3) NULL`)
- `suggested_incident_id` (`INT NULL`, FK -> `incidents.id`)

---

## 2. New Additive Tables

1. **`ai_risk_analyses` (`AiRiskAnalysis`)**
   - Stores Gemini/fallback incident and sensor-pattern risk scores (`0–100`), risk levels (`LOW|MEDIUM|HIGH|CRITICAL`), priorities, sanitized summaries/recommendations, JSON supporting context, provider status (`GEMINI_LIVE` / `FALLBACK_*`), and Admin `review_status` (`PENDING|ACCEPTED|REJECTED`).
   - Foreign keys: `incident_id -> incidents.id (CASCADE)`, `sensor_device_id -> sensor_devices.id (SET NULL)`, `sensor_alert_id -> sensor_alerts.id (SET NULL)`, `requested_by_id -> users.id (SET NULL)`, `reviewed_by_id -> users.id (SET NULL)`.
2. **`public_complaints` (`PublicComplaint`)**
   - Tracks official civic portal assistance (`authority_code`, `authority_name`, `official_channel_url`, `external_reference_number`, `submission_status`, `submitted_at`, `last_follow_up_at`, `remarks`).
   - Unique index `uq_public_complaints_authority_ref(authority_code, external_reference_number)`.
   - Foreign keys: `incident_id -> incidents.id (SET NULL)`, `citizen_id -> users.id (RESTRICT)`, `locality_id -> localities.id (SET NULL)`.
3. **`voice_conversations` (`VoiceConversation`)**
   - Tracks voice/text session lifecycle (`session_token_id` unique, `user_id`, `user_role`, `locality_id`, `language`, `status`: `ACTIVE|ENDED|EXPIRED`, `started_at`, `ended_at`, `expires_at`).
   - Foreign key: `user_id -> users.id (CASCADE)`.
4. **`voice_messages` (`VoiceMessage`)**
   - Stores text/transcription turns and tool execution logs (`conversation_id`, `sender`: `USER|ASSISTANT|TOOL`, `input_mode`, `transcript`, `tool_name`, `tool_status`) — **no raw audio binary is stored**.
   - Foreign key: `conversation_id -> voice_conversations.id (CASCADE)`.
