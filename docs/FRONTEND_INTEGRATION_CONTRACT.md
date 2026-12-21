# HIRAIYA DTR — Frontend Integration Contract

**Document Status:** Authoritative for Phase 8 Frontend Planning (derived strictly from implemented Phase 7C/7E backend routes)  
**Last Verified:** 2026-12-21 (Phase 8E.1 — Authoritative DTR Reporting Data Model `lib/dtr/reporting-model.ts` & strictly read-only loader `lib/dtr/load-dtr-report.ts` implemented; `docs/DTR_REPORTING_CONTRACT.md` authored; `128/128` offline tests, zero live mutations)  
**Runtime Baseline:** Node.js 24 LTS (`v24.24.0`), Next.js App Router (`apps/web`), Google Sheets authoritative store  
**Timezone Authority:** `Asia/Manila` (`UTC+8`)

---

## 1. Global Conventions

### 1.1 Response Envelopes
All JSON API routes return a consistent envelope via `jsonSuccess` / `jsonError` (`apps/web/src/lib/auth/request-guard.ts`):

**Success:**
```json
{
  "ok": true,
  "data": { "...": "..." },
  "meta": {
    "serverTime": "2026-12-19T01:00:00.000Z"
  }
}
```

**Error:**
```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | CONFLICT | IDEMPOTENCY_CONFLICT | RATE_LIMITED | STORAGE_UNAVAILABLE | INTERNAL_ERROR",
    "message": "Sanitized user-safe error message"
  }
}
```
- **Cache-Control:** All API responses set `Cache-Control: no-store`.
- **Error Sanitization:** Internal stack traces, Google Sheets credentials, OAuth2 tokens, and raw upstream errors are never returned.

### 1.2 Authentication, Sessions, and CSRF
- **Browser Session Cookie:** `hiraiya_session` — signed `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production (`NODE_ENV === "production"`), max-age `8 hours` (`28,800s`).
- **Live Role & Status Enforcement:** Every authenticated request resolves the user directly from the authoritative `Interns` sheet (bypassing the 5-second read cache) and rejects `INACTIVE` accounts with `403 FORBIDDEN`.
- **CSRF Protection (`assertValidCsrfRequest`):** Required on **all** state-changing browser endpoints (`POST`, `PATCH`, `PUT`). Requests must include the custom header `X-Requested-With: hiraiya-web` **and** originate from `APP_BASE_URL` (`Origin` or `Referer` header must match `appOrigin`). Missing or mismatched headers/origins fail with `403 FORBIDDEN`.
- **Idempotency (`x-idempotency-key` header or `idempotencyKey` body field):** Supported on `POST /api/corrections`, `POST /api/corrections/[requestId]/review`, `POST /api/attendance/sessions`, and `PATCH /api/attendance/sessions/[sessionId]`. If omitted, the server generates `web:<uuid>`. Frontends should generate a stable per-submission UUID to make double-click / retry submissions idempotent (`200` on identical replay, `409 IDEMPOTENCY_CONFLICT` on mismatched payload).
- **Rate Limiting (In-Process):** `WEB_READ`, `WEB_MUTATION`, `ADMIN_MUTATION`, `REPORT_EXPORT`, and `AUTH_FLOW` rules return `429 RATE_LIMITED` when exceeded.
- **Request Body Bounds:** Default `16 KiB` (`32 KiB` for `PUT /api/admin/holidays`). Strict Zod schemas reject unknown keys (`400 VALIDATION_ERROR`).

---

## 2. Implemented Frontend-Relevant Endpoints

### 2.1 Health Check
- **Method & Path:** `GET /api/health`
- **Purpose:** Liveness and policy metadata check.
- **Auth / Roles / Ownership:** Public (no session required).
- **Query / Path Params / Body:** None.
- **Success (`200`):** `{ service: "@hiraiya/web", status: "scaffold", phase: 6, policyStatus: "PROVISIONAL_MVP", timezone: "Asia/Manila" }`.
- **Limitations:** Does not probe live Google Sheets connectivity; `status`/`phase` fields still reflect Phase 6 scaffold metadata *(logged as a future housekeeping item during Phase 8B.3c — intentionally unmodified in 8B.3c)*.

---

### 2.2 Discord OAuth2 Sign-In Initiation
- **Method & Path:** `GET /api/auth/discord`
- **Purpose:** Generates PKCE `code_verifier`/`code_challenge` (S256) and `state`, stores short-lived HttpOnly OAuth cookies, and redirects (`302`) to Discord OAuth2 (`scope=identify`).
- **Auth / Roles:** Public.
- **Query Params:** Optional `redirectTo` (validated relative path via `validateRedirectPath`, prevents open redirect).
- **Errors:** `429 RATE_LIMITED`, `500` if Discord OAuth config missing.
- **CSRF / Idempotency:** Not applicable (`GET` redirect).

### 2.3 Discord OAuth2 Callback
- **Method & Path:** `GET /api/auth/discord/callback`
- **Purpose:** Validates `state` and PKCE verifier, exchanges authorization `code` with Discord, fetches Discord user ID, looks up authoritative `Interns` profile (uncached), verifies `status === "ACTIVE"`, issues `hiraiya_session` cookie, and redirects (`302`) to role landing route (`/intern`, `/supervisor`, or `/admin`) or validated `next`.
- **Auth / Roles:** Public (OAuth callback).
- **Query Params:** `code`, `state` (or `error` from Discord).
- **Errors:** Redirects (`302`) to `/unauthorized` for unmapped or `INACTIVE` accounts. For browser navigations (`Accept: text/html`), recoverable OAuth2 errors redirect (`302`) to `/login?error=<allowlisted_code>` (`oauth_cancelled`, `oauth_expired`, `oauth_failed`, `service_unavailable`) while clearing `hiraiya_oauth_state`; non-browser API requests receive sanitized `jsonError` (`400`/`500`). Valid logins resolve `redirectTo` through `resolveAuthorizedRedirectPath(redirectTo, profile.role)`.

### 2.4 Current Authenticated User
- **Method & Path:** `GET /api/auth/me`
- **Purpose:** Returns the live authenticated user's identity, role, and attendance-editing capability for client-side navigation and UI gating.
- **Auth / Roles:** Authenticated (`INTERN`, `SUPERVISOR`, `ADMIN`), `status === "ACTIVE"`.
- **Params / Body:** None.
- **Success (`200`):**
  ```json
  {
    "ok": true,
    "data": {
      "internId": "INT-DISC-001",
      "fullName": "Discord Test Intern",
      "team": "Takumi",
      "role": "INTERN",
      "canEditAttendance": false,
      "supervisorName": "Test Supervisor Assigned",
      "status": "ACTIVE"
    },
    "meta": { "serverTime": "2026-12-19T01:00:00.000Z" }
  }
  ```
- **Errors:** `401 UNAUTHORIZED`, `403 FORBIDDEN` (inactive), `429 RATE_LIMITED`.
- **Limitations:** Does not return `school`, `course`, `email`, `startDate`, or `requiredMinutes` (those are returned by `GET /api/attendance/summary` and `GET /api/dtr/[internId]`).

### 2.5 Logout
- **Method & Path:** `POST /api/auth/logout`
- **Purpose:** Clears the `hiraiya_session` cookie (`maxAge: 0`).
- **Auth / Roles:** Public/Authenticated (clears cookie regardless of session validity).
- **CSRF:** Required (`assertValidCsrfRequest`).
- **Success (`200`):** `{ loggedOut: true }`.
- **Errors:** `403 FORBIDDEN` (CSRF failure).

---

### 2.6 Attendance Summary, Sessions & Progress
- **Method & Path:** `GET /api/attendance/summary`
- **Purpose:** Retrieves an intern's profile metadata, attendance sessions, daily summaries, optional monthly summary, and cumulative internship progress.
- **Auth / Roles:** Authenticated (`INTERN`, `SUPERVISOR`, `ADMIN`).
- **Ownership / Assignment (`assertCanReadIntern`):**
  - `INTERN`: Own `internId` only (defaults to `actor.internId` when omitted). Requesting another intern returns `403 FORBIDDEN`.
  - `SUPERVISOR`: Assigned interns (`target.supervisorId === actor.internId`) or own record. Unassigned intern returns `403 FORBIDDEN`.
  - `ADMIN`: Any intern (read-only).
- **Query Params:**
  - `internId` (optional, `^[A-Za-z0-9_-]{1,64}$`; defaults to `actor.internId`).
  - `month` (optional, `YYYY-MM`; filters `sessions` and `dailySummaries` to that month and populates `monthlySummary`).
- **Success (`200`):**
  ```json
  {
    "ok": true,
    "data": {
      "intern": {
        "internId": "INT-DISC-001",
        "fullName": "Discord Test Intern",
        "school": "Test State University",
        "course": "BS Computer Science",
        "team": "Takumi",
        "supervisorName": "Test Supervisor Assigned",
        "startDate": "2026-12-18",
        "requiredMinutes": 29160
      },
      "sessions": [],
      "dailySummaries": [],
      "monthlySummary": null,
      "progress": {
        "internId": "INT-DISC-001",
        "requiredMinutes": 29160,
        "totalCreditedMinutes": 480,
        "remainingMinutes": 28680,
        "completionPercent": 1.6,
        "completedDaysCount": 1,
        "flaggedSessionsCount": 0,
        "projectedCompletionDate": "2027-03-22",
        "lastActivityAt": "2026-12-18T15:53:08.263Z",
        "recalculatedAt": "2026-12-18T17:05:59.863Z"
      }
    }
  }
  ```
- **Empty-State Behavior:** New intern with no attendance returns `sessions: []`, `dailySummaries: []`, `monthlySummary: null` (or zeroed monthly summary when `month` is passed), `progress: null`.
- **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `429 RATE_LIMITED`, `503 STORAGE_UNAVAILABLE`.
- **Pagination / Filtering:** Month filtering (`month=YYYY-MM`) only; no pagination.

---

### 2.7 List Correction Requests
- **Method & Path:** `GET /api/corrections`
- **Purpose:** Lists correction requests visible to the authenticated actor.
- **Auth / Roles & Scoping:**
  - `INTERN`: Own requests only (`listByIntern(actor.internId)`).
  - `SUPERVISOR`: Requests belonging to assigned interns (`listBySupervisorId(actor.internId)`).
  - `ADMIN`: All requests across all users (read-only visibility).
- **Query Params:** None implemented.
- **Success (`200`):** `{ requests: CorrectionRequest[] }`.
- **Empty-State Behavior:** `{ requests: [] }`.
- **Errors:** `401 UNAUTHORIZED`, `403 FORBIDDEN`, `429 RATE_LIMITED`, `503 STORAGE_UNAVAILABLE`.
- **Limitations:** No server-side `status` or `internId` query filtering or pagination; client-side/server-component presentation filtering is used in Phase 8B.3a (`/intern/corrections`, `?status=PENDING|APPROVED|REJECTED`). Full Phase 8B.3b submission contract documented in [CORRECTION_SUBMISSION_UI_CONTRACT.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/CORRECTION_SUBMISSION_UI_CONTRACT.md).

### 2.8 Submit Correction Request (Intern)
- **Method & Path:** `POST /api/corrections`
- **Purpose:** Creates a `PENDING` attendance correction request for the authenticated intern. Does **not** mutate attendance records.
- **Auth / Roles:** `INTERN` only (`403` for `SUPERVISOR`/`ADMIN`).
- **CSRF & Idempotency:** CSRF required; `x-idempotency-key` header or `idempotencyKey` body field supported.
- **Request Body (`WebCreateCorrectionSchema`, strict):**
  ```json
  {
    "targetSessionId": "SES-9be95077-8783-4920-ab91-bb308622b935",
    "attendanceDate": "2026-12-18",
    "requestType": "EDIT_TIME | ADD_MISSING_SESSION | RESOLVE_MISSING_OUT | REMARK_UPDATE",
    "proposedStartTimestamp": "2026-12-18T01:00:00.000Z",
    "proposedEndTimestamp": "2026-12-18T10:00:00.000Z",
    "reason": "Minimum 10 characters, max 500 characters.",
    "idempotencyKey": "optional-4-to-128-chars"
  }
  ```
- **Success:** `201` on creation (`{ request, idempotentReplay: false }`), `200` on identical replay (`{ request, idempotentReplay: true }`).
- **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `409 IDEMPOTENCY_CONFLICT`, `429 RATE_LIMITED`.
- **Frontend Implementation, Hardening & Live Verification (Phases 8B.3b, 8B.3b.1 & 8B.3c):** Wired in `apps/web/src/components/corrections/correction-request-form.tsx` + `apps/web/src/lib/corrections/submission.ts` on `/intern/corrections` (`X-Requested-With: hiraiya-web`, stable per-submission `x-idempotency-key`, Asia/Manila `+08:00` conversion, ref-based duplicate-submit guard, and explicit `CorrectionSubmissionUiState` locking fields during uncertain network/5xx and malformed `200`/`201` responses). Server-side `AttendanceDataService.submitCorrectionRequest()` (shared by `POST /api/corrections` and `POST /api/bot/corrections`) enforces authoritative `targetSessionId` ownership/existence (generic `403 FORBIDDEN`), attendance-date matching, session eligibility, and type-specific timestamp rules under `withInternLock(internId)` after persistent idempotent replay checks. Live-verified in Phase 8B.3c via `INT-DISC-001` web submission → `HTTP 201` (`COR-61da02a9-33bb-4c85-ac9c-d58638dc8147`, `PENDING`).

### 2.9 Review Correction Request (Supervisor)
- **Method & Path:** `POST /api/corrections/[requestId]/review`
- **Purpose:** Approves or rejects a `PENDING` correction request under the intern-level lock. Approval atomically applies the associated attendance adjustment, writes a write-ahead audit log, and recalculates `Daily Summary` and `Internship Progress`. Rejection records review metadata without modifying attendance.
- **Auth / Roles & Ownership (`assertCanAdjustIntern`):** `SUPERVISOR` with `canEditAttendance === true` assigned to the request's intern. `ADMIN` without explicit supervisor assignment/editing authority is rejected (`403`). Unknown `requestId` also returns `403` to prevent ID enumeration.
- **Path Params:** `requestId` (`^[A-Za-z0-9_-]{1,64}$`).
- **CSRF & Idempotency:** CSRF required; `x-idempotency-key` or `idempotencyKey` supported.
- **Request Body (`WebReviewCorrectionSchema`, strict):**
  ```json
  {
    "decision": "APPROVED | REJECTED",
    "reviewNotes": "Minimum 5 characters, max 500 characters.",
    "idempotencyKey": "optional-4-to-128-chars"
  }
  ```
- **Success (`200`):** `{ request, adjustmentResult?, idempotentReplay }`.
- **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `409 CONFLICT` (already reviewed), `409 IDEMPOTENCY_CONFLICT`, `429 RATE_LIMITED`.

---

### 2.10 Supervisor Manual Add Session
- **Method & Path:** `POST /api/attendance/sessions`
- **Purpose:** Creates a `SUPERVISOR_MANUAL` (`ADJUSTED`) attendance session for an assigned intern, writes a write-ahead `ADD_SESSION` audit log, and recalculates derived summaries and progress.
- **Auth / Roles & Ownership (`assertCanAdjustIntern`):** `SUPERVISOR` with `canEditAttendance === true` assigned to `body.internId`.
- **CSRF & Idempotency:** CSRF required; `x-idempotency-key` or `idempotencyKey` supported.
- **Request Body (`WebAddSessionSchema`, strict):**
  ```json
  {
    "internId": "INT-DISC-001",
    "attendanceDate": "2026-12-18",
    "startTimestamp": "2026-12-18T01:00:00.000Z",
    "endTimestamp": "2026-12-18T04:00:00.000Z",
    "remarks": "Optional remarks (max 500)",
    "reason": "Mandatory audit reason (10–500 chars)",
    "idempotencyKey": "optional-4-to-128-chars"
  }
  ```
- **Success:** `201` on creation, `200` on identical replay (`{ session, dailySummary, progress, auditLog, idempotentReplay }`).
- **Errors:** `400 VALIDATION_ERROR` (e.g., reason < 10 chars, invalid timestamps, `end <= start`, invalid `YYYY-MM-DD`), `401`, `403`, `409 CONFLICT` (session overlap), `409 IDEMPOTENCY_CONFLICT`, `429`. *(Note: `validateSupervisorAdjustment()` currently does **not** reject historical dates before `intern.startDate` or future dates for `ADD_SESSION`/`EDIT_SESSION`; pre-`start_date` enforcement is a pending Phase 9 policy review item.)*

### 2.11 Supervisor Adjust Existing Session
- **Method & Path:** `PATCH /api/attendance/sessions/[sessionId]`
- **Purpose:** Modifies an existing session (`EDIT_SESSION`, `RESOLVE_FLAGGED`, `APPROVE_NON_WORKING_DAY`, `REJECT_NON_WORKING_DAY`, `VOID_SESSION`), preserves original timestamps, writes a write-ahead audit log, and recalculates derived summaries and progress.
- **Auth / Roles & Ownership (`assertCanAdjustIntern`):** `SUPERVISOR` with `canEditAttendance === true` assigned to `body.internId`.
- **Path Params:** `sessionId` (`^[A-Za-z0-9_-]{1,64}$`).
- **CSRF & Idempotency:** CSRF required; `x-idempotency-key` or `idempotencyKey` supported.
- **Request Body (`WebAdjustSessionSchema`, strict):**
  ```json
  {
    "internId": "INT-DISC-001",
    "actionType": "EDIT_SESSION | RESOLVE_FLAGGED | APPROVE_NON_WORKING_DAY | REJECT_NON_WORKING_DAY | VOID_SESSION",
    "attendanceDate": "2026-12-18",
    "startTimestamp": "2026-12-18T01:00:00.000Z",
    "endTimestamp": "2026-12-18T10:00:00.000Z",
    "status": "ADJUSTED",
    "remarks": "Optional remarks (max 500)",
    "reason": "Mandatory audit reason (10–500 chars)",
    "idempotencyKey": "optional-4-to-128-chars"
  }
  ```
- **Success (`200`):** `{ session, dailySummary, progress, auditLog, idempotentReplay }`.
- **Errors:** `400`, `401`, `403`, `404 NOT_FOUND`, `409 CONFLICT` / `IDEMPOTENCY_CONFLICT`, `429`.

---

### 2.12 Audit Logs
- **Method & Path:** `GET /api/audit-logs`
- **Purpose:** Retrieves adjustment audit history scoped to the actor's role.
- **Auth / Roles & Scoping (`assertCanViewAuditLogs`):**
  - `INTERN`: Rejected (`403 FORBIDDEN`).
  - `SUPERVISOR`: Assigned interns only (optional `internId` must be assigned; otherwise `403`).
  - `ADMIN`: All interns (or filtered by optional `internId`).
- **Query Params:** Optional `internId` (`^[A-Za-z0-9_-]{1,64}$`).
- **Success (`200`):** `{ logs: AdjustmentLog[] }`.
- **Empty-State Behavior:** `{ logs: [] }`.
- **Limitations:** No date-range filter, action-type filter, or pagination.

### 2.13 DTR Report Payload (Monthly & Consolidated)
- **Method & Path:** `GET /api/dtr/[internId]`
- **Purpose:** Returns the structured DTR payload used by Monthly DTR, Consolidated DTR, and A4 Print views.
- **Auth / Roles & Scoping (`assertCanReadIntern`):**
  - `INTERN`: Own `internId` only.
  - `SUPERVISOR`: Assigned interns (or own).
  - `ADMIN`: Any intern (read-only).
- **Path Params:** `internId` (`^[A-Za-z0-9_-]{1,64}$`).
- **Query Params:**
  - `mode`: `"monthly"` (default) or `"consolidated"`.
  - `month`: Optional `YYYY-MM` (used when `mode === "monthly"`).
- **Rate Limit:** `REPORT_EXPORT`.
- **Success (`200`):** `{ mode, month, profile, sessions, dailySummaries, monthlySummary, progress }`.
- **Empty-State Behavior:** `sessions: []`, `dailySummaries: []`, `monthlySummary: null`, `progress: null`.
- **Errors:** `400`, `401`, `403`, `429`, `503`.
- **Personal DTR Page Filter Contract (`/intern/dtr`, Phase 8B.2):** Server Component uses `requirePageAccess({ allowedRoles: ["INTERN"] })` + `loadInternDtrData()` (never accepting browser-supplied `internId`): absent params default to current `Asia/Manila` month; `?month=YYYY-MM` filters to a validated calendar month; `?view=all` shows all recorded periods; invalid/duplicate/conflicting query params safely fall back to the current month with a warning banner. All-records retrieval fetches full intern session/summary arrays without pagination (scalability noted for Phase 9).
- **Official Monthly & Consolidated A4 Portrait DTR Print Route (`/dtr/[internId]/print`, Phases 8E.2–8E.4):** `force-dynamic` Server Component guarded by `requirePageAccess({ allowedRoles: ["INTERN", "SUPERVISOR", "ADMIN"], targetInternId: internId })` and backed strictly by `loadAuthoritativeDtrReport()` (zero mock-data fallback, zero repository writes). Omitting `month` in `mode=monthly` defaults to current `Asia/Manila` `YYYY-MM`; supplying an invalid `month` renders an explicit `Invalid Reporting Month` error rather than silently substituting another month. `mode=consolidated` renders the full multi-page `DtrConsolidatedDocument` (`canPrint={true}`) with chronological monthly sections, distinct per-month subtotals, single Consolidated Attendance Totals block, and post-March-16 attendance preservation. Non-production Test/Review watermark is evaluated server-side via `resolveDtrEnvironmentDesignation()` (never relying solely on `NODE_ENV`). Screen-only controls (`DtrPrintToolbar`) are hidden via `.no-print` in `print.css` (`@page { size: A4 portrait; margin: 12mm; }`).

---

### 2.14 Admin User Directory & Role Management
- **Method & Path:** `GET /api/admin/users`
  - **Auth / Roles:** `ADMIN` only (`403` for `INTERN` and `SUPERVISOR`).
  - **Success (`200`):** `{ users: InternProfile[] }`.
  - **Limitations:** Returns profile rows only (no embedded `InternshipProgress`); no pagination or search query params.
- **Method & Path:** `POST /api/admin/users` and `PATCH /api/admin/users` (alias to `POST`)
  - **Auth / Roles:** `ADMIN` only.
  - **CSRF:** Required.
  - **Request Body (`AdminUpsertUserSchema`, strict):** `internId`, `discordUserId`, `fullName`, `email?`, `school`, `course`, `team`, `role` (`INTERN | SUPERVISOR | ADMIN`), `canEditAttendance` (boolean), `supervisorId?`, `supervisorName`, `requiredMinutes` (default `29160`), `startDate` (`YYYY-MM-DD`), `status` (`ACTIVE | INACTIVE`).
  - **Success:** `201` on insert, `200` on update (`{ user: InternProfile }`).
  - **Limitations:** No delete endpoint (deactivation is via `status: "INACTIVE"`). No idempotency key header.

### 2.15 Holiday Configuration
- **Method & Path:** `GET /api/admin/holidays`
  - **Auth / Roles:** `ADMIN` and `SUPERVISOR` (`403` for `INTERN`).
  - **Success (`200`):** `{ holidays: HolidayEntry[] }`.
- **Method & Path:** `PUT /api/admin/holidays`
  - **Auth / Roles:** `ADMIN` only (`403` for `SUPERVISOR` and `INTERN`).
  - **CSRF:** Required.
  - **Body Limit:** `32 KiB`.
  - **Request Body (`AdminSaveHolidaysSchema`, strict):** `{ holidays: Array<{ holidayDate, name, type: "OFF" | "WORKING", notes? }> }` (max 100 entries).
  - **Success (`200`):** `{ holidays: HolidayEntry[] }` (executed under `withGlobalLock`).
  - **Limitations:** Full-table replacement; does not automatically trigger retroactive recalculation of existing `Daily Summary` or `Internship Progress` rows.

---

## 3. Bot-Only Endpoints (Not for Browser Consumption)
The following routes are strictly HMAC-SHA256 signed server-to-server endpoints for JOEY (`apps/bot`) and must **never** be called by browser code:
- `POST /api/bot/time-in`
- `POST /api/bot/time-out`
- `GET /api/bot/progress`
- `POST /api/bot/corrections`

---

## 4. Explicitly Identified Missing Backend Contracts (Phase 8 Considerations)

The following frontend requirements have **no dedicated HTTP API endpoint** in the current Phase 7C/7E backend. They are documented here rather than invented:

| Gap ID | Needed Frontend Capability | Current Backend Reality | Recommended Phase 8 Handling |
|---|---|---|---|
| **GAP-01** | **Supervisor Assigned Intern Directory** (`/supervisor`) | `GET /api/admin/users` is `ADMIN`-only (`403` for `SUPERVISOR`). However, `runtime.users.listBySupervisorId(actor.internId)` already exists in `SheetsUserRepository`. | **Phase 8C:** Render assigned interns via Next.js Server Component using `runtime.users.listBySupervisorId()` (no new API required) OR request separate authorization for a read-only `GET /api/supervisor/interns` endpoint if client-side refetching is needed. |
| **GAP-02** | **Bulk Internship Progress List** (Supervisor & Admin Overview tables) | `runtime.attendance.getProgress(internId)` fetches one intern at a time; no bulk `/api/progress` endpoint exists. | **Phase 8C/8D:** Use Server Components with `Promise.all` (bounded by the 5-second per-tab read cache in `GoogleSheetsTransport`, which collapses concurrent reads of `Internship Progress` into a single Sheets API call). |
| **GAP-03** | **Server-Side Filtering & Pagination** (`GET /api/corrections`, `GET /api/audit-logs`, `GET /api/admin/users`) | All three return the full scoped array without query-string filtering or cursor pagination. | **Phase 8B/8C/8D:** Perform deterministic client-side filtering/sorting for MVP cohort sizes (<100 interns). |
| **GAP-04** | **Live System Integration Health Details** (`/admin` system status) | `GET /api/health` returns static scaffold metadata (`status: "scaffold", phase: 6`) and does not report Google Sheets latency or bot status. | **Phase 8D:** Display static environment/policy configuration status and defer live health-probe expansion to a separately approved enhancement. |
| **GAP-05** | **Intern Holiday Calendar Visibility** | `GET /api/admin/holidays` restricts access to `ADMIN` and `SUPERVISOR` (`403` for `INTERN`). | **Phase 8B:** Do not call `/api/admin/holidays` from Intern pages; rely on `DailySummary.isHoliday` flags already returned by `GET /api/attendance/summary`. |
