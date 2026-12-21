# HIRAIYA — Production Deployment Architecture Proposal (₱0 Additional Software-Cost Target)

**Date:** December 21, 2026  
**Target Budget:** ₱0 additional third-party software cost  
**Deployment Status:** **PROPOSAL ONLY — NO PRODUCTION RESOURCES PROVISIONED OR DEPLOYED**

---

## 1. Confirmed Available Resources vs. Infrastructure Assumptions
| Resource | Status | Notes |
|---|---|---|
| Node.js `v24.24.0` LTS + npm workspaces monorepo (`@hiraiya/core`, `@hiraiya/web`, `@hiraiya/bot`) | **Confirmed (Local)** | Production host must provide Node.js 24 LTS. |
| Google Sheets API v4 + Service Account + Google Apps Script nightly backup | **Confirmed (Free Tier / ₱0)** | Dedicated private production Google Spreadsheet must be created manually. |
| Official HIRAIYA Discord Server + Discord Application / Bot (`JOEY`) | **Confirmed (Free / ₱0)** | Dedicated production bot token, production attendance channel, and HTTPS OAuth2 callback URL required. |
| Production Web + Bot Host (Linux VPS / Existing HIRAIYA Server / Self-Hosted Tunnel) | **Assumed — Requires Confirmation** | Must support a single persistent Node.js 24 LTS process for `apps/web` (`SINGLE_INSTANCE_WRITER_MODE=true`), a persistent process for `apps/bot` (`JOEY`), and HTTPS TLS termination (e.g., Nginx/Caddy + Let's Encrypt or Cloudflare Tunnel at ₱0). |
| Custom HTTPS Domain (e.g., `dtr.hiraiya.<domain>`) | **Assumed — Requires Confirmation** | Required for Discord OAuth2 production redirect URI and `Secure` HTTP-only session cookies. |

---

## 2. Recommended Single-Authoritative-Writer Topology
- **Web Application (`apps/web`):** Single Node.js 24 LTS instance (`next start --port 3000`, `SINGLE_INSTANCE_WRITER_MODE=true`, `NODE_ENV=production`) behind HTTPS reverse proxy (`TRUSTED_PROXY_COUNT=1`). Never scale horizontally to multiple writer replicas while using Google Sheets + in-process locks.
- **Discord Bot (`apps/bot` / `JOEY`):** Single persistent Node.js 24 LTS worker communicating strictly with `apps/web` over loopback (`http://127.0.0.1:3000`) using `v1` HMAC-SHA256 signing (`BOT_API_SHARED_SECRET`).
- **Process Supervision:** `systemd` (Linux) or `pm2` with `Restart=always`, bounded restart backoff, and structured stdout/stderr log rotation (never logging secrets or cookies).
- **Health Monitoring:** Periodic probe on `GET /api/health` + Discord bot heartbeat/process-exit alerting.

---

## 3. Private Production Storage, Security & Backup Controls
1. **Dedicated Private Production Google Spreadsheet:** Create a brand-new workbook (completely isolated from `HIRAIYA DTR — TEST`), share exclusively with the production Service Account (Editor) and Lead Admin (Owner).
2. **8-Tab Schema Initialization:** Initialize all 8 tabs (`Interns`, `Attendance Sessions`, `Daily Summary`, `Internship Progress`, `Holidays`, `Correction Requests`, `Adjustment Logs`, `Admin Audit Logs`) via dry-run → controlled apply, then keep `ALLOW_TEST_SHEET_INIT=false`.
3. **Production Environment Separation:** Generate fresh, independent `SESSION_SECRET` (≥32 bytes) and `BOT_API_SHARED_SECRET` (≥32 bytes), separate production Google Service Account JSON key, and separate production Discord OAuth2 client secret/bot token. Enable `HIRAIYA_ENVIRONMENT=production` and `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING=APPROVED` ONLY after management approves `M-07`.
4. **Nightly Private Backup:** Deploy the Google Apps Script nightly backup trigger (`BACKUP_AND_RESTORE_RUNBOOK.md`) targeting a private Drive folder (30-day retention) and execute one dry-run restore drill before go-live.
5. **Git & Secret Hygiene:** Initialize private Git repository with `.gitignore` verified (excluding `.env`, `.env.local`, `.env.*.local`), run secret scan before first commit, and tag release artifacts for clean rollback.
6. **Deployment Rollback Plan:** Keep previous build artifact + pre-cutover Drive spreadsheet copy; on incident, stop `JOEY` & `apps/web`, restore previous release tag (and spreadsheet backup if data corrupted), verify `/api/health`, and restart.

---

## 4. Required Manual Configurations Before Phase 10 Cutover
1. Confirm target host (OS, Node.js 24 LTS, HTTPS reverse proxy/domain) within ₱0 budget.
2. Create private production Google Spreadsheet + dedicated production Service Account.
3. Configure production Discord OAuth2 redirect URI (`https://<prod-domain>/api/auth/discord/callback`) & production attendance channel permissions (Mention Everyone denied).
4. Populate production `.env.local` (`apps/web`) and `.env` (`apps/bot`) with fresh production secrets.
5. Provision private Drive backup folder & bind Google Apps Script daily `02:00 Asia/Manila` trigger.
6. Provide management sign-off on `M-01`–`M-07` (`docs/MANAGEMENT_POLICY_DECISIONS.md`) and residual advisory disposition (`postcss`/`next`, `uuid`/`googleapis`).
