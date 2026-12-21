# HIRAIYA — Production Readiness Checklist & Live Verification Plan

**Date:** December 21, 2026 (Updated at Phase 10B)  
**Overall Readiness Verdict:** **`BLOCKED — PRODUCTION APPROVAL` (Offline Engineering & 8-Tab Test Migration Complete; Pre-Cutover Manual & Management Gates Pending)**

---

## 1. Release Gate Summary

| Gate | Status | Notes |
|---|---|---|
| Automated Monorepo Regression (`core`, `web`, `bot`) | **`PASS — VERIFIED OFFLINE`** | `153/153` tests (`39` files), `0` TS/lint errors, `30/30` Next.js routes, `61` client chunks (`0` leaks); `DEF-UAT-01`–`03` remediated |
| Direct Production Security Advisories (`zod@4.6.7`) | **`PASS — VERIFIED OFFLINE`** | `GHSA-mrhx-c7xc-m3w5` resolved; remaining `6` prod advisories are non-exploitable transitive (`postcss` build-time via `next`, `uuid` via `googleapis`); `3` dev-only (`vitest`/`tinypool`) |
| Admin Data Integrity Architecture (`A-01` `Admin Audit Logs`, `A-02` Concurrency, `POST`/`PATCH`, Idempotency) | **`PASS — VERIFIED LIVE` (Test Schema) / `PASS — VERIFIED OFFLINE` (Mutations)** | `Admin Audit Logs` (13 headers) live on `HIRAIYA DTR — TEST`; recovery & concurrency verified offline |
| Live Web Server HTTP, OAuth2 PKCE & Auth/CSRF Boundary Probe | **`PASS — VERIFIED LIVE`** | `21/21` checks passed on local `next start` (`GET /api/health` `200`, `/api/auth/discord` `302` `S256` + `HttpOnly`/`SameSite=lax`, unauth APIs `401`, unauth mutating APIs CSRF `403`) |
| True Inner-Viewport Responsive QA (`360px`–`1440px`) | **`PASS — VERIFIED OFFLINE`** | Verified via Edge CDP `Emulation.setDeviceMetricsOverride` (`docScrollWidth <= innerWidth` on all 5 widths) |
| A4 Portrait Monthly & Consolidated PDFs | **`PASS — VERIFIED OFFLINE`** | 5 synthetic Edge Chromium PDFs visually verified; Firefox/Safari print engines deferred |
| Backup & Restoration Simulation | **`PASS — VERIFIED OFFLINE`** | Restored `hiraiya_dtr_test_pre_10a_backup.json` (`43,659` B, `0` secrets) into isolated `FakeSheetsTransport`; all 6 repos + Monthly/Consolidated DTR (`480m`) verified |
| Git Readiness & Secret Hygiene Audit | **`PASS — VERIFIED OFFLINE`** | `241` workspace files scanned, `.gitignore` covers `.env*`/`.next`/`node_modules`, `HAS_DOT_GIT=False` |
| Live Multi-Role OAuth2 & Controlled Live Mutation QA | **`DEFERRED — LIVE TESTING`** | Requires personal interactive Discord OAuth2 sign-in (`INT-DISC-001` print/replay, colleague `SUP-TEST-001`, designated `ADMIN`); no auth bypass performed |
| Management Business Policies (`M-01`–`M-07`) & Governance (`M-08`, `M-09`) | **`BLOCKED — MANAGEMENT DECISION`** | See `docs/MANAGEMENT_POLICY_DECISIONS.md` |
| Production Hosting, HTTPS, Private Git Remote, Prod 8-Tab Sheet & GAS Backup | **`BLOCKED — MANUAL CONFIGURATION`** | Templates (`apps/web/.env.production.example`, `apps/bot/.env.production.example`), `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, & `docs/PHASE_10C_MANUAL_CONFIGURATION_GUIDE.md` ready |
| Final Production Cutover & Official DTR Enablement | **`BLOCKED — PRODUCTION APPROVAL`** | Requires management sign-off & completion of Phase 10C manual cutover |

---

## 2. Consolidated Pre-Cutover Live Verification Checklist (Phase 10B Deferred Interactive Items)

1. **Category A — Personal Intern Identity (`INT-DISC-001`, Interactive Browser OAuth2):**
   - Sign in personally via Discord OAuth2, verify `/dtr/INT-DISC-001/print?mode=monthly` and `/dtr/INT-DISC-001/print?mode=consolidated` (`window.print()` preview), and confirm live same-key idempotency replay.
2. **Category B — Colleague Supervisor Identity (`SUP-TEST-001`, Pending Availability):**
   - Colleague signs in personally via Discord OAuth2; verify `/supervisor`, assigned `INT-DISC-001` access, unassigned intern `403`, `/supervisor/corrections`, `/supervisor/audit`, DTR access (`SUP-AUTH-02`–`08`, `11`, `12`, `14`), and controlled review of `COR-61da02a9-33bb-4c85-ac9c-d58638dc8147`.
3. **Category C — Designated Administrator Identity (Interactive Browser OAuth2):**
   - Authorized admin signs in via Discord OAuth2; verify `/admin`, `/admin/users`, `/admin/holidays`, `/supervisor/audit` (read-only), cohort DTR access, and controlled live `Admin Audit Logs` writes (`POST`/`PATCH /api/admin/users`, `PUT /api/admin/holidays`, stale revision `409`).
4. **Category D — Phase 10C Production Provisioning (`docs/PHASE_10C_MANUAL_CONFIGURATION_GUIDE.md`):**
   - Initialize private Git repo, provision ₱0 Node 24 LTS single-instance host + HTTPS proxy, create private 8-tab production Google Sheet, deploy GAS nightly backup + execute staging restore drill, and obtain final production cutover approval.
