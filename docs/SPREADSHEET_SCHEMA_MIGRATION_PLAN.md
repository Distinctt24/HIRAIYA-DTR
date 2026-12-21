# HIRAIYA — Seven-to-Eight-Tab Spreadsheet Schema Migration Plan

**Date:** December 21, 2026  
**Migration Scope:** Additive creation of the 8th tab (`Admin Audit Logs`) with 13 ordered header columns (`SHEET_SCHEMAS[SHEET_TABS.ADMIN_AUDIT_LOGS]`).  
**Live Status:** **`HIRAIYA DTR — TEST` MIGRATED & VERIFIED LIVE (Phase 10A — 2026-12-21, 8 operational tabs + `Sheet1`, `0` data rows in `Admin Audit Logs`, all 7 original tab hashes 100% unchanged); PRODUCTION SPREADSHEET NOT YET PROVISIONED**

---

## 1. Migration Properties
- **Additive & Non-Destructive:** Existing 7 operational tabs (`Interns`, `Attendance Sessions`, `Daily Summary`, `Internship Progress`, `Holidays`, `Correction Requests`, `Adjustment Logs`) and `Sheet1` are never cleared, overwritten, or reordered.
- **Dry-Run Default:** `initializeTestSpreadsheet()` defaults to `dryRun: true` and refuses any mutation unless `ALLOW_TEST_SHEET_INIT=true` AND `GOOGLE_SHEETS_SPREADSHEET_ID === APPROVED_TEST_SPREADSHEET_ID`.
- **Idempotent & Repeatable:** Re-running after `Admin Audit Logs` exists detects `VALID_EXISTING` and performs zero writes.
- **Fail-Closed Runtime Compatibility:** Once deployed, `POST`/`PATCH /api/admin/users` and `PUT /api/admin/holidays` call `runtime.adminAudit.verifyAvailable()` inside their write locks and return `503 STORAGE_UNAVAILABLE` if the 8th tab is absent — preventing silent un-audited privileged mutations. Read-only endpoints and attendance/DTR workflows remain unaffected.

---

## 2. Controlled Execution Steps (Pending Approval)
1. Take a private Drive copy backup of the target spreadsheet (`BACKUP_AND_RESTORE_RUNBOOK.md`).
2. Pause `apps/web` and `JOEY`.
3. Run dry-run (`ALLOW_TEST_SHEET_INIT=false`) and confirm `Admin Audit Logs` reports `CREATE_TAB_AND_HEADERS` while all 7 existing tabs report `VALID_EXISTING` and `destructiveOperations: []`.
4. With explicit authorization, run apply (`ALLOW_TEST_SHEET_INIT=true` for test sheet, or controlled production initializer) to create `Admin Audit Logs` and write row 1 headers only.
5. Reset `ALLOW_TEST_SHEET_INIT=false`, verify all 7 existing tab SHA-256 hashes are unchanged, and start `apps/web`.
6. **Rollback:** If needed before any admin audit rows are written, revert application version to pre-9E build; the empty 8th tab causes zero harm to pre-9E code.
