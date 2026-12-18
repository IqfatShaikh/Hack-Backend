# AQUANEX AI Voice Assistant — Architecture Overview

## 1. Design Principles

- **Single Unified Architecture Across All 4 Roles:** One React UI component (`frontend/src/components/voice/AquanexVoiceAssistant.jsx`) + one WebRTC/fallback hook (`frontend/src/hooks/useVoiceAssistant.js`) + one backend module (`backend/src/modules/voiceAssistant/`), dynamically scoped by the authenticated user's JWT role (`CITIZEN`, `GROUND_TEAM`, `LOCALITY_HEAD`, `ADMIN`).
- **Zero Duplicated Business Logic:** Server-side tools inside `voiceTools.service.js` validate arguments with Zod and invoke existing AQUANEX services (`incident.service.js`, `assignment.service.js`, `booking.service.js`, `notification.service.js`, `monitoring.service.js`, `dashboard.service.js`, `aiRisk.service.js`).
- **Key & Privacy Protection:** `OPENAI_API_KEY` stays strictly on the backend. `POST /api/v1/voice/sessions` calls OpenAI's `/v1/realtime/client_secrets` endpoint to return a short-lived ephemeral client secret for browser WebRTC negotiation (`https://api.openai.com/v1/realtime/calls`), or gracefully falls back to `TEXT_FALLBACK` mode when unavailable. No raw audio is stored in MySQL.

---

## 2. Voice & Tool Execution Flow

1. **Session Initialization:** Client calls `POST /api/v1/voice/sessions` with JWT + `{ language: "en" | "hi" }`. Backend creates `VoiceConversation` in MySQL and returns role-filtered tool schemas + bilingual system prompt + ephemeral WebRTC credential (or `TEXT_FALLBACK`).
2. **WebRTC Audio Loop:** Browser establishes `RTCPeerConnection` with `navigator.mediaDevices.getUserMedia({ audio: true })` and `oai-events` DataChannel for live speech input/output, listening/speaking UI indicators, mute/unmute, and interruption handling.
3. **Server-Authorized Tool Call + Confirmation Gate:** When OpenAI emits a `function_call_arguments.done` event (or client triggers a tool), the backend verifies JWT `req.user`, active session ownership/expiry, role allowlist (`VOICE_TOOLS_BY_ROLE`), Zod args, and `confirmed: true` for consequential mutations (`report_incident`, `create_tanker_booking`, `cancel_booking`, `update_task_status`, `submit_inspection`, `assign_incident_team`, `update_incident_status`). Unconfirmed mutations return HTTP `400` (`confirmationRequired: true`) so the UI prompts explicit user confirmation first.
4. **Text Fallback Mode:** If `OPENAI_API_KEY` is unset, WebRTC fails, or microphone permissions are denied, users can converse via `POST /api/v1/voice/conversations/:id/messages` with `inputMode: "TEXT"`.
