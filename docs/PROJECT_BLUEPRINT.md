# HIRAIYA — Internship Attendance Management System
## Comprehensive Project Blueprint (Phases 1–5)

> [!IMPORTANT]
> **Status:** Conditionally Approved for **Phase 6 (Project Initialization & Scaffolding)**. Updated with approved architectural decisions, provisional MVP policies, and required technical clarifications.
> **Artifact Location:** `C:\Users\lagar\.gemini\antigravity\brain\36e1b222-78f6-4661-a8f0-6267fdf2d06e\project_blueprint.md` (preserved in-repo at `docs/PROJECT_BLUEPRINT.md`).

### Provenance Legend
Throughout this blueprint, every requirement and decision is explicitly labeled:
- **`[Documented]`** — Explicitly specified in a reference document (with page/slide/line citation).
- **`[Confirmed Rule]`** — Authoritative business rule from the DTR Project Plan.
- **`[Inferred]`** — Derived logically to satisfy documented requirements cleanly.
- **`[Proposed]`** — Recommended technical or architectural decision by engineering.
- **`[Pending Decision]`** — Unresolved management policy requiring confirmation before production/implementation.
- **`[Deferred]`** — Explicitly out-of-scope for the 2-week MVP.

---

## 1. Executive Project Overview

The **HIRAIYA Internship Attendance Management System** (Team Takumi) is a standalone, brand-consistent web application and Discord attendance automation suite designed for flexible remote internships `[Documented: Project Plan p.1]`.

It connects a single interactive Discord attendance panel (`#intern-attendance`) to a centralized, authenticated Node.js/TypeScript API backed by a private Google Sheets datastore, serving role-based Next.js web dashboards for **Interns**, **Supervisors**, and **Administrators**, and generating official, A4 portrait print-ready **Daily Time Record (DTR)** reports `[Documented: Project Plan p.1–4]`.

| Attribute | Value | Provenance |
|---|---|---|
| **Assigned Team** | Team Takumi | `[Documented: Project Plan p.1]` |
| **Delivery Target** | 2 Weeks (10 Working Days) | `[Documented: Project Plan p.1, p.4]` |
| **Additional Software Budget** | PHP 0 (zero-cost tier / existing infra) | `[Documented: Project Plan p.1]` |
| **Target Scope** | Reliable Minimum Viable Product (MVP) | `[Documented: Project Plan p.5]` |
| **Authoritative Data Store** | Private Google Sheets workbook (7 tabs) | `[Documented: Project Plan p.2]` |
| **Primary Timezone** | `Asia/Manila` (UTC+8) | `[Confirmed Rule: Project Plan p.2]` |

---

## 2. Workspace Inspection Results

Read-only inspection of `c:/Users/lagar/internship/HIRAIYA-DTR` confirmed a clean workspace containing **only** the 6 expected reference and brand files. No existing source code, `package.json`, or Git repository exists.

| File Path | Size | Status | Role / Source of Truth |
|---|---:|---|---|
| [HIRAIYA_Takumi_DTR_Project_Plan.pdf](file:///c:/Users/lagar/internship/HIRAIYA-DTR/references/HIRAIYA_Takumi_DTR_Project_Plan.pdf) | 64,357 B | Readable (5 pages) | Functional scope, business rules, architecture, roadmap, acceptance criteria |
| [HIRAIYA_Brand_Identity_Deck_Updated.pdf](file:///c:/Users/lagar/internship/HIRAIYA-DTR/references/HIRAIYA_Brand_Identity_Deck_Updated.pdf) | 153,343 B | Readable (17 slides) | Brand story, color palette, typography, logo rules, design principles |
| [HIRAIYA_Internship_DTR_Print_Ready.html](file:///c:/Users/lagar/internship/HIRAIYA-DTR/references/HIRAIYA_Internship_DTR_Print_Ready.html) | 31,173 B | Readable (9 lines) | DTR print layout, certification wording, signature block, holiday defaults |
| [hiraiya-emblem.svg](file:///c:/Users/lagar/internship/HIRAIYA-DTR/assets/brand/hiraiya-emblem.svg) | 202 B | Valid SVG | Rising-A orange emblem (`#F47721`, `viewBox="282 8 124 100"`) |
| [hiraiya-wordmark.svg](file:///c:/Users/lagar/internship/HIRAIYA-DTR/assets/brand/hiraiya-wordmark.svg) | 808 B | Valid SVG | Primary wordmark on light surfaces (`#354D5C` + `#F47721`, `viewBox="0 0 682 116"`) |
| [hiraiya-wordmark-reverse.svg](file:///c:/Users/lagar/internship/HIRAIYA-DTR/assets/brand/hiraiya-wordmark-reverse.svg) | 808 B | Valid SVG | Reversed wordmark on dark surfaces (`#F7EFE1` + `#F47721`, `viewBox="0 0 682 116"`) |

**Local Development Toolchain Detected:** Node.js `v25.8.2`, npm `11.21.3`, Git `2.53.0.windows.3` (Windows).

---

## 3. Reference Document & Asset Analysis

### 3.1 DTR Project Plan (`v1.0`, 5 Pages)
- **Page 1:** Defines 6 core objectives, high-level architecture (Discord tracker + Intern/Supervisor dashboards → Shared API → Google Sheets), and recommended low-cost stack (Discord.js, Node.js/TS, Google Sheets + GAS, Next.js + Tailwind + shadcn/ui, Discord OAuth2, GitHub, existing HIRAIYA always-on host).
- **Page 2:** Specifies `#intern-attendance` pinned panel (Time In, Time Out, My Progress, My DTR, correction request), single active session rule, daily calculation engine (`min(8, max(0, total rendered - 1))`, 486h requirement, UTC+8, excess logged not carried forward), and 7 Google Sheets tabs with server-side locking + idempotency keys.
- **Page 3:** Defines Intern Dashboard (provisional elapsed time, today's metrics, 4 KPI cards, expandable monthly table), Supervisor Dashboard (filters, live activity, audited edits with mandatory reason, overlap revalidation, summary recalculation), and RBAC matrix (including Admin restriction: cannot edit attendance without separate supervisor authority).
- **Page 4:** Defines Print-Ready A4 Portrait PDF reporting (monthly + consolidated, profile + school/course + team + supervisor + sessions + credited hours + totals + certification + signatures), approved supervisors (`John Emmanuel Cruz`, `Jazer Salazar`, `Kenneth Hondo`), 2-week day-by-day roadmap, and workstream roles.
- **Page 5:** Defines 9 acceptance criteria test categories, 8 required deliverables, kickoff policy decisions, release gate, and deferred items.

### 3.2 Brand Identity Deck (`2026 Foundational Brand Deck`, 17 Slides)
- **Slides 2–5, 10, 13, 16–17:** Brand essence ("From imagination to reality", "Understand the complexity. Build the simplicity."), voice (Confident, Approachable, Grounded — plain words, no jargon, no invented metrics).
- **Slide 6 (Logo System):** Approved custom SVG wordmark is the sole source of truth; never recreate with editable text.
- **Slide 7 (Color):** Deep Slate `#354D5C` (Structure/trust), Future Orange `#F47721` (Energy/rising sun — **"one dominant focal moment per composition"**), Warm Cream `#F4EFDF` (Space/humanity).
- **Slide 8 (Typography):** **Inter** — Headlines: heavy, compact, deliberate; Body copy: readable, open, plain-spoken.
- **Slide 12 & 16 (Design Principles & Motion):** Purpose before decoration; Clarity before complexity; Warmth within precision; Motion with meaning (respect performance & `prefers-reduced-motion`).

### 3.3 Print-Ready HTML (`HIRAIYA_Internship_DTR_Print_Ready.html`)
- Contains an embedded standalone single-file HTML/JS v8 prototype with base64-encoded SVGs, 25 default 2026–2027 Philippine national holidays (Proclamation 1427), certification statement (`"I certify that the attendance and hours recorded above are accurate, subject to supervisor verification."`), and dual signature blocks (`Intern signature over printed name / Date`, `Supervisor signature over printed name / Date`).
- **Critical Finding:** Its JavaScript business logic conflicts with the Project Plan in **7 major ways** (per-session break deduction, no 8h daily cap, single-row-per-day model, unauthenticated client editing, missing `Team` field, 3 conflicting `@page` rules, monthly-only print). **Only its visual print layout, certification text, and holiday reference list should be adapted — never its JavaScript logic.**

### 3.4 Official SVG Assets
- `hiraiya-wordmark.svg`: Clean vector paths (`682×116`, aspect ratio `5.88:1`), Deep Slate `#354D5C` + Future Orange `#F47721` (`AI`).
- `hiraiya-wordmark-reverse.svg`: Identical geometry, light letters use `#F7EFE1` (note: slightly lighter than Deck's `#F4EFDF`; **must be preserved unmodified**).
- `hiraiya-emblem.svg`: Rising-A mark (`viewBox="282 8 124 100"`, aspect ratio `1.24:1`), Future Orange `#F47721`. Ideal for favicon, compact mobile header/sidebar icon, and DTR header accent.

---

## 4. Documented Requirements & Source References

| Req ID | Requirement | Source Reference | Status |
|---|---|---|---|
| **REQ-01** | Single pinned interactive panel in `#intern-attendance` with Time In, Time Out, My Progress, My DTR, and Correction Request | Project Plan p.2 (Sec A) | `[Documented]` |
| **REQ-02** | Identify interns strictly via registered Discord User ID; no manual name entry or memorized commands | Project Plan p.2 (Sec A) | `[Documented]` |
| **REQ-03** | Enforce one active session per intern; reject duplicate time-ins, unmatched time-outs, overlapping sessions; flag missing time-outs and exclude from credit | Project Plan p.2 (Sec A) | `[Documented]` |
| **REQ-04** | Multiple sessions per attendance date; daily formula `min(8, max(0, TotalRendered - 1))`; 486h total requirement; `Remaining = max(0, 486 - TotalCredited)` | Project Plan p.2 (Sec B) | `[Confirmed Rule]` |
| **REQ-05** | `Asia/Manila` (UTC+8) timezone; store full start/end ISO timestamps; log excess hours without carrying forward | Project Plan p.2 (Sec B) | `[Confirmed Rule]` |
| **REQ-06** | Private 7-tab Google Sheets workbook (`Interns`, `Attendance Sessions`, `Daily Summary`, `Internship Progress`, `Holidays`, `Correction Requests`, `Adjustment Logs`) with locking & idempotency | Project Plan p.2 (Sec E) | `[Documented]` |
| **REQ-07** | Intern Web Dashboard: active session + provisional elapsed time, today's rendered/credited/remaining, 4 KPI cards, projected completion, monthly expandable DTR, print/export, submit correction requests | Project Plan p.3 (Sec C) | `[Documented]` |
| **REQ-08** | Supervisor Web Dashboard: filter assigned interns (name, team, month, status), view live activity & totals, review/approve/reject correction requests, edit attendance / add missing sessions with mandatory reason & overlap validation, trigger recalculation, view edit history, export reports | Project Plan p.3 (Sec D) | `[Documented]` |
| **REQ-09** | Admin capabilities: manage user accounts, roles, and supervisor assignments; view/export system-wide DTRs; NO attendance edit rights unless separately granted supervisor authority | Project Plan p.3 (Access & Security) | `[Documented]` |
| **REQ-10** | Server-side OAuth2 & RBAC enforcement on every API request; secrets strictly server-side; immutable audit log of before/after values, reason, supervisor ID, timestamp | Project Plan p.3 (Access & Security) | `[Documented]` |
| **REQ-11** | Official A4 Portrait PDF/Print DTR (monthly & consolidated) with original SVGs, profile/team/supervisor, sessions, credited hours, totals, certification, dual signatures, approved supervisors list | Project Plan p.4 (Sec F); Print HTML | `[Documented]` |
| **REQ-12** | Brand visual fidelity: Deep Slate `#354D5C`, Future Orange `#F47721` (intentional focal use), Warm Cream `#F4EFDF`, Inter font, original unmodified SVGs | Brand Deck Slides 6–8, 12, 16 | `[Documented]` |

---

## 5. Consolidated Functional Requirements

1. **Discord Attendance Tracking (`FR-DISC`)**
   - `FR-DISC-01`: Post/pin a persistent interactive embed panel in `#intern-attendance` with 5 actions: **Time In**, **Time Out**, **My Progress**, **My DTR** (link button to authenticated web portal), and **Request Correction** (Discord modal or deep-link to portal correction form).
   - `FR-DISC-02`: Map Discord `interaction.user.id` to an active profile in `Interns`. Unregistered or inactive users receive an actionable ephemeral error.
   - `FR-DISC-03`: Generate timestamps strictly on the backend server in `Asia/Manila` (UTC+8).
   - `FR-DISC-04`: Send ephemeral (private) confirmation/error messages showing session timestamp, duration, updated daily rendered/credited hours, or clear corrective guidance.
2. **Attendance Calculation & Validation Engine (`FR-CALC`)**
   - `FR-CALC-01`: **Precision-Safe Internal Representation `[Implemented Phase 7A]`:** Exact session durations are computed in integer milliseconds (`endMs - startMs`). When aggregating multiple sessions on the same attendance date, exact milliseconds are summed first and floored **once** at the daily boundary (`Math.floor(totalMs / 60_000)`) to avoid per-session cumulative rounding drift. All daily, monthly, and cumulative 486-hour (`29,160` min) totals operate strictly on safe integer minutes; decimal hour formatting (`formatMinutesAsHours`) occurs exclusively at presentation time. Pending (`PENDING_APPROVAL`), rejected (`REJECTED`), incomplete (`ACTIVE`, `FLAGGED_MISSING_OUT`), and voided (`VOIDED`) sessions contribute `0` credited minutes.
   - `FR-CALC-02`: Aggregate all eligible `COMPLETED`/`ADJUSTED` sessions by `(internId, attendanceDate)` and apply `DailyCreditedMinutes = min(policy.maxDailyCreditedMinutes, max(0, TotalRenderedMinutes - policy.fixedDailyBreakMinutes))` (provisional defaults: `480` min max, `60` min break once daily).
   - `FR-CALC-03`: Record `excessMinutes = max(0, TotalRenderedMinutes - (policy.maxDailyCreditedMinutes + policy.fixedDailyBreakMinutes))` for auditing without carrying credit to other dates.
   - `FR-CALC-04`: Flag open sessions exceeding `policy.staleOpenSessionThresholdMinutes` (provisional: `960` min / 16 hours) as `FLAGGED_MISSING_OUT` for review without auto-generating a time-out, and exclude incomplete sessions from credited totals.
   - `FR-CALC-05`: Revalidate non-overlapping session intervals `[startAt, endAt)` on every create/edit/add operation; reject overlaps without mutating stored data.
   - `FR-CALC-06`: **Centralized Provisional Policy Config `[Approved Clarification]`:** All provisional MVP policies (overnight attribution = `START_DATE`, weekend/holiday credit = `REQUIRE_SUPERVISOR_APPROVAL`, 1h fixed daily break, 8h cap, 486h requirement, 16h stale flag threshold, dynamic projected completion from remaining credited minutes) live in a single typed configuration module in `packages/core/src/config/attendance-policy.ts` and are never hardcoded across UI/bot/API files.
3. **Intern Web Portal (`FR-INT`)**
   - `FR-INT-01`: Live status banner showing active session start time and client-ticked provisional elapsed duration (clearly labeled *Provisional — not yet credited*).
   - `FR-INT-02`: Today's summary strip (rendered, break deduction, credited, remaining daily cap).
   - `FR-INT-03`: Overall internship progress cards (Required `486h`, Credited, Remaining, Completion `%`, and Projected Completion Date).
   - `FR-INT-04`: Month/Year selector with daily summary table; clicking a date expands individual session rows (`Time In`, `Time Out`, `Duration`, `Source`, `Status`, `Remarks`).
   - `FR-INT-05`: Submit correction request form (target date/session, request type, proposed times, reason) and view personal request status (`PENDING`, `APPROVED`, `REJECTED`, reviewer note).
4. **Supervisor Web Portal (`FR-SUP`)**
   - `FR-SUP-01`: Scoped view of **assigned interns only** with filters for name/search, team, month, and current attendance status (`Clocked In`, `Offline`, `Has Flagged Session`, `Pending Correction`).
   - `FR-SUP-02`: Drill-down into any assigned intern's monthly/consolidated DTR, session list, and progress.
   - `FR-SUP-03`: Controlled adjustment drawer: edit session date/start/end/remarks, resolve flagged missing time-outs, void erroneous sessions, or add a missing session — requiring a non-empty `reason` (min 10 chars `[Inferred]`).
   - `FR-SUP-04`: Correction Requests queue: approve (automatically applying the proposed adjustment + audit log + recalculation in one atomic operation) or reject with reviewer note.
   - `FR-SUP-05`: View immutable Adjustment Audit History for assigned interns.
5. **Administrator Management (`FR-ADM`)**
   - `FR-ADM-01`: Manage user directory (`Interns` / users sheet): add/edit/deactivate interns, assign Discord User ID, School, Course, Team, Required Hours (default `486`), Start Date, Role (`INTERN`, `SUPERVISOR`, `ADMIN`, or dual `ADMIN` + `SUPERVISOR` flag), and Assigned Supervisor.
   - `FR-ADM-02`: Manage `Holidays` calendar (seeded with 2026–2027 Proclamation 1427 defaults from Print HTML).
   - `FR-ADM-03`: System-wide read-only DTR viewing and PDF/Print export.
6. **DTR Reporting & Print/PDF Export (`FR-RPT`)**
   - `FR-RPT-01`: Generate official **Monthly DTR** and **Consolidated Internship DTR** formatted for A4 Portrait.
   - `FR-RPT-02`: Auto-populate intern profile (`Full Name`, `School/University`, `Course`, `Team`, `Assigned Supervisor`, `Start Date`, `Projected End`) and dual signature blocks.
   - `FR-RPT-03`: Support browser print-to-PDF with deterministic `@media print` A4 portrait rules, repeating `<thead>`, `break-inside: avoid` on rows and signature blocks, and zero clipped text.

---

## 6. Consolidated Non-Functional Requirements

| Category | Requirement | Target / Standard | Provenance |
|---|---|---|---|
| **Reliability & Integrity** | Idempotent attendance mutations & concurrency locking | Zero duplicate sessions on retries; atomic summary refresh | `[Documented: Project Plan p.2, p.5]` |
| **Security** | Server-side OAuth2 + RBAC + assignment scoping | Every API route validates session, role, and supervisor-intern mapping | `[Documented: Project Plan p.3]` |
| **Secret Management** | Zero client-exposed secrets | All Discord/Google/session secrets in server env vars; `.env.example` only | `[Documented: Project Plan p.3]` |
| **Performance** | Responsive UI & Discord ack within 3 seconds | Discord `deferReply({ ephemeral: true })` immediately; Sheets read caching (short TTL, invalidated on write) | `[Inferred]` |
| **Usability & Brand** | Desktop & mobile responsive; HIRAIYA brand fidelity | WCAG 2.1 AA contrast, keyboard accessible, `prefers-reduced-motion` respected | `[Documented: Brand Deck p.16; Project Plan p.5]` |
| **Print Accuracy** | Verified A4 Portrait output | No clipped columns, repeating table headers, unsplit signature block | `[Documented: Project Plan p.4–5]` |
| **Cost** | Zero additional software budget | PHP 0 (free/existing tiers only) | `[Documented: Project Plan p.1]` |
| **Maintainability** | Single source of truth for business logic | Shared `@hiraiya/core` package consumed by both Web/API and Discord Bot | `[Documented: Project Plan p.1]` |

---

## 7. Project Scope & Boundaries

### In Scope (MVP — 2 Weeks)
- Discord interactive attendance panel (`#intern-attendance`) + bot service.
- Shared authenticated REST API + centralized attendance calculation/validation engine.
- Private 7-tab Google Sheets data layer with locking, idempotency, recalculation, and audit logging.
- Discord OAuth2 authentication + server-side RBAC (`Intern`, `Supervisor`, `Admin`).
- Intern Dashboard, Supervisor Dashboard, and essential Admin user/role/holiday management.
- Correction request submission & supervisor approval/adjustment workflow with immutable audit logs.
- Branded Monthly & Consolidated A4 Portrait printable/PDF DTR reports.
- Documentation, QA test suite, deployment/backup guide, and user guides.

### Out of Scope / Deferred (Post-MVP)
- Automated Discord reminder/nudge notifications `[Documented: Project Plan p.5]`.
- Advanced analytics, charts, or productivity heatmaps `[Documented: Project Plan p.5]`.
- Migration to relational/NoSQL databases (PostgreSQL, Supabase, Prisma, MongoDB, etc.) `[Documented: Project Plan p.5]`.
- Biometric, GPS, or IP-geofenced attendance verification `[Inferred]`.
- Payroll/stipend computation or leave-credit accrual `[Inferred]`.
- Multi-tenant / external client support beyond HIRAIYA interns `[Inferred]`.
- E-signature drawing canvas (printed wet/digital signature lines over printed names are the documented requirement) `[Documented: Project Plan p.4]`.

---

## 8. MVP Feature List

| Priority | Feature Module | Key Capabilities |
|---|---|---|
| **P0** | Core Attendance Engine | Pure TS calculator (`min(8, max(0, rendered - 1))`), overlap validator, timezone normalizer (`Asia/Manila`), overnight attribution hook |
| **P0** | Google Sheets Repository | 7-tab typed adapter, per-intern write lock, idempotency key check, summary recalculator, audit logger |
| **P0** | Shared Authenticated API | Next.js App Router API routes for bot (HMAC/Bearer service auth) and web (signed HttpOnly session cookie) |
| **P0** | Discord Attendance Bot | Single pinned panel in `#intern-attendance`: Time In, Time Out, My Progress, My DTR, Request Correction modal |
| **P0** | Auth & RBAC | Discord OAuth2 login, server-side role/assignment guards, Admin vs. Supervisor separation |
| **P1** | Intern Dashboard | Live provisional timer, today's breakdown, 4 KPI cards, projected completion, expandable monthly DTR, correction request form |
| **P1** | Supervisor Dashboard | Assigned-intern filterable table, live status, correction request approval queue, audited session editor/adder, edit history viewer |
| **P1** | Admin Panel | User/role/supervisor assignment management, holiday calendar editor, system-wide read-only DTR export |
| **P1** | Official Print/PDF DTR | Branded A4 Portrait monthly & consolidated views, original SVGs, certification, dual signatures |

---

## 9. Out-of-Scope & Deferred Features

| Deferred Feature | Reason | Future Migration Path |
|---|---|---|
| Automated Discord reminders (e.g., forgot to time-out pings) | Explicitly deferred until MVP stability `[Documented: Project Plan p.5]` | Cron worker querying active sessions > 9h |
| Analytics & trend dashboards | Explicitly deferred `[Documented: Project Plan p.5]` | Read-only aggregation views over `Daily Summary` |
| Database migration (PostgreSQL / Supabase) | Explicitly deferred; Google Sheets is MVP source of truth `[Documented: Project Plan p.5]` | Clean `AttendanceRepository` interface allows swapping Google Sheets adapter without changing API/UI |
| Server-side headless Chromium PDF rendering | Adds RAM/binary complexity on constrained PHP 0 host `[Proposed]` | Browser native A4 Print-to-PDF for MVP; optional Playwright PDF endpoint later if needed |
| Bulk CSV/Excel exports | Not required for MVP | Straightforward API endpoint over `Daily Summary` |

---

## 10. Recommended Technology Stack with Justification

Evaluated strictly against the Project Plan baseline (`p.1`), 2-week timeline, and PHP 0 budget:

| Layer | Approved Baseline | Proposed Implementation Detail | Technical Justification |
|---|---|---|---|
| **Monorepo / Workspace** | Node.js + TypeScript | **npm workspaces** (`packages/core`, `apps/web`, `apps/bot`) `[Proposed]` | Zero extra tooling cost; guarantees Discord bot and Web/API share exact types, schemas, and calculation logic with zero duplication. |
| **Web Frontend & Shared API** | Next.js, TypeScript, Tailwind CSS, shadcn/ui | **Next.js (App Router)** + Tailwind CSS + shadcn/ui + **Next.js Route Handlers** as the Shared API `[Proposed]` | Consolidates frontend and Shared API into one deployable Node.js service (simpler ops on existing HIRAIYA host, fewer moving parts, shared session cookies). |
| **Discord Bot** | Discord.js, Node.js, TypeScript | **Discord.js v14** lightweight always-on worker calling the Shared API over HTTPS/localhost `[Documented]` | Decouples Gateway WebSocket lifecycle from Next.js HTTP server; bot holds zero calculation logic and zero Google Sheets credentials. |
| **Data Storage** | Google Sheets + Google Apps Script | **Google Sheets API v4 (`googleapis` Service Account)** from Shared API + **Google Apps Script** for scheduled daily Drive backups `[Proposed]` | *See Section 10.1 Evaluation below.* Direct Sheets API avoids GAS 302 redirect/cold-start/quota friction while keeping GAS for automated zero-cost backups. |
| **Authentication** | Discord OAuth2 + Server RBAC | **Discord OAuth2 (Authorization Code + PKCE/State)** with encrypted/signed HttpOnly session cookies (`jose` JWT or Auth.js) `[Proposed]` | Minimal dependencies, zero external DB required for sessions, strict server-side verification against `Interns` sheet on every request. |
| **Validation & Testing** | TypeScript | **Zod** (runtime schema validation) + **Vitest** (unit/integration tests) + **Playwright** (E2E & print PDF verification) `[Proposed]` | Ensures strict API input validation, deterministic calculation tests, and automated visual verification of A4 PDF output. |

### 10.1 Google Sheets API v4, Data Integrity & Concurrency Clarification `[Approved]`
- **Quotas & Limits:**
  - *Google Sheets API v4 (Service Account):* 300 read requests/min per project, 60 write requests/min per user. Ample for Team Takumi's MVP workload (<10 writes/min peak).
  - *Google Apps Script:* Used strictly for scheduled nightly snapshot backups to a private Google Drive folder (subject to deployment and permission validation).
- **Concurrency, Idempotency & Failure Handling Strategy:**
  1. **Deployment Assumption & In-Process Lock Limitation:** The MVP deploys `apps/web` as a **single active Node.js instance** on the existing HIRAIYA always-on host. An in-process per-intern async mutex (`Map<internId, Promise<void>>`) serializes concurrent mutations for the same intern within that process. **Explicit Limitation:** In-process locks do *not* coordinate across horizontally scaled multi-instance deployments. If multi-instance scaling is ever introduced post-MVP, the lock layer must be replaced with an external distributed lock (e.g., Redis) or a transactional database.
  2. **Persistent Idempotency Keys (Surviving Process Restarts & Retries):** Every mutating API request (Discord interactions using `discord:${interaction.id}`, web mutations using client-generated UUID `X-Idempotency-Key`) persists its `idempotency_key` directly in the `Attendance Sessions` (and `Correction Requests`) sheet. Before executing any write, the service checks both an in-memory LRU cache *and* the persisted sheet column. Even after a server crash or restart, a retried Discord interaction or HTTP request is safely recognized and returns the original recorded result without creating duplicates.
  3. **Duplicate Discord Interactions:** Discord may redeliver an interaction or a user may double-click. `deferReply({ ephemeral: true })` acknowledges immediately, the per-intern mutex serializes simultaneous clicks, and the persistent `idempotency_key` + active-session check rejects any second clock-in.
  4. **Partial Write Failures & Safe Retries:** Because Google Sheets lacks multi-tab ACID transactions, writes follow a strict **authoritative-first ordering**:
     - Step 1: Write authoritative record (`Attendance Sessions` or `Correction Requests`).
     - Step 2: Append immutable `Adjustment Logs` entry (for supervisor edits/approvals).
     - Step 3: Recompute and upsert derived `Daily Summary` and `Internship Progress` rows.
     - If Step 3 fails transiently (network/quota error), the authoritative session/audit record remains intact and the operation can be safely retried or repaired via an idempotent **`recalculateInternSummaries(internId, affectedDates)`** recovery routine exposed to Admins/Supervisors.
  5. **Audit Log Consistency:** Original `original_start_timestamp` and `original_end_timestamp` columns are write-once. Supervisor edits write the `Adjustment Logs` record with exact `before_json` and `after_json` snapshots; if an adjustment fails validation (e.g., overlap or missing reason), no sheet row is mutated.

---

## 11. Proposed System Architecture

1. **Single Source of Truth for Business Logic (`packages/core`):**
   - Pure, framework-agnostic TypeScript module containing: attendance duration/credit formulas, `Asia/Manila` date/time utilities, overlap detection, status transitions, holiday/workday schedule projection, Zod API DTO schemas, and role/permission constants.
2. **Shared Authenticated Backend (`apps/web/src/app/api/*`):**
   - Hosts all REST endpoints.
   - Authenticates **Web Users** via signed HttpOnly session cookie (Discord OAuth2) and **Discord Bot** via shared HMAC/Bearer service token (`X-Bot-Service-Key` + `X-Idempotency-Key`).
   - Enforces RBAC and supervisor-intern assignment checks server-side on every handler.
   - Manages per-intern write serialization (mutex queue), idempotency deduplication, Google Sheets reads/writes, summary recalculation, and immutable audit logging.
3. **Discord Bot Service (`apps/bot`):**
   - Persistent Node.js process running Discord.js v14.
   - Manages the single pinned interactive panel in `#intern-attendance`.
   - On button/modal interaction: immediately calls `deferReply({ ephemeral: true })`, sends an authenticated request with a deterministic `idempotencyKey` (derived from `interaction.id`) to the Shared API, and renders an actionable ephemeral response.
4. **Google Sheets Data Store + GAS Backup:**
   - Single private workbook with 7 structured tabs.
   - Shared only with the dedicated GCP Service Account (Editor) and authorized HIRAIYA Admin owner. **Never shared with interns.**
   - Daily Google Apps Script time-driven trigger copies a timestamped backup to a private Drive folder.

---

## 12. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Users["Users & Clients"]
        InternDiscord["Intern in Discord (#intern-attendance)"]
        WebBrowser["Web Browser (Intern / Supervisor / Admin)"]
    end

    subgraph Runtime["HIRAIYA Always-On Host (Node.js)"]
        Bot["Discord Bot Service (Discord.js v14)"]
        subgraph WebApp["Next.js App (Web UI + Shared API)"]
            UI["Role-Based Dashboards & Print/PDF DTR"]
            API["Shared Authenticated REST API"]
            Auth["Discord OAuth2 + Server RBAC Guard"]
            Lock["Per-Intern Write Mutex + Idempotency Cache"]
        end
        Core["Shared Core Package (@hiraiya/core)"]
    end

    subgraph External["External Services (PHP 0 Tier)"]
        DiscordAPI["Discord API & OAuth2"]
        GSheets["Private Google Sheets (7 Tabs)"]
        GAS["Google Apps Script (Daily Backup Trigger)"]
        GDrive["Private Google Drive Backups"]
    end

    InternDiscord -->|"Button / Modal"| DiscordAPI
    DiscordAPI -->|"Gateway Event"| Bot
    Bot -->|"HTTPS + Bot Token + Idempotency-Key"| API
    WebBrowser -->|"HTTPS + HttpOnly Session Cookie"| UI
    UI --> API
    WebBrowser <-->|"OAuth2 Login"| DiscordAPI
    API --> Auth
    API --> Lock
    API --> Core
    Bot -.->|"Shared Types/Constants"| Core
    Lock -->|"Google Sheets API v4 (Service Account)"| GSheets
    GAS -->|"Nightly Snapshot"| GSheets
    GAS --> GDrive
```

---

## 13. Proposed Project Directory & File Structure

```text
HIRAIYA-DTR/
├── assets/
│   └── brand/                          # Existing unmodified official SVGs (source of truth)
│       ├── hiraiya-emblem.svg
│       ├── hiraiya-wordmark.svg
│       └── hiraiya-wordmark-reverse.svg
├── references/                         # Existing reference documents (read-only)
├── docs/                               # Centralized project documentation (created post-approval)
│   ├── ARCHITECTURE.md
│   ├── DATA_SCHEMA.md
│   ├── API_CONTRACTS.md
│   ├── BUSINESS_RULES.md
│   ├── DESIGN_SYSTEM.md
│   ├── DECISION_LOG.md
│   ├── DEVELOPMENT_CHECKLIST.md
│   ├── TESTING.md
│   └── DEPLOYMENT_AND_USER_GUIDE.md
├── packages/
│   └── core/                           # @hiraiya/core — shared business logic & contracts
│       ├── src/
│       │   ├── attendance/             # Calculator, overlap validator, timezone helpers, projections
│       │   ├── auth/                   # Role enums, permission matrix helpers
│       │   ├── schemas/                # Zod schemas & TypeScript interfaces for all entities/DTOs
│       │   ├── constants/              # Approved supervisors, default holidays, error codes
│       │   └── index.ts
│       ├── tests/                      # Vitest unit test suite for all business rules
│       └── package.json
├── apps/
│   ├── web/                            # Next.js App Router (Frontend Dashboards + Shared API)
│   │   ├── public/
│   │   │   └── brand/                  # Exact copies of assets/brand/*.svg for static serving
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── (auth)/login/       # Branded Discord OAuth2 sign-in page
│   │   │   │   ├── (portal)/           # Authenticated layout shell
│   │   │   │   │   ├── intern/         # Intern dashboard, DTR, corrections
│   │   │   │   │   ├── supervisor/     # Assigned interns, approvals, adjustments, audit
│   │   │   │   │   ├── admin/          # User/role/assignment mgmt, holidays, all DTRs
│   │   │   │   │   └── dtr/[internId]/ # Official A4 Portrait Print/PDF route
│   │   │   │   └── api/
│   │   │   │       ├── auth/           # Discord OAuth2 start, callback, logout, me
│   │   │   │       ├── bot/            # Bot-authenticated endpoints (time-in, time-out, progress, correction)
│   │   │   │       ├── attendance/     # Sessions, daily summary, supervisor adjustments
│   │   │   │       ├── corrections/    # Create, list, approve/reject correction requests
│   │   │   │       ├── dtr/            # Monthly & consolidated DTR payloads
│   │   │   │       ├── admin/          # Users, roles, supervisor assignments, holidays
│   │   │   │       └── health/         # Service & Sheets connectivity health check
│   │   │   ├── components/
│   │   │   │   ├── ui/                 # shadcn/ui primitives themed with HIRAIYA tokens
│   │   │   │   ├── brand/              # HiraiyaLogo, HiraiyaEmblem (strict SVG wrappers)
│   │   │   │   ├── layout/             # AppShell, Sidebar, Topbar, RoleBadge
│   │   │   │   ├── attendance/         # ActiveSessionBanner, ProgressCards, DailyTable, SessionDrawer
│   │   │   │   └── dtr/                # PrintableDtrDocument, DtrHeader, DtrSignatures
│   │   │   ├── lib/
│   │   │   │   ├── auth/               # Session encryption, OAuth2 client, server RBAC guards
│   │   │   │   ├── sheets/             # Google Sheets API v4 client, tab mappers, mutex, idempotency
│   │   │   │   ├── services/           # AttendanceService, CorrectionService, DtrService, UserService
│   │   │   │   └── errors.ts           # Standardized AppError & HTTP response mapper
│   │   │   └── styles/
│   │   │       ├── globals.css         # HIRAIYA CSS custom properties & Tailwind theme
│   │   │       └── print.css           # Dedicated A4 portrait @media print stylesheet
│   │   └── package.json
│   └── bot/                            # Discord.js v14 Attendance Bot Worker
│       ├── src/
│       │   ├── client.ts               # Discord Gateway client setup
│       │   ├── panel/                  # #intern-attendance embed & button builder + deploy script
│       │   ├── handlers/               # Button & modal interaction handlers
│       │   ├── api-client.ts           # Typed HTTP client with retries & idempotency keys
│       │   └── index.ts
│       └── package.json
├── scripts/
│   └── gas/
│       └── backup-sheets.gs            # Google Apps Script nightly backup trigger
├── .env.example                        # Safe placeholder environment variables
├── package.json                        # Root npm workspaces & unified scripts
└── tsconfig.base.json                  # Shared strict TypeScript configuration
```

---

## 14. Module Responsibilities & Dependencies

| Module | Single Responsibility | Depends On | Must NOT Depend On |
|---|---|---|---|
| `packages/core` | Pure business rules, formulas, validators, Zod DTOs, RBAC constants | `zod` only | Next.js, Discord.js, `googleapis`, DOM |
| `apps/web/lib/sheets` | Low-level Google Sheets CRUD, row serialization, per-intern mutex, idempotency check | `googleapis`, `packages/core` | React, Next.js UI, Discord.js |
| `apps/web/lib/services` | Domain orchestration (Time In/Out, Adjust + Audit + Recalculate, Correction Approval) | `lib/sheets`, `packages/core` | HTTP Request/Response objects, UI |
| `apps/web/app/api` | HTTP transport, OAuth/Bot auth, RBAC enforcement, Zod parsing, error formatting | `lib/services`, `lib/auth`, `packages/core` | Direct Google Sheets calls |
| `apps/web/components` | Brand-consistent UI rendering, forms, print layout | `packages/core` (types/formatting) | Server secrets, `googleapis`, `lib/sheets` |
| `apps/bot` | Discord UI interactions (panel buttons/modals) & ephemeral feedback | `discord.js`, `packages/core` (DTO types) | Google Sheets, calculation logic |

---

## 15. Google Sheets Data Schema & Relationships

The private Google Sheets workbook contains the **7 documented tabs** `[Documented: Project Plan p.2]`. All timestamps are stored as ISO-8601 strings with explicit `+08:00` offset (e.g., `2027-01-18T08:00:00+08:00`) and dates as `YYYY-MM-DD`.

### Entity Relationship Diagram

```mermaid
erDiagram
    INTERNS ||--o{ ATTENDANCE_SESSIONS : "records"
    INTERNS ||--o{ DAILY_SUMMARY : "aggregates"
    INTERNS ||--|| INTERNSHIP_PROGRESS : "tracks"
    INTERNS ||--o{ CORRECTION_REQUESTS : "submits"
    ATTENDANCE_SESSIONS ||--o{ ADJUSTMENT_LOGS : "audited_by"
    CORRECTION_REQUESTS ||--o| ADJUSTMENT_LOGS : "resolved_via"
```

### Tab Schemas

1. **`Interns`** *(Authoritative — User Accounts, Profiles, Roles & Assignments)*
   - `intern_id` (PK, UUID/code e.g. `INT-001`), `discord_user_id` (Unique, String), `full_name` (Req), `email` (Opt), `school` (Req), `course` (Req), `team` (Req, e.g. `Takumi`), `role` (`INTERN` | `SUPERVISOR` | `ADMIN`), `can_edit_attendance` (Boolean — explicit supervisor edit flag so Admin does not auto-inherit edits), `supervisor_id` (FK → `Interns.intern_id` for assigned supervisor), `supervisor_name` (Denormalized display name), `required_hours` (Number, default `486`), `start_date` (`YYYY-MM-DD`), `status` (`ACTIVE` | `COMPLETED` | `INACTIVE`), `created_at`, `updated_at`.
   - *Ownership:* Admin writes; System reads.

2. **`Attendance Sessions`** *(Authoritative — Atomic Clock-In/Out Records)*
   - `session_id` (PK, UUID), `intern_id` (FK → `Interns`), `attendance_date` (`YYYY-MM-DD`, UTC+8), `start_timestamp` (ISO-8601 `+08:00`, Req), `end_timestamp` (ISO-8601 `+08:00`, Nullable while active), `duration_minutes` (Integer, Derived on close), `source` (`DISCORD` | `SUPERVISOR_MANUAL` | `CORRECTION_APPROVAL`), `status` (`ACTIVE` | `COMPLETED` | `FLAGGED_MISSING_OUT` | `ADJUSTED` | `VOIDED`), `remarks` (String, Opt), `idempotency_key` (Unique String, prevents duplicate writes on retries), `original_start_timestamp` (Immutable snapshot), `original_end_timestamp` (Immutable snapshot), `created_at`, `updated_at`.
   - *Ownership:* Shared API only (via Discord or Supervisor adjustment). Original timestamps are never overwritten.

3. **`Daily Summary`** *(Derived — Recomputed per `(intern_id, attendance_date)` on every write)*
   - `summary_id` (PK, `${intern_id}_${attendance_date}`), `intern_id` (FK), `attendance_date` (`YYYY-MM-DD`), `month_key` (`YYYY-MM`), `completed_session_count` (Int), `flagged_session_count` (Int), `total_rendered_minutes` (Int), `break_deduction_minutes` (Int, `60` if rendered > 0 else `0`), `credited_minutes` (Int, `min(480, max(0, total_rendered_minutes - 60))`), `excess_minutes` (Int, `max(0, total_rendered_minutes - 540)`), `is_weekend` (Boolean), `is_holiday` (Boolean), `daily_remarks` (String), `recalculated_at` (ISO-8601).
   - *Ownership:* Derived strictly by Shared API; never manually edited.

4. **`Internship Progress`** *(Derived — 1 Row per Intern, Recomputed on every summary change)*
   - `intern_id` (PK/FK), `required_minutes` (Int, default `29160` = 486h), `total_credited_minutes` (Int), `remaining_minutes` (Int, `max(0, required - credited)`), `completion_percent` (Number, `0.0–100.0`), `completed_days_count` (Int), `flagged_sessions_count` (Int), `projected_completion_date` (`YYYY-MM-DD`), `last_activity_at` (ISO-8601), `recalculated_at` (ISO-8601).
   - *Ownership:* Derived strictly by Shared API.

5. **`Holidays`** *(Authoritative — Seeded with 2026–2027 Proclamation 1427 defaults)*
   - `holiday_date` (PK, `YYYY-MM-DD`), `name` (String), `type` (`OFF` | `WORKING`), `notes` (String, Opt), `updated_by` (FK), `updated_at`.
   - *Ownership:* Admin writes; System reads for schedule projection & holiday policy flags.

6. **`Correction Requests`** *(Authoritative — Intern-Submitted Requests)*
   - `request_id` (PK, UUID), `intern_id` (FK), `target_session_id` (FK, Nullable for missing session), `attendance_date` (`YYYY-MM-DD`), `request_type` (`EDIT_TIME` | `ADD_MISSING_SESSION` | `RESOLVE_MISSING_OUT` | `REMARK_UPDATE`), `proposed_start_timestamp` (ISO-8601, Opt), `proposed_end_timestamp` (ISO-8601, Opt), `reason` (String, Req), `status` (`PENDING` | `APPROVED` | `REJECTED`), `reviewed_by` (FK → Supervisor), `review_notes` (String, Opt), `created_at`, `reviewed_at`.
   - *Ownership:* Intern creates (own); Assigned Supervisor reviews/updates.

7. **`Adjustment Logs`** *(Append-Only Audit Trail)*
   - `log_id` (PK, UUID), `session_id` (FK), `intern_id` (FK), `related_request_id` (FK, Opt), `action_type` (`EDIT_SESSION` | `ADD_SESSION` | `RESOLVE_FLAGGED` | `VOID_SESSION`), `before_json` (JSON string of original fields), `after_json` (JSON string of new fields), `reason` (String, Req), `actor_user_id` (FK → Authorized Supervisor), `actor_name` (String), `created_at` (ISO-8601).
   - *Ownership:* Append-only by Shared API; never updated or deleted.

---

## 16. Shared API Architecture & Proposed Contracts

All endpoints return a consistent JSON envelope:
- **Success:** `{ "ok": true, "data": { ... }, "meta": { "serverTime": "..." } }`
- **Error:** `{ "ok": false, "error": { "code": "OVERLAPPING_SESSION", "message": "Human-readable actionable message", "details": {} } }`

| Domain | Method & Endpoint | Auth / Role | Purpose |
|---|---|---|---|
| **Auth** | `GET /api/auth/discord` | Public | Initiates Discord OAuth2 flow with CSRF `state` |
| **Auth** | `GET /api/auth/discord/callback` | Public | Exchanges code, matches `discord_user_id` in `Interns`, sets HttpOnly session cookie |
| **Auth** | `POST /api/auth/logout` | Authenticated | Clears session cookie |
| **Auth** | `GET /api/auth/me` | Authenticated | Returns current user profile, role, permissions, and assigned supervisor |
| **Bot** | `POST /api/bot/time-in` | Bot Token + Idempotency | Validates single active session, creates `ACTIVE` session |
| **Bot** | `POST /api/bot/time-out` | Bot Token + Idempotency | Closes active session, computes duration & daily summary, updates progress |
| **Bot** | `GET /api/bot/progress?discordUserId=...` | Bot Token | Returns active session, today's rendered/credited, overall progress |
| **Bot** | `POST /api/bot/corrections` | Bot Token + Idempotency | Submits correction request from Discord modal |
| **Attendance** | `GET /api/attendance/summary?internId=&month=` | Intern (own) / Sup (assigned) / Admin (all) | Returns daily summaries, expandable sessions, and progress |
| **Attendance** | `POST /api/attendance/sessions` | Supervisor (assigned only) | Adds a missing session (mandatory reason, overlap check, audit log, recalc) |
| **Attendance** | `PATCH /api/attendance/sessions/[sessionId]` | Supervisor (assigned only) | Adjusts session date/times/status/remarks (mandatory reason, overlap check, audit log, recalc) |
| **Corrections** | `GET /api/corrections` | Intern (own) / Sup (assigned) | Lists correction requests |
| **Corrections** | `POST /api/corrections` | Intern (own) | Creates a new correction request |
| **Corrections** | `POST /api/corrections/[requestId]/review` | Supervisor (assigned only) | Approves (applies edit + audit + recalc) or rejects with notes |
| **Audit** | `GET /api/audit-logs?internId=` | Supervisor (assigned) / Admin | Returns immutable adjustment history |
| **DTR** | `GET /api/dtr/[internId]?mode=monthly\|consolidated&month=YYYY-MM` | Intern (own) / Sup (assigned) / Admin (all) | Returns complete structured payload for official A4 DTR view/print |
| **Admin** | `GET/POST/PATCH /api/admin/users` | Admin | Manages user accounts, roles, `can_edit_attendance`, and supervisor assignments |
| **Admin** | `GET/POST/PATCH/DELETE /api/admin/holidays` | Admin | Manages holiday calendar |
| **Health** | `GET /api/health` | Public (minimal) | Liveness check |

---

## 17. Discord Integration Workflow

```mermaid
sequenceDiagram
    participant U as Intern (#intern-attendance)
    participant D as Discord Gateway
    participant B as Discord Bot (apps/bot)
    participant A as Shared API (apps/web)
    participant S as Google Sheets

    U->>D: Clicks "Time In" or "Time Out"
    D->>B: InteractionCreate (interaction.id, user.id)
    B->>D: deferReply(ephemeral: true) [< 500ms]
    B->>A: POST /api/bot/time-in (Bearer Token, X-Idempotency-Key: interaction.id)
    A->>A: Acquire per-intern mutex & check idempotency key
    A->>S: Lookup Intern by discord_user_id + check active sessions
    alt Valid Operation
        A->>S: Append/Update Attendance Session + Recalculate Daily Summary & Progress
        A-->>B: 200 OK (session details + updated totals)
        B->>D: editReply(ephemeral success embed)
    else Validation Error (Duplicate / Unmatched / Unregistered)
        A-->>B: 409/400 Error (code + actionable message)
        B->>D: editReply(ephemeral actionable error message)
    end
```

- **Panel Buttons (Row 1):** `Time In` (Primary/Green), `Time Out` (Danger/Secondary), `My Progress` (Secondary), `Request Correction` (Secondary), `My DTR` (Link Button → Web Portal URL).
- **Retry & Duplicate Prevention:** If the bot times out awaiting an API response and retries (max 2 exponential backoff retries on 5xx/network errors), it reuses the exact same `X-Idempotency-Key: discord:${interaction.id}`. The Shared API detects the key in `Attendance Sessions` (or short-term cache) and returns the original result without creating a second record.
- **Unmatched / Missing Time-Out Handling:** If an intern clicks `Time Out` with no active session, the API returns `NO_ACTIVE_SESSION` with guidance to check their DTR or submit a correction request. If an intern clicks `Time In` while an older session from a previous date is still open, the API blocks duplicate time-in and instructs them to contact their supervisor / submit a correction request (or flags the stale session depending on confirmed overnight policy).

---

## 18. Authentication & Authorization Strategy

1. **Discord OAuth2 & State Validation:**
   - `/api/auth/discord` generates a cryptographically random 32-byte `state` token, stores it in a short-lived (10-minute) signed `HttpOnly`, `SameSite=Lax`, `Secure` (in production) cookie, and redirects to Discord OAuth2 (`scope=identify` only).
   - `/api/auth/discord/callback` performs constant-time comparison between the query `state` and the signed cookie `state`, immediately clears the state cookie, exchanges the authorization code server-side using `DISCORD_CLIENT_SECRET`, and matches `discord_user_id` against an `ACTIVE` record in the `Interns` sheet.
2. **Session Cookies, Expiration & CSRF Protection:**
   - Authenticated sessions use an encrypted/signed JWT (`HS256`/`JWE` via `jose`) stored in a cookie named `hiraiya_session` with attributes: `HttpOnly=true`, `SameSite=Lax`, `Path=/`, `Secure=true` in production (`NODE_ENV === 'production'`), and **8-hour absolute expiration** (with re-login required after expiry).
   - **CSRF Protection:** State-changing web API requests (`POST`, `PATCH`, `DELETE`) enforce `Origin`/`Referer` host verification against `APP_BASE_URL` AND require a custom header (`X-Requested-With: hiraiya-web`) or double-submit CSRF token alongside `SameSite=Lax` cookies.
3. **Server-Side Role & Assignment Verification:**
   - `middleware.ts` performs fast cookie presence redirects for UX, while **every API route handler and Server Component** calls `requireSession()` and verifies the actor's live `role`, `status === 'ACTIVE'`, `can_edit_attendance`, and `supervisor_id` assignment against the `Interns` directory.
   - `assertCanAccessIntern(actor, targetInternId, intent)` enforces:
     - `INTERN`: `actor.internId === targetInternId` (`READ` / `REQUEST_CORRECTION` only).
     - `SUPERVISOR`: `targetIntern.supervisorId === actor.internId` (strictly assigned interns).
     - `ADMIN`: `READ` / `MANAGE_ACCOUNTS` globally; `ADJUST_ATTENDANCE` **denied** unless `actor.can_edit_attendance === true` AND `targetIntern.supervisorId === actor.internId`.
4. **Discord Bot-to-API Authentication:**
   - `apps/bot` authenticates to `/api/bot/*` using an HMAC-SHA256 request signature (`X-Bot-Timestamp`, `X-Bot-Signature` computed over `timestamp + "." + rawBody` with `BOT_API_SHARED_SECRET`) plus a 60-second replay window and `X-Idempotency-Key: discord:${interaction.id}`. Constant-time comparison (`crypto.timingSafeEqual`) prevents timing attacks.
5. **Credential Management, Validation & Rate Limiting:**
   - All secrets (`DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_SECRET`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, `SESSION_SECRET`, `BOT_API_SHARED_SECRET`) are loaded strictly from server environment variables validated at startup via Zod; `.env.example` holds placeholders only.
   - Every API handler parses inputs through `@hiraiya/core` Zod schemas before touching business logic.
   - **Rate Limiting:** In-memory sliding-window rate limiter on `/api/auth/*` (e.g., 20 req/min/IP), `/api/bot/*` (60 req/min/user), and web mutation routes (30 req/min/user), returning `429 Too Many Requests` with `Retry-After`. *(Documented limitation: single-instance memory store; move to Redis/reverse-proxy rate limiting if scaled horizontally.)*

---

## 19. User Roles & Permissions Matrix

| Capability / Action | Intern | Supervisor | Admin (Default) | Admin + Supervisor Authority |
|---|:---:|:---:|:---:|:---:|
| Record Time In / Time Out via Discord | Own only | — | — | — |
| View live status, progress, monthly & consolidated DTR | Own only | Assigned interns | All interns | All interns |
| Print / Export A4 PDF DTR | Own only | Assigned interns | All interns | All interns |
| Submit attendance correction request | Own only | — | — | — |
| Review / Approve / Reject correction requests | No | Assigned interns only | **No** | Assigned interns only |
| Edit attendance / add missing session (with mandatory reason) | No | Assigned interns only | **No** | Assigned interns only |
| View adjustment audit history | Own (read-only summary) `[Inferred]` | Assigned interns | All interns | All interns |
| Manage user accounts, roles & supervisor assignments | No | No | Yes | Yes |
| Manage Holiday Calendar | No | No | Yes | Yes |
| Direct Google Sheets edit access | **Never** | **Never** | Owner/Backup only | Owner/Backup only |

---

## 20. Application Sitemap & Routing Structure

```text
/                                   → Redirects to role home (/intern, /supervisor, /admin) or /login
/login                              → Branded Discord OAuth2 sign-in screen (warm cream + slate)
/unauthorized                       → Actionable access-denied / unregistered account notice

/intern                             → Intern Dashboard (live timer, today's stats, 4 KPIs, projected end)
/intern/dtr                         → Monthly DTR view (month/year selector, expandable daily sessions)
/intern/corrections                 → Submit correction request + track personal request history

/supervisor                         → Assigned Interns overview (filters: name, team, month, status)
/supervisor/interns/[internId]      → Intern detail: monthly DTR, adjust/add session drawer, edit history
/supervisor/corrections             → Pending & processed correction requests queue
/supervisor/audit                   → Audit log explorer for assigned interns

/admin                              → Admin overview + system-wide intern DTR directory
/admin/users                        → User accounts, roles, supervisor assignments, active status
/admin/holidays                     → Holiday calendar management (2026–2027 defaults + custom)

/dtr/[internId]/print               → Dedicated clean A4 Portrait Print/PDF view (?mode=monthly&month=YYYY-MM | ?mode=consolidated)
```

---

## 21. Page & Component Hierarchy

- **Shared Application Shell (`AppShell`)**:
  - **Sidebar / Topbar (Deep Slate `#354D5C`):** Displays `hiraiya-wordmark-reverse.svg` (desktop) / `hiraiya-emblem.svg` (collapsed/mobile), role-filtered navigation links, user avatar/name/role badge, and Logout action.
  - **Main Canvas (Warm Cream `#F4EFDF`):** Crisp white (`#FFFFFF`) elevated cards with subtle warm borders (`#E4DACC`) for scannable data tables and KPI metrics.
- **Core Reusable Components:**
  - `HiraiyaLogo` / `HiraiyaEmblem` (strict `<img>` wrappers referencing unmodified SVGs — never inline recolored paths).
  - `KpiMetricCard` (4-card grid: Required `486h`, Credited, Remaining, Completion `%` with thin slate/orange top accent bar matching Project Plan p.3).
  - `ActiveSessionBanner` (shows live provisional elapsed time with explicit *"Provisional — not yet credited"* badge).
  - `ExpandableDtrTable` (daily rollup row → expands to session breakdown with `Time In`, `Time Out`, `Duration`, `Source`, `Status`, `Remarks`).
  - `SessionAdjustmentDrawer` (Supervisor modal/drawer with before/after preview, mandatory reason field, and inline overlap error display).
  - `StateFeedback` (`LoadingSkeleton`, `EmptyState`, `ErrorAlert` with retry, `Toast` notifications).
- **State Management & Data Fetching `[Proposed]`:**
  - **Server Components** for initial page data fetches and auth checks (fast first paint, zero client waterfall).
  - **Client Components + lightweight `fetch` / `router.refresh()`** (or TanStack Query only if needed) for interactive mutations, live provisional timer (`setInterval` ticking from server `startTimestamp`), and filters.

---

## 22. Brand-Aligned Design System Specification

Grounded directly in `HIRAIYA_Brand_Identity_Deck_Updated.pdf` (Slides 6–8, 12, 16):

### Color Tokens
| Token | Hex | Role | Provenance |
|---|---|---|---|
| `--brand-slate` | `#354D5C` | Primary navigation, headings, table headers, borders, trust/structure | `[Documented: Brand Deck Slide 7]` |
| `--brand-orange` | `#F47721` | **Intentional focal point:** Primary CTA button, active indicator, progress bar fill | `[Documented: Brand Deck Slide 7]` |
| `--brand-cream` | `#F4EFDF` | Page background canvas, subtle stat card fills, warmth/space | `[Documented: Brand Deck Slide 7]` |
| `--surface-card` | `#FFFFFF` | Primary data containers, tables, modals | `[Proposed]` |
| `--border-warm` | `#E4DACC` | Hairline card & table dividers | `[Proposed: adapted from Print HTML]` |
| `--text-muted` | `#52636B` | Secondary labels, timestamps, helper text (WCAG AA on cream/white) | `[Proposed]` |
| `--semantic-success` | `#1F7A4C` (bg `#E8F5EE`) | Clocked-in status, approved corrections | `[Proposed Semantic]` |
| `--semantic-warning` | `#B45309` (bg `#FEF3C7`) | Flagged missing time-out, pending correction | `[Proposed Semantic]` |
| `--semantic-danger` | `#B91C1C` (bg `#FEE2E2`) | Validation errors, rejected requests, destructive actions | `[Proposed Semantic]` |
| `--semantic-info` | `#2563EB` (bg `#EFF6FF`) | Informational notices, provisional status | `[Proposed Semantic]` |

### Typography (`Inter` via `next/font/google`)
- **Page Title:** `28px / 34px`, Weight `700`, Tracking `-0.02em`, Deep Slate `#354D5C` (heavy, compact, deliberate).
- **Section Heading:** `18px / 24px`, Weight `600`, Deep Slate.
- **KPI Metric Number:** `28px / 32px`, Weight `700`, `font-variant-numeric: tabular-nums`.
- **Body / Table Cell:** `14px / 20px`, Weight `400`, `tabular-nums` for all hours/timestamps.
- **Section Eyebrow / Label:** `12px / 16px`, Weight `600`, Uppercase, Tracking `0.06em`, Future Orange `#F47721` (matching Brand Deck & Project Plan headers).

### Spacing, Radius, Accessibility & Motion
- **Spacing:** 4px base grid (`8px`, `12px`, `16px`, `24px`, `32px`).
- **Radius:** Cards `8px` (`rounded-lg`), Inputs/Buttons `6px` (`rounded-md`), Badges `9999px` (`rounded-full`).
- **Orange Discipline:** Maximum **one** dominant orange CTA per screen composition `[Documented: Brand Deck Slide 7]`.
- **Accessibility:** Visible 2px `#F47721` focus rings, WCAG 2.1 AA contrast, full keyboard navigation, `prefers-reduced-motion` honored (`150ms ease-out` transitions only).

---

## 23. DTR Reporting & Print Strategy

- **Dedicated Route:** `/dtr/[internId]/print?mode=monthly&month=2027-01` and `?mode=consolidated`.
- **Page Setup:** Strictly `@page { size: A4 portrait; margin: 12mm; }` with `print-color-adjust: exact; -webkit-print-color-adjust: exact;` so Deep Slate table headers (`#354D5C`) and Future Orange divider accents (`#F47721`) print faithfully.
- **Document Structure (Preserving Print-Ready HTML + Project Plan p.4):**
  1. **Brand Header:** `hiraiya-wordmark.svg` (left) + `hiraiya-emblem.svg` (right) above a `2px solid #F47721` divider.
  2. **Title & Period:** `INTERNSHIP DAILY TIME RECORD` + `January 2027` (or `Consolidated Internship History`) + `Confidential / Internal use`.
  3. **Intern Metadata Grid (2-column):** `Full Name`, `School / University`, `Course`, `Team`, `Assigned Supervisor` (populated from profile; approved options: `John Emmanuel Cruz`, `Jazer Salazar`, `Kenneth Hondo`), `Internship Start`, `Projected End`.
  4. **4-Metric Summary Bar:** `Monthly Credited` (or `Total Rendered`), `Required Hours (486.00)`, `Overall Credited`, `Remaining Hours`.
  5. **Attendance Table:** Repeating `<thead>` (`display: table-header-group`), `tr { break-inside: avoid; }`. Columns: `Date | Day | Sessions (Time In – Time Out) | Rendered | Break | Credited | Remarks`. Multiple sessions on the same date display stacked cleanly inside the date row (or grouped sub-rows) with the single daily break deduction and daily credited total clearly visible.
  6. **Certification & Dual Signatures (`break-inside: avoid`):**
     - Exact certification text: *"I certify that the attendance and hours recorded above are accurate, subject to supervisor verification."*
     - Two equal signature columns pre-populated with **Intern's Full Name** and **Assigned Supervisor's Full Name** + `Signature over printed name` + `Date: ______________`.
  7. **Footer:** `HIRAIYA · Internship Programme · Fixed one-hour daily break deduction`.
- **Verification:** We will generate actual A4 Portrait PDFs via Playwright (`page.pdf({ format: 'A4', printBackground: true })`) during Phase 9 QA and visually inspect every page for clipping, orphans, repeating headers, and signature placement.

---

## 24. Security & Data Privacy Considerations

- **Zero Client Secrets:** `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_SECRET`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, `SESSION_SECRET`, and `BOT_API_SHARED_SECRET` exist strictly in server environment variables and are never prefixed with `NEXT_PUBLIC_`.
- **Spreadsheet Privacy:** Google Sheets workbook is private, owned by HIRAIYA Admin, shared only with the Service Account email. Interns never receive sheet URLs or access.
- **Defense in Depth:** Every API route validates session/bot auth, enforces role + supervisor-intern scoping, validates request bodies with Zod, sanitizes strings to prevent spreadsheet formula injection (prefixing leading `=`, `+`, `-`, `@` with `'` in free-text fields like `remarks` and `reason` `[Proposed Security Control]`), and strips stack traces from production error responses.
- **Audit Immutability:** Original `start_timestamp` and `end_timestamp` columns are preserved; every supervisor adjustment appends an immutable row to `Adjustment Logs` with `before_json`, `after_json`, mandatory `reason`, `actor_user_id`, and server timestamp.
- **Backup & Recovery:** Nightly Google Apps Script trigger exports a dated copy of the spreadsheet to a restricted HIRAIYA Google Drive backup folder (30-day retention).

---

## 25. Two-Week Implementation Roadmap

Aligned directly with Project Plan p.4 and Structure-First Phases 6–10:

| Day | Phase | Primary Deliverables |
|---|---|---|
| **W1 Mon** | Phase 6: Scaffolding | Initialize npm workspaces (`packages/core`, `apps/web`, `apps/bot`), TS strict config, Tailwind + HIRAIYA design tokens, shadcn/ui, Vitest, `.env.example`, `docs/` |
| **W1 Tue** | Phase 7: Core Engine | Implement `@hiraiya/core` attendance calculator, overlap validator, `Asia/Manila` utilities, holiday schedule projector, and full unit test suite |
| **W1 Wed** | Phase 7: Sheets & API | Implement Google Sheets v4 repository (7 tabs), per-intern mutex, idempotency check, summary recalculator, and Shared Bot/Attendance API routes |
| **W1 Thu** | Phase 7: Discord Bot | Build Discord.js v14 bot, `#intern-attendance` interactive panel, ephemeral feedback, retry handling, and Correction Request modal |
| **W1 Fri** | **Milestone 1 Demo** | End-to-end demo: Discord Time In/Out → Shared API → Google Sheets + Daily Summary + Progress; review blockers |
| **W2 Mon** | Phase 8: Auth & Intern UI | Implement Discord OAuth2, server RBAC guards, Intern Dashboard (live timer, KPIs, expandable monthly DTR, correction request form) |
| **W2 Tue** | Phase 8: Supervisor & Admin | Build Supervisor Dashboard (assigned-intern filters, correction approval queue, audited adjustment drawer, audit log) + Admin user/role/holiday screens |
| **W2 Wed** | Phase 8: Official DTR Print | Implement Monthly & Consolidated A4 Portrait DTR pages with original SVGs, certification, signatures, and print CSS |
| **W2 Thu** | Phase 9: QA & Verification | Unit, integration, E2E, security/RBAC penetration checks, mobile responsiveness, Playwright A4 PDF visual validation |
| **W2 Fri** | Phase 10: Deploy & Handover | Production host deployment check, GAS nightly backup script, installation/env/user guides, QA sign-off report, final MVP demo |

---

## 26. Development Milestones & Dependencies

```mermaid
flowchart LR
    M0["M0: Blueprint & Policy Approval"] --> M1["M1: Monorepo Scaffold & Core Engine"]
    M1 --> M2["M2: Google Sheets Adapter & Shared API"]
    M2 --> M3["M3: Discord Bot E2E Demo (End of W1)"]
    M2 --> M4["M4: OAuth2, RBAC & Intern Dashboard"]
    M4 --> M5["M5: Supervisor, Admin & Audit Workflows"]
    M5 --> M6["M6: Official A4 Print/PDF DTR"]
    M3 --> M7["M7: Full QA, Security & Print Verification"]
    M6 --> M7
    M7 --> M8["M8: Deployment, Handover & Sign-Off (End of W2)"]
```

**External Provisioning Dependencies (Required by W1 Tue–Wed):**
1. Discord Application created (Bot Token, OAuth2 Client ID & Secret, Guild ID, `#intern-attendance` Channel ID).
2. Private Google Sheet created with 7 tabs + GCP Service Account JSON key (or GAS Web App URL if fallback chosen).
3. HIRAIYA host access / specs confirmed (Node.js version, reverse proxy/HTTPS domain for OAuth2 callback URL).

---

## 27. Testing & Validation Strategy

1. **Unit Tests (Vitest — `packages/core`):**
   - Exact Project Plan test cases: `3+3+3h → 8h`, `7h → 6h`, `10h → 8h` (+1h excess logged), `0.5h → 0h`, `1.0h → 0h`, `0h → 0h`.
   - Overlap detection (exact overlap, partial overlap, adjacent non-overlapping `11:00–13:00` + `13:00–16:00` allowed).
   - Timezone boundary tests around `23:59 +08:00` and `00:01 +08:00` per approved overnight policy.
   - Incomplete session exclusion and remaining hours floor at `0`.
2. **Integration Tests (Vitest — API & Repository):**
   - Concurrent duplicate Time In with same & different idempotency keys → exactly 1 row written.
   - Supervisor adjustment → original timestamps preserved, `Adjustment Logs` row appended, `Daily Summary` + `Internship Progress` recalculated.
   - RBAC matrix tests: Intern reading another intern → `403`; Intern calling PATCH session → `403`; Supervisor editing unassigned intern → `403`; Admin without `can_edit_attendance` editing session → `403`.
3. **End-to-End & Print Verification (Playwright):**
   - Full role flows across desktop (`1280×800`) and mobile (`390×844`).
   - Automated A4 Portrait PDF generation for single-month and multi-month consolidated DTRs; visual inspection for zero clipping, repeating `<thead>`, crisp SVGs, and intact signature blocks.

---

## 28. Acceptance Criteria by Development Phase

| Phase | Gate / Definition of Done |
|---|---|
| **Phase 6 (Scaffolding)** | Monorepo builds cleanly (`typecheck`, `lint`, `build`); design tokens & unmodified SVGs render; routes and skeletons load; `.env.example` documented. `[Proposed]` |
| **Phase 7 (Core & Integrations)** | 100% pass on all calculation & overlap unit tests (`3+3+3→8`, `7→6`, `10→8`, `0.5→0`); Discord Time In/Out writes once; retries do not duplicate; bot errors are actionable. `[Documented: Project Plan p.5]` |
| **Phase 8 (Dashboards & DTR)** | Monthly totals match daily credits; cumulative & remaining hours agree; Intern/Supervisor/Admin RBAC enforced server-side; adjustments preserve originals & refresh totals; A4 reports include branding & both signature names. `[Documented: Project Plan p.5]` |
| **Phase 9 (QA & Validation)** | All 9 Project Plan acceptance criteria verified with recorded evidence; mobile & desktop verified; printed A4 PDF has zero clipping/overlap; formula-injection & secret-leak checks pass. `[Documented: Project Plan p.5]` |
| **Phase 10 (Deploy & Handover)** | Running on HIRAIYA host; nightly GAS backup verified; installation/env/backup/user docs complete; supervisor sign-off obtained. `[Documented: Project Plan p.5]` |

---

## 29. Deployment & Handover Strategy

- **Hosting Topology (Existing Always-On HIRAIYA Host):**
  - Run two lightweight managed Node.js processes (via `PM2` or `systemd` / Docker Compose `[Proposed]`):
    1. `hiraiya-dtr-web`: Next.js production server (`next start`, port `3000` behind existing HTTPS reverse proxy).
    2. `hiraiya-dtr-bot`: Discord.js v14 worker connecting to `http://127.0.0.1:3000/api/bot/*`.
- **Handover Package (Project Plan p.5 Deliverables):**
  - GitHub repository with clean commit history and `docs/` knowledge base.
  - `.env.example` + step-by-step Discord OAuth2 / Google Service Account setup guide.
  - Google Sheets template structure + GAS nightly backup script (`scripts/gas/backup-sheets.gs`).
  - Intern Quick-Start Guide (Discord panel + Portal) & Supervisor Operations Guide (approvals, adjustments, DTR export).
  - QA Test Results & Acceptance Criteria Sign-off Checklist.

---

## 30. Identified Risks, Assumptions, Conflicts & Unresolved Questions

### 30.1 Document Conflicts Found (Not Silently Resolved)
| # | Conflict | Source A | Source B | Recommended Resolution |
|---|---|---|---|---|
| **C1** | **Warm Cream Hex** | Brand Deck Slide 7: `#F4EFDF` | Print HTML & `hiraiya-wordmark-reverse.svg`: `#F7EFE1` | Use `#F4EFDF` for all app surfaces per Brand Deck; keep `hiraiya-wordmark-reverse.svg` completely unmodified per logo rules. |
| **C2** | **Break Deduction & Daily Cap** | Project Plan p.2: Once daily (`-1h`), 8h daily cap | Print HTML JS: Per-row (`-1h`), no daily cap | Project Plan takes precedence; discard Print HTML JS. |
| **C3** | **Sessions per Day & Table Columns** | Project Plan p.2–4: Multiple sessions/day; `Rendered` + `Credited` | Print HTML: 1 row/day; no `Rendered` column; has `Daily target` / `vs target` | Group multiple sessions under each date with `Rendered`, `Break`, `Credited`, and `Remarks`. |
| **C4** | **Print Page Orientation** | Project Plan p.4: A4 Portrait | Print HTML CSS: 3 conflicting `@page` rules (A4, landscape, portrait) | Enforce single clean `@page { size: A4 portrait; margin: 12mm; }`. |
| **C5** | **Missing `Team` Field** | Project Plan p.3–4: `Team` in profile, filters, and DTR | Print HTML: `Team` omitted from intern info grid | Include `Team` in schema, filters, and DTR header. |
| **C6** | **Consolidated vs. Monthly Print** | Project Plan p.4–5: Both monthly and consolidated DTR | Print HTML: Monthly-only page-split print | Support both `?mode=monthly` and `?mode=consolidated`. |

### 30.2 Key Risks & Mitigations
- **Google Sheets Concurrency / Rate Limits:** Mitigated via per-intern in-process write mutex, short-TTL read cache (invalidated on write), and batch range reads/writes (`spreadsheets.values.batchUpdate`).
- **Discord 3-Second Interaction Timeout:** Mitigated by calling `deferReply({ ephemeral: true })` immediately before any API/Sheets call.
- **Spreadsheet Formula Injection:** Mitigated by sanitizing user-entered strings (`reason`, `remarks`, `name`) before writing to Sheets.
- **2-Week Schedule Risk:** Mitigated by strict MVP scope discipline, npm workspaces code sharing, and locking down pending policies before W1 Tue.

### 30.3 Unresolved Questions & Pending Management Decisions (Prioritized)

#### Priority 1 — Blocks Core Implementation (Phase 7)
1. **Overnight Attendance Attribution `[Pending Decision: Project Plan p.2, p.5]`:** Confirm whether a cross-midnight session (e.g., `22:00` to `02:00`) is attributed entirely to the **start date** (Project Plan proposed default), split at `00:00`, or capped/flagged.
2. **Weekend & Holiday Attendance Policy `[Pending Decision: Project Plan p.5]`:** Are sessions logged on weekends or `OFF` holidays credited normally, blocked on Discord, or credited only after supervisor approval?
3. **Google Sheets Integration Method `[Proposed Decision]`:** Approve **Google Sheets API v4 (GCP Service Account)** for the Shared API + **Google Apps Script** for nightly backups, or require a GAS Web App bridge instead?
4. **Fixed 1-Hour Daily Break Deduction Confirmation `[Pending Decision: Project Plan p.5]`:** Confirm management validation that the 1-hour daily deduction applies even when interns clock out for breaks between multiple sessions.

#### Priority 2 — Blocks Deployment & Final UX (Phase 8–10)
5. **Existing HIRAIYA Hosting Specs `[Pending Decision: Project Plan p.1, p.5]`:** What is the target host environment (VPS/Docker/PM2, Node.js version, public HTTPS domain for Discord OAuth2 callback)?
6. **Stale Open Session Threshold `[Inferred]`:** After how many hours (e.g., `16 hours` or past `06:00` next day) should an unclosed session be automatically flagged as `FLAGGED_MISSING_OUT`?
7. **Projected Completion Calculation `[Inferred]`:** Should "Projected Completion" on the Intern Dashboard be computed dynamically from *remaining hours* (`ceil(remaining / 8)` future Mon–Fri non-holiday workdays from today), or statically from `start_date` (61 workdays)?
8. **Team Capacity & Workstream Owners `[Pending Decision: Project Plan p.4–5]`:** Confirm Team Takumi member availability and whether any Admin accounts also require initial `can_edit_attendance` supervisor authority.
