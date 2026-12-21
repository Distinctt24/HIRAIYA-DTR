# HIRAIYA — Phase 9B Administrative Data Integrity & Architecture Proposals

**Date:** December 21, 2026  
**Scope:** Failure-injection verification on existing 7-tab storage + concrete architecture proposals for items requiring schema/API approval before production rollout.

---

## 1. Offline Failure-Injection & Recovery Verification (`phase-9b-data-integrity.test.ts`)
- **Holiday Write-Before-Clear (`SheetsHolidayRepository.saveAll`):**
  - Mid-write failure: Existing holiday rows and `holiday_date` headers remain intact; `CachedSheetsTransport` conservatively invalidates cache.
  - Trailing-row cleanup failure (shrinking 3 → 1 rows): Replacement row written, leftover trailing rows detectable, and retry of the same save cleanly clears trailing rows with `0` duplicates.
- **Required-Minute Multi-Tab Partial Failure (`PATCH /api/admin/users`):**
  - Simulated `Internship Progress` outage during `requiredMinutes` update (`29160 → 24000`) surfaces HTTP `5xx` (never returns silent `200`) and leaves `loadAuthoritativeDtrReport` transparently reflecting the updated profile requirement without fabricating verified progress.
  - **Architectural Limit:** Google Sheets API v4 does not provide cross-tab ACID transactions.

---

## 2. Architecture & API Proposals Requiring Explicit Approval (Not Unilaterally Applied)

| Proposal ID | Blocker Addressed | Concrete Minimal Proposal | Breaking? |
|---|---|---|---|
| **PROP-ARCH-01** | **BLK-TECH-02 & BLK-TECH-04** (Admin Auditing & Persistent Idempotency) | Add an 8th spreadsheet tab **`Admin Audit Logs`** (`event_id`, `actor_user_id`, `entity_type`, `entity_id`, `action`, `before_json`, `after_json`, `reason`, `idempotency_key`, `payload_hash`, `created_at`). Append-only via Service Account *(caveat: spreadsheet owners with direct Google Sheets UI access can still manually edit cells outside the app)*. | Requires **8-tab schema approval** |
| **PROP-ARCH-02** | **BLK-TECH-03** (Optimistic Concurrency / Stale Admin Writes) | Add optional `expectedUpdatedAt` on `PATCH /api/admin/users` and `expectedCalendarVersion` on `PUT /api/admin/holidays`, validated inside `withNamedLock("tab:interns")` / `withGlobalLock` before persistence (`409 CONFLICT` on mismatch). | Backward-compatible optional API extension |
| **PROP-ARCH-03** | **BLK-TECH-05** (`POST` Create vs `PATCH` Update) | Transition `POST /api/admin/users` to strict **create-only** (`409` if `internId` exists) while keeping `PATCH /api/admin/users` as strict **update-only** (`404` if missing). | Requires **public API contract approval** |
| **PROP-ARCH-04** | **BLK-TECH-01** (Historical Holiday Recalculation Protection) | **Recommended MVP (Option A):** Restrict ordinary `PUT /api/admin/holidays` edits on past dates (`holidayDate < todayManila`) that have existing `Daily Summary` records, requiring a separately authorized historical adjustment workflow. | Requires **management policy approval** |
