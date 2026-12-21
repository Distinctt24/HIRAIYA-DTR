# Discord Developer Portal & Test Server Setup Guide (Phase 7E.3b / 7E.3c)

> **Important:** Use a **dedicated test Discord server** only. Never use the production HIRAIYA Discord server, never request `Administrator` permission, and never enable privileged Gateway intents.

## Step-by-Step Setup (20 Steps)

1. **Create a Test Discord Application:** Open [Discord Developer Portal](https://discord.com/developers/applications) → **New Application** → name it `HIRAIYA DTR — Test`.
2. **Obtain the Application ID:** Under **General Information**, copy **Application ID** (`DISCORD_APPLICATION_ID`).
3. **Obtain the OAuth2 Client ID:** Under **OAuth2 → General**, copy **Client ID** (`DISCORD_CLIENT_ID`).
4. **Generate the OAuth2 Client Secret:** Under **OAuth2 → General**, click **Reset Secret** and save it securely (`DISCORD_CLIENT_SECRET` — goes ONLY into `apps/web/.env.local`).
5. **Configure the Bot User:** Open the **Bot** tab; confirm **Presence Intent**, **Server Members Intent**, and **Message Content Intent** all remain **OFF** (bot uses `GatewayIntentBits.Guilds` only).
6. **Generate the Bot Token:** Click **Reset Token** and save it securely (`DISCORD_BOT_TOKEN` — goes ONLY into `apps/bot/.env`).
7. **Configure Local OAuth2 Redirect URI:** Under **OAuth2 → General → Redirects**, add the exact callback URL:
   ```text
   http://localhost:3000/api/auth/discord/callback
   ```
8. **Verify Required OAuth2 Scope:** The application requests **`identify`** only (no `email` or `guilds` scopes required).
9. **Configure Minimum Bot Permissions:** Under **OAuth2 → URL Generator**, select Scope **`bot`** and check ONLY:
   - `View Channels` (`1024`)
   - `Send Messages` (`2048`)
   - `Manage Messages` (`8192`, optional — only to pin the single panel)
   - `Embed Links` (`16384`)
   - `Read Message History` (`65536`)
   - Combined permission integer: **`93184`** (or **`84992`** without pinning).
10. **Create or Select a Dedicated Test Discord Server:** Create a private server (e.g., `HIRAIYA DTR — Test Server`).
11. **Invite the Bot:** Open the generated least-privilege invite URL from Step 9 and authorize the bot into your test server.
12. **Create the Test Attendance Channel:** Create a text channel named `#intern-attendance`.
13. **Enable Discord Developer Mode:** In Discord desktop/web → **User Settings → Advanced → Developer Mode = ON**.
14. **Obtain the Guild ID:** Right-click the test server icon → **Copy Server ID** (`DISCORD_GUILD_ID`).
15. **Obtain the Attendance Channel ID:** Right-click `#intern-attendance` → **Copy Channel ID** (`DISCORD_ATTENDANCE_CHANNEL_ID`).
16. **Obtain Test Discord User IDs:** Right-click your test Discord user account(s) → **Copy User ID**.
17. **Synthetic Discord Profile Mapping Strategy (Preserving Existing Phase 7E.2 Data):**
    - **Do NOT delete or reset** existing `INT-TEST-001` / `INT-TEST-002` attendance records in `HIRAIYA DTR — TEST`.
    - During Phase 7E.3b, we will add a clean, separate synthetic intern row **`INT-DISC-001`** (assigned to `SUP-TEST-001`) mapped to your test Discord User ID — keeping all Phase 7E.2 records (`INT-TEST-001`, `INT-TEST-002`) 100% untouched. To test Supervisor/Admin/Disabled OAuth2 flows with one Discord account, you can temporarily swap the single test Discord User ID across `INT-DISC-001`, `SUP-TEST-001`, `ADM-TEST-001`, and `INT-TEST-DISABLED` (which takes effect immediately because `Interns` bypasses the read cache!).
18. **Configure Local Environment Files:**
    - In `apps/web/.env.local`: set `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI=http://localhost:3000/api/auth/discord/callback`, `APP_BASE_URL=http://localhost:3000`, and verify `BOT_API_SHARED_SECRET`.
    - Create `apps/bot/.env`: set `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_ATTENDANCE_CHANNEL_ID`, `DISCORD_ATTENDANCE_PANEL_MESSAGE_ID=` (empty initially), `BOT_SHARED_API_BASE_URL=http://127.0.0.1:3000`, `BOT_API_SHARED_SECRET` (**exact match** with `apps/web/.env.local`), `BOT_API_TIMEOUT_MS=8000`, `BOT_API_MAX_RETRIES=2`, `APP_BASE_URL=http://localhost:3000`, `LOG_LEVEL=info`.
19. **Run Controlled Panel Deployment Dry-Run (Phase 7E.3b):**
    ```powershell
    npm run deploy:panel --workspace=@hiraiya/bot -- --dry-run
    ```
    After reviewing output, deploy once with `--apply`:
    ```powershell
    npm run deploy:panel --workspace=@hiraiya/bot -- --apply
    ```
20. **Start Local Web & Bot (Strict Order, Node.js 24 LTS):**
    - Terminal 1: `npm run dev:web` → verify `http://127.0.0.1:3000/api/health` returns `200`.
    - Terminal 2: `npm run dev:bot` → confirm `[hiraiya-bot] Ready as ...`.
