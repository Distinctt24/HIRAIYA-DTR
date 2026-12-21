# HIRAIYA — Authoritative DTR Reporting Contract

**Document Status:** Authoritative for Phase 8E Reporting (Phase 8E.1 — December 21, 2026)  
**Modules:** `apps/web/src/lib/dtr/reporting-model.ts` (pure builder & types), `apps/web/src/lib/dtr/load-dtr-report.ts` (strictly read-only server loader), `GET /api/dtr/[internId]`  
**Timezone Authority:** `Asia/Manila` (`UTC+8`)

---

## 1. Existing API Contract (`GET /api/dtr/[internId]`)
- **Modes:** `?mode=monthly&month=YYYY-MM` (validates `StrictMonthSchema`, defaults to `monthly`) and `?mode=consolidated`.
- **Authorization:** Active session required (`401`); `assertCanReadIntern(actor, internId, runtime.users)` enforces `INTERN` own-only (`403` foreign), `SUPERVISOR` assigned-only (`403` unassigned/nonexistent), `ADMIN` read-only cohort access (`404` nonexistent). `REPORT_EXPORT` rate limit + `Cache-Control: no-store`.
- **Backward Compatibility:** Preserved intact for existing Intern/Supervisor integrations.

---

## 2. Authoritative Reporting Data Model (`AuthoritativeDtrReportModel`)
- **`profile`:** Internal `internId`, `fullName`, `school`, `course`, `team`, `supervisorId`, `supervisorName` (`null` if unassigned), `startDate`, `requiredMinutes`, `accountStatus`. Excludes `discordUserId` and `email`.
- **`period`:** `mode`, `monthKey`, `periodLabel`, `scopeDescription`, `timezone: "Asia/Manila"`, `generatedAtIso`, `generatedAtManila`.
- **`days` & `monthlySections`:** Chronologically ascending by `attendanceDate` (`Asia/Manila` start-date attribution). Each day pairs individual `sessions` (with `countsTowardCredit` = `true` ONLY for `COMPLETED`/`ADJUSTED`) with a single persisted `DailySummary` `summary` subtotal (`breakDeductionMinutes`, `creditedMinutes`, `excessMinutes` — **never duplicated across multiple session rows**).
- **`periodTotals`:** Strictly scoped to `SELECTED_MONTH` (monthly) or `ALL_RECORDED_ATTENDANCE` (consolidated), computed via `@hiraiya/core`'s `computeMonthlySummary` from persisted `DailySummary` rows.
- **`overallProgress`:** Always labeled separately as overall internship progress (never misrepresented as a historical end-of-month snapshot). Returns `null` numeric fields + `MISSING_PROGRESS_RECORD` when missing — **never fabricates `0` hours**.
- **`certification`:** Preserves official HIRAIYA certification statement, `internSignatoryName`, `supervisorSignatoryName` (`null` if unassigned), `assignmentHistoricalCaveat`, and `isSigned: false`.
- **`integrity`:** Flags `RECONCILIATION_REQUIRED` on missing `DailySummary`, missing `InternshipProgress`, or consolidated total mismatch; explicitly records `snapshotCaveat` (non-atomic 7-tab Google Sheets reads).
- **Privacy Guarantee:** Excludes `discordUserId`, `email`, `idempotencyKey`, `payloadHash`, `timeOutIdempotencyKey`, `timeOutPayloadHash`, and raw audit JSON.

---

## 3. Calendar & Request-Letter Boundaries
- Shared holiday context (`OFF` / `WORKING`) is strictly informational and separate from recorded attendance; missing dates never fabricate sessions or absences.
- Individual request-letter exceptions (`Dec 28/29` not to work; `Dec 30` to work) are not supported in the 7-tab schema; Phase 8E reports never fabricate leave approvals or auto-credit hours.

---

## 4. Phase 8E.2 Monthly A4 Portrait Implementation (Completed Offline — 2026-12-21)
- `/dtr/[internId]/print` (`force-dynamic`) enforces `requirePageAccess({ allowedRoles: ["INTERN", "SUPERVISOR", "ADMIN"], targetInternId: internId })` and loads authoritative data strictly via `loadAuthoritativeDtrReport({ actor, targetInternId, mode: "monthly", monthKey })` with zero mock-data fallback and zero repository writes.
- `apps/web/src/components/dtr/dtr-monthly-document.tsx` renders official unmodified HIRAIYA SVGs, printable `TEST / REVIEW COPY` and `DRAFT — RECONCILIATION REQUIRED` designation notices, 2-column Intern Info grid, 4-metric Monthly vs. Overall Progress summary strip (displaying explicit `Unavailable` when `overallProgress.status === "MISSING_PROGRESS_RECORD"`), multi-session grouped attendance table (`tbody.dtr-day-group` + `rowSpan` showing day-level Break/Credited/Excess once per date), single Monthly Totals row (`tbody.dtr-totals-group`), unsigned Certification & Signatories block with historical-assignment caveat, and Confidential footer.
- `apps/web/src/components/dtr/dtr-print-toolbar.tsx` (`"use client"`, hidden in print via `.no-print`) provides role-aware Back navigation, `YYYY-MM` month selector, Consolidated Phase 8E.3 switch, and native `window.print()`.
- `apps/web/src/styles/print.css` enforces a single `@page { size: A4 portrait; margin: 12mm; }` rule, repeating `thead`, and `break-inside: avoid` on day groups, totals, and signature blocks.
- `mode=consolidated` is preserved explicitly with a Phase 8E.3 notice (`canPrint={false}`) and never silently substitutes monthly data.

## 5. Phase 8E.3 Consolidated Multi-Page DTR & Phase 8E.4 PDF Verification (Completed — 2026-12-21)
- `/dtr/[internId]/print?mode=consolidated` loads `loadAuthoritativeDtrReport({ mode: "consolidated" })` and renders `apps/web/src/components/dtr/dtr-consolidated-document.tsx` sharing `apps/web/src/components/dtr/dtr-shared.tsx` with Monthly DTR (zero duplicated calculation logic).
- Displays chronological monthly sections (`report.monthlySections`), independent per-month subtotals, a single Consolidated Attendance Totals summary block (`report.periodTotals`), overall progress reconciliation warnings (`CONSISTENCY_WARNING` / `MISSING_PROGRESS_RECORD`), and preserves authorized attendance beyond March 16, 2027.
- Server-only `apps/web/src/lib/dtr/environment-designation.ts` ensures `TEST / REVIEW COPY` remains visibly stamped even under `NODE_ENV=production` whenever targeting `APPROVED_TEST_SPREADSHEET_ID` or lacking explicit `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED`.
- Verified via 5 real A4 Portrait PDFs rendered by local Microsoft Edge Chromium (`docs/DTR_PRINT_VERIFICATION_REPORT.md`); `DEF-8E4-01` (table cell mid-word wrapping) and `DEF-8E4-02` (print sans-serif font stack) remediated and visually re-verified.
