# HIRAIYA DTR — Phase 8A UI & Authentication Blueprint

**Document Status:** Phase 8A.1–8A.2 Approved · Phase 8A.3 Functional Auth Implemented (Awaiting Phase 8B Approval)  
**Design System Companion:** [FRONTEND_DESIGN_SYSTEM.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/FRONTEND_DESIGN_SYSTEM.md)  
**Backend Contract Companion:** [FRONTEND_INTEGRATION_CONTRACT.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/FRONTEND_INTEGRATION_CONTRACT.md)

---

## 1. Existing Frontend Audit

| File / Module | Current State | Phase 8A.2 / 8A.3 Disposition |
|---|---|---|
| `apps/web/src/app/layout.tsx` | Loads `Inter` (`--font-inter`), `globals.css`, `print.css`, SVG favicon | **Preserve**; add skip-to-content accessibility support |
| `apps/web/src/styles/globals.css` & `tailwind.config.ts` | Official brand colors + basic semantic tokens | **Extend** in 8A.2 with full semantic color & spacing tokens |
| `apps/web/src/app/page.tsx` | Phase 6 scaffold exposing all 4 portal links + `ScaffoldNotice` | **Replace** in 8A.2 with concise internal landing page; **wire** authenticated role redirect in 8A.3 |
| `apps/web/src/app/(auth)/login/page.tsx` | Disabled "Continue with Discord (Phase 7)" button + scaffold preview link | **Refine** presentation in 8A.2; **wire** live `/api/auth/discord` + safe error states in 8A.3 |
| `apps/web/src/app/unauthorized/page.tsx` | Static restricted-access card | **Refine** in 8A.2 with clearer inactive/unassigned guidance + role-aware return action in 8A.3 |
| `apps/web/src/app/(portal)/layout.tsx` | Wraps children in static `<AppShell>` with no user context | **Upgrade** in 8A.3 to resolve authoritative user profile on server and pass role/identity to `AppShell` |
| `apps/web/src/components/layout/app-shell.tsx` | Static sidebar showing ALL 4 role groups simultaneously; no mobile drawer; no logout | **Refactor** in 8A.2 (responsive shell + mobile drawer + header) and **wire** role filtering + CSRF logout in 8A.3 |
| `apps/web/src/components/brand/hiraiya-logo.tsx` | Renders unmodified `/brand/*.svg` assets | **Preserve** unchanged |
| `apps/web/src/components/ui/{button,badge,card,table}.tsx` | Minimal Phase 6 primitives | **Refine & extend** in 8A.2 with form controls, dialog, alert, toast, skeleton, empty state, metric card, progress bar, status badge |
| `apps/web/src/lib/auth/page-guard.ts` | Live server-side `requirePageAccess()` redirecting to `/login` or `/unauthorized` | **Preserve** (already enforces live authoritative RBAC); optionally add `getOptionalSessionUser()` helper in 8A.3 for `/` and `/login` redirects |
| Portal pages (`/intern/*`, `/supervisor/*`, `/admin/*`, `/dtr/[internId]/print`) | Protected by `requirePageAccess()`, rendering placeholder data | **Preserve routes** (functional data wiring belongs to Phases 8B–8E) |

---

## 2. Public Landing Page Blueprint (`/`)

```text
+----------------------------------------------------------------------+
|  [HIRAIYA Wordmark]                           [Testing Env Badge]    |
+----------------------------------------------------------------------+
|                                                                      |
|     +----------------------------------------------------------+     |
|     |  [Emblem]  TEAM TAKUMI · INTERNAL OPERATIONS             |     |
|     |                                                          |     |
|     |  Internship Attendance & Daily Time Record System        |     |
|     |                                                          |     |
|     |  Centralized attendance tracking integrated with JOEY    |     |
|     |  on Discord, supervisor correction review, and official  |     |
|     |  A4 Daily Time Record (DTR) reporting.                   |     |
|     |                                                          |     |
|     |  [ Continue with Discord  -> ]   (Focal CTA -> /login    |     |
|     |                                   or /api/auth/discord)  |     |
|     |                                                          |     |
|     |  ------------------------------------------------------  |     |
|     |  Access is restricted to registered HIRAIYA interns,     |     |
|     |  supervisors, and administrators.                        |     |
|     +----------------------------------------------------------+     |
|                                                                      |
|  HIRAIYA Internal Operations · Asia/Manila (UTC+8)                   |
+----------------------------------------------------------------------+
```
- **No marketing fluff:** Zero fictional statistics, testimonials, or scaffold preview links.
- **Authenticated Redirect (Phase 8A.3):** If a valid `hiraiya_session` resolves to an `ACTIVE` profile, `/` redirects (`302`) directly to `defaultHomeRouteForRole(role)` (`/intern`, `/supervisor`, or `/admin`).

---

## 3. Login Page Blueprint (`/login`)

```text
+----------------------------------------------------------------------+
|                        [HIRAIYA Wordmark]                            |
|               INTERNSHIP ATTENDANCE MANAGEMENT SYSTEM                |
|                                                                      |
|     +----------------------------------------------------------+     |
|     |  [Testing Environment Notice — Integration Testing]      |     |
|     |                                                          |     |
|     |  Sign in to HIRAIYA DTR                                  |     |
|     |  Authenticate with your registered HIRAIYA Discord       |     |
|     |  account (identify scope only).                          |     |
|     |                                                          |     |
|     |  [ Optional Safe Error AlertBanner if ?reason=... ]      |     |
|     |                                                          |     |
|     |  [ Sign in with Discord ]  (Full-width focal CTA)        |     |
|     |  (Loading state: "Redirecting to Discord..." disabled)   |     |
|     |                                                          |     |
|     |  No separate password is required. Discord server roles  |     |
|     |  do not grant HIRAIYA admin or editing privileges.       |     |
|     +----------------------------------------------------------+     |
|                     <- Back to System Overview                       |
+----------------------------------------------------------------------+
```
- **Initiation Route:** `GET /api/auth/discord` (with optional validated `?redirectTo=/...` preserved from protected route redirects).
- **Safe Error Mapping (No Raw Provider Errors / Tokens):**
  - `?reason=session_expired` → *"Your session has expired. Please sign in with Discord again."*
  - `?reason=oauth_cancelled` → *"Discord sign-in was cancelled. You can try again whenever ready."*
  - `?reason=oauth_failed` → *"We could not complete Discord sign-in right now. Please try again."*
  - Unmapped or `INACTIVE` Discord account → callback redirects directly to `/unauthorized` (existing implemented behavior).
- **Backend Note for Phase 8A.3:** Currently `GET /api/auth/discord/callback` returns JSON on missing/expired OAuth state or Discord exchange errors; Phase 8A.3 will inspect whether user-facing browser callback errors should remain on `/unauthorized` or safely redirect to `/login?reason=oauth_failed` without altering OAuth security validation.

---

## 4. Application Shell Blueprint (Desktop, Tablet & Mobile)

### Desktop (`>= 1024px`)
```text
+--------------------+-------------------------------------------------+
| [HIRAIYA Reverse]  |  Page Context / Breadcrumb      [Name] [ROLE]   |
|  Team Takumi DTR   |                                    [Sign out]   |
|--------------------|-------------------------------------------------|
|  ROLE NAV GROUP    |                                                 |
|  > Dashboard       |  PageHeader (h1 + subtitle + primary action)    |
|    My Monthly DTR  |  ---------------------------------------------  |
|    Corrections     |                                                 |
|                    |  [ Main Content Region — max-w-7xl ]            |
|--------------------|                                                 |
|  Asia/Manila UTC+8 |                                                 |
|  Testing Env       |                                                 |
+--------------------+-------------------------------------------------+
```

### Tablet (`768px–1023px`) & Mobile (`360px–767px`)
```text
+--------------------------------------+
| [≡] [HIRAIYA Reverse]      [Emblem]  |  <- 56px Deep Slate Top Bar
+--------------------------------------+
|  PageHeader (h1)                     |
|  [Single-column / 2-col responsive]  |
|  [Tables scroll inside wrapper only] |
+--------------------------------------+
```
- **Mobile Drawer:** Triggered by `[≡]` (`aria-expanded`, `aria-controls`), slides over from left (`280px`), displays role-filtered nav items, user's application name & role badge, and **Sign out** button. Dismisses on route change, `Escape`, close button, or backdrop click; traps focus while open and restores focus to menu trigger on close.

---

## 5. Role-Specific Navigation Matrix (Existing Routes Only)

| Role | Visible Sidebar Destinations | Contextual Destinations (Not in Sidebar) |
|---|---|---|
| **`INTERN`** | • **Dashboard** (`/intern`)<br>• **My DTR** (`/intern/dtr`)<br>• **Corrections** (`/intern/corrections`) | • **Print DTR** (`/dtr/[ownInternId]/print`) |
| **`SUPERVISOR`** | • **Assigned Interns** (`/supervisor`)<br>• **Correction Queue** (`/supervisor/corrections`)<br>• **Audit History** (`/supervisor/audit`) | • **Intern Detail** (`/supervisor/interns/[internId]`)<br>• **Print Intern DTR** (`/dtr/[internId]/print`) |
| **`ADMIN`** | • **System Overview** (`/admin`)<br>• **Users & Roles** (`/admin/users`)<br>• **Holidays** (`/admin/holidays`) | • **Print Intern DTR** (`/dtr/[internId]/print`) |

- **Strict Rule:** Navigation hiding is for UX clarity only; server-side `requirePageAccess()` and API RBAC remain the authoritative enforcement boundary. `ADMIN` sees zero attendance-editing shortcuts. Personal Discord User IDs are never displayed in the shell.

---

## 6. Logout Interaction Specification (Phase 8A.3)
- **Endpoint:** `POST /api/auth/logout` (never `GET`).
- **CSRF Requirement:** Same-origin `fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" })` — satisfies `assertValidCsrfRequest` (`Origin` matches `APP_BASE_URL`).
- **Response:** `200 OK` `{ ok: true, data: { loggedOut: true } }` + `Set-Cookie: hiraiya_session=; Max-Age=0`.
- **UI Flow:** Disable button immediately on click (prevent double-click) → show `"Signing out..."` → on success, navigate via `router.replace("/login")` + `router.refresh()` → on network/CSRF error, re-enable button and display inline/toast error banner. Does **not** sign the user out of Discord itself.

---

## 7. Low-Fidelity Future Dashboard Layout References *(Planning Only — Phases 8B–8D)*

### Intern Dashboard (`/intern` — Phase 8B)
```text
[PageHeader: Welcome, <Full Name> · Team Takumi · Supervisor: <Name>]  [View DTR]
[AlertBanner: Provisional MVP Policy / Active Session Status]
[KPI: Required 486.00 h] [KPI: Credited] [KPI: Remaining] [KPI: Completion %]
[ProgressBar + Projected Completion Date Card]
[Recent Attendance Summaries Table (Date | Sessions | Rendered | Break | Credited)]
[Recent Correction Requests Summary + "Request Correction" Link -> /intern/corrections]
```
*Supported 100% by `GET /api/attendance/summary` and `GET /api/corrections`.*

### Supervisor Dashboard (`/supervisor` — Phase 8C)
```text
[PageHeader: Supervisor Overview]                      [Review Queue] [Audit Log]
[KPI: Assigned Interns] [KPI: Pending Corrections] [KPI: Flagged Sessions]
[Assigned Interns Directory Table: Name | Progress Bar | Credited/486h | Status | Actions -> Detail / DTR]
[Recent Pending Correction Requests Preview]
```
*Uses `GAP-01`/`GAP-02` Server Component access via `requirePageAccess(["SUPERVISOR"])` + `runtime.users.listBySupervisorId()` & `runtime.attendance.getProgress()` (same RBAC boundary as API) + `GET /api/corrections`.*

### Administrator Dashboard (`/admin` — Phase 8D)
```text
[PageHeader: Administration Overview]                  [Users & Roles] [Holidays]
[Notice: Admin visibility only — attendance editing requires Supervisor authority]
[KPI: Total Interns] [KPI: Supervisors] [KPI: Active Holidays] [KPI: Policy Mode]
[Cohort Internship Progress Directory (Read-Only + DTR Print Link)]
[System Configuration Summary (Timezone, Policy Status — static via /api/health, GAP-04)]
```

---

## 8. Proposed Phase 8A.2 & Phase 8A.3 Implementation Plans

### Phase 8A.2 — Application Shell, Landing Page & Reusable UI Implementation *(Completed 2026-12-19)*
- **Status:** Implemented with zero new packages, `79/79` passing tests, `30/30` Next.js routes, `18/18` zero-overflow viewport checks (`360px`–`1440px`), and `5` rendered Chromium screenshots saved under `verification/phase_8a2/` (`landing-desktop-1440.png`, `landing-mobile-390.png`, `login-desktop-1440.png`, `login-mobile-390.png`, `unauthorized-desktop-1440.png`). Protected-page shell screenshots deferred to Phase 8A.3 (no auth bypass performed).
- **Dependencies:** Approval of Phase 8A.1. **Zero new npm packages required.**
- **Expected Files:**
  - Update: `apps/web/src/styles/globals.css`, `apps/web/tailwind.config.ts`, `apps/web/src/app/layout.tsx`, `apps/web/src/app/page.tsx`, `apps/web/src/app/(auth)/login/page.tsx`, `apps/web/src/app/unauthorized/page.tsx`, `apps/web/src/components/layout/app-shell.tsx`, `apps/web/src/components/ui/{button,badge,card,table}.tsx`.
  - Create: `apps/web/src/components/ui/{input,textarea,select,checkbox,form-field,dialog,alert-banner,empty-state,skeleton,spinner,page-header,metric-card,progress-bar,status-badge}.tsx` and `apps/web/src/components/layout/mobile-drawer.tsx`.
- **Acceptance Criteria:** All tokens & components adhere to `FRONTEND_DESIGN_SYSTEM.md`; official SVGs byte-for-byte unchanged; all `30` Next.js routes preserved; responsive across `360px`–`1440px` with zero horizontal overflow; `typecheck`, `lint`, `75/75+` tests, and `build` pass under Node 24 LTS.

### Phase 8A.3 — Functional Authentication, Role-Aware Navigation & Acceptance *(Completed 2026-12-19)*
- **Status:** Wired live Discord OAuth2 login, allowlisted browser callback error redirects (`auth-errors.ts`), request-scoped `getOptionalAuthenticatedUser()`, role-filtered `AppShell` via `(portal)/layout.tsx`, and CSRF-protected `POST /api/auth/logout` (`X-Requested-With: hiraiya-web`). Verified `84/84` tests, `30/30` routes, and live `INT-DISC-001` OAuth2 login, desktop/mobile `/intern` shell (`1440px`/`390px`), `/unauthorized` (`Return to My Portal`), `/api/dtr/INT-DISC-001` (`200`), and logout (`/login`). Open mobile drawer screenshot & live keyboard pass + deferred colleague Supervisor OAuth2 (`SUP-AUTH-02`–`08`, `11`, `12`, `14`) retained for Phase 8B/8F.
- **Dependencies:** Approval of Phase 8A.2.
- **Expected Files:**
  - Update: `apps/web/src/lib/auth/page-guard.ts` (add `getOptionalAuthenticatedUser()`), `apps/web/src/app/page.tsx` (authenticated redirect), `apps/web/src/app/(auth)/login/page.tsx` (live `/api/auth/discord` button + loading/error states), `apps/web/src/app/(portal)/layout.tsx` (server-resolved user context), `apps/web/src/components/layout/app-shell.tsx` (role-filtered nav + CSRF `POST /api/auth/logout`), `apps/web/src/app/unauthorized/page.tsx` (role-aware return).
  - Create: Automated tests for role-filtered navigation, logout CSRF request, and login error mapping.
- **Acceptance Criteria:** Live Discord OAuth2 sign-in & logout verified with `INT-DISC-001`; Intern sees only Intern routes; authenticated `/` redirects to `/intern`; unauthorized role routes redirect to `/unauthorized`; keyboard focus & mobile drawer verified; deferred live colleague supervisor OAuth2 (`SUP-AUTH-02`–`08`, `11`, `12`, `14`) retained for Phase 8F.
