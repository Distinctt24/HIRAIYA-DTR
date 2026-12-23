# HIRAIYA — Management Policy & Architecture Decisions Checklist

**Date:** December 21, 2026 (Reconciled at Phase 10C)  
**Purpose:** Single consolidated decision register for HIRAIYA Team Takumi management prior to production cutover. No management decision below is assumed approved until explicitly signed off.

## 1. Management Policy Decisions (`M-01`–`M-07`)

| ID | Decision Topic | Current Provisional Behavior | Recommended Option | Status |
|---|---|---|---|---|
| **M-01** | **Interim Policies `POL-06`–`POL-11`** | Fixed 1h daily break once/day; overnight attributed to start date; weekend/holiday requires supervisor approval; 16h stale open flag; dynamic projected end; flagged session blocks new Time In. | **Confirm `POL-06`–`POL-11` as official policy** (or specify modifications). | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-02** | **Historical Holiday Modification Protection** | `PUT /api/admin/holidays` can change past dates to `OFF`; pure offline impact evaluator implemented in Phase 9E. | **Option A (Recommended MVP):** Block ordinary holiday edits on past dates that already have attendance; require explicit historical adjustment. | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-03** | **Individual Request-Letter Workflow** (`Dec 28/29` off, `Dec 30` work) | Out of current 8-tab schema; system never fabricates leave credits or approvals. | **Keep manual/external for MVP** OR authorize a dedicated post-MVP request-letter tab & workflow. | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-04** | **Supervisor-Created Non-Working-Day Attendance** | Supervisor `ADD_SESSION` creates `ADJUSTED` sessions directly. | **Confirm** that supervisor-authored sessions on weekends/holidays count as supervisor-approved. | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-05** | **Pre-Start-Date Attendance Adjustments** | Currently permitted by `validateSupervisorAdjustment`. | **Restrict** adjustments prior to `intern.startDate` unless explicitly permitted by supervisor override. | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-06** | **Official Production Internship Calendar** | Baseline Dec 14, 2026 – Mar 16, 2027 (`61` days / `486` hrs, Feb 25 working, Mar 10 tentative Eid'l Fitr). | **Confirm official Philippine 2027 proclamation dates** and authorize production calendar seeding. | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-07** | **DTR Certification and Signatories** | Uses provisional statement from `HIRAIYA_Internship_DTR_Print_Ready.html` + Intern & Assigned Supervisor lines. | **Approve official wording/titles** and authorize setting `HIRAIYA_ENVIRONMENT=production` + `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED` in production only. | **`BLOCKED — MANAGEMENT DECISION`** |

## 2. Separate Operational & Security Governance Decisions (`M-08`, `M-09`)

| ID | Decision Topic | Current Baseline | Recommended Option | Status |
|---|---|---|---|---|
| **M-08** | **Data & Backup Retention Policy** | Nightly private Google Drive backup script proposes 30-day rolling retention (`BACKUP_AND_RESTORE_RUNBOOK.md`). | **Approve 30-day rolling daily backups** plus manual pre-migration snapshots, with archive policy after cohort completion. | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-09** | **Residual Security Advisory Disposition** | `googleapis` (`^191.0.0`) and `vitest` (`^5.1.2`) upgraded in Phase 10D.5, clearing `7/9` advisories (`0` critical, `0` dev, `0` `googleapis`/`uuid`). **`2` transitive advisories remain** (`1` High, `1` Moderate), both solely nested `postcss@8.4.31` inside `next@15.5.31`. | **Document non-exploitable risk assessment** for MVP cutover and schedule a controlled `next@16` major-version upgrade in a dedicated maintenance window, OR hold cutover until upgraded. | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-10** | **Authorized Intern Onboarding & Guild Role Eligibility** | Unregistered Discord users are rejected at `/unauthorized`; pure offline eligibility evaluator (`evaluateInternOnboardingEligibility`) implemented without auto-creating accounts. | **Approve HIRAIYA guild ID + official Intern Discord role ID(s)** and confirm whether eligible unregistered interns enter an admin-reviewed pending-registration queue (never auto-activating incomplete profiles and never escalating to `SUPERVISOR`/`ADMIN`). | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-11** | **Discord Guild Nickname OAuth2 Scope (`guilds.members.read`)** | Web app supports `identify guilds.members.read` when `DISCORD_GUILD_ID` is configured, storing only a sanitized presentation `displayName` in the session JWT (zero token storage, zero DTR official name changes). | **Approve enabling `DISCORD_GUILD_ID` on web** so dashboards display each intern's HIRAIYA guild nickname while official DTR records retain the verified registered `full_name`. | **`BLOCKED — MANAGEMENT DECISION`** |
| **M-12** | **Production Hosting Eligibility (Vercel Hobby ToS) & Post-Enrollment Revocation Policy** | (1) Vercel Hobby (`₱0`) restricts usage to non-commercial/personal projects; organizational attendance eligibility is unresolved. (2) Once registered and `ACTIVE` in Google Sheets, ongoing access is governed by `Interns.status === "ACTIVE"` (not automatically revoked if the user later loses the Discord Intern role or leaves the guild). | **(1) Confirm compliant ₱0 production hosting** (Vercel Hobby eligibility sign-off, or always-on single-instance host / Cloudflare Workers alternative; do not activate paid Vercel Pro without budget approval). **(2) Keep explicit Administrator deactivation (`status = INACTIVE` via `/admin/users`, audited in `Admin Audit Logs`)** as the authoritative revocation control so completed interns preserve historical DTR records. | **`BLOCKED — MANAGEMENT DECISION`** |

## 3. Flexible Shift & Onboarding Policy Decisions (`S-01`–`S-04`)

| ID | Decision Topic | Current Provisional Behavior / Default | Recommended Option | Status |
|---|---|---|---|---|
| **S-01** | **Flexible Shift Break Allowance (`3,600s` / 1h)** | Maximum 60-minute cumulative unpaid break allowance across shift segments with **zero grace period**; exact excess break overage recorded separately and excluded from work credit (`MAX_ALLOWANCE`). | **Confirm `MAX_ALLOWANCE`** vs. whether completing a full 60-minute break is mandatory (`MANDATORY_BREAK`). | **`BLOCKED — MANAGEMENT DECISION`** |
| **S-02** | **Overnight Shift Attribution** | Authorized overnight shifts (e.g., Dec 23 9:00 PM → Dec 24 6:00 AM) attribute to their original `TIME_IN` date (`Asia/Manila`) while preserving actual timestamps for every interval; never creates a second independently credited next-day shift. | **Approve original `TIME_IN` date attribution** for official Monthly and Consolidated DTR reporting. | **`BLOCKED — MANAGEMENT DECISION`** |
| **S-03** | **Forgotten Time Outs, Max Shift Span & Multi-Shift Credit Limits** | Early `TIME_OUT` preserves actual rendered time; normal credited work caps at `28,800s` (8h) per shift; duplicate shift credit is prevented. | **Define official thresholds** for forgotten `TIME_OUT`s, maximum open shift span before flagging, and whether multiple shifts on the same attribution date share a single 8-hour daily credit cap. | **`BLOCKED — MANAGEMENT DECISION`** |
| **S-04** | **Restricted `ONBOARDING_REVIEW` Reviewer Assignments** | Explicit least-privilege `ONBOARDING_REVIEW` permission stored on `Interns` (preserves `INTERN` attendance access, audited in `Admin Audit Logs`, blocks self-approval); **`HIRAIYA CORE` Discord role never auto-grants `ADMIN` or `ONBOARDING_REVIEW`**. | **Explicitly authorize** specific HIRAIYA personnel for `ONBOARDING_REVIEW` and confirm production `#intern-approval-requests` channel ID. | **`BLOCKED — MANAGEMENT DECISION`** |

## 4. Completed Architecture Decisions (Implemented & Verified)

| ID | Architecture Decision | Status |
|---|---|---|
| **A-01** | **8th Tab: `Admin Audit Logs`** (`PROP-ARCH-01`) | **IMPLEMENTED & VERIFIED** (Phase 9E offline + Phase 10A live on `HIRAIYA DTR — TEST`) |
| **A-02** | **Optimistic Concurrency & `POST` Create-Only / `PATCH` Update-Only** (`PROP-ARCH-02`, `PROP-ARCH-03`) | **IMPLEMENTED & VERIFIED** (Phase 9E & Phase 10A offline) |

---

## Developer-Confirmed Tokimori Policy v2 Requirements (`TP-01`–`TP-07` — Pending Formal HIRAIYA Management Sign-Off)

These requirements govern the `TOKIMORI_FLEXIBLE_V2` development implementation in `packages/core/src/shift/shift-engine.ts`. They are **not** formal HIRAIYA management approval for official production DTR reporting (`M-01`–`M-12` and `S-01`–`S-04` remain open).

| ID | Policy Rule | Status |
|---|---|---|
| **TP-01** | Eight-hour (`28,800s`) active work countdown is based on official rounded `TIME_IN` (Asia/Manila); actual & official timestamps are both preserved. | Developer-Confirmed (Pending Management Sign-Off) |
| **TP-02** | Unused break allowance (`LB 30m`, `B1 15m`, `B2 15m`) remains available within the same shift. | Developer-Confirmed (Pending Management Sign-Off) |
| **TP-03** | `B1` must be fully consumed before `B2` is available (`B1 → B2 → EXCESS`). | Developer-Confirmed (Pending Management Sign-Off) |
| **TP-04** | Asymmetric overflow: `LB → B1 → B2 → EXCESS`; `B1`/`B2` overflow must **never** automatically consume `LB`. | Developer-Confirmed (Pending Management Sign-Off) |
| **TP-05** | Excess break is documented as an attendance exception and excluded from active work once without additional punitive deduction (zero grace). | Developer-Confirmed (Pending Management Sign-Off) |
| **TP-06** | Unlimited non-creditable `SESSION_PAUSE` / `SESSION_RESUME` cycles within an authorized shift (maximum shift span & forgotten Time Out remain pending management policy). | Developer-Confirmed (Pending Management Sign-Off) |
| **TP-07** | Entire 15th minute is inclusive in Asia/Manila rounding (`:00–:15:59.999 → :00`, `:16–:44:59.999 → :30`, `:45–:59:59.999 → +1h:00`). | Developer-Confirmed (Pending Management Sign-Off) |
