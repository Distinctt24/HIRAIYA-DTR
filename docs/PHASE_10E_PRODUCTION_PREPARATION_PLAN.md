# HIRAIYA DTR — Phase 10E Production Preparation Plan (Team Takumi)

**Date:** December 23, 2026  
**Status:** **PREPARATION PLAN ONLY — NO PRODUCTION RESOURCES PROVISIONED; PRODUCTION CUTOVER NOT YET APPROVED**  
**Minimum Supported Cohort:** **20+ active interns** (dynamic onboarding & deactivation — no hardcoded cohort size; historical attendance & DTR records preserved when an intern becomes `INACTIVE`), plus explicitly authorized **Supervisors** and **Administrators** accounted for separately.

---

## A. Private Production Google Sheets Architecture (`HIRAIYA DTR — PRODUCTION`)
- Create a dedicated private Google Spreadsheet titled **`HIRAIYA DTR — PRODUCTION`** (completely separate from `HIRAIYA DTR — TEST` and `HIRAIYA DTR — WRITER TEST`).
- Initialize the exact **8 operational tabs** (`Interns`, `Attendance Sessions`, `Daily Summary`, `Internship Progress`, `Holidays`, `Correction Requests`, `Adjustment Logs`, `Admin Audit Logs`) with validated headers and **zero synthetic test rows**.
- Do **not** set `APPROVED_TEST_SPREADSHEET_ID` to the production spreadsheet ID; keep `ALLOW_TEST_SHEET_INIT=false` permanently after one-time controlled initialization.

## B. Dedicated Production Viewer & Editor Credentials (Strict Separation)
- **Vercel Production Service Account (`hiraiya-dtr-prod-viewer`):** Granted **Viewer-only** access to `HIRAIYA DTR — PRODUCTION`. Vercel **never** holds write-capable Sheets credentials (`WRITER_COORDINATION_MODE=upstash_pc_writer`, direct writes hard-disabled in runtime).
- **Windows PC Authoritative Writer Service Account (`hiraiya-dtr-prod-writer`):** Granted **Editor** access strictly to `HIRAIYA DTR — PRODUCTION`, stored exclusively on the Windows PC host in a git-ignored env file with NTFS ACLs restricted to the operator's Windows user account.

## C. Production Upstash Redis Namespace & Signing Configuration
- Dedicated Redis namespace: **`REDIS_KEY_NAMESPACE=production`** paired with **`HIRAIYA_ENVIRONMENT=production`**.
- Generate fresh, independent 64-char hex production secrets (`openssl rand -hex 32`):
  - `SESSION_SECRET` (Vercel only)
  - `BOT_API_SHARED_SECRET` (Vercel + `JOEY`)
  - `WRITE_COMMAND_SIGNING_SECRET` (Vercel + PC Writer — strictly distinct from `SESSION_SECRET` & `BOT_API_SHARED_SECRET`)
- Keep `SHEETS_CACHE_TTL_MS=0`, `SINGLE_INSTANCE_WRITER_MODE=false`, and `TRUSTED_PROXY_COUNT=1`.

## D. Dynamic Cohort Capacity Estimates (20+ Active Interns + 3 Supervisors + 2 Admins)

| Resource | Free-Tier / Quota Limit | Projected Monthly / Peak Usage (20+ Active Interns + 3 Supervisors + 2 Admins) | Headroom & Safeguards |
|---|---|---|---|
| **Upstash Redis** | `500,000` commands/month, `250 MB` data | Lease+heartbeat (`90s`, 3-cmd Lua): `86,400` + Work-hours `XREADGROUP` (`10s`, 286h): `102,960` + Off-hours `XREADGROUP` (`60s`, 434h): `26,040` + `XAUTOCLAIM` (`300s`): `8,640` + Writes (20 interns × 4 ops/day × 22d = `1,760` + ~150 supervisor/admin writes = `~1,910` writes × ~16 cmds incl. atomic Lua enqueue, status polls, `XACK`+`XDEL`): `~30,560` + OAuth2/Bot nonces/Rate limits (`~3,200` events × 3): `~9,600` = **`~264,200` commands/month** | **~52.8% of 500K Free Tier** (`>235,000` cmds/mo headroom). Scales cleanly up to ~35 active interns before approaching 75% backoff; protected by `UpstashCommandBudgetTracker`. |
| **Google Sheets API v4** | `60` read req/min/user, `60` write req/min/user | Peak morning 08:00 burst (20 interns clicking Time In within 60s): serialized through single PC writer (~2–3 reads + 1–2 writes per intern spread across 10s poll batches) + Vercel in-flight request coalescing on read routes. | Well within 60 req/min/user; `JOEY` 3s per-user/per-action debounce eliminates accidental double-click bursts. |
| **Vercel Serverless** | Hobby: `100 GB` bandwidth, `1M` edge req/mo *(Commercial ToS pending `M-12`)* | Read-only dashboards, OAuth2, Monthly/Consolidated DTR rendering, and signed command enqueues for ~25 total users (~15K–30K req/mo). | `<3%` of technical limits; **organizational ToS eligibility requires formal `M-12` resolution**. |

## E. Dynamic Intern Onboarding & Deactivation (No Hardcoded Cohort Size)
- Support dynamic cohort changes (e.g. 14 original + 3 new − 2 departing, scaling to 20+ active interns) via Administrator `/admin/users` (`POST` create-only / `PATCH` update-only) and `/pending-registration` (`M-10`).
- When an intern leaves, set `status = INACTIVE` (never delete rows) — immediately revoking `JOEY` and portal login while **preserving all historical attendance sessions, daily summaries, audit logs, and Monthly/Consolidated DTR records**.
- Display actual HIRAIYA Discord server nickname in portal UI (`M-11`) while strictly preserving the verified registered full name on official Monthly and Consolidated DTRs.

## F. Explicit Supervisor & Administrator Provisioning
- Preserve the **single-role account model** (`INTERN`, `SUPERVISOR`, `ADMIN`).
- **`HIRAIYA CORE` Discord membership NEVER grants automatic `SUPERVISOR` or `ADMIN` application access** — every Supervisor and Administrator must be explicitly provisioned in `Interns` with `status = ACTIVE`, verified Discord ID, and explicit `supervisor_id` intern assignments.

## G. Windows Task Scheduler Configuration (`JOEY` & Authoritative PC Writer)
- Configure two separate Windows Task Scheduler tasks under Node.js `v24.24.0` LTS (`C:\Users\lagar\internship\HIRAIYA-DTR`), each with:
  - Trigger: At startup (`30s` delay)
  - Restart on failure: every `1 minute`, up to `999` times
  - **Single-worker enforcement:** `If the task is already running → Do not start a new instance`
  - Explicit env isolation:
    - **Task 1 (`HIRAIYA-PC-Writer`):** `npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.writer.prod apps/web/src/scripts/run-pc-writer.ts`
    - **Task 2 (`HIRAIYA-JOEY-Bot`):** `npm run dev:bot` (using `apps/bot/.env.prod` or dedicated production bot env)
- **Operational Dependency:** All attendance, supervisor, and admin **writes** depend on Windows PC availability; Vercel reads, Discord OAuth2, and DTR downloads remain 24/7 independent.

## H. Safe Startup, Shutdown & Recovery Procedures
- **Graceful Shutdown:** `SIGINT`/`SIGTERM` releases Redis lease + OS lock file cleanly.
- **Stale Lock Recovery:** Never auto-deleted; confirm zero active `node.exe` writer processes, inspect `.hiraiya-writer-state/production.recovery-journal.json` for `AMBIGUOUS` scopes, then run with `--recover-stale-lock`.
- **Ambiguous Writes:** Quarantined scopes require readback reconciliation against `HIRAIYA DTR — PRODUCTION` before clearing; never auto-retried with a new idempotency key.

## I. Nightly Google Drive Backups & Restore Drill
- Deploy Google Apps Script (`GAS`) nightly export of all 8 tabs of `HIRAIYA DTR — PRODUCTION` to a restricted HIRAIYA Google Drive backup folder (retention policy per `M-08`).
- Execute one controlled staging restore drill prior to cutover verifying all 8 tabs + DTR totals match.

## J. Production Discord Channel & Attendance Panel Configuration
- Provision dedicated production channel `#intern-attendance` (separate from `#intern-attendance-test`) with least-privilege `JOEY` channel permissions (`ViewChannel`, `SendMessages`, `EmbedLinks`, `ReadMessageHistory`, `MentionEveryone: Deny`).
- Deploy exactly one production panel message (`deploy-panel.ts --dry-run` first → single `--apply`) with `APP_BASE_URL` pointing to the official production domain and production wording (removing `TESTING ENVIRONMENT` disclaimer only after `M-07` approval).

## K. Management Policy Decision Register (`M-01`–`M-12`) & Hosting Eligibility
- All 12 management policy decisions (`M-01`–`M-12` in [docs/MANAGEMENT_POLICY_DECISIONS.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/MANAGEMENT_POLICY_DECISIONS.md)) remain **pending formal HIRAIYA management approval**:
  - `M-01`–`M-05`: Break deduction, retroactive holidays, 16h stale flag, internship calendar/request-letter rules, pre-`start_date` adjustments.
  - `M-06`–`M-08`: Supervisor/Admin boundaries, official DTR certification (`HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED`), backup/retention policy.
  - `M-09`: Remaining `2` transitive nested `postcss@8.4.31` advisories inside `next@15.5.31` (Next.js 16 migration deferred).
  - `M-10`–`M-12`: Intern onboarding, guild nickname display, post-enrollment revocation, and **Vercel Hobby non-commercial ToS vs. commercial/Pro hosting eligibility & cost authorization** (preserving ₱0 target subject to management eligibility sign-off).

## L. Controlled Pilot & Final Cutover Checklist (Do NOT Execute Yet)
1. Obtain written sign-off on `M-01`–`M-12` and hosting eligibility.
2. Complete deferred live interactive UAT for Supervisor (`SUP-TEST-001`), Administrator, and unregistered Intern.
3. Provision `HIRAIYA DTR — PRODUCTION` (8 tabs), dedicated Viewer/Editor SAs, production Redis namespace, and GAS nightly backup + restore drill.
4. Configure Windows Task Scheduler tasks for PC writer + `JOEY` and verify daytime end-to-end pilot with 2–3 authorized pilot users.
5. Enable `HIRAIYA_ENVIRONMENT=production` + `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED` ONLY upon formal cutover sign-off.
