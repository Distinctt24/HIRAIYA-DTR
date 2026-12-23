import { pathToFileURL } from "node:url";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { HttpSharedAttendanceApiClient } from "./api/client";
import { loadBotEnvFile, parseBotEnv, redactBotSecrets, type BotEnv } from "./config/env";
import {
  InteractionDebounceGuard,
  handleAttendanceInteraction,
  type SupportedInteraction,
} from "./handlers/interactions";
import {
  SAFE_ALLOWED_MENTIONS,
  buildRegistrationApprovalPayload,
} from "./panel/attendance-panel";

/**
 * Creates a configured Discord.js v14 bot runtime without logging in immediately.
 * Uses strictly least-privilege `GatewayIntentBits.Guilds` (zero privileged intents).
 */
export function createBotRuntime(env: BotEnv) {
  const secrets = [
    env.DISCORD_BOT_TOKEN,
    env.BOT_API_SHARED_SECRET,
    env.VERCEL_AUTOMATION_BYPASS_SECRET,
  ];
  const log = (level: "info" | "warn" | "error", msg: string) => {
    const safe = redactBotSecrets(msg, secrets);
    console[level](`[hiraiya-bot] ${safe}`);
  };

  const apiClient = new HttpSharedAttendanceApiClient({
    baseUrl: env.BOT_SHARED_API_BASE_URL,
    sharedSecret: env.BOT_API_SHARED_SECRET,
    vercelProtectionBypassSecret: env.VERCEL_AUTOMATION_BYPASS_SECRET,
    timeoutMs: env.BOT_API_TIMEOUT_MS,
    maxRetries: env.BOT_API_MAX_RETRIES,
  });

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: {
      parse: [...SAFE_ALLOWED_MENTIONS.parse],
      repliedUser: SAFE_ALLOWED_MENTIONS.repliedUser,
    },
  });

  client.once(Events.ClientReady, (readyClient) => {
    log("info", `Ready as ${readyClient.user.tag} (guild=${env.DISCORD_GUILD_ID})`);
  });

  const debounceGuard = new InteractionDebounceGuard();

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton() && !interaction.isModalSubmit()) return;
    await handleAttendanceInteraction(interaction as unknown as SupportedInteraction, {
      guildId: env.DISCORD_GUILD_ID,
      attendanceChannelId: env.DISCORD_ATTENDANCE_CHANNEL_ID,
      approvalChannelId: env.DISCORD_APPROVAL_CHANNEL_ID,
      apiClient,
      debounceGuard,
      logError: (m) => log("error", m),
    });
  });

  // Durable #intern-approval-requests notification poller (survives Tokimori downtime)
  let approvalTimer: ReturnType<typeof setInterval> | null = null;
  const pollQueuedRegistrations = async () => {
    if (!env.DISCORD_APPROVAL_CHANNEL_ID || !client.isReady()) return;
    try {
      const { queued } = await apiClient.listQueuedRegistrations();
      if (queued.length === 0) return;
      const channel = await client.channels.fetch(env.DISCORD_APPROVAL_CHANNEL_ID);
      if (!channel || !channel.isTextBased() || !("send" in channel)) return;
      for (const req of queued) {
        const msg = await channel.send(buildRegistrationApprovalPayload(req));
        await apiClient.markRegistrationNotified({
          requestId: req.requestId,
          discordMessageId: msg.id,
          discordChannelId: env.DISCORD_APPROVAL_CHANNEL_ID,
        });
      }
    } catch (err) {
      log("warn", `Approval queue delivery poll skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (env.DISCORD_APPROVAL_CHANNEL_ID) {
    client.once(Events.ClientReady, () => {
      void pollQueuedRegistrations();
      approvalTimer = setInterval(() => void pollQueuedRegistrations(), 60_000);
    });
  }

  client.on(Events.Error, (err) => {
    log("error", `Discord client error: ${err.message}`);
  });

  return {
    client,
    apiClient,
    async start() {
      await client.login(env.DISCORD_BOT_TOKEN);
    },
    async stop() {
      if (approvalTimer) clearInterval(approvalTimer);
      log("info", "Shutting down Discord bot gracefully...");
      client.destroy();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadBotEnvFile();
  const env = parseBotEnv();
  const runtime = createBotRuntime(env);

  const shutdown = async () => {
    await runtime.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  runtime.start().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      `[hiraiya-bot] Fatal startup error: ${redactBotSecrets(msg, [
        env.DISCORD_BOT_TOKEN,
        env.BOT_API_SHARED_SECRET,
        env.VERCEL_AUTOMATION_BYPASS_SECRET,
      ])}`,
    );
    process.exit(1);
  });
}
