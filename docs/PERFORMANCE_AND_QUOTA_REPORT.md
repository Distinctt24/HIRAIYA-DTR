# HIRAIYA — Phase 9C Performance, Caching & Google Sheets Quota Report

**Date:** December 21, 2026  
**Module Hardened:** `apps/web/src/lib/sheets/cache.ts` (`CachedSheetsTransport`)

---

## 1. Optimization Implemented: Version-Scoped In-Flight Request Coalescing
- **Finding:** Prior to Phase 9C, simultaneous cold-cache reads (e.g., `/admin` or `/supervisor` calling `Promise.all` over 10+ interns' `Internship Progress` rows) triggered `N` redundant Google Sheets `values.get` API calls.
- **Remediation:** Implemented singleflight in-flight promise coalescing inside `CachedSheetsTransport.getValues()` keyed by `range` and guarded by per-tab monotonic `tabVersions`:
  - **10 simultaneous cold-cache reads** on `Internship Progress!A:K` now execute **1** upstream Google Sheets API call (`phase-9c-performance-and-cache.test.ts` verified).
  - **`Interns` tab strictly bypasses both cache and coalescing** so account deactivation, role changes, and supervisor reassignments take effect immediately.
  - **Conservative write invalidation** clears both `cache` and `inFlight` entries before and after every write so post-write reads never coalesce onto stale pre-write requests.

---

## 2. Quota & Retry Resilience (`executeWithRetry`)
- Verified bounded exponential backoff (`50ms`, `100ms`, ...) on HTTP `429` rate limits and `5xx`/timeout errors (`maxRetries = 3`), with immediate fail-fast (zero retries) on non-retryable `4xx` errors.
- **Recommended MVP Operating Limits (PHP 0 Google Sheets API v4 Quota — 60 read/write requests/min/user):**
  - Cohort size: ≤ 50 active interns under `SINGLE_INSTANCE_WRITER_MODE=true`.
  - 5-second per-tab read TTL + in-flight coalescing keeps `/admin` and `/supervisor` dashboard loads within ~5–6 upstream Sheets reads per cold refresh and 1 read (`Interns` only) on warm refreshes.
