# HIRAIYA DTR — Phase 8 Frontend Implementation Plan

**Document Status:** Proposed Roadmap (Awaiting Explicit Checkpoint Authorization — NOT Authorization to Begin Implementation)  
**Prepared During:** Phase 7E.4d — Final Backend Integration Acceptance and Phase 8 Readiness Assessment  
**Last Updated:** 2026-12-19  
**Source Authorities:**
- Functional scope & attendance rules: `HIRAIYA_Takumi_DTR_Project_Plan.pdf`
- Visual identity & design tokens: `HIRAIYA_Brand_Identity_Deck_Updated.pdf` (Deep Slate `#354D5C`, Future Orange `#F47721`, Warm Cream `#F4EFDF`, Inter font, unmodified SVGs)
- DTR print layout reference: `HIRAIYA_Internship_DTR_Print_Ready.html` (layout/formatting only — never adopt conflicting HTML math)
- API contracts: [FRONTEND_INTEGRATION_CONTRACT.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/FRONTEND_INTEGRATION_CONTRACT.md)

---

## 1. Dependency-Aware Subphase Sequence

```text
Phase 8A (Shell, Design System & Functional Auth)
   │
   ├──► Phase 8B (Intern Dashboard & Correction Submission)
   │       │
   │       └──► Phase 8E (Monthly/Consolidated DTR & A4 Print Experience)
   │
   ├──► Phase 8C (Supervisor Dashboard, Correction Review & Adjustments)
   │
   └──► Phase 8D (Administrator Dashboard, User/Role & Holiday Management)
           │
           ▼
   Phase 8F (Frontend Integration, Deferred Live Supervisor OAuth2 & Print Acceptance)
```

Each subphase is an **independent controlled checkpoint** requiring explicit approval before execution.

---

## 2. Subphase Specifications

### Phase 8A — Application Shell, HIRAIYA Design System, and Functional Authentication
- **Objective:** Replace scaffold login and static sidebar navigation with live Discord OAuth2 sign-in/logout, role-aware navigation, responsive HIRAIYA shell, and reusable accessible UI primitives.
- **Dependencies:** Approved Phase 7E.4d backend acceptance. **Zero backend blockers.**
- **Existing Backend Contracts:** `GET /api/auth/discord`, `GET /api/auth/discord/callback`, `GET /api/auth/me`, `POST /api/auth/logout`, `requirePageAccess()`.
- **Expected Files / Modules:**
  - `apps/web/src/app/(auth)/login/page.tsx` (wire "Continue with Discord" button to `/api/auth/discord`, display OAuth error query messages safely)
  - `apps/web/src/app/page.tsx` (branded landing/redirect for authenticated users)
  - `apps/web/src/app/unauthorized/page.tsx` (refine role-aware return action)
  - `apps/web/src/app/(portal)/layout.tsx` & `apps/web/src/components/layout/app-shell.tsx` (server-resolved user profile, role-filtered navigation, active route highlighting, mobile drawer/collapsible nav, working CSRF-safe logout button)
  - `apps/web/src/components/ui/` (add accessible form inputs, modal/dialog, alert/toast, empty-state, and loading skeleton primitives adhering to `#354D5C` / `#F47721` / `#F4EFDF` and `Inter`)
- **Implementation Scope:** Shell, auth flows, role-aware nav, route protection polish, shared UI primitives. No dashboard data wiring yet.
- **Acceptance Criteria:** Live Discord OAuth2 login from `/login` succeeds for `INT-DISC-001`; `/api/auth/logout` clears session and redirects to `/login`; Intern sees only Intern navigation (never Supervisor/Admin links); mobile + desktop responsive nav; keyboard focus ring (`#F47721`) verified; unmodified official SVG assets preserved.
- **Testing Strategy:** Unit/component tests for role-filtered nav and CSRF logout fetch; manual live browser verification for `INT-DISC-001` login/logout; full monorepo `typecheck`, `lint`, `test`, `build`.
- **Known Blockers:** None.
- **Approval Gate:** Phase 8A Completion Report + approval before Phase 8B.

---

### Phase 8B — Intern Dashboard & Correction Submission *(Completed — Phase 8B.4 Integrated Acceptance Verified; Ready for Phase 8C)*
- **Subphase Status:** `8B.1`/`8B.1a` (`/intern`), `8B.2` (`/intern/dtr`), `8B.3a` (`/intern/corrections` read-only history), `8B.3b`/`8B.3b.1` (Correction Submission Form & Security Hardening), `8B.3b.2` (Post-Rotation Verification), and `8B.3c` (Controlled Live Web Submission `COR-61da02a9-33bb-4c85-ac9c-d58638dc8147` + Table Header Hover Fix) all approved (`CONDITIONAL PASS`). **`8B.4` (Intern Portal Integration Acceptance)** completed (`103/103` tests, `30/30` routes, exact Sheets SHA-256 `6F5E4028B0119385FDE0032DD5FFF7BE3EB3F55E214BB7C0ADAFE41E7FC7E548`, `0` mutations). **Intern Portal accepted for local development; ready for Phase 8C (Supervisor Dashboard) pending explicit authorization.**
- **Objective:** Replace placeholder data on `/intern`, `/intern/dtr`, and `/intern/corrections` with live authoritative data from the backend API.
- **Dependencies:** Phase 8A approved.
- **Existing Backend Contracts:** `GET /api/attendance/summary`, `GET /api/corrections`, `POST /api/corrections`, `GET /api/dtr/[internId]`.
- **Expected Files / Modules:**
  - `apps/web/src/app/(portal)/intern/page.tsx` (live KPI cards: 486h required, credited, remaining, completion %, projected completion date; active/latest session status; recent daily summaries; provisional policy badge)
  - `apps/web/src/app/(portal)/intern/dtr/page.tsx` (month selector `YYYY-MM`, daily breakdown with expandable multi-session details, rendered vs. break vs. credited vs. excess minutes, link to `/dtr/[internId]/print`)
  - `apps/web/src/app/(portal)/intern/corrections/page.tsx` (live correction request table with status badges + validated correction request form sending `x-idempotency-key` to `POST /api/corrections`)
  - Shared formatting helpers reusing `@hiraiya/core` (`formatMinutesAsHours`) — **zero duplicate attendance math in frontend**.
- **Implementation Scope:** Intern-only read views and correction request submission. No direct attendance editing.
- **Acceptance Criteria:** `INT-DISC-001` sees live `480m (8.00h)` credited, `28,680m (478.00h)` remaining, `1.6%`, `2027-03-22` projected completion, both `2026-12-18` sessions (`2m` + `540m`), and both `COR-44305e9b` (`APPROVED`) and `COR-9ce4254e` (`REJECTED`); empty state renders cleanly for interns with `0` sessions; client validation matches Zod rules.
- **Testing Strategy:** Component/unit tests for empty, loading, error, and populated states; live read-only verification with `INT-DISC-001`; full regression suite.
- **Known Blockers:** None (read-only views can be verified live immediately; any new correction submission test requires explicit test-mutation authorization).
- **Approval Gate:** Phase 8B Completion Report + approval before Phase 8C.

---

### Phase 8C — Supervisor Dashboard, Correction Review, and Attendance Adjustments *(In Progress — Phase 8C.1 Completed)*
- **Subphase Status:** **`8C.1` (Read-Only Supervisor Dashboard `/supervisor` & Assigned Intern Details `/supervisor/interns/[internId]`)** implemented and offline-verified (`106/106` tests, `30/30` routes, exact Sheets SHA-256 `6F5E4028B0119385FDE0032DD5FFF7BE3EB3F55E214BB7C0ADAFE41E7FC7E548`, `0` mutations). Ready for **`8C.2` (Supervisor Correction Review Queue `/supervisor/corrections`)** pending explicit approval.
- **Objective:** Implement live Supervisor workflows across `/supervisor`, `/supervisor/interns/[internId]`, `/supervisor/corrections`, and `/supervisor/audit`.
- **Dependencies:** Phase 8A approved.
- **Existing Backend Contracts:** `GET /api/attendance/summary?internId=...`, `GET /api/corrections`, `POST /api/corrections/[requestId]/review`, `POST /api/attendance/sessions`, `PATCH /api/attendance/sessions/[sessionId]`, `GET /api/audit-logs`, `GET /api/admin/holidays` (read-only), and server-side `runtime.users.listBySupervisorId()`.
- **Expected Files / Modules:**
  - `apps/web/src/app/(portal)/supervisor/page.tsx` (assigned intern directory with progress bars, pending correction counts, flagged session alerts)
  - `apps/web/src/app/(portal)/supervisor/interns/[internId]/page.tsx` (full attendance history, multi-session view, manual Add Session modal, Edit/Resolve Flagged/Approve Non-Working Day/Void Session modal with mandatory 10–500 char reason & idempotency key, link to intern's printable DTR)
  - `apps/web/src/app/(portal)/supervisor/corrections/page.tsx` (Pending/Reviewed filter tabs, side-by-side proposed vs. current timestamps, Approve/Reject actions with mandatory 5–500 char review notes & idempotency key)
  - `apps/web/src/app/(portal)/supervisor/audit/page.tsx` (scoped immutable adjustment log table with before/after diff viewer and intern filter)
- **Implementation Scope:** Assigned-intern visibility and authorized supervisor mutations only. Preserve `canEditAttendance` guard.
- **Acceptance Criteria:** Supervisor views only assigned interns; unassigned intern URLs redirect to `/unauthorized`; approval/rejection and manual adjustments require valid reasons/notes and send `x-idempotency-key`; audit history renders before/after JSON cleanly.
- **Testing Strategy:** Automated API/UI tests against mocked runtime; server-component rendering verification; live browser verification deferred to Phase 8F if colleague remains unavailable.
- **Known Blockers:**
  - **Contract Gap (`GAP-01`):** No `GET /api/supervisor/interns` HTTP route exists — use Server Component access to `runtime.users.listBySupervisorId()` (no backend change needed) unless client-side refetching is separately approved.
  - **Live Browser Verification:** Full live browser verification with `SUP-TEST-001` depends on colleague availability (deferred to Phase 8F).
- **Approval Gate:** Phase 8C Completion Report + approval before Phase 8D.
- **Progress Log (2026-12-21):**
  - **Phase 8C.1** (`/supervisor` & `/supervisor/interns/[internId]` read-only): `CONDITIONAL PASS — OFFLINE IMPLEMENTATION APPROVED` (`106/106` tests, `30/30` routes, `0` mutations).
  - **Phase 8C.2** (`/supervisor/corrections` review queue & offline workflow verification): `CONDITIONAL PASS — OFFLINE IMPLEMENTATION APPROVED` (`109/109` tests, `30/30` routes, `0` mutations).
  - **Phase 8C.3** (direct audited attendance adjustments on `/supervisor/interns/[internId]` & read-only `/supervisor/audit`): `CONDITIONAL PASS — OFFLINE IMPLEMENTATION APPROVED` (`112/112` tests, `30/30` routes, `0` mutations).
  - **Phase 8C.4** (Consolidated Supervisor Portal Acceptance & targeted remediations `DEF-8C4-01`, `DEF-8C4-02`): Completed offline (`114/114` tests, `30/30` routes, `0` mutations — **PHASE 8C CONDITIONAL PASS, READY FOR PHASE 8D APPROVAL**).

---

### Phase 8D — Administrator Dashboard, User/Role & Holiday Management
- **Objective:** Implement live Administrator views across `/admin`, `/admin/users`, and `/admin/holidays`, strictly preserving separation between `ADMIN` visibility and `SUPERVISOR` attendance editing authority.
- **Dependencies:** Phase 8A approved.
- **Existing Backend Contracts:** `GET /api/admin/users`, `POST`/`PATCH /api/admin/users`, `GET /api/admin/holidays`, `PUT /api/admin/holidays`, `GET /api/corrections`, `GET /api/audit-logs`, `GET /api/dtr/[internId]`, `GET /api/health`.
- **Expected Files / Modules:**
  - `apps/web/src/app/(portal)/admin/page.tsx` (cohort-wide overview: intern/supervisor counts, progress summary table, system/policy status panel, read-only links to any intern's DTR and audit logs)
  - `apps/web/src/app/(portal)/admin/users/page.tsx` (user & role directory, create/edit user form mapped to `AdminUpsertUserSchema`, explicit notice that `ADMIN` role does not grant attendance editing)
  - `apps/web/src/app/(portal)/admin/holidays/page.tsx` (holiday calendar editor mapped to `AdminSaveHolidaysSchema`, `OFF`/`WORKING` badges, warning that holiday updates do not retroactively recalculate past summaries)
- **Implementation Scope:** Only mutations supported by existing `/api/admin/users` and `/api/admin/holidays` routes. No attendance editing buttons for `ADMIN`.
- **Acceptance Criteria:** Only `ADMIN` can access `/admin/*`; non-admins redirect to `/unauthorized`; user upsert validates all schema fields; holiday save validates `YYYY-MM-DD` and `OFF`/`WORKING`; read-only DTR and audit visibility works across all interns.
- **Testing Strategy:** Automated unit/integration tests for admin forms and RBAC guards; full monorepo regression suite.
- **Known Blockers:**
  - **Live Admin OAuth2:** `ADM-TEST-001` currently has a placeholder Discord ID (`REPL...D_ID`); live browser testing of Admin routes would require a separately authorized test identity mapping or remain covered by automated tests until staging.
  - **Health Endpoint (`GAP-04`):** `/api/health` is static scaffold metadata; display environment/policy info without fabricating live probe telemetry.
- **Approval Gate:** Phase 8D Completion Report + approval before Phase 8E.
- **Subdivision & Progress Log (2026-12-21):**
  - **Phase 8D.1** (Functional Read-Only Administrator Overview Dashboard `/admin`): `CONDITIONAL PASS — OFFLINE IMPLEMENTATION APPROVED` (`117/117` tests, `30/30` routes, `0` mutations).
  - **Phase 8D.2** (Functional User, Role, and Supervisor Assignment Management `/admin/users`): `CONDITIONAL PASS — OFFLINE IMPLEMENTATION APPROVED` (`120/120` tests, `30/30` routes, `0` mutations).
  - **Phase 8D.3** (Functional Holiday Management and Attendance Policy Visibility `/admin/holidays`): `CONDITIONAL PASS — OFFLINE IMPLEMENTATION APPROVED WITH PRESERVED BLOCKERS` (`123/123` tests, `30/30` routes, `0` mutations).
  - **Phase 8D.4** (Consolidated Administrator Portal Acceptance & Internship Calendar Review; `DEF-8D4-01`, `DEF-8D4-02`): Completed offline (`125/125` tests, `30/30` routes, `0` mutations — **PHASE 8D OFFLINE IMPLEMENTATION COMPLETE; CONSOLIDATED ACCEPTANCE CONDITIONAL / BLOCKED PENDING PRE-PRODUCTION REMEDIATION & MANAGEMENT DECISIONS**). Ready for isolated read-only Phase 8E.1 DTR development.

---

### Phase 8E — Monthly & Consolidated DTR and Official A4 Print Experience
- **Objective:** Connect `/dtr/[internId]/print` to live authoritative data and achieve faithful A4 portrait print/PDF fidelity aligned with `HIRAIYA_Internship_DTR_Print_Ready.html` while strictly using `@hiraiya/core` / backend calculations.
- **Dependencies:** Phase 8A and Phase 8B approved.
- **Existing Backend Contracts:** `GET /api/dtr/[internId]?mode=monthly|consolidated&month=YYYY-MM` (and server-side equivalent via `requirePageAccess` + runtime repositories).
- **Expected Files / Modules:**
  - `apps/web/src/app/dtr/[internId]/print/page.tsx` (live profile grid, 4-metric summary strip, daily rows with multi-session start/end display, rendered/break/credited/excess columns, remarks, certification & signature block, Print / Save as PDF toolbar button)
  - `apps/web/src/styles/print.css` (verify `@page { size: A4 portrait; margin: 12mm; }`, repeating `thead`, `break-inside: avoid` on rows and signature block, clean multi-page pagination for Consolidated DTR)
- **Implementation Scope:** Monthly and Consolidated print views, browser Print / Save as PDF trigger, unmodified official SVG wordmark & emblem, zero frontend attendance recalculation.
- **Acceptance Criteria:** Official HIRAIYA header/branding intact; zero clipped text or orphaned signature blocks across 1-page Monthly and multi-page Consolidated A4 PDFs; exact match to backend `Daily Summary` and `Internship Progress` numbers; provisional/unapproved certification wording clearly marked pending management sign-off.
- **Testing Strategy:** Playwright headless Chromium A4 portrait PDF/screenshot verification (both Monthly and Consolidated modes); `requirePageAccess` RBAC verification; full regression suite.
- **Known Blockers:** Final certification wording / signatory titles (e.g., Intern, Assigned Supervisor, HR/Admin) require management confirmation before official rollout (provisional wording from `HIRAIYA_Internship_DTR_Print_Ready.html` used in the interim).
- **Approval Gate:** Phase 8E Completion Report + Playwright A4 print proof + approval before Phase 8F.
- **Approved Subdivision & Progress Log (2026-12-21):**
  - **Phase 8E.1** (Authoritative DTR Reporting Data Model and Authorization): `CONDITIONAL PASS — OFFLINE REPORTING DATA MODEL AND AUTHORIZATION APPROVED` (`128/128` tests, `30/30` routes, `0` mutations).
  - **Phase 8E.2** (Official HIRAIYA Monthly A4 Portrait DTR): `CONDITIONAL PASS — OFFLINE MONTHLY DTR IMPLEMENTATION APPROVED` (`133/133` tests, `30/30` routes, `0` mutations).
  - **Phase 8E.3** (Consolidated Internship DTR and Multi-Page Reporting): `PASS — OFFLINE VERIFIED` (`137/137` tests at internal gate, `30/30` routes, `0` mutations).
  - **Phase 8E.4** (Print Compatibility, PDF Verification, and Reporting Acceptance): `PASS — LOCAL EDGE CHROMIUM PDFs VISUALLY VERIFIED` (`5` synthetic PDFs, `DEF-8E4-01` & `DEF-8E4-02` remediated; see `docs/DTR_PRINT_VERIFICATION_REPORT.md`).
  - **Phase 8F** (Integrated Frontend and Acceptance Testing): **COMPLETED OFFLINE** (`139/139` tests across `34` files, `30/30` routes, `0` client leaks, `0` external mutations; see `docs/PHASE_8_CONSOLIDATED_ACCEPTANCE_REPORT.md` & `docs/PRE_PRODUCTION_BLOCKER_REGISTER.md`). **Phase 9 NOT YET AUTHORIZED.**

---

### Phase 8F — Frontend Integration, Deferred Live Supervisor OAuth2, and Acceptance
- **Objective:** Execute full role-based end-to-end verification across Intern, Supervisor, and Print workflows, close deferred manual supervisor OAuth2 tests (`SUP-AUTH-02`–`08`, `11`, `12`, `14`), verify responsive layouts and WCAG accessibility basics, and prepare for Phase 9 Security & QA.
- **Dependencies:** Phases 8A–8E approved + colleague availability for live `SUP-TEST-001` OAuth2 sign-in + separate authorization for one fresh synthetic pending correction request for live browser approval testing.
- **Existing Backend Contracts:** All frontend endpoints in [FRONTEND_INTEGRATION_CONTRACT.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/FRONTEND_INTEGRATION_CONTRACT.md).
- **Implementation Scope:** End-to-end Playwright/manual verification, responsive/a11y polish, deferred live supervisor OAuth2 + browser correction review execution, final Phase 8 acceptance report.
- **Acceptance Criteria:** All deferred `SUP-AUTH-*` scenarios pass live; live browser correction approval by `SUP-TEST-001` verified; responsive desktop/tablet/mobile layouts verified; keyboard navigation & focus visibility verified; A4 print PDFs verified; zero console errors; full regression suite green.
- **Testing Strategy:** Playwright E2E + A4 print checks, manual colleague OAuth2 session, full `typecheck`/`lint`/`test`/`build`.
- **Known Blockers:** Colleague availability for `SUP-TEST-001` live OAuth2; separate authorization to create a fresh synthetic pending correction request.
- **Approval Gate:** Phase 8F Acceptance Report + approval to proceed to Phase 9 (Security, Dependency Remediation & Production Readiness).
