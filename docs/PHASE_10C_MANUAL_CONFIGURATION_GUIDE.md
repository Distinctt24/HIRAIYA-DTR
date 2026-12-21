# HIRAIYA — Phase 10C Manual Configuration & Production Cutover Guide

**Project:** HIRAIYA Internship Attendance Management System (Team Takumi)  
**Target Budget:** PHP 0 additional software / hosting cost  
**Target Runtime:** Node.js `v24.x` LTS (`v24.24.0` verified)  
**Status:** **`PREPARATION GUIDE — PRODUCTION CUTOVER NOT YET APPROVED`**

---

## 1. Mandatory Pre-Cutover Gates (Must Be Closed Before Provisioning)

Do **not** execute production cutover until all four gates below are explicitly resolved and signed off:

1. **Management Policy Decisions (`M-01`–`M-07`, `M-08`, `M-09`):** Formal sign-off on all items in `docs/MANAGEMENT_POLICY_DECISIONS.md` (`M-01` `POL-06`–`POL-11`, `M-02` historical holiday protection, `M-03` request-letter workflow, `M-04` supervisor-created non-working-day attendance, `M-05` pre-start-date adjustments, `M-06` official production calendar, `M-07` DTR certification/signatories, `M-08` 30-day retention, `M-09` residual security advisories).
2. **Residual Security Advisory Disposition:** Explicit engineering/management acceptance or scheduled major-upgrade plan for the 9 remaining `npm audit` advisories (`6` non-exploitable transitive PROD: `postcss <=8.5.22` via `next`, `uuid <11.1.1` via `googleapis`; `3` DEV-only: `vitest`/`tinypool`).
3. **Live Multi-Role OAuth2 & Controlled Mutation Acceptance (Deferred from Phase 10B):**
   - Personal `INT-DISC-001` browser OAuth2 walkthrough of `/intern`, `/intern/dtr`, `/intern/corrections`, and `/dtr/INT-DISC-001/print` (monthly & consolidated) + same-key idempotency replay.
   - Colleague `SUP-TEST-001` personal browser OAuth2 login & RBAC verification (`SUP-AUTH-02`–`08`, `11`, `12`, `14`) + live review of `COR-61da02a9-33bb-4c85-ac9c-d58638dc8147`.
   - Designated `ADMIN` Discord OAuth2 login & controlled live verification of `Admin Audit Logs` (`POST`/`PATCH /api/admin/users`, `PUT /api/admin/holidays`, stale revision `409`, duplicate `409`).
4. **Explicit Production Cutover Authorization:** Written approval from HIRAIYA / Team Takumi leadership to enable official production DTR reporting and point live interns to the production URL.

---

## 2. Private Git Repository & Secret Hygiene Setup

> **Current Workspace State:** `HAS_DOT_GIT=False`. Never initialize or push without verifying `.gitignore` first.

1. Confirm `.gitignore` excludes `.env`, `.env.local`, `.env.*.local`, `node_modules/`, `.next/`, `dist/`, and local verification scratch/backups.
2. Run a pre-commit secret check to confirm zero PEM keys, Google API keys, or Discord tokens exist in tracked paths (`apps/`, `packages/`, `scripts/`, `docs/`).
3. Initialize the private repository on HIRAIYA's organization account (private visibility only):
   ```bash
   git init -b main
   git status --ignored
   # Verify apps/web/.env.local and apps/bot/.env are NOT listed as untracked
   git add .
   git commit -m "chore: initial verified HIRAIYA DTR baseline (Phase 10B)"
   git remote add origin <PRIVATE_HIRAIYA_REPO_URL>
   git push -u origin main
   ```
4. Enable branch protection on `main` (require PR review, forbid force pushes).

---

## 3. Single-Instance Hosting & Process Supervision (PHP 0 Architecture)

Because the MVP uses in-process single-writer locking (`SINGLE_INSTANCE_WRITER_MODE=true`), **exactly one** `@hiraiya/web` process and **one** `@hiraiya/bot` process must run on the target host.

1. **Install Node.js 24 LTS** on the existing HIRAIYA / Team Takumi host (e.g., via `fnm` or `nvm` matching `.nvmrc` = `24`).
2. **Build from clean install:**
   ```bash
   npm ci
   npm run build
   ```
3. **Configure Process Supervision (`systemd` recommended on Linux, or `pm2`):**
   - `hiraiya-web.service`: runs `npm run start --workspace=@hiraiya/web` bound to `127.0.0.1:3000`, `Restart=on-failure`, `RestartSec=5`.
   - `hiraiya-bot.service`: runs `npm run start --workspace=@hiraiya/bot`, `After=hiraiya-web.service`, `Restart=on-failure`, `RestartSec=5`.
   - Do **not** run multiple cluster workers (`instances: 1` only).

---

## 4. HTTPS Reverse Proxy & Domain Configuration

1. Point the approved HIRAIYA subdomain (e.g., `dtr.hiraiya.internal` or `dtr.hiraiya.com`) to the host.
2. Terminate TLS 1.2+ via **Caddy** (automatic Let's Encrypt HTTPS, ₱0) or **Nginx + Certbot**:
   - Reverse proxy `https://<domain>` → `http://127.0.0.1:3000`.
   - Forward `X-Forwarded-For`, `X-Forwarded-Proto`, and `Host` headers.
3. Set `TRUSTED_PROXY_COUNT=1` and `APP_BASE_URL=https://<domain>` in production `apps/web/.env.local`.
4. Confirm cookies are issued with `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS.

---

## 5. Production Google Cloud & Private 8-Tab Spreadsheet Provisioning

1. **Create a dedicated Production Service Account** (separate from the test Service Account) in Google Cloud with Google Sheets API enabled. Generate a fresh JSON key and extract `client_email` + `private_key` (with escaped `\n`).
2. **Create a new Private Google Spreadsheet** (e.g., `HIRAIYA DTR — PRODUCTION`) owned by HIRAIYA's workspace account:
   - Restricted sharing: **Owner + HIRAIYA Administrators + Production Service Account (`Editor`) only**. Never set "Anyone with the link".
3. **Initialize the 8 Operational Tabs:**
   - Required tabs: `Interns`, `Attendance Sessions`, `Daily Summary`, `Internship Progress`, `Holidays`, `Correction Requests`, `Adjustment Logs`, `Admin Audit Logs`.
   - Run the dry-run inspector first, verify the target spreadsheet title and ID, apply the exact 8-tab headers once, and immediately verify `ALLOW_TEST_SHEET_INIT=false`.
   - Seed the official approved Philippine holidays and real `ADMIN` / `SUPERVISOR` / `INTERN` profiles (zero synthetic test accounts).

---

## 6. Production Discord Application, OAuth2 & JOEY Bot Scoping

1. **Discord Developer Portal:**
   - Add the production OAuth2 redirect URI: `https://<domain>/api/auth/discord/callback`.
   - Keep bot intents minimal: **`Guilds` only** (zero privileged intents: no Presence, no Guild Members, no Message Content).
2. **Discord Server Channel Isolation:**
   - Grant JOEY `View Channel`, `Send Messages`, `Embed Links`, `Read Message History` **only** in the designated production `#intern-attendance` channel.
   - Explicitly deny `Mention Everyone` (`@everyone`/`@here`) and deny `View Channel` on all unrelated categories/channels.
3. **Deploy Attendance Panel:**
   - Run the panel deployment CLI in `--dry-run` mode first, then `--apply` once to post the single persistent 5-action panel.
   - Save the resulting message ID in `DISCORD_ATTENDANCE_PANEL_MESSAGE_ID`.

---

## 7. Nightly Private Backup & Restoration Drill (Google Apps Script)

Follow `docs/BACKUP_AND_RESTORE_RUNBOOK.md`:

1. Create a private Google Drive folder (`HIRAIYA DTR — Backups`, restricted to HIRAIYA Admin owner only).
2. Attach the approved Google Apps Script backup job to the production spreadsheet with a daily time-driven trigger (e.g., `02:00 Asia/Manila`) exporting all 8 tabs + checksum manifest with 30-day retention.
3. Execute one end-to-end **private restore drill** into a disposable staging spreadsheet before production go-live and log the verified row counts.

---

## 8. Production Environment Variables Matrix (Values Omitted)

| Workspace | Variable | Production Requirement |
|---|---|---|
| `apps/web` | `NODE_ENV` | `production` |
| `apps/web` | `APP_BASE_URL` | `https://<approved-domain>` |
| `apps/web` | `APP_TIMEZONE` | `Asia/Manila` |
| `apps/web` | `TRUSTED_PROXY_COUNT` | `1` (behind single HTTPS reverse proxy) |
| `apps/web` | `SESSION_SECRET` | Freshly generated 64-char hex (`openssl rand -hex 32`) |
| `apps/web` & `apps/bot` | `BOT_API_SHARED_SECRET` | Freshly generated 64-char hex, identical in both files |
| `apps/web` | `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | Production Discord OAuth2 credentials |
| `apps/web` | `DISCORD_REDIRECT_URI` | `https://<approved-domain>/api/auth/discord/callback` |
| `apps/web` | `GOOGLE_SHEETS_SPREADSHEET_ID` | Production 8-tab spreadsheet ID |
| `apps/web` | `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `_PRIVATE_KEY` | Dedicated production Service Account |
| `apps/web` | `SINGLE_INSTANCE_WRITER_MODE` | `true` |
| `apps/web` | `ALLOW_TEST_SHEET_INIT` | `false` (mandatory) |
| `apps/web` | `HIRAIYA_ENVIRONMENT` | `production` |
| `apps/web` | `HIRAIYA_OFFICIAL_PRODUCTION_REPORTING` | Set to `APPROVED` **only** after management signs off `M-07` & cutover (otherwise `PENDING` keeps the `TEST / REVIEW COPY` banner) |
| `apps/bot` | `DISCORD_APPLICATION_ID` / `DISCORD_BOT_TOKEN` | Production JOEY credentials |
| `apps/bot` | `DISCORD_GUILD_ID` / `DISCORD_ATTENDANCE_CHANNEL_ID` | Production HIRAIYA server & `#intern-attendance` |
| `apps/bot` | `BOT_SHARED_API_BASE_URL` | `http://127.0.0.1:3000` (local loopback) |

---

## 9. Cutover Verification, Monitoring & Rollback

1. **Smoke Check:** `GET https://<domain>/api/health` (`200`), unauthenticated `/api/auth/me` (`401`), Discord OAuth2 login for 1 `ADMIN`, 1 `SUPERVISOR`, and 1 `INTERN`, and `/dtr/[internId]/print` A4 PDF export.
2. **Monitoring:** Configure lightweight uptime check on `GET /api/health` (e.g., `systemd` journal alerts + free uptime monitor) and verify nightly GAS backup logs weekly.
3. **Rollback:** If any cutover defect occurs:
   - Stop `hiraiya-bot.service` first (halts Discord writes), then stop `hiraiya-web.service`.
   - Restore the latest verified 8-tab Drive backup snapshot per `docs/BACKUP_AND_RESTORE_RUNBOOK.md`.
   - Re-enable services only after post-restore checksum verification passes.
