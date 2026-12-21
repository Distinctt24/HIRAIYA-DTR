# HIRAIYA — Pre-Production Blocker Register & Phase 9 Remediation Plan

**Date:** December 21, 2026  
**Overall Deployment Status:** **NOT APPROVED FOR PRODUCTION DEPLOYMENT**

This register consolidates all outstanding technical blockers, security/dependency checkpoints, deferred live verification items, and management policy decisions required before production rollout.

---

## 1. Technical Blockers (Phase 9 Security, Reliability & Data-Integrity Remediation)

| Priority | Blocker ID | Category | Description & Risk | Proposed Resolution |
|---|---|---|---|---|
| **P0** | **BLK-TECH-01** | Data Integrity | **Historical Holiday Recalculation Protection:** `PUT /api/admin/holidays` replaces holidays without automatically recalculating or flagging affected historical `Daily Summary` / `Internship Progress` rows (retroactive `POL-08` drift). | Add past-date holiday impact detection and controlled recalculation / supervisor warning workflow in Phase 9. |
| **P0** | **BLK-TECH-02** | Auditability | **Administrative Change Auditing:** User/role/assignment (`POST`/`PATCH /api/admin/users`) and holiday (`PUT /api/admin/holidays`) mutations lack a dedicated immutable administrative audit trail. | Add structured admin change logging before production rollout. |
| **P0** | **BLK-TECH-03** | Concurrency | **Stale Privileged Account & Full-Calendar Updates:** `POST`/`PATCH /api/admin/users` and `PUT /api/admin/holidays` use last-write-wins without optimistic version/ETag concurrency checks. | Add `expectedUpdatedAt` / version precondition checks (`409` on stale write). |
| **P0** | **BLK-TECH-04** | Idempotency | **User & Holiday Persistent Idempotency:** Admin account and holiday endpoints lack persistent `x-idempotency-key` replay protection. | Extend persistent idempotency controls to admin mutation endpoints. |
| **P1** | **BLK-TECH-05** | API Contract | **Account `POST` Create-vs-Upsert Overwrite Risk:** `POST /api/admin/users` can overwrite an existing `internId` if submitted unintentionally. | Split `POST` (strict create, `409` on duplicate `internId`) vs `PATCH` (strict update, `404` on missing `internId`). |
| **P1** | **BLK-TECH-06** | Recovery | **Multi-Tab Partial-Failure Recovery:** Updating `requiredMinutes` across `Interns` + `Internship Progress`, and holiday trailing-row cleanup (`saveAll`), need explicit reconciliation/recovery visibility if an API call fails mid-sequence. | Add reconciliation diagnostic tool & retryable recovery state in Phase 9. |
| **P1** | **BLK-TECH-07** | Security / Deps | **Phase 9 Security Advisory Checkpoint:** Review/remediate or obtain formal risk acceptance for `zod <4.6.6` (`GHSA-mrhx-c7xc-m3w5`), `uuid` via `googleapis`, `postcss` via `next`, and dev-only `vitest`/`tinypool` advisories. | Execute controlled dependency remediation & `npm audit` sign-off in Phase 9. |
| **P1** | **BLK-TECH-08** | Architecture | **Single-Authoritative-Writer & Cold-Cache Performance:** In-process locks require `SINGLE_INSTANCE_WRITER_MODE=true`; cold-cache full-tab reads and unpaginated history need load profiling. | Verify single-instance deployment topology and benchmark cold-cache latency. |
| **P1** | **BLK-TECH-09** | Operations | **Backup, Restoration & Git Secret Hygiene:** GAS nightly private backup script not yet deployed/tested; Git repository not initialized (secret scanning / `.gitignore` verification required pre-handover). | Deploy & test GAS backup/restore drill; initialize Git with secret hygiene check in Phase 9/10. |
| **P2** | **BLK-TECH-10** | Reporting | **Historical Signatory & Non-Atomic Snapshot Caveat:** DTR signatory reflects current assigned supervisor (not historical per-date assignment), and 7-tab Sheets reads are non-atomic. | Documented visibly in every DTR; evaluate historical assignment snapshotting if required by management. |

---

## 2. Management Policy Decisions Required (Cannot Be Decided Unilaterally by Engineering)

| Decision ID | Policy Area | Pending Management Confirmation |
|---|---|---|
| **BLK-POL-01** | **Interim Policies `POL-06`–`POL-11`** | Formal sign-off on fixed 1-hour daily break deduction, overnight start-date attribution, weekend/holiday approval requirement, 16-hour stale open session threshold, dynamic projected completion formula, and flagged-session Time In block. |
| **BLK-POL-02** | **Individual Request-Letter Governance** | Formal approval & schema authorization for individual Dec 28/29 non-working requests and Dec 30 permission-to-work requests (out of current 7-tab schema). |
| **BLK-POL-03** | **Exceptional Weekend/Holiday & Supervisor-Authored Sessions** | Clarify whether supervisor-authored non-working-day sessions require separate approval or are implicitly approved. |
| **BLK-POL-04** | **Pre-Start-Date Adjustment Policy** | Decide whether supervisor `ADD_SESSION`/`EDIT_SESSION` before an intern's `startDate` should be prohibited or permitted. |
| **BLK-POL-05** | **Official Holiday Calendar Validation** | Confirm official 2027 Philippine proclamations (especially tentative Eid'l Fitr Mar 10, 2027) and official HIRAIYA calendar installation authorization. |
| **BLK-POL-06** | **Official DTR Certification Wording & Signatory Titles** | Finalize production certification wording, signatory titles, and authorization to enable `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED` on the production spreadsheet. |

---

## 3. Deferred Live Verification Items
- **Live Colleague Supervisor OAuth2 (`SUP-TEST-001`):** `SUP-AUTH-02`–`08`, `11`, `12`, `14`, live browser correction review, and live browser attendance adjustment (deferred pending colleague availability).
- **Live Admin OAuth2:** Live browser walkthrough for `ADMIN` role (no live ADMIN mapping modified during testing).
- **Live Browser Same-Key Idempotency Replay:** Deferred from Phase 8B.3c (offline persistent idempotency verified).
- **Assistive Screen-Reader Walkthrough & Non-Chromium Print Engines (Firefox/Safari):** Deferred to Phase 9 QA.
- **Production Deployment Approval:** Explicitly withheld until P0/P1 blockers and management policy decisions are resolved.
