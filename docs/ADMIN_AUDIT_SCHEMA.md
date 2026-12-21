# HIRAIYA — Administrative Audit Schema (`Admin Audit Logs`, 8th Tab)

**Date:** December 21, 2026  
**Architecture Decision:** `A-01` (Approved for Local Implementation & Offline Testing; Live Tab Migration Pending Separate Explicit Approval)  
**Tab Name:** `Admin Audit Logs`  
**Repository:** `apps/web/src/lib/sheets/admin-audit.ts` (`SheetsAdminAuditRepository`)

---

## 1. Ordered 13-Column Schema
| # | Column | Description |
|---:|---|---|
| 1 | `event_id` | Unique event identifier (`ADM-EVT-<uuid>`) |
| 2 | `operation_id` | Logical operation identifier grouping `PREPARED` → `APPLIED` / `FAILED` / `RECONCILED` rows (`ADM-OP-<uuid>`) |
| 3 | `operation_state` | `PREPARED`, `APPLIED`, `FAILED`, or `RECONCILED` — an audit row is NEVER assumed complete without an `APPLIED` or `RECONCILED` event |
| 4 | `actor_user_id` | Authoritative server-resolved `actor.internId` (never browser-supplied) |
| 5 | `entity_type` | `USER` or `HOLIDAY_CALENDAR` |
| 6 | `entity_id` | Target `internId` or `GLOBAL_CALENDAR` |
| 7 | `action` | `USER_CREATE`, `USER_UPDATE`, `ROLE_CHANGE`, `PERMISSION_CHANGE`, `SUPERVISOR_REASSIGN`, `STATUS_CHANGE`, `REQUIRED_MINUTES_CHANGE`, `IDENTITY_REMAP`, or `HOLIDAY_CALENDAR_REPLACE` |
| 8 | `before_json` | Minimal privacy-safe before snapshot (excludes raw email, full Discord snowflake, credentials, tokens, cookies) |
| 9 | `after_json` | Minimal privacy-safe after snapshot (same privacy exclusions) |
| 10 | `reason` | Operation context or failure reason (formula-escaped via `escapeSpreadsheetCell`) |
| 11 | `idempotency_key` | Persistent client-supplied `x-idempotency-key` (nullable) |
| 12 | `payload_hash` | Deterministic SHA-256 of canonical request payload for conflict detection (nullable) |
| 13 | `created_at` | ISO-8601 UTC timestamp |

---

## 2. Privacy, Fail-Closed & Append-Only Guarantees
- **Privacy:** `buildPrivacySafeUserSnapshot()` masks Discord IDs to `***last4` and omits raw emails, secrets, session cookies, and tokens.
- **Fail-Closed:** `verifyAvailable()` rejects privileged mutations with HTTP `503 STORAGE_UNAVAILABLE` if `Admin Audit Logs` is missing or headers mismatch.
- **Append-Only Caveat:** Application code appends rows strictly without in-place modification; however, Google Spreadsheet owners with direct UI access retain manual editing capability outside the application.
- **Minimal Admin Audit UI Proposal (Section 20):** Future read-only route `/admin/audit` (strictly `ADMIN`-only, reusing `SupervisorAuditViewer` table primitives) displaying `eventId`, `operationState`, `actorUserId`, `entityType`, `entityId`, `action`, `reason`, and `createdAt` (hiding raw `payloadHash` and `idempotencyKey`).
