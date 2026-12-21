# HIRAIYA DTR — Authentication, Security & Shared REST API Contracts

> **Verification Status:** **Offline / Mock-Verified** (Phase 7C Vitest integration suite against `MockDiscordOAuthClient` and `FakeSheetsTransport`). **Live Discord OAuth2 & Google Sheets verification is deferred to Phase 7E.**

## 1. Discord OAuth2 & Session Management
- **OAuth2 Scope:** Minimum required `identify` scope only.
- **PKCE:** `S256` (`code_verifier` / `code_challenge`) enabled alongside confidential `client_secret` exchange; `code_verifier` and `state` are bound to the initiating browser inside a signed 10-minute `HttpOnly` cookie (`hiraiya_oauth_state`).
- **State Replay Protection:** Single-use `OAuthStateNonceStore` rejects reused states even within their 10-minute TTL.
- **Open Redirect Prevention:** `validateRedirectPath` restricts post-login destinations to `/`, `/intern*`, `/supervisor*`, `/admin*`, and `/dtr/*`.
- **Stateless Sessions (`jose` HS256):** `hiraiya_session` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in prod, `Path=/`, `8h` max lifetime, `iss: "hiraiya-dtr"`, `aud: "hiraiya-web"`, restricted `algorithms: ["HS256"]`). Embeds only `{ sub: internId, discordUserId }`.
- **Live Revalidation:** Every API route and protected Server Component re-fetches the user from `UserRepository` to immediately enforce account deactivation, removal, role changes, and supervisor reassignment.
- **Stateless Limitation:** Immediate revocation of an active compromised token before its 8h expiry (without disabling the user account) requires rotating `SESSION_SECRET`.

## 2. Bot-to-API HMAC-SHA256 (`v1`) & Replay Prevention
- **Headers:** `X-Bot-Signature-Version: v1`, `X-Bot-Timestamp` (Unix seconds), `X-Bot-Nonce` (8–128 chars), `X-Bot-Signature` (hex HMAC-SHA256), `X-Idempotency-Key` (`discord:${interaction.id}`).
- **Canonical String (`packages/core/src/auth/bot-signing.ts`):** `v1\nMETHOD\nPATHNAME\nSORTED_QUERY\nTIMESTAMP\nNONCE\nIDEMPOTENCY_KEY\nSHA256_HEX(rawBody)`.
- **Verification:** Constant-time comparison (`crypto.timingSafeEqual`), max 60s past skew, max 15s future skew, and single-use `NonceReplayCache`.
- **Retries vs. Replays:** Legitimate retries MUST generate a fresh timestamp, fresh nonce, and fresh signature while keeping the **same `X-Idempotency-Key`**. Reusing an old nonce is rejected with `401`. *(Single-instance limitation: `NonceReplayCache` clears on restart; persistent Google Sheets idempotency keys remain the authoritative duplicate-write safeguard across restarts.)*

## 3. CSRF, Request Bounds & Rate Limiting
- **CSRF (`csrf.ts`):** Cookie-authenticated `POST`/`PATCH`/`PUT`/`DELETE` routes require matching `Origin` (or `Referer`) against `APP_BASE_URL` AND custom header `X-Requested-With: hiraiya-web`.
- **Streaming Body Bounds (`request-guard.ts`):** Reads streams byte-by-byte (default 16 KiB; 32 KiB for `/api/admin/holidays`), rejecting oversized bodies with `413` even when `Content-Length` is missing or spoofed, followed by `.strict()` Zod validation with explicit `.max()` limits.
- **Rate Limiting (`rate-limit.ts`):** Sliding-window in-process buckets (`oauth_login`, `oauth_callback`, `web_read`, `web_mutation`, `bot_mutation`, `admin_mutation`, `report_export`) keyed by authenticated user/Discord ID where available, or trusted client IP (`TRUSTED_PROXY_COUNT` defaults to `0` so `X-Forwarded-For` is never blindly trusted). Returns `429` + `Retry-After`.

## 4. Shared REST API Inventory

| Endpoint | Method | Auth | Authorized Roles & Scope | Idempotency | Rate Bucket |
|---|---|---|---|---|---|
| `/api/auth/discord` | `GET` | Public | Any browser (sets state cookie) | — | `oauth_login` |
| `/api/auth/discord/callback` | `GET` | OAuth State | Registered `ACTIVE` users only | Single-use state | `oauth_callback` |
| `/api/auth/logout` | `POST` | CSRF | Browser session | — | — |
| `/api/auth/me` | `GET` | Session | Any active user (own profile) | — | `web_read` |
| `/api/bot/time-in` | `POST` | Bot HMAC | Active registered Discord intern | `X-Idempotency-Key` | `bot_mutation` |
| `/api/bot/time-out` | `POST` | Bot HMAC | Active registered Discord intern | `X-Idempotency-Key` | `bot_mutation` |
| `/api/bot/progress` | `GET` | Bot HMAC | Active registered Discord intern | — | `bot_mutation` |
| `/api/bot/corrections` | `POST` | Bot HMAC | Active registered Discord intern | `X-Idempotency-Key` | `bot_mutation` |
| `/api/attendance/summary` | `GET` | Session | Intern (own) / Sup (assigned) / Admin (all) | — | `web_read` |
| `/api/attendance/sessions` | `POST` | Session + CSRF | Supervisor (assigned) or Admin w/ `canEditAttendance` + assigned | `X-Idempotency-Key` | `web_mutation` |
| `/api/attendance/sessions/[sessionId]` | `PATCH` | Session + CSRF | Supervisor (assigned) or Admin w/ `canEditAttendance` + assigned | `X-Idempotency-Key` | `web_mutation` |
| `/api/corrections` | `GET` / `POST` | Session (+CSRF) | `GET`: scoped by role; `POST`: Intern (own) | `X-Idempotency-Key` | `web_read` / `web_mutation` |
| `/api/corrections/[requestId]/review` | `POST` | Session + CSRF | Supervisor (assigned) or Admin w/ `canEditAttendance` + assigned | `X-Idempotency-Key` | `web_mutation` |
| `/api/audit-logs` | `GET` | Session | Supervisor (assigned) / Admin (all); Intern `403` | — | `web_read` |
| `/api/dtr/[internId]` | `GET` | Session | Intern (own) / Sup (assigned) / Admin (all) | — | `report_export` |
| `/api/admin/users` | `GET`/`POST`/`PATCH` | Session (+CSRF) | Admin only | — | `web_read` / `admin_mutation` |
| `/api/admin/holidays` | `GET` / `PUT` | Session (+CSRF) | `GET`: Admin/Sup; `PUT`: Admin only (`withGlobalLock`) | — | `web_read` / `admin_mutation` |
| `/api/health` | `GET` | Public | Minimal liveness check | — | — |
