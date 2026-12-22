# HIRAIYA — Phase 10D.3 Manual Configuration Guide
## Vercel (Staging/Web) + Upstash Redis (Free Tier) + Discord + Local Windows PC (`JOEY`)

**Project:** HIRAIYA Internship Attendance Management System (Team Takumi)  
**Target Budget:** PHP 0 additional software cost  
**Status:** **`PHASE 10D.3 STAGING PREPARATION GUIDE — DO NOT ACTIVATE OFFICIAL PRODUCTION REPORTING OR IMPORT REAL INTERNS`**

> **Security Rule:** Never paste actual tokens, private keys, or secrets into chat or commit them to Git.

---

## A. Upstash Redis (Free Staging Database)

1. Go to `https://console.upstash.com` and sign in (free account — no credit card required).
2. Click **Create Database**:
   - **Name:** `hiraiya-dtr-staging`
   - **Primary Region:** Select **Singapore (`ap-southeast-1`)** (lowest latency to `Asia/Manila`).
   - **Plan:** Confirm **Free** (`500,000` commands/month, `250 MB` storage, `$0/month`). Do **not** add a payment method or enable Pay-As-You-Go overages.
3. Open the database page → scroll to **REST API** → copy:
   - **UPSTASH_REDIS_REST_URL** (`https://<your-db>.upstash.io`)
   - **UPSTASH_REDIS_REST_TOKEN** (secret)
4. **Environment Isolation:** Always set `REDIS_KEY_NAMESPACE=staging` (or `preview`) on staging — the server enforces a startup error if a non-production environment tries to use `REDIS_KEY_NAMESPACE=production`.
5. **Non-Secret Verification:** Confirm the database status shows **Active** and **Plan: Free** in the Upstash dashboard.

---

## B. Vercel (Staging Web Deployment)

> **Eligibility Gate:** Vercel's free **Hobby** plan is strictly for **personal, non-commercial use**. Confirm eligibility before deploying organizational HIRAIYA production; for personal development and non-commercial staging evaluation, stay strictly on Hobby with no billing card attached.

1. Go to `https://vercel.com` → sign in with your personal GitHub account (`Distinctt24`).
2. Click **Add New → Project** → grant Vercel access **only** to the private repository `Distinctt24/HIRAIYA-DTR` → click **Import**.
3. Configure **Project Settings**:
   - **Framework Preset:** `Next.js`
   - **Root Directory:** Click **Edit** → select **`apps/web`** (leave *Include source files outside of the Root Directory* enabled so `@hiraiya/core` workspace resolves).
   - **Build & Development Settings (Override):**
     - **Install Command:** `npm ci`
     - **Build Command:** `npm run build --workspace=@hiraiya/core && npm run build --workspace=@hiraiya/web`
     - **Output Directory:** `.next` (default)
4. After creating/importing, go to **Project Settings → General → Node.js Version** → select **`24.x`** (matches `.nvmrc`).
5. Go to **Project Settings → Deployment Protection**:
   - Keep **Vercel Authentication** enabled on Preview/Staging if you want to restrict access to invited testers, OR limit sharing of the staging URL to authorized testers only.
6. Go to **Project Settings → Environment Variables** and add every required variable from the **Environment Variable Matrix** below (keep **Staging/Preview** completely isolated from production!).
7. Keep these mandatory staging safeguards set:
   - `HIRAIYA_ENVIRONMENT=staging`
   - `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=PENDING` (keeps `Testing Environment` & `TEST / REVIEW COPY` banners active)
   - `ALLOW_TEST_SHEET_INIT=false`
   - `WRITER_COORDINATION_MODE=upstash_redis`
   - `SINGLE_INSTANCE_WRITER_MODE=false`
   - `DISTRIBUTED_WRITES_ENABLED=false` (fail-closed read-only guard active by default!)
   - `SHEETS_CACHE_TTL_MS=0`
   - `GOOGLE_SHEETS_SPREADSHEET_ID` = `HIRAIYA DTR — TEST` ID (never production!)
8. Deploy and note your assigned Vercel HTTPS origin: `https://<your-project>.vercel.app`.

---

## C. Discord Developer Portal

1. Go to `https://discord.com/developers/applications` → select your **HIRAIYA / JOEY** application.
2. Open **OAuth2 → General → Redirects**.
3. **Preserve** the existing local development callback:
   - `http://localhost:3000/api/auth/discord/callback`
4. Click **Add Redirect** and add your exact Vercel HTTPS callback (no trailing slash):
   - `https://<your-project>.vercel.app/api/auth/discord/callback`
5. Click **Save Changes**.
6. Do **not** alter bot permissions, channel restrictions, `JOEY` display name, or scopes (`identify` + `guilds.members.read` are requested automatically by the app when `DISCORD_GUILD_ID` is set).

---

## D. Personal Windows PC — Persistent `JOEY` Worker

> **Zero Inbound Ports:** `JOEY` makes outbound connections only (`wss://gateway.discord.gg` + `https://<your-project>.vercel.app`). Never open inbound firewall or router ports.

1. In local `apps/bot/.env` (when ready for live staging testing):
   - Set `BOT_SHARED_API_BASE_URL=https://<your-project>.vercel.app`
   - Set `APP_BASE_URL=https://<your-project>.vercel.app` (powers the `My DTR` button on Discord)
   - Ensure `BOT_API_SHARED_SECRET` matches the exact value configured in Vercel.
   - Keep `BOT_API_TIMEOUT_MS=10000`, `BOT_API_MAX_RETRIES=2`, and your existing `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_ATTENDANCE_CHANNEL_ID`, and `DISCORD_ATTENDANCE_PANEL_MESSAGE_ID`.
2. Verify Node.js 24 LTS (`fnm current` = `v24.24.0`).
3. **Windows Task Scheduler Setup (Built-in, ₱0, Zero Extra Software, Single-Worker Protection):**
   - Open **Task Scheduler** → **Create Task**:
     - **General:** Name `HIRAIYA-JOEY-Bot`.
     - **Triggers:** New → **At startup** (Delay task for: `30 seconds` so network initializes).
     - **Actions:** New → Program: `powershell.exe`
       - Arguments: `-NoProfile -ExecutionPolicy Bypass -Command "$env:PATH='C:\Users\lagar\AppData\Roaming\fnm\node-versions\v24.24.0\installation;' + $env:PATH; Set-Location 'C:\Users\lagar\internship\HIRAIYA-DTR'; npm run start --workspace=@hiraiya/bot"`
     - **Settings:**
       - Check **If the task fails, restart every: `1 minute`**, Attempt to restart up to `999` times.
       - Uncheck **Stop the task if it runs longer than...**
       - Under **If the task is already running, then the following rule applies:** choose **`Do not start a new instance`** (guarantees single-worker protection!).
4. **Restart & Internet Outage Recovery:** After a PC reboot, Task Scheduler launches `JOEY` automatically. After a temporary internet drop, Discord.js reconnects automatically, and any retried Time In / Time Out uses persistent Google Sheets idempotency keys (preventing duplicates).

---

## E. Complete Environment Variable Matrix

| Variable | Req/Opt | Where to Obtain | Where to Configure | Secret? | Applies To |
|---|---|---|---|---|---|
| `HIRAIYA_ENVIRONMENT` | Required | Choose `staging` / `preview` / `production` | Vercel (`apps/web`) | No | Staging, Prod |
| `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING` | Required | `PENDING` (set `APPROVED` only after `M-07` & cutover) | Vercel (`apps/web`) | No | Staging, Prod |
| `APP_BASE_URL` | Required | Your Vercel HTTPS origin (`https://<app>.vercel.app`) | Vercel (`apps/web`) & PC (`apps/bot/.env`) | No | Local, Staging, Prod |
| `APP_TIMEZONE` | Required | `Asia/Manila` | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `TRUSTED_PROXY_COUNT` | Required | `1` on Vercel (`0` on local dev) | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `WRITER_COORDINATION_MODE` | Required | `upstash_redis` on Vercel (`single_instance` locally) | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `SINGLE_INSTANCE_WRITER_MODE` | Required | `false` on Vercel (`true` locally) | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `DISTRIBUTED_WRITES_ENABLED` | Required | `false` on staging (fail-closed read-only guard) | Vercel (`apps/web`) | No | Staging, Prod |
| `SHEETS_CACHE_TTL_MS` | Required | `0` on Vercel (`5000` locally) | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `UPSTASH_REDIS_REST_URL` | Required (Vercel) | Upstash Console → REST API | Vercel (`apps/web`) | **Yes** | Staging, Prod |
| `UPSTASH_REDIS_REST_TOKEN` | Required (Vercel) | Upstash Console → REST API | Vercel (`apps/web`) | **Yes** | Staging, Prod |
| `REDIS_KEY_NAMESPACE` | Required (Vercel) | `staging` / `preview` / `production` | Vercel (`apps/web`) | No | Staging, Prod |
| `ALLOW_TEST_SHEET_INIT` | Required | `false` (mandatory) | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `SESSION_SECRET` | Required | Generate fresh 64-char hex (`openssl rand -hex 32`) | Vercel (`apps/web`) | **Yes** | Local, Staging, Prod |
| `BOT_API_SHARED_SECRET` | Required | Generate fresh 64-char hex (must match web & bot) | Vercel (`apps/web`) & PC (`apps/bot/.env`) | **Yes** | Local, Staging, Prod |
| `DISCORD_CLIENT_ID` | Required | Discord Developer Portal → OAuth2 | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `DISCORD_CLIENT_SECRET` | Required | Discord Developer Portal → OAuth2 | Vercel (`apps/web`) | **Yes** | Local, Staging, Prod |
| `DISCORD_REDIRECT_URI` | Required | `https://<app>.vercel.app/api/auth/discord/callback` | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `DISCORD_GUILD_ID` | Optional (`M-11`) | Verified HIRAIYA Server ID (matches `apps/bot/.env`) | Vercel (`apps/web`) & PC (`apps/bot/.env`) | No | Local, Staging, Prod |
| `DISCORD_INTERN_ROLE_IDS` | Optional (`M-10`) | Verified HIRAIYA Intern Role ID(s) | Vercel (`apps/web`) | No | Local, Staging, Prod |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | Required | Google Sheets URL (`HIRAIYA DTR — TEST` for staging) | Vercel (`apps/web`) | **Yes** | Local, Staging, Prod |
| `APPROVED_TEST_SPREADSHEET_ID` | Optional (Staging) | Same as `HIRAIYA DTR — TEST` ID (keeps test guard active) | Vercel (`apps/web`) | **Yes** | Local, Staging |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Required | Google Cloud Service Account JSON | Vercel (`apps/web`) | **Yes** | Local, Staging, Prod |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Required | Google Cloud Service Account JSON (`\n` escaped) | Vercel (`apps/web`) | **Yes** | Local, Staging, Prod |
| `BOT_SHARED_API_BASE_URL` | Required (Bot) | `https://<app>.vercel.app` (`http://127.0.0.1:3000` locally) | PC (`apps/bot/.env`) | No | Local, Staging, Prod |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Optional (Protected Staging) | Vercel Project → Settings → Deployment Protection → Protection Bypass for Automation | PC (`apps/bot/.env`) | **Yes** | Staging (All Deployments Protection) |
| `WRITE_COMMAND_SIGNING_SECRET` | Required (`upstash_pc_writer`) | Generate fresh 64-char hex (`openssl rand -hex 32`), strictly distinct from `SESSION_SECRET` & `BOT_API_SHARED_SECRET` | Vercel (`apps/web`) & PC Writer | **Yes** | Staging/Prod PC Writer Mode |

---

## F. Outbound-Only Windows PC Single Writer (`WRITER_COORDINATION_MODE=upstash_pc_writer`)

> **Operational Dependency:** Under `upstash_pc_writer` mode, Vercel holds **Viewer-only** Google Sheets credentials and serves all reads, Discord OAuth2, dashboards, and DTR downloads 24/7. All attendance, correction, supervisor, and admin **writes** depend on the single authoritative PC writer running on your Windows PC.

1. **Credential Separation:**
   - **Vercel:** Viewer-only Google Service Account, `WRITER_COORDINATION_MODE=upstash_pc_writer`, `SINGLE_INSTANCE_WRITER_MODE=false`, `SHEETS_CACHE_TTL_MS=0`, `WRITE_COMMAND_SIGNING_SECRET`, `DISTRIBUTED_WRITES_ENABLED=false` (staging read-only) or `true` (only after explicit isolated-sheet / production approval).
   - **PC Writer Only:** Write-capable Google Service Account (Editor on target spreadsheet), same `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `REDIS_KEY_NAMESPACE`, and `WRITE_COMMAND_SIGNING_SECRET`.
2. **Local Recovery Journal & OS Lock Permissions:**
   - Stored in `.hiraiya-writer-state/` (git-ignored) with NTFS permissions restricted to your Windows user account (`icacls .hiraiya-writer-state /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`).
   - Google Sheets remains the sole authoritative attendance database; `.hiraiya-writer-state/*.recovery-journal.json` stores supporting operational crash-recovery intent only.
3. **Startup, Shutdown & Safe Stale-Lock Recovery Commands (Execute Only When Authorized):**
   - Start writer: `npx --workspace=@hiraiya/web tsx src/scripts/run-pc-writer.ts`
   - Graceful shutdown: `Ctrl+C` (`SIGINT`) — releases Redis lease and OS lock file cleanly.
   - Safe stale-lock recovery (ONLY after verifying no `node.exe` writer process is running and inspecting `.hiraiya-writer-state/*.recovery-journal.json`):
     `npx --workspace=@hiraiya/web tsx src/scripts/run-pc-writer.ts --recover-stale-lock`
4. **Operation Status Endpoint:** `GET /api/operations/[commandId]` enforces authenticated session + HMAC-verified result + strict `actorUserId` ownership (uniform `404` for foreign/nonexistent IDs).
| `DISCORD_APPLICATION_ID` / `DISCORD_BOT_TOKEN` | Required (Bot) | Discord Developer Portal → Bot | PC (`apps/bot/.env`) | **Yes** | Local, Staging, Prod |
| `DISCORD_ATTENDANCE_CHANNEL_ID` / `_PANEL_MESSAGE_ID` | Required (Bot) | Discord Channel & deployed panel message | PC (`apps/bot/.env`) | No | Local, Staging, Prod |
