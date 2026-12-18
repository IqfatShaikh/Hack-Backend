# AQUANEX AI Voice Assistant — Setup & Environment Guide

## 1. Backend Environment Variables (`backend/.env`)

```dotenv
# Optional Gemini API (Milestone 1 AI Risk Analysis)
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
GEMINI_TIMEOUT_MS=12000

# Optional OpenAI Realtime API (Milestones 6–7 AI Voice Assistant)
OPENAI_API_KEY=
OPENAI_REALTIME_MODEL=gpt-realtime
OPENAI_REALTIME_VOICE=marin
VOICE_SESSION_TTL_SECONDS=600
```

- Leave `OPENAI_API_KEY` and `GEMINI_API_KEY` blank in local/CI environments if testing without external paid keys: AQUANEX runs cleanly using `TEXT_FALLBACK` mode for Voice and advisory fallback scoring for Incident Risk Analysis.
- Ensure `CORS_ORIGIN` in `backend/.env` includes your Next.js origin (e.g., `http://localhost:3000` locally, or `https://<your-vercel-domain>` in production).

---

## 2. Frontend Setup (`frontend/`)

1. Copy env template:
   ```bash
   cd frontend
   cp .env.example .env.local
   ```
2. Set `NEXT_PUBLIC_API_BASE_URL=http://localhost:5000/api/v1` (or your deployed Render backend URL).
3. Install & run:
   ```bash
   npm install
   npm run dev
   ```
4. Sign in with any AQUANEX account (Citizen, Ground Team, Locality Head, or Admin) and click the floating **Aqua Mint (`#45E6C1` → `#087E83`) microphone button** in the bottom-right corner.

---

## 3. Browser Microphone & WebRTC Requirements

- Production browsers require **HTTPS** (`https://`) or `http://localhost` for `navigator.mediaDevices.getUserMedia({ audio: true })`.
- If microphone access is denied or WebRTC negotiation fails, `AquanexVoiceAssistant` displays an inline banner and stays operational via the text fallback input.
