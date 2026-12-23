# HIRAIYA DTR — Phase 10E Production Provisioning Readiness Plan (Team Takumi)

**Date:** December 23, 2026  
**Status:** **PREPARATION & READINESS ONLY — NO PRODUCTION RESOURCES PROVISIONED; PRODUCTION CUTOVER NOT YET APPROVED**  
**Verified Engineering Baseline:** GitHub `main` (Phase 10E Pre-Cutover Hardening) · `180/180` automated tests (`43` files) · `32/32` Next.js routes · `10/10` mutation handlers · `9/9` PC writer command operations wired · Node.js `v24.24.0` LTS  
**Minimum Supported Cohort:** **20+ active interns** (dynamic enrollment and deactivation — zero hardcoded cohort ceiling; `INACTIVE` interns preserve all historical attendance and DTR records), plus explicitly provisioned **Supervisors** and **Administrators** accounted for separately.

---

## 1. Upstash Free-Tier Architecture Reconciliation (₱0 Compliant)

Upstash currently advertises **one free Redis database** (`500,000` commands/month, `250 MB` storage, TLS REST API), and the account already hosts `hiraiya-dtr-staging`.

| Option | Cost | Isolation & Security Posture | Assessment |
|---|---|---|---|
| **Option A — Reuse Existing Free Upstash DB (`staging` + `production` Namespaces)** | **₱0** | **Logical + cryptographic isolation only** (`REDIS_KEY_NAMESPACE=production` vs. `staging` enforced by `parseGoogleSheetsConfig`, plus distinct `WRITE_COMMAND_SIGNING_SECRET` verified on every command & result). **Does NOT provide credential-level isolation:** both environments share the same Upstash REST token and the same `500,000` cmds/mo quota pool. A compromised staging token could delete/flush Redis keys or exhaust the shared quota (though it cannot forge valid signed commands or mutate `HIRAIYA DTR — PRODUCTION` Google Sheets because Google SA credentials and signing secrets remain strictly separate). | **Viable ₱0 Option with Mandatory Safeguards:** (1) Keep staging read-only (`DISTRIBUTED_WRITES_ENABLED=false`) with zero staging PC writer running; (2) Rotate the Upstash REST token prior to production cutover; (3) Keep Vercel Deployment Protection (`All Deployments`) enabled on staging; (4) Never run staging and production PC writers concurrently against the shared DB. |
| **Option B — Separate Production Upstash DB Under a Legitimate HIRAIYA Organizational Account** | **₱0** *(if HIRAIYA registers its own official account)* | **Full credential-level isolation:** independent REST URL/token, independent `500,000` cmds/mo quota, zero staging-to-production blast radius. *(Do NOT create duplicate personal accounts to circumvent Upstash's free-tier limit.)* | **Preferred Security Posture** if HIRAIYA legitimately creates an official organizational Upstash account. |
| **Option C — Alternative Backends / Single-Instance Host** | **₱0** *(or VPS cost)* | **C1 (Redis Cloud Free 30 MB):** Native TCP only (no Upstash HTTP REST API) — incompatible with serverless Vercel without code changes. **C2 (Always-On Free/Internal Single-Instance Node.js Host + `WRITER_COORDINATION_MODE=single_instance`):** Eliminates Redis, Vercel Hobby ToS, and PC-uptime write dependency completely, but requires an approved always-on host/VPS and OS maintenance. | **C1 Not Recommended.** **C2 Strong Fallback** if `M-12` rejects Vercel Hobby. |

---

## 2. Source-Verified Polling, Capacity & Worst-Case Burst Analysis

### 2.1 Actual Implemented Configuration (Source-Verified)
Verified directly from `apps/web/src/lib/writer/upstash-command-queue.ts`, `command-signing.ts`, `mutation-dispatcher.ts`, and `apps/web/src/scripts/run-pc-writer.ts` (no polling behavior changed):

- **Work-hours polling:** **`10,000 ms` (`10s`)** during **Mon–Fri `07:00–20:00` `Asia/Manila`** (`13 h/day` × `22 workdays` = `286 h/mo`; `23 workdays` = `299 h/mo`).
- **Active burst polling:** **`2,000 ms` (`2s`)** for `60s` following any processed command.
- **Off-hours & weekend polling:** **`60,000 ms` (`60s`)** (`434 h/mo` in a 30-day month; `458 h/mo` in a 31-day / 22-workday month).
- **Budget backoff:** **`120,000 ms` (`120s`)** at `>= 75%` of the `450,000` soft ceiling (`337,500` cmds); hard fail-closed stop at `95%` (`427,500` cmds).
- **Writer lease & heartbeat:** TTL = **`180s`**, renewal every **`90s`** via `RENEW_WRITER_LEASE_LUA` (**3 Upstash command units**: `EVAL + GET + SET`), stale heartbeat rejection **`> 120s`**.
- **Pending stream reclaim (`XAUTOCLAIM`):** Every **`300s` (`5 min`)**, `minIdleMs = 30s`, `count = 10` (**1 cmd**).
- **Command TTLs:** `TIME_IN` / `TIME_OUT` = **`30,000 ms` (`30s`)**; Corrections / Supervisor / Admin = **`180,000 ms` (`180s`)**.
- **Vercel synchronous wait (`UpstashMutationDispatcher`):** `pollIntervalMs = 500 ms`, `maxWaitMs = 8,000 ms` (up to `16` `GET` polls before returning `HTTP 202` + `/api/operations/[commandId]`).
- **PC Writer batch size (`run-pc-writer.ts`):** `batchSize = 5` entries per cycle.
- **Per-write Redis command accounting (incl. Lua overhead):** `GET` lease (`1`) + `ENQUEUE_WITH_BACKPRESSURE_LUA` (`EVAL + XLEN + SET + XADD` = `4`) + `saveResult SET` (`1`) + `XACK` (`1`) + `XDEL` (`1`) + `6–16` status `GET` polls (+ `~3` if `202` client poll) = **`~22` cmds avg / `~25` cmds stress** per write.

### 2.2 Recalculated Monthly Upstash Redis Budget (`20`, `25`, `30` Active Interns + `3` Supervisors + `2` Admins)

**Fixed Monthly Baseline (24/7 PC Writer):**
- Lease + heartbeat (`90s`, 3 cmds): `86,400` (30d) / `89,280` (31d)
- Work-hours `XREADGROUP` (`10s`, Mon–Fri `07:00–20:00`): `102,960` (22d) / `107,640` (23d)
- Off-hours `XREADGROUP` (`60s`): `26,040` (30d) / `27,480` (31d)
- `XAUTOCLAIM` (`300s`): `8,640` (30d) / `8,928` (31d)
- **Fixed Subtotal:** **`224,040` cmds/mo** (30d/22d) · **`233,328` cmds/mo** (31d/23d conservative bound)

| Active Cohort (+ 3 Supervisors + 2 Admins) | Realistic Load (`2.5` writes/intern/day + `200` sup/admin writes, `22` cmds/write, OAuth/bot nonces/rate limits, burst polls) | High-Activity / 31-Day Stress Load (`4` writes/intern/day + `250` sup/admin writes, `25` cmds/write, retries, burst polls) | Utilization of `500,000` Free Tier |
|---|---|---|---|
| **20 Active Interns** | `224,040` fixed + `28,600` writes + `9,420` auth/rate + `6,000` burst = **`268,060` cmds/mo** | `233,328` fixed + `50,250` writes + `12,000` auth/rate + `8,000` burst = **`303,578` cmds/mo** | **53.6% – 60.7%** (`~196K–232K` headroom) |
| **25 Active Interns** | `224,040` fixed + `34,650` writes + `11,400` auth/rate + `6,500` burst = **`276,590` cmds/mo** | `233,328` fixed + `61,250` writes + `15,000` auth/rate + `9,000` burst = **`318,578` cmds/mo** | **55.3% – 63.7%** (`~181K–223K` headroom) |
| **30 Active Interns** | `224,040` fixed + `40,700` writes + `13,380` auth/rate + `7,000` burst = **`285,120` cmds/mo** | `233,328` fixed + `72,250` writes + `18,000` auth/rate + `10,000` burst = **`333,578` cmds/mo** | **57.0% – 66.7%** (remains below `75%` / `337,500` soft backoff) |

### 2.3 Worst-Case Attendance Burst vs. Google Sheets API Quotas & `30s` Command Expiry
> **Important Distinction:** The offline `22/22` concurrent intern test (`apps/web/tests/writer/phase-10d5-pc-writer.test.ts`) uses an in-memory mock `executeMutation` and `batchSize: 25`. It verifies **logical queue safety, idempotency, and zero data corruption**, **NOT** actual cloud Google Sheets throughput.

- **Google Sheets API v4 Quotas:** `60` read req/min/user, `60` write req/min/user; `300` read req/min/project, `300` write req/min/project.
- **Actual Live Sheets Calls per Serial Operation (`ttlMs = 0`):**
  - `TIME_IN`: `~4` reads + `1` write (`~1.5s–2.5s` serial latency per intern).
  - `TIME_OUT`: `~5–6` reads + `3` writes (`~2.5s–4.0s` serial latency per intern).
- **Naturally Staggered Attendance (`07:50–08:05` PHT, `2–5` interns/minute):** `~8–20` reads/min and `~2–5` writes/min — **well within Google Sheets quotas and `30s` command TTL**.
- **True Simultaneous Burst (`20–30` interns clicking `Time In` within the exact same 10–30 seconds):**
  - **Queue Wait vs. `30s` TTL Bottleneck:** With `batchSize = 5`, `~5s` average initial idle poll, `~2.0s` serial Google Sheets execution per intern, and `2s` inter-batch delay, `20` simultaneous interns require `~51s` (`25–30` interns require `~63s–75s`). **Commands beyond roughly intern #10–12 would exceed the `30s` `TIME_IN`/`TIME_OUT` TTL and fail with `HTTP 408 EXPIRED`.**
  - **Google Sheets Read Quota Bottleneck:** `20–30` simultaneous `TIME_IN` ops × `4` reads = **`80–120` reads/min** on the single Editor SA, exceeding the **`60` read req/min/user** Google Sheets limit (triggering `429` retry backoff and further compounding expiry).
- **Pre-Cutover Hardening Implemented & Offline-Verified (`phase-10e-hardening-and-burst.test.ts`):**
  1. **Administrator PC Writer Wiring (`pc-writer-executor.ts` + `admin-mutations.ts`):** All 9 signed operations (`TIME_IN`, `TIME_OUT`, `SUBMIT_CORRECTION`, `REVIEW_CORRECTION`, `SUPERVISOR_ADD_SESSION`, `SUPERVISOR_EDIT_SESSION`, **`ADMIN_CREATE_USER`**, **`ADMIN_UPDATE_USER`**, **`ADMIN_UPDATE_HOLIDAYS`**) are now wired into `run-pc-writer.ts` using the shared authoritative domain services, optimistic concurrency, persistent idempotency, duplicate Discord ID guard, deactivation DTR preservation, and `Admin Audit Logs`.
  2. **Quota-Aware Burst Architecture:** `run-pc-writer.ts` uses single-writer write-invalidated tab caching (`15s` TTL, including `Interns` which invalidates immediately on any write), distinct read/write `SheetsQuotaPacer` (`54` reads/min & `54` writes/min), `executeWithRetry` `Retry-After` HTTP `429` backoff, `batchSize = 20`, immediate backlog draining (no inter-batch sleep while full batch returned), and bounded `90s` execution deadline for already-authenticated `TIME_IN`/`TIME_OUT` commands while preserving the intern's original `issuedAt`/`requestedAt` timestamp.
  3. **Pending Attendance UX (`JOEY` + `GET /api/operations/[commandId]`):** `JOEY` distinguishes `HTTP 202` (`BotPendingOperationError`), performs bounded owner-scoped read-only status checks via HMAC-authenticated `GET /api/operations/[commandId]?discordUserId=...`, and never shows `"Time In Recorded"` / `"Time Out Recorded"` until Google Sheets persistence is confirmed.
  4. **Offline Simulation Results *(not live cloud throughput)*:** `20` interns (`20/20`, `23.7s`, `24` reads / `20` writes, `0` quota breaches), `25` interns (`25/25`, `47.5s`, `32` reads / `25` writes, `0` quota breaches), `30` interns (`30/30`, `50.2s`, `37` reads / `30` writes, `0` quota breaches), plus mixed `TIME_IN`/`TIME_OUT`, saturation, shutdown/restart, and duplicate rejection.
  5. **Production Redis Preference:** Prefer **Option B** (a legitimately approved HIRAIYA-owned separate Upstash account and production database, subject to free-tier eligibility and management authorization) over sharing a single staging/production token.

---

## 6. Consolidated Isolated Live Verification Plan (`HIRAIYA DTR — WRITER TEST` Only)

> **STOP GATE:** Do NOT enable live writes or start `JOEY`/PC Writer until explicitly authorized. Target **exclusively** disposable **`HIRAIYA DTR — WRITER TEST`** (`REDIS_KEY_NAMESPACE=staging-writer`); keep `HIRAIYA DTR — TEST` untouched and `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=PENDING`.

1. **Simultaneous Attendance Processing:** Run controlled synthetic multi-intern `TIME_IN`/`TIME_OUT` burst against `WRITER TEST`; verify 100% completion, preserved `issuedAt` timestamps, and zero Google Sheets `429` quota errors.
2. **Administrator User & Holiday Mutations + `Admin Audit Logs`:** Execute `POST /api/admin/users`, `PATCH /api/admin/users` (including deactivation & historical DTR check), and `PUT /api/admin/holidays` routed through Vercel → Upstash → PC Writer → `WRITER TEST`; verify `PREPARED` + `APPLIED` rows in `Admin Audit Logs` and `0` direct Vercel Sheets writes.
3. **Supervisor Web-to-PC-Writer Mutations:** Execute supervisor correction review and direct attendance adjustment through the web UI routed via PC Writer; verify `Adjustment Logs` and `Daily Summary` recalculation.
4. **Owner-Scoped Operation Status & Pending Recovery:** Verify `GET /api/operations/[commandId]` returns `200` for owner (web session & `JOEY` HMAC) and `404` for foreign user; verify `HTTP 202` pending UI/embed state resolves cleanly without duplicate writes.
5. **`JOEY` Double-Click Debounce Verification:** Rapidly double-click `Time In` / `My Progress` in `#intern-attendance-test`; verify ephemeral `"Request Already In Progress"` / `"Duplicate Click Ignored"` notice and zero duplicate sessions.
6. **Post-Shutdown Writer-Offline Rejection & Stale-Lock Recovery:** Stop PC Writer cleanly → confirm immediate `HTTP 503` rejection; simulate a stale lock file with zero running writer processes → confirm fail-closed startup rejection without flag → verify controlled recovery via `--recover-stale-lock`.
7. **Post-Test Restoration:** Restore Vercel staging to read-only `HIRAIYA DTR — TEST` (`DISTRIBUTED_WRITES_ENABLED=false`, `WRITER_COORDINATION_MODE=upstash_redis`, `REDIS_KEY_NAMESPACE=staging`), stop `JOEY` and PC Writer, and verify `HIRAIYA DTR — TEST` SHA-256 fingerprint unchanged.

---

## 3. Production Hosting Eligibility (`M-12` Preserved — ₱0 Target)

Vercel Hobby (`₱0`) is live-verified technically (`<3%` of bandwidth/request limits), **but Vercel Hobby Terms of Service restrict use to non-commercial / personal projects**. Official HIRAIYA organizational attendance eligibility remains **unresolved under `M-12`**.

| Hosting Option | Subscription Cost | Compliance & Architectural Trade-Off |
|---|---|---|
| **1. Vercel Hobby** | **₱0** | **Blocked on `M-12` legal/management review** confirming whether HIRAIYA internship DTR qualifies under Vercel Hobby terms. Zero code changes required if formally approved. |
| **2. Always-On Free / Existing Single-Instance Host** *(e.g., HIRAIYA-owned internal server or Oracle Cloud Always Free ARM + Caddy/Cloudflare Tunnel HTTPS)* | **₱0** *(additional software)* | Runs `WRITER_COORDINATION_MODE=single_instance` (`SINGLE_INSTANCE_WRITER_MODE=true`). **Eliminates Vercel Hobby ToS, Upstash Redis dependency, and Windows PC write-uptime dependency simultaneously.** Requires an organizationally approved host and OS maintenance. |
| **3. Cloudflare Workers / Pages (`@opennextjs/cloudflare`)** | **₱0** *(Free Tier permits commercial use)* | Requires adapter integration & staging verification for Next.js 15 + `googleapis` Node.js crypto compatibility. |
| **4. Vercel Pro (Paid Fallback)** | **~$20 USD/mo (~₱1,150/mo)** | Exceeds ₱0 target; **do not activate** without explicit management budget authorization. |

---

## 4. Final 12-Step Manual Production Provisioning Checklist

> **STOP GATE:** Do NOT execute any step below until `M-01`–`M-12` are signed off, `run-pc-writer.ts` admin handlers are wired and verified, and production provisioning is explicitly authorized.

### Step-by-Step Provisioning Sequence
1. **Private Production Google Spreadsheet:** Create `HIRAIYA DTR — PRODUCTION` (strictly private, separate from `TEST` and `WRITER TEST`) with the exact 8 operational tabs (`Interns`, `Attendance Sessions`, `Daily Summary`, `Internship Progress`, `Holidays`, `Correction Requests`, `Adjustment Logs`, `Admin Audit Logs`), verified headers, official 2027 holiday calendar (`M-06`), and zero synthetic rows.
2. **Dedicated Viewer-Only Web Service Account:** Create `hiraiya-dtr-prod-viewer@<project>.iam.gserviceaccount.com` in GCP; grant **Viewer-only** access to `HIRAIYA DTR — PRODUCTION`; generate JSON key for the web host only.
3. **Dedicated Editor-Only PC Writer Service Account:** Create `hiraiya-dtr-prod-writer@<project>.iam.gserviceaccount.com` in GCP; grant **Editor** access exclusively to `HIRAIYA DTR — PRODUCTION`; store JSON key strictly on the operator's Windows PC (restricted NTFS ACLs).
4. **Approved Production Redis Configuration:** Implement approved Upstash Option A (rotated REST token, `REDIS_KEY_NAMESPACE=production`, staging permanently read-only with zero staging writer) OR Option B (dedicated HIRAIYA organizational Upstash DB in Singapore `ap-southeast-1`, TLS enabled).
5. **Approved Production Web Hosting Configuration:** Configure the `M-12`-approved production web host (`Root Directory: apps/web`, `Node.js 24.x`, `Install: cd ../.. && npm ci`, `Build: cd ../.. && npm run build --workspace=@hiraiya/core && npm run build --workspace=@hiraiya/web`) with `DISTRIBUTED_WRITES_ENABLED=false` initially.
6. **Production Discord OAuth2 & `JOEY` Channel Setup:** Register the production OAuth2 callback URL (`https://<prod-domain>/api/auth/discord/callback`) in Discord Developer Portal; create dedicated `#intern-attendance` channel (separate from `#intern-attendance-test`) with least-privilege `JOEY` permissions (`ViewChannel`, `SendMessages`, `EmbedLinks`, `ReadMessageHistory`, `MentionEveryone: Deny`).
7. **Git-Ignored Production Environment Files:** Populate web host env vars, `apps/web/.env.writer.prod` (PC writer), and `apps/bot/.env.prod` (`JOEY`) using the exact variable matrix below; verify `git check-ignore -v` confirms every local env file is ignored.
8. **Windows Task Scheduler (`JOEY` & PC Writer):** Create two startup tasks under Node.js `v24.24.0` LTS (`C:\Users\lagar\internship\HIRAIYA-DTR`), `30s` startup delay, restart on failure every `1 min`, and **"Do not start a new instance"**:
   - `HIRAIYA-PC-Writer`: `npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.writer.prod apps/web/src/scripts/run-pc-writer.ts`
   - `HIRAIYA-JOEY-Bot`: `npx tsx --env-file=apps/bot/.env.prod apps/bot/src/index.ts`
9. **Google Apps Script Nightly Backups & Restore Drill:** Deploy the GAS nightly 8-tab export script targeting `HIRAIYA DTR — PRODUCTION` to a restricted HIRAIYA Google Drive backup folder (retention per `M-08`), and execute one non-production restore drill confirming all 8 tabs + DTR totals match.
10. **Verified Dynamic Intern Onboarding & Offboarding:** Seed active interns via `/admin/users` (`POST` create-only) or `M-10` admin-reviewed `/pending-registration` flow (zero hardcoded cohort cap; verified full legal names for official DTRs; `M-11` guild nicknames for portal UI). Offboard departing interns strictly via `status = INACTIVE` (never deleting rows) so historical DTRs remain intact.
11. **Explicit Supervisor & Administrator Assignments:** Provision every `SUPERVISOR` and `ADMIN` explicitly in `Interns` with `status = ACTIVE`, verified Discord User ID, single-role assignment, and explicit `supervisor_id` intern mappings. **`HIRAIYA CORE` Discord membership never grants automatic Supervisor or Admin access.**
12. **Controlled Pilot & Production Cutover:** Run a controlled pilot with 2–3 authorized users (`DISTRIBUTED_WRITES_ENABLED=true`, `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=PENDING`), reconcile all 8 tabs, deploy the single `#intern-attendance` panel (`--dry-run` → `--apply`), and enable `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED` **only** upon written `M-07` & cutover approval.

### Required Environment Variable Matrix

| Variable Name | Target Runtime(s) | Non-Secret Value / Format | Secret Source |
|---|---|---|---|
| `NODE_ENV` | Web, PC Writer, `JOEY` | `production` | Non-secret |
| `HIRAIYA_ENVIRONMENT` | Web, PC Writer | `production` | Non-secret |
| `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING` | Web | `PENDING` (set `APPROVED` **only** after `M-07` + cutover sign-off) | Non-secret |
| `APP_BASE_URL` | Web, `JOEY` | `https://<approved-prod-domain>` | Non-secret |
| `APP_TIMEZONE` | Web, PC Writer | `Asia/Manila` | Non-secret |
| `TRUSTED_PROXY_COUNT` | Web | `1` | Non-secret |
| `WRITER_COORDINATION_MODE` | Web, PC Writer | `upstash_pc_writer` *(or `single_instance` under Option C2)* | Non-secret |
| `SINGLE_INSTANCE_WRITER_MODE` | Web, PC Writer | `false` *(or `true` under Option C2)* | Non-secret |
| `DISTRIBUTED_WRITES_ENABLED` | Web, PC Writer | `false` during provisioning; `true` at authorized pilot/cutover | Non-secret |
| `REDIS_KEY_NAMESPACE` | Web, PC Writer | **`production`** *(exact literal required by `parseGoogleSheetsConfig`)* | Non-secret |
| `SHEETS_CACHE_TTL_MS` | Web, PC Writer | `0` | Non-secret |
| `ALLOW_TEST_SHEET_INIT` | Web, PC Writer | `false` *(permanently)* | Non-secret |
| `GOOGLE_SHEETS_TIMEOUT_MS` / `MAX_RETRIES` | Web, PC Writer | `10000` / `3` | Non-secret |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | Web, PC Writer | Private `HIRAIYA DTR — PRODUCTION` ID *(leave `APPROVED_TEST_SPREADSHEET_ID` empty)* | HIRAIYA Google Drive |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `_PRIVATE_KEY` | Web *(Viewer)*; PC Writer *(Editor)* | Distinct Viewer SA on Web; distinct Editor SA on PC Writer (`\n`-escaped PEM) | GCP IAM JSON Keys |
| `UPSTASH_REDIS_REST_URL` / `_REST_TOKEN` | Web, PC Writer | `https://<db>.upstash.io` + TLS REST token | Upstash Console |
| `SESSION_SECRET` | Web only | 64-char hex (`openssl rand -hex 32`) | Fresh local generation |
| `BOT_API_SHARED_SECRET` | Web, `JOEY` | 64-char hex (strictly distinct from `SESSION_SECRET`) | Fresh local generation |
| `WRITE_COMMAND_SIGNING_SECRET` | Web, PC Writer | 64-char hex (strictly distinct from `SESSION_SECRET` & `BOT_API_SHARED_SECRET`) | Fresh local generation |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | Web | Production Discord App OAuth2 credentials | Discord Developer Portal |
| `DISCORD_REDIRECT_URI` | Web | `https://<approved-prod-domain>/api/auth/discord/callback` | Non-secret |
| `DISCORD_GUILD_ID` | Web (`M-11`), `JOEY` | Official HIRAIYA Discord Guild ID | Discord Server |
| `DISCORD_INTERN_ROLE_IDS` | Web (`M-10`) | Comma-separated official Intern Role ID(s) | Discord Server |
| `DISCORD_APPLICATION_ID` / `DISCORD_BOT_TOKEN` | `JOEY` | Production `JOEY` bot credentials (`Guilds` intent only) | Discord Developer Portal |
| `DISCORD_ATTENDANCE_CHANNEL_ID` / `_PANEL_MESSAGE_ID` | `JOEY` | Production `#intern-attendance` channel & single panel message ID | Discord Server / CLI |
| `BOT_SHARED_API_BASE_URL` | `JOEY` | `https://<approved-prod-domain>` (bare origin) | Non-secret |
| `BOT_API_TIMEOUT_MS` / `BOT_API_MAX_RETRIES` / `LOG_LEVEL` | `JOEY` | `10000` / `2` / `info` *(leave `VERCEL_AUTOMATION_BYPASS_SECRET` unset in prod)* | Non-secret |

---

## 5. Preserved Pre-Cutover Release Gates (Accurate Live vs. Offline Status)

The following gates remain **OPEN / NOT YET LIVE-VERIFIED** and must not be marked passed until actually executed:

1. **Admin Mutations in `run-pc-writer.ts` + Live `Admin Audit Logs` Verification:** Wire `ADMIN_CREATE_USER`, `ADMIN_UPDATE_USER`, and `ADMIN_UPDATE_HOLIDAYS` into `apps/web/src/scripts/run-pc-writer.ts` and verify live end-to-end against `WRITER TEST` (currently offline-verified only via unit-test `executeMutation`).
2. **Full Supervisor & Admin Web-to-Writer Verification:** Live browser-triggered supervisor correction review, supervisor attendance adjustments, and admin user/holiday mutations routed through Vercel → Upstash → PC Writer → Sheets.
3. **Operation Status & `HTTP 202` Pending Result Verification:** Live owner-scoped `GET /api/operations/[commandId]` and `202` pending UI recovery (currently offline-verified only).
4. **Post-Shutdown `503` Rejection & `--recover-stale-lock` Drill:** Live `503` verification after active lease release and live CLI execution of `--recover-stale-lock` (currently offline-verified only).
5. **Deferred Interactive Multi-Role UAT & Accessibility Evidence:** Interactive Discord OAuth2 UAT for Supervisor (`SUP-TEST-001`), Administrator, and eligible unregistered Intern; dedicated screen-reader and formal screenshot pack.
6. **Residual Dependency Security (`M-09`):** `2` transitive nested `postcss@8.4.31` advisories (`1` High, `1` Moderate; `0` critical, `0` dev) inside `next@15.5.31` — requires formal risk acceptance or Next.js 16 migration.
7. **Management Policy & Hosting Decisions (`M-01`–`M-12`):** Formal written sign-off on all 12 items in [MANAGEMENT_POLICY_DECISIONS.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/MANAGEMENT_POLICY_DECISIONS.md), including Vercel Hobby organizational hosting eligibility (`M-12`).
