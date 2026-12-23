# HIRAIYA — Production Readiness Checklist & Live Verification Plan

**Date:** December 23, 2026 (Phase 10D.6 Conditionally Accepted; Phase 10E Production Preparation Complete — Minimum 20+ Active Interns Capacity Verified Offline; Production Cutover Blocked on Management Approvals `M-01`–`M-12` & Provisioning)  
**Overall Readiness Verdict:** **`BLOCKED — PRODUCTION APPROVAL` (Primary Outbound-Only PC Writer Architecture Live-Verified on Disposable `HIRAIYA DTR — WRITER TEST`; Staging Restored Read-Only to `HIRAIYA DTR — TEST`; Pending `M-01`–`M-12`, Hosting Eligibility, Deferred Multi-Role Live UAT & Production Provisioning)**

---

## 1. Release Gate Summary

| Gate | Status | Notes |
|---|---|---|
| Automated Monorepo Regression (`core`, `web`, `bot`) | **`PASS — VERIFIED OFFLINE`** | `180/180` tests (`43` files), `0` TS/lint errors, `32/32` Next.js routes, `10/10` mutation handlers, `9/9` PC writer operations wired, realistic 20/25/30-intern burst & `429` quota simulation, and `JOEY` pending/debounce UX verified; Node.js `24.x` pinned |
| Outbound-Only PC Single-Writer (`Phase 10D.6` + `Phase 10E Hardening`) | **`CONDITIONALLY ACCEPTED — HARDENING VERIFIED OFFLINE; ISOLATED LIVE PLAN READY`** | Live-verified `JOEY` → Vercel → Upstash → PC Writer → `HIRAIYA DTR — WRITER TEST` primary attendance flow; staging restored read-only to `HIRAIYA DTR — TEST` (`0` mutations). **Phase 10E Hardening (Offline-Verified):** `ADMIN_*` operations wired in `run-pc-writer.ts`, quota-aware `20/25/30`-intern burst draining + `429` backoff implemented, and `JOEY` `HTTP 202` pending/status UX implemented. Live admin audit write, live supervisor/admin web-to-writer mutations, live owner status lookup, live post-shutdown `503`, and live `--recover-stale-lock` drill await authorized isolated `WRITER TEST` execution. |
| Residual Dependency Security (`M-09`) | **`PARTIALLY REMEDIATED — 2 TRANSITIVE POSTCSS ADVISORIES REMAIN`** | Upgraded `googleapis` (`^148.0.0 → ^191.0.0`) and `vitest` (`^3.1.1 → ^5.1.2`) + `apps/web/vitest.config.ts` (`oxc` JSX), eliminating `7/9` advisories (`0` critical, `0` dev, `0` `googleapis`/`uuid`, `Deprecated uuid@9.0.1` cleared). Remaining `2` advisories (`1` High, `1` Moderate) are solely nested `postcss@8.4.31` inside `next@15.5.31` (Next.js 16 migration deferred under `M-09`; application is **not** vulnerability-free). |
| Cloud Staging Deployment & Intern Portal UAT (`Phase 10D.3`) | **`COMPLETE — LIVE VERIFIED (INTERN PORTAL & READ-ONLY STAGING)`** | `hiraiya-dtr-staging` (`https://hiraiya-dtr-staging.vercel.app`, Node.js `24.x`, Next.js `15.5.31`, Vercel Auth `All Deployments`, Upstash Redis `staging`, Viewer-only Sheets SA, `DISTRIBUTED_WRITES_ENABLED=false`); 15/15 Intern Portal UAT checks passed live |
| Controlled Read-Only `JOEY` Cloud Integration (`Phase 10D.4`) | **`COMPLETE — LIVE VERIFIED`** | `JOEY#4626` Gateway, protected Vercel HTTPS API (`x-vercel-protection-bypass` + `redirect: "manual"` + HMAC `v1`), `My Progress`, `My DTR` panel link (`1583503417400365260`), clean shutdown, independent Vercel uptime, and `0`-mutation Sheets reconciliation verified live *(replay rejection remains offline-verified)* |
| Admin Data Integrity Architecture (`A-01` `Admin Audit Logs`, `A-02` Concurrency, `POST`/`PATCH`, Idempotency) | **`PASS — VERIFIED LIVE` (Test Schema) / `PASS — VERIFIED OFFLINE` (Mutations)** | `Admin Audit Logs` (13 headers) live on `HIRAIYA DTR — TEST`; recovery & concurrency verified offline |
| Live Web Server HTTP, OAuth2 PKCE & Auth/CSRF Boundary Probe | **`PASS — VERIFIED LIVE`** | `21/21` checks passed on local `next start` (`GET /api/health` `200`, `/api/auth/discord` `302` `S256` + `HttpOnly`/`SameSite=lax`, unauth APIs `401`, unauth mutating APIs CSRF `403`) |
| True Inner-Viewport Responsive QA (`360px`–`1440px`) | **`PASS — VERIFIED OFFLINE`** | Verified via Edge CDP `Emulation.setDeviceMetricsOverride` (`docScrollWidth <= innerWidth` on all 5 widths) |
| A4 Portrait Monthly & Consolidated PDFs | **`PASS — VERIFIED OFFLINE`** | 5 synthetic Edge Chromium PDFs visually verified; Firefox/Safari print engines deferred |
| Backup & Restoration Simulation | **`PASS — VERIFIED OFFLINE`** | Restored `hiraiya_dtr_test_pre_10a_backup.json` (`43,659` B, `0` secrets) into isolated `FakeSheetsTransport`; all 6 repos + Monthly/Consolidated DTR (`480m`) verified |
| Git Readiness & Secret Hygiene Audit | **`PASS — VERIFIED OFFLINE`** | `241` workspace files scanned, `.gitignore` covers `.env*`/`.next`/`node_modules`, `HAS_DOT_GIT=False` |
| Live Multi-Role OAuth2 & Controlled Live Mutation QA | **`DEFERRED — LIVE TESTING`** | Requires personal interactive Discord OAuth2 sign-in (`INT-DISC-001` print/replay, colleague `SUP-TEST-001`, designated `ADMIN`); no auth bypass performed |
| Management Business Policies (`M-01`–`M-07`) & Governance (`M-08`–`M-11`) | **`BLOCKED — MANAGEMENT DECISION`** | See `docs/MANAGEMENT_POLICY_DECISIONS.md` (includes `M-10` intern onboarding & `M-11` guild nickname scope) |
| Private GitHub Repository Integration (`Phase 10D.1`) | **`PASS — VERIFIED LIVE`** | Private repo `https://github.com/Distinctt24/HIRAIYA-DTR.git` (`main` @ `a8a8855`, `259` files, `0` secrets tracked) |
| Vercel + Upstash Redis Compatibility Implementation (`Phase 10D.2`) | **`PASS — VERIFIED OFFLINE`** | Zero-dep Upstash REST distributed locks/nonces/rate-limiter + `ttlMs=0` coalescing implemented; `docs/VERCEL_UPSTASH_JOEY_SETUP_GUIDE.md` ready; **Vercel Hobby ToS organizational eligibility remains a formal pre-cutover blocker** |
| Production 8-Tab Sheet, Discord OAuth2, Env Config & GAS Backup | **`BLOCKED — MANUAL CONFIGURATION`** | Templates (`apps/web/.env.production.example`, `apps/bot/.env.production.example`), `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, & `docs/PHASE_10C_MANUAL_CONFIGURATION_GUIDE.md` ready |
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
