# HIRAIYA DTR — Correction Submission UI Contract (Phase 8B.3b Specification)

**Document Status:** Implemented & Offline-Verified in Phase 8B.3b (Awaiting Explicit Authorization for Phase 8B.3c Controlled Live Submission)  
**Last Source-Verified:** 2026-12-19 (`apps/web/src/lib/corrections/submission.ts`, `apps/web/src/components/corrections/correction-request-form.tsx`, `apps/web/src/app/api/corrections/route.ts`, `apps/web/src/lib/auth/csrf.ts`, `apps/web/src/lib/auth/api-schemas.ts`, `apps/web/src/lib/sheets/orchestrator.ts`)

---

## 1. Endpoint & Authentication Contract
- **Method & Path:** `POST /api/corrections`
- **Authentication:** Active signed `hiraiya_session` HttpOnly cookie, resolved live (non-cached `Interns` lookup) via `resolveAuthenticatedUser()`.
- **Authorization:** `assertRole(actor, ["INTERN"])` — strictly `INTERN` only (`403 FORBIDDEN` for `SUPERVISOR` and `ADMIN`). The server derives `internId` exclusively from `actor.internId` (never from the request body).
- **Rate Limiting:** `RATE_LIMIT_RULES.WEB_MUTATION` keyed by `actor.internId` (`429 RATE_LIMITED`).
- **Body Size Limit:** `readBoundedRawBody(request)` (`16 KiB` default).

---

## 2. Verified CSRF Contract (`apps/web/src/lib/auth/csrf.ts`)
> **Documentation Reconciliation:** Earlier architecture drafts mentioned `X-Hiraiya-CSRF: 1`. Direct source inspection confirms the actual enforced server-side contract is **`X-Requested-With: hiraiya-web`**.

All browser `POST /api/corrections` requests **MUST** include:
1. Same-origin `credentials: "same-origin"` (transmits `SameSite=Lax` `hiraiya_session` cookie and `Origin` header matching `APP_BASE_URL`).
2. Custom header: **`X-Requested-With: hiraiya-web`** (`CSRF_HEADER_NAME = "x-requested-with"`, `CSRF_HEADER_VALUE = "hiraiya-web"`).
- Missing/invalid header or mismatched `Origin`/`Referer` returns **`403 FORBIDDEN`**.

---

## 3. Verified Idempotency Contract (`apps/web/src/app/api/corrections/route.ts` & `orchestrator.ts`)
Resolution precedence in `POST /api/corrections`:
1. HTTP header **`x-idempotency-key`** (`IDEMPOTENCY_KEY_HEADER`, trimmed)
2. Request body field **`idempotencyKey`** (optional string, `4–128` chars)
3. Server-generated fallback `web:<crypto.randomUUID()>`

**Behavior:**
- Frontend **MUST** generate one stable key per logical submission attempt (e.g., `web-corr:${crypto.randomUUID()}`), send it in `x-idempotency-key`, and reuse the **same key** if retrying after an ambiguous network timeout. Generate a fresh key only after the user edits form fields or starts a new submission.
- **First submission:** Persists `PENDING` row in `Correction Requests` with SHA-256 `payloadHash` → **`201 Created`** `{ ok: true, data: { request, idempotentReplay: false }, meta: { serverTime } }`.
- **Identical replay (same key + identical canonical payload):** Returns **`200 OK`** `{ ok: true, data: { request, idempotentReplay: true }, meta: { serverTime } }` with zero duplicate rows.
- **Conflicting reuse (same key + modified payload):** Returns **`409 Conflict`** (`IDEMPOTENCY_CONFLICT`).

---

## 4. Strict Request Body Schema (`WebCreateCorrectionSchema`)
Unknown keys are rejected (`400 VALIDATION_ERROR`):
```json
{
  "targetSessionId": "SES-... | null (optional, ^[A-Za-z0-9_-]{1,64}$)",
  "attendanceDate": "YYYY-MM-DD (required)",
  "requestType": "EDIT_TIME | ADD_MISSING_SESSION | RESOLVE_MISSING_OUT | REMARK_UPDATE (required)",
  "proposedStartTimestamp": "ISO-8601 with offset, e.g. 2026-12-18T09:00:00+08:00 | null (optional)",
  "proposedEndTimestamp": "ISO-8601 with offset, e.g. 2026-12-18T18:00:00+08:00 | null (optional)",
  "reason": "Trimmed string, 10–500 characters (required)",
  "idempotencyKey": "4–128 characters (optional if sent via x-idempotency-key header)"
}
```

---

## 5. Source-Verified Correction Type Field Matrix
Distinguishes **Submission-Time Validation** (`POST /api/corrections` → `WebCreateCorrectionSchema`) from **Supervisor Approval-Time Validation** (`reviewCorrectionRequest` → `applySupervisorAdjustmentUnlocked` → `validateSupervisorAdjustment`):

| Request Type | Target Session (`targetSessionId`) | `attendanceDate` | `proposedStartTimestamp` | `proposedEndTimestamp` | `reason` | Approval-Time Action & Validation |
|---|---|---|---|---|---|---|
| **`EDIT_TIME`** (*Edit Attendance Time*) | Schema: optional/nullable. **Approval: required** (existing session owned by intern). **UI 8B.3b: require selection.** | Required (`YYYY-MM-DD`) | Schema: optional. Approval: falls back to existing start if omitted. **UI: require valid time or keep existing.** | Schema: optional. Approval: must be strictly `> start`, non-overlapping. | Required (`10–500` chars) | Maps to `EDIT_SESSION`; preserves `original*` timestamps; checks `end > start` & non-overlap. |
| **`ADD_MISSING_SESSION`** (*Add Missing Session*) | Schema: optional/nullable. **Approval: ignored (`null` creates new session). UI: omit / `null`.** | Required (`YYYY-MM-DD`) | Schema: optional. **Approval: required.** **UI 8B.3b: require.** | Schema: optional. **Approval: required** (`> start`, non-overlapping). **UI 8B.3b: require.** | Required (`10–500` chars) | Maps to `ADD_SESSION`; creates `ADJUSTED` session; checks `end > start` & non-overlap. |
| **`RESOLVE_MISSING_OUT`** (*Resolve Missing Time-Out*) | Schema: optional/nullable. **Approval: required** (existing `FLAGGED_MISSING_OUT` / open session). **UI: require selection.** | Required (`YYYY-MM-DD`) | Schema: optional. Approval: keeps existing start if omitted. | Schema: optional. **Approval: required** (`> start`, non-overlapping). **UI 8B.3b: require.** | Required (`10–500` chars) | Maps to `RESOLVE_FLAGGED`; transitions open/flagged session to `ADJUSTED` with end timestamp. |
| **`REMARK_UPDATE`** (*Update Attendance Remarks*) | Schema: optional/nullable. **Approval: required** (existing session). **UI: require selection.** | Required (`YYYY-MM-DD`) | Schema: optional (`null` preserves existing start). **UI: omit / `null`.** | Schema: optional (`null` preserves existing end). **UI: omit / `null`.** | Required (`10–500` chars) | Maps to `EDIT_SESSION`; preserves existing timestamps; sets `remarks = supervisor reviewNotes`. |

- **Historical / Future Dates & Weekends/Holidays:** Neither `POST /api/corrections` nor `validateSupervisorAdjustment()` currently enforces `start_date` floors or rejects future dates (Phase 9 policy review item). Approved requests set session status to `ADJUSTED` directly.

---

## 6. Date & Asia/Manila Timestamp Conversion Rules
- Browser date (`YYYY-MM-DD`) and local clock (`HH:MM`) inputs **MUST** be converted explicitly to `Asia/Manila` ISO-8601 strings with `+08:00` offset (`YYYY-MM-DDTHH:MM:00+08:00`) — never relying on browser-local `new Date().toISOString()` timezone assumptions.
- For overnight shifts where proposed Time Out falls on the next Manila calendar day, UI must support an explicit next-day indicator or date+time picker so `proposedEndTimestamp > proposedStartTimestamp`.

---

## 7. Error Mapping & Ambiguous Network Recovery
| HTTP Status / Code | Safe UI Message |
|---|---|
| `400 VALIDATION_ERROR` | Inline field-level validation guidance (reason `10–500` chars, valid `YYYY-MM-DD`, valid timestamps). |
| `401 UNAUTHORIZED` | Redirect to `/login?error=session_expired`. |
| `403 FORBIDDEN` | `"You do not have permission to submit this correction request."` |
| `409 IDEMPOTENCY_CONFLICT` | `"This submission key was already used with different details. Review your request and try again."` |
| `429 RATE_LIMITED` | `"Too many requests. Please wait a moment before trying again."` |
| `503 STORAGE_UNAVAILABLE` / Network timeout | `"Could not confirm whether your request was saved. You may safely retry with the same submission or refresh your history."` *(Reuse same `x-idempotency-key` on retry!)* |

---

## 8. Verification Status (Phases 8B.3b, 8B.3b.1 & 8B.3c)
- **Phase 8B.3b & 8B.3b.1 (Offline Only — Approved):** Implemented `apps/web/src/lib/corrections/submission.ts`, `apps/web/src/components/corrections/correction-request-form.tsx`, shared server-side target-session authorization & validation in `apps/web/src/lib/sheets/orchestrator.ts` (generic `403 FORBIDDEN` for foreign and nonexistent sessions across both `POST /api/corrections` and `POST /api/bot/corrections`), minimal bot modal normalization in `apps/bot/src/handlers/interactions.ts`, and comprehensive offline security/recovery tests (`103/103` passing monorepo tests, `30/30` Next.js routes, `0` new dependencies).
- **Phase 8B.3c (Controlled Live Web Submission — Completed, Pending Phase 8B.4 Approval):** Submitted 1 authorized synthetic `PENDING` `REMARK_UPDATE` request via `/intern/corrections` → `POST /api/corrections` (`HTTP 201`) as `INT-DISC-001` targeting `SES-b35754cd-d1da-4b3b-afb3-db7533efcbea` (`2026-12-18`, `proposed* = null`) → persisted **`COR-61da02a9-33bb-4c85-ac9c-d58638dc8147`** (`PENDING`, `Correction Requests: 4 → 5`, all 6 other tabs & prior 4 corrections SHA-256 identical, new global SHA-256 `6F5E4028B0119385FDE0032DD5FFF7BE3EB3F55E214BB7C0ADAFE41E7FC7E548`). Live browser same-key replay recorded as `DEFERRED` (offline replay verified). Request preserved `PENDING` for Phase 8F live supervisor review.
