# HIRAIYA — Consolidated Production Deployment Runbook

**Project:** HIRAIYA Internship Attendance Management System (Team Takumi)  
**Target Budget:** PHP 0 additional software / hosting cost  
**Runtime:** Node.js `v24.x` LTS (`v24.24.0` verified)  
**Status:** **`PHASE 10C PREPARATION RUNBOOK — PRODUCTION CUTOVER NOT YET AUTHORIZED`**

---

## Hosting Architecture Options Evaluation (₱0 Budget Target)

| Option | Infrastructure Status | Suitability for `SINGLE_INSTANCE_WRITER_MODE=true` | Trade-offs & Cost |
|---|---|---|---|
| **1. Existing HIRAIYA Server / Company-Managed Linux Host** *(Recommended)* | **Proposed — Requires Confirmation** | **Ideal.** Runs single `@hiraiya/web` + single `@hiraiya/bot` (`JOEY`) under `systemd`/`pm2`, loopback Bot→Web API (`127.0.0.1:3000`), Caddy/Nginx HTTPS. | ₱0 additional cost; full control over uptime, logs, and single-writer guarantees. |
| **2. Zero-Additional-Cost Hosting (Always-Free VM / Tunnel)** | **Proposed — Requires Confirmation** | **Viable only if persistent single-process VM** (e.g., Oracle Cloud Always Free Linux VM or self-hosted machine + Cloudflare Tunnel). Serverless/ephemeral platforms (Vercel/Netlify) are **unsuitable** for persistent `JOEY` Gateway and in-process single-writer locks. | ₱0 software cost; requires verifying provider free-tier terms and persistent process uptime. |
| **3. Local Staging Deployment (Team Takumi Workstation)** | **Confirmed Available Locally** | **Temporary staging/UAT only.** Suitable for controlled pilot verification before production host handover, not for 24/7 production SLA. | ₱0 cost; limited to workstation uptime. |
| **4. Proposed Hybrid Target (Phase 10D.2 Assessed): Personal Vercel Account (`@hiraiya/web`) + Personal Windows PC (`JOEY`)** | **Assessed — Architectural & Plan Blockers Identified** | **Not compatible without redesign + ToS verification.** Vercel Hobby plan is restricted to personal non-commercial projects (organizational HIRAIYA use requires verifying ToS eligibility). Technically, ephemeral serverless lambdas do not share in-process single-writer locks (`SINGLE_INSTANCE_WRITER_MODE=true`), `OAuthStateNonceStore`, `CachedSheetsTransport`, or `SlidingWindowRateLimiter`. | ₱0 target violated if Pro plan required; requires distributed lock/state redesign (e.g., Redis) if chosen. |
| **5. Co-Hosted Full-Stack (`@hiraiya/web` + `JOEY`) on Personal Windows PC + Cloudflare Tunnel (`cloudflared`)** *(Recommended Zero-Cost Alternative if No Company Linux Host)* | **Confirmed Hardware Available (PC); Tunnel Setup Manual** | **100% Compatible — Zero Redesign.** Preserves `SINGLE_INSTANCE_WRITER_MODE=true`, in-process locks, OAuth nonces, 5s cache, persistent idempotency, `Admin Audit Logs`, and loopback `127.0.0.1:3000` Bot→Web HMAC API with automatic HTTPS. Trade-off: availability depends on PC uptime/power/sleep and residential internet. | ₱0 cost (Cloudflare Tunnel free tier); zero code changes; clean migration path to a company Linux host later. |

---

## 1. Infrastructure Prerequisites
1. Provision or confirm a single persistent Linux host (or company-managed server) with **Node.js 24 LTS** (matching `.nvmrc` = `24`), `git`, and `systemd` (or `pm2`).
2. Confirm DNS control for the approved HTTPS domain (e.g., `dtr.hiraiya.<domain>`).
3. Confirm outbound HTTPS (`443`) access to `sheets.googleapis.com`, `oauth2.googleapis.com`, and `discord.com` / Discord Gateway (`wss://gateway.discord.gg`).
4. Enforce **single authoritative writer**: run **exactly one** `@hiraiya/web` instance (`SINGLE_INSTANCE_WRITER_MODE=true`) and **one** `@hiraiya/bot` (`JOEY`) instance.

## 2. Environment Configuration
1. Copy sanitized templates on the production host:
   - `apps/web/.env.production.example` → `apps/web/.env.local`
   - `apps/bot/.env.production.example` → `apps/bot/.env`
2. Generate completely fresh production secrets (`openssl rand -hex 32`) for `SESSION_SECRET` and `BOT_API_SHARED_SECRET` (identical in web and bot).
3. Restrict file permissions (`chmod 600 apps/web/.env.local apps/bot/.env`).
4. Keep `ALLOW_TEST_SHEET_INIT=false` and `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=PENDING` until management approves `M-07` and cutover.

## 3. Private Repository Setup
1. Create a **private** repository under HIRAIYA's organization account (never public).
2. Verify `.gitignore` excludes `.env`, `.env.*` (except `*.example`), `*.pem`, `*.key`, `backups/`, `node_modules/`, `.next/`, `dist/`.
3. Push the verified local repository (`main` branch) with branch protection enabled.
4. On the production host, clone via deploy key or least-privilege read-only token.

## 4. Dependency Installation
```bash
node --version   # Must be v24.x LTS
npm ci
```

## 5. Production Build
```bash
npm run typecheck
npm run lint
npm test
npm run build
```
Confirm `153/153` tests pass, `0` TypeScript/ESLint errors, and `30/30` Next.js routes build cleanly.

## 6. Production Spreadsheet Initialization (`HIRAIYA DTR — PRODUCTION`)
1. Manually create a new private Google Spreadsheet titled **`HIRAIYA DTR — PRODUCTION`** owned by HIRAIYA Operations.
2. Share strictly with the dedicated **Production Service Account** (`Editor`) and Lead Administrator (`Owner`). Never enable link sharing.
3. Verify the 8 required operational tabs exist with exact schema headers (additive-only — never copy synthetic test data):
   1. `Interns`
   2. `Attendance Sessions`
   3. `Daily Summary`
   4. `Internship Progress`
   5. `Holidays`
   6. `Correction Requests`
   7. `Adjustment Logs`
   8. `Admin Audit Logs`
4. Run a read-only dry-run schema inspection first, verify the target spreadsheet title is `HIRAIYA DTR — PRODUCTION`, apply headers once, and confirm `ALLOW_TEST_SHEET_INIT=false`.
5. Seed only the management-approved production holidays (`M-06`).

## 7. Authorized User Onboarding
1. Seed initial `ADMIN` profile(s) in the `Interns` tab with exact Discord User ID snowflake strings (formatted as plain text so leading/trailing digits never lose precision).
2. Onboard real `SUPERVISOR` and `INTERN` accounts via `/admin/users` (generating durable `Admin Audit Logs` entries) with verified supervisor assignments and `required_minutes = 29160` (`486` hours).
3. Confirm zero synthetic test profiles (`INT-TEST-*`, `INT-DISC-001`, `SUP-TEST-*`, `ADM-TEST-*`) exist in `HIRAIYA DTR — PRODUCTION`.

## 8. Web Application Startup
Configure `systemd` unit `hiraiya-web.service` (single instance, bound to loopback `127.0.0.1:3000`):
- `ExecStart=/usr/bin/env npm run start --workspace=@hiraiya/web`
- `Restart=on-failure`, `RestartSec=5`
- Start service and verify `curl -fsS http://127.0.0.1:3000/api/health` returns HTTP `200`.

## 9. JOEY Startup & Production Discord Setup
1. In Discord Developer Portal, configure production OAuth2 redirect URI `https://<domain>/api/auth/discord/callback`, keep bot display name **`JOEY`**, and keep **`Guilds` intent only**.
2. In the HIRAIYA Discord server, isolate the production attendance channel (separate from `#intern-attendance-test`): grant `View Channel`, `Send Messages`, `Embed Links`, `Read Message History`; deny `Mention Everyone` and deny access to unrelated channels.
3. Deploy the single persistent attendance panel (`--dry-run` → `--apply`) and record `DISCORD_ATTENDANCE_PANEL_MESSAGE_ID` in `apps/bot/.env`.
4. Configure `systemd` unit `hiraiya-bot.service` (`After=hiraiya-web.service`, `Restart=on-failure`, `RestartSec=5`) and start `JOEY`.

## 10. HTTPS Configuration
1. Configure **Caddy** (automatic Let's Encrypt TLS, ₱0) or **Nginx + Certbot** to reverse proxy `https://<domain>` → `http://127.0.0.1:3000`.
2. Forward `X-Forwarded-For`, `X-Forwarded-Proto`, and `Host` headers.
3. Confirm `TRUSTED_PROXY_COUNT=1` and `APP_BASE_URL=https://<domain>` in `apps/web/.env.local`.

## 11. Health Verification
1. `GET https://<domain>/api/health` → `200 OK` (`timezone: Asia/Manila`).
2. `GET https://<domain>/api/auth/me` (unauthenticated) → `401 UNAUTHORIZED`.
3. `GET https://<domain>/api/auth/discord` → `302` to Discord OAuth2 with `code_challenge_method=S256` and `HttpOnly; SameSite=Lax; Secure` cookie.
4. Configure lightweight uptime monitoring on `/api/health` + `systemd` failure alerts.

## 12. Backup Setup
Follow [BACKUP_AND_RESTORE_RUNBOOK.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/BACKUP_AND_RESTORE_RUNBOOK.md):
1. Create private Google Drive folder (`HIRAIYA DTR — Backups`, restricted to Lead Admin).
2. Deploy Google Apps Script nightly backup trigger (`02:00 Asia/Manila`, proposed 30-day retention per `M-08`) with email failure notifications.
3. Execute one isolated dry-run restoration into a disposable copy and verify all **8 tabs** (`Interns` through `Admin Audit Logs`).

## 13. Controlled Pilot Verification (Includes Deferred UAT Gates)
Before opening to the full intern cohort, execute a controlled pilot on the production stack:
1. Complete the deferred interactive **Supervisor UAT** (personal Discord OAuth2 login, `/supervisor`, `/supervisor/corrections`, `/supervisor/audit`, unassigned intern `403`, `/admin` `403`).
2. Complete the deferred interactive **Administrator UAT** (personal Discord OAuth2 login, `/admin`, `/admin/users`, `/admin/holidays`, `Admin Audit Logs` persistence, direct attendance edit `403`).
3. Verify one live `JOEY` attendance cycle (`Time In` → `My Progress` → `Time Out`) and A4 Portrait Monthly + Consolidated PDF export.

## 14. Production Cutover
1. Confirm management sign-off on `M-01`–`M-12`.
2. Verify production name & non-production label rules:
   - Dashboard headers/greetings display the user's HIRAIYA Discord server nickname (`DISCORD_GUILD_ID` enabled per `M-11`).
   - Official DTR documents (`/dtr/[internId]/print`) display the intern's verified registered full name, school, course, supervisor, team, and attendance strictly from `HIRAIYA DTR — PRODUCTION` (zero synthetic test records migrated).
   - Keep `Testing Environment` badges and `TEST / REVIEW COPY` banners intact in source code; remove them in production **only** through verified environment configuration (`HIRAIYA_ENVIRONMENT=production` + `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED`) after `M-07` and cutover verification.
3. Restart `hiraiya-web.service` and confirm official A4 DTR exports render cleanly without the test watermark.
4. Announce go-live to Team Takumi interns in the production attendance channel.

## 15. Rollback Procedure
If any severe defect or data integrity issue occurs during or after cutover:
1. **Halt Writers Immediately:** `systemctl stop hiraiya-bot.service` first, then `systemctl stop hiraiya-web.service`.
2. **Preserve Evidence:** Export a manual copy of the current spreadsheet before making any change.
3. **Restore Data (if corrupted):** Restore from the latest verified 8-tab Drive backup snapshot per [BACKUP_AND_RESTORE_RUNBOOK.md](file:///c:/Users/lagar/internship/HIRAIYA-DTR/docs/BACKUP_AND_RESTORE_RUNBOOK.md).
4. **Revert Release:** Checkout the prior known-good Git tag, run `npm ci && npm run build`, and restart `hiraiya-web.service`.
5. **Verify Before Resuming Bot:** Confirm `/api/health` (`200`) and read-only DTR totals match before starting `hiraiya-bot.service`.
