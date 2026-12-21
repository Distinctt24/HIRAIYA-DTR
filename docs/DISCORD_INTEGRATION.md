# HIRAIYA DTR — Discord Integration & Phase 7E Live Integration Checklist

> **Verification Status:** **Offline / Mock-Verified** (Phase 7D Vitest suites). **Live Discord Gateway, live panel deployment, and live Google Sheets integration are deferred to Phase 7E.**

## 1. Architecture & Responsibility Boundary
- `apps/bot` is a thin, stateless Discord.js v14 worker using **only `GatewayIntentBits.Guilds`** (zero privileged intents, zero Administrator permission).
- All attendance calculations live in `packages/core`; all persistence, timestamps, and authorization live in `apps/web` (`/api/bot/*`).
- All confirmations and errors are delivered privately via `MessageFlags.Ephemeral`.

## 2. Five Attendance Panel Actions (`#intern-attendance`)
1. **Time In** (`hiraiya:v1:attendance:time_in`): Defers privately → `POST /api/bot/time-in` with `X-Idempotency-Key: discord:${interaction.id}` → displays server timestamp & session ID (plus weekend/holiday approval notice when applicable).
2. **Time Out** (`hiraiya:v1:attendance:time_out`): Defers privately → `POST /api/bot/time-out` with `discord:${interaction.id}` → displays start/end timestamps, session duration, and daily rendered/break/credited hours.
3. **My Progress** (`hiraiya:v1:attendance:my_progress`): Defers privately → `GET /api/bot/progress?discordUserId=...` → displays required/credited/remaining hours, completion %, projected completion, active session, and flagged-session warnings.
4. **Request Correction** (`hiraiya:v1:attendance:request_correction`): Opens modal (`hiraiya:v1:modal:correction_request`) directly via `showModal` (never deferred first) → modal submit defers privately, validates inputs, and calls `POST /api/bot/corrections` with `discord:${interaction.id}`.
5. **My DTR** (Discord Link Button): Directs strictly to `${APP_BASE_URL}/intern/dtr` with zero session tokens, zero user-controlled redirects, and zero Google Sheets URLs.

## 3. Versioned Canonical Signing Protocol (`v1`)
Shared identically via `buildCanonicalBotSigningStringV1` in `packages/core/src/auth/bot-signing.ts`:
```text
v1\n<METHOD>\n<PATHNAME>\n<SORTED_QUERY>\n<TIMESTAMP_SEC>\n<NONCE>\n<IDEMPOTENCY_KEY>\n<BODY_SHA256_HEX>
```
Headers: `X-Bot-Signature-Version: v1`, `X-Bot-Timestamp`, `X-Bot-Nonce`, `X-Bot-Signature`, and `X-Idempotency-Key`. Retries generate a **fresh nonce, timestamp, and signature** while preserving the **same `X-Idempotency-Key`**.

## 4. Required Least-Privilege Discord Permissions
- `ViewChannel`, `SendMessages`, `EmbedLinks`, `ReadMessageHistory` (required)
- `ManageMessages` (optional — only for pinning the single `#intern-attendance` panel)
- **Gateway Intents:** `GatewayIntentBits.Guilds` only.

## 5. Phase 7E Live Integration Checklist (Use Dedicated Test Server & Test Sheet First)
- [ ] **Discord Developer Portal:** Create test Discord Application (`DISCORD_APPLICATION_ID`).
- [ ] **Discord Bot:** Create Bot user, copy `DISCORD_BOT_TOKEN`, confirm all privileged intents remain OFF.
- [ ] **Discord OAuth2:** Copy `DISCORD_CLIENT_ID` & `DISCORD_CLIENT_SECRET`; register exact callback URL (`https://<staging-host>/api/auth/discord/callback` or `http://localhost:3000/api/auth/discord/callback`).
- [ ] **Test Guild & Channel:** Invite bot to a dedicated test guild with least-privilege permissions (`ViewChannel`, `SendMessages`, `EmbedLinks`, `ReadMessageHistory`, `ManageMessages`); create `#intern-attendance` and record `DISCORD_GUILD_ID` and `DISCORD_ATTENDANCE_CHANNEL_ID`.
- [ ] **Google Cloud Project:** Create/select GCP project and enable **Google Sheets API**.
- [ ] **Service Account:** Create least-privilege Service Account, download JSON key (`GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`).
- [ ] **Private Test Spreadsheet:** Create a private Google Sheet (`GOOGLE_SHEETS_SPREADSHEET_ID`), share as Editor **only** with the Service Account email (never with interns), and initialize all **7 tabs** with exact headers from `apps/web/src/lib/sheets/schema.ts`.
- [ ] **Seed Test Users & Holidays:** Add test Intern, Supervisor, Admin, and 2026–2027 holiday rows.
- [ ] **Environment Configuration:** Populate `.env.local` / `.env` from `.env.example` (never commit); generate 64-char hex `SESSION_SECRET` and `BOT_API_SHARED_SECRET`.
- [ ] **Node.js 24 LTS Verification:** Execute `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` on actual **Node.js 24 LTS**.
- [ ] **Startup & Health Check:** Start `apps/web` (`SINGLE_INSTANCE_WRITER_MODE=true`) and `apps/bot`; confirm `/api/health` returns `200`.
- [ ] **Panel Deployment:** Run controlled panel deployment once into `#intern-attendance`; verify single pinned panel with all 5 actions and re-run to confirm in-place update without duplicates.
- [ ] **Live OAuth2 & RBAC Test:** Sign in as Intern, Supervisor, Admin, and unregistered Discord user; confirm session cookies, redirects, and `403` boundaries.
- [ ] **Live Attendance E2E Test:** Execute Time In, duplicate Time In rejection, Time Out, My Progress, My DTR link, and Request Correction modal; verify exact rows in `Attendance Sessions`, `Daily Summary`, `Internship Progress`, and `Correction Requests`.
- [ ] **Credential Rotation & Backup Verification:** Document secret rotation steps (`SESSION_SECRET`, `BOT_API_SHARED_SECRET`, Service Account key) and verify nightly GAS Drive snapshot script on the test sheet.
