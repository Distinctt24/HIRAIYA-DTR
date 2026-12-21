# Local Development Setup & Node.js 24 LTS Switching Guide

## 1. Switching to Node.js 24 LTS (Isolated, Non-Destructive)

The supported runtime target is **Node.js 24 LTS** (`.nvmrc` = `24`, `package.json` `engines.node = ">=24.0.0 <25.0.0"`).

To switch this project to Node.js 24 LTS **without modifying your global Windows Node.js installation**, install **`fnm`** (Fast Node Manager):

```powershell
# 1. Install fnm via winget (already available on this workstation)
winget install Schniz.fnm

# 2. Open a new PowerShell window, then enable fnm for the current shell session:
fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression

# 3. Install and activate Node.js 24 LTS (reads .nvmrc automatically)
fnm install 24
fnm use 24

# 4. Verify runtime and run full validation suite
node --version
npm --version
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

## 2. Complete Environment Variable Inventory

All real `.env` / `.env.local` files are excluded via `.gitignore`. Never paste production credentials into chat or commit them to Git.

| Variable | Consumer | Required | Sensitive | Format / Example | Storage |
|---|---|---:|:---:|---|---|
| `NODE_ENV` | `apps/web` | Opt | No | `development` \| `production` | `apps/web/.env.local` |
| `APP_BASE_URL` | `apps/web`, `apps/bot` | Req | No | `http://localhost:3000` | Both |
| `APP_TIMEZONE` | `apps/web` | Opt | No | `Asia/Manila` | `apps/web/.env.local` |
| `SESSION_SECRET` | `apps/web` only | Req | **Yes** | 64-char hex (`openssl rand -hex 32`) | `apps/web/.env.local` |
| `BOT_API_SHARED_SECRET` | `apps/web`, `apps/bot` | Req | **Yes** | 64-char hex (identical in both) | Both (server-only) |
| `TRUSTED_PROXY_COUNT` | `apps/web` only | Opt | No | `0` locally; `1` behind 1 reverse proxy | `apps/web/.env.local` |
| `DISCORD_CLIENT_ID` | `apps/web` only | Req | No | Discord OAuth2 Client ID | `apps/web/.env.local` |
| `DISCORD_CLIENT_SECRET` | `apps/web` only | Req | **Yes** | Discord OAuth2 Client Secret | `apps/web/.env.local` |
| `DISCORD_REDIRECT_URI` | `apps/web` only | Req | No | `http://localhost:3000/api/auth/discord/callback` | `apps/web/.env.local` |
| `DISCORD_APPLICATION_ID` | `apps/bot` only | Req | No | Discord Application ID | `apps/bot/.env` |
| `DISCORD_BOT_TOKEN` | `apps/bot` only | Req | **Yes** | Discord Bot Token | `apps/bot/.env` |
| `DISCORD_GUILD_ID` | `apps/bot` only | Req | No | Test/Prod Discord Server ID | `apps/bot/.env` |
| `DISCORD_ATTENDANCE_CHANNEL_ID` | `apps/bot` only | Req | No | `#intern-attendance` Channel ID | `apps/bot/.env` |
| `DISCORD_ATTENDANCE_PANEL_MESSAGE_ID` | `apps/bot` only | Opt | No | Deployed panel message ID | `apps/bot/.env` |
| `BOT_SHARED_API_BASE_URL` | `apps/bot` only | Req | No | `http://127.0.0.1:3000` | `apps/bot/.env` |
| `BOT_API_TIMEOUT_MS` | `apps/bot` only | Opt | No | `8000` (ms) | `apps/bot/.env` |
| `BOT_API_MAX_RETRIES` | `apps/bot` only | Opt | No | `2` | `apps/bot/.env` |
| `LOG_LEVEL` | `apps/bot` only | Opt | No | `info` | `apps/bot/.env` |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | `apps/web` only | Req | No | Private Google Sheet ID | `apps/web/.env.local` |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | `apps/web` only | Req | No | `...@project.iam.gserviceaccount.com` | `apps/web/.env.local` |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | `apps/web` only | Req | **Yes** | PEM key with escaped `\n` | `apps/web/.env.local` |
| `GOOGLE_SHEETS_TIMEOUT_MS` | `apps/web` only | Opt | No | `10000` (ms) | `apps/web/.env.local` |
| `GOOGLE_SHEETS_MAX_RETRIES` | `apps/web` only | Opt | No | `3` | `apps/web/.env.local` |
| `SINGLE_INSTANCE_WRITER_MODE` | `apps/web` only | Req | No | Must be `true` for MVP | `apps/web/.env.local` |
| `ALLOW_TEST_SHEET_INIT` | Init CLI only | Opt | No | `false` (set `true` ONLY for test init) | CLI shell only |

*Isolation Check:* Zero `NEXT_PUBLIC_` variables hold secrets; `apps/bot` never receives `SESSION_SECRET`, `DISCORD_CLIENT_SECRET`, or Google Service Account credentials.

## 3. Local Startup Procedure (Strict Order)

1. **Install dependencies:** `npm ci` (or `npm install`)
2. **Terminal 1 — Start Next.js Web + Shared API first:**
   ```powershell
   npm run dev:web
   ```
   *Expected output:* `▲ Next.js ... Local: http://localhost:3000` and `✓ Ready`.
3. **Verify API health:**
   ```powershell
   Invoke-WebRequest http://127.0.0.1:3000/api/health -UseBasicParsing
   ```
   *Expected:* HTTP `200` with `{"ok":true,...}`.
4. **Terminal 2 — Start Discord Bot worker:**
   ```powershell
   npm run dev:bot
   ```
   *Expected output:* `[hiraiya-bot] Ready as <BotTag> (guild=...)`. *(Does NOT deploy or duplicate the panel on startup.)*
5. **Graceful Stop:** Press `Ctrl+C` in Terminal 2 (bot destroys Gateway session cleanly), then `Ctrl+C` in Terminal 1.
