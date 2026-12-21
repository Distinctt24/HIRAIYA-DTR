# HIRAIYA DTR — Google Sheets Data Schema & Integrity Guide

> **Verification Status:** **Mock-Verified** (Phase 7B offline `FakeSheetsTransport` integration suite). **Live Google Sheets verification is pending** credential and spreadsheet provisioning in Phase 7E.

## 1. Supported Node.js Runtime
- Standardized target runtime: **Node.js 24 LTS** (`.nvmrc` = `24`, root `package.json` `engines.node >= 24.0.0`).

## 2. Seven-Tab Google Sheets Schema (`apps/web/src/lib/sheets/schema.ts`)

Every tab's header row is validated before reads/writes (`SHEETS_SCHEMA_MISMATCH` on drift). All records use stable string IDs (never spreadsheet row numbers). All timestamps use ISO-8601 with explicit `+08:00` offset; all durations use integer minutes.

| # | Tab Name | Ownership | Primary Key | Column Count | Key Columns & Purpose |
|---|---|---|---|---:|---|
| 1 | `Interns` | Admin (Authoritative) | `intern_id` | 16 | `intern_id`, `discord_user_id`, `full_name`, `email`, `school`, `course`, `team`, `role`, `can_edit_attendance`, `supervisor_id`, `supervisor_name`, `required_minutes`, `start_date`, `status`, `created_at`, `updated_at` |
| 2 | `Attendance Sessions` | Shared API (Authoritative) | `session_id` | 17 | `session_id`, `intern_id`, `attendance_date`, `start_timestamp`, `end_timestamp`, `duration_minutes`, `source`, `status`, `remarks`, `idempotency_key`, `payload_hash`, `time_out_idempotency_key`, `time_out_payload_hash`, `original_start_timestamp`, `original_end_timestamp`, `created_at`, `updated_at` |
| 3 | `Daily Summary` | Shared API (Derived) | `summary_id` | 17 | `summary_id`, `intern_id`, `attendance_date`, `month_key`, `completed_session_count`, `pending_session_count`, `flagged_session_count`, `rejected_session_count`, `total_rendered_minutes`, `pending_rendered_minutes`, `break_deduction_minutes`, `credited_minutes`, `excess_minutes`, `is_weekend`, `is_holiday`, `daily_remarks`, `recalculated_at` |
| 4 | `Internship Progress` | Shared API (Derived) | `intern_id` | 10 | `intern_id`, `required_minutes`, `total_credited_minutes`, `remaining_minutes`, `completion_percent`, `completed_days_count`, `flagged_sessions_count`, `projected_completion_date`, `last_activity_at`, `recalculated_at` |
| 5 | `Holidays` | Admin (Authoritative) | `holiday_date` | 6 | `holiday_date`, `name`, `type` (`OFF` \| `WORKING`), `notes`, `updated_by`, `updated_at` |
| 6 | `Correction Requests` | Intern/Supervisor (Authoritative) | `request_id` | 17 | `request_id`, `intern_id`, `target_session_id`, `attendance_date`, `request_type`, `proposed_start_timestamp`, `proposed_end_timestamp`, `reason`, `status`, `reviewed_by`, `review_notes`, `idempotency_key`, `payload_hash`, `review_idempotency_key`, `review_payload_hash`, `created_at`, `reviewed_at` |
| 7 | `Adjustment Logs` | Shared API (Append-Only) | `log_id` | 14 | `log_id`, `session_id`, `intern_id`, `related_request_id`, `action_type`, `before_json`, `after_json`, `reason`, `actor_user_id`, `actor_name`, `actor_role`, `idempotency_key`, `payload_hash`, `created_at` |

## 3. Persistent Idempotency Within the 7-Tab Schema
- **Time In:** `Attendance Sessions.idempotency_key` + `payload_hash` (e.g., `discord:${interaction.id}`).
- **Time Out:** Independent `Attendance Sessions.time_out_idempotency_key` + `time_out_payload_hash` on the same session row.
- **Supervisor Adjustments / Approvals / Rejections / Voids:** Independent `Adjustment Logs.idempotency_key` + `payload_hash` (supports unlimited distinct operations on the same session).
- **Correction Requests & Reviews:** `Correction Requests.idempotency_key` + `review_idempotency_key`.
- **Conflict Detection:** Reusing an idempotency key with a different SHA-256 `payload_hash` fails fast with `IDEMPOTENCY_CONFLICT` (`409`).

## 4. Concurrency & Deployment Assumptions
- `InProcessWriteLockManager` provides per-intern async mutexes (`withInternLock`) and a global drain lock (`withGlobalLock`) for multi-intern changes (e.g., `Holidays`).
- **Explicit Limitation:** In-process locks protect **only a single running Node.js backend process**. They are NOT distributed locks.
- `parseGoogleSheetsConfig` enforces `SINGLE_INSTANCE_WRITER_MODE=true` at startup to prevent accidental multi-instance writer deployments.

## 5. Partial Failure Recovery & Auditability
- **Authoritative-First Write Ordering:** Authoritative session/request write → append-only `Adjustment Logs` → idempotent `recalculateInternSummaries(internId)`.
- **Self-Healing Retries:** Retrying a Time Out or Supervisor Adjustment with the same idempotency key after a partial summary failure re-runs `recalculateInternSummaries` cleanly without duplicating sessions, audit logs, or daily summaries.
- **Audit Immutability Caveat:** `SheetsAuditLogRepository` intentionally exposes no update/delete methods. Because Google Sheets cannot prevent a spreadsheet owner from manually editing cells, production access must be restricted to the GCP Service Account (Editor on the single workbook only) and one HIRAIYA Admin owner, paired with nightly GAS Drive snapshots.
