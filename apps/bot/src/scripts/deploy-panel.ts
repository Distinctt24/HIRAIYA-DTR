import { Client, GatewayIntentBits, type TextChannel } from "discord.js";
import { loadBotEnvFile, parseBotEnv, redactBotSecrets } from "../config/env";
import { SAFE_ALLOWED_MENTIONS } from "../panel/attendance-panel";
import { deployAttendancePanel, type DeployableChannel } from "../panel/deploy-panel";

/**
 * Controlled CLI for deploying or updating the single #intern-attendance panel.
 * Never executed during ordinary `dev:bot` startup.
 *
 * Usage:
 *   npm run deploy:panel --workspace=@hiraiya/bot -- --dry-run
 *   npm run deploy:panel --workspace=@hiraiya/bot -- --apply
 */
async function main() {
  loadBotEnvFile();
  const args = new Set(process.argv.slice(2));
  const dryRun = !args.has("--apply");
  const env = parseBotEnv();
  const secrets = [env.DISCORD_BOT_TOKEN, env.BOT_API_SHARED_SECRET];

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: {
      parse: [...SAFE_ALLOWED_MENTIONS.parse],
      repliedUser: SAFE_ALLOWED_MENTIONS.repliedUser,
    },
  });

  try {
    await client.login(env.DISCORD_BOT_TOKEN);
    const botUserId = client.user?.id;
    if (!botUserId) {
      throw new Error("Discord client logged in without a resolved bot user ID.");
    }

    const guild = await client.guilds.fetch(env.DISCORD_GUILD_ID);
    const fetchedChannel = await guild.channels.fetch(env.DISCORD_ATTENDANCE_CHANNEL_ID);
    if (!fetchedChannel || !fetchedChannel.isTextBased()) {
      throw new Error("Configured DISCORD_ATTENDANCE_CHANNEL_ID is not a valid text channel.");
    }

    const textChannel = fetchedChannel as TextChannel;
    const botMember = await guild.members.fetchMe();

    const deployable: DeployableChannel = {
      id: textChannel.id,
      guildId: textChannel.guildId,
      isTextBased: true,
      permissionsForBot() {
        const bitfield = textChannel.permissionsFor(botMember)?.bitfield ?? 0n;
        const set = new Set<bigint>();
        for (let bit = 0n; bit < 64n; bit++) {
          const flag = 1n << bit;
          if ((bitfield & flag) === flag) set.add(flag);
        }
        return set;
      },
      async fetchMessageById(id: string) {
        try {
          const m = await textChannel.messages.fetch(id);
          return {
            id: m.id,
            authorId: m.author.id,
            embeds: m.embeds.map((e) => ({ title: e.title })),
            edit: (payload) => m.edit(payload),
            pin: () => m.pin(),
          };
        } catch {
          return null;
        }
      },
      async fetchPinnedMessages() {
        const pinned = await textChannel.messages.fetchPinned();
        return [...pinned.values()].map((m) => ({
          id: m.id,
          authorId: m.author.id,
          embeds: m.embeds.map((e) => ({ title: e.title })),
          edit: (payload) => m.edit(payload),
          pin: () => m.pin(),
        }));
      },
      async fetchRecentMessages(limit: number) {
        const recent = await textChannel.messages.fetch({ limit });
        return [...recent.values()].map((m) => ({
          id: m.id,
          authorId: m.author.id,
          embeds: m.embeds.map((e) => ({ title: e.title })),
          edit: (payload) => m.edit(payload),
          pin: () => m.pin(),
        }));
      },
      async send(payload) {
        const sent = await textChannel.send(payload);
        return {
          id: sent.id,
          authorId: sent.author.id,
          embeds: sent.embeds.map((e) => ({ title: e.title })),
          edit: (p) => sent.edit(p),
          pin: () => sent.pin(),
        };
      },
    };

    const result = await deployAttendancePanel({
      channel: deployable,
      expectedGuildId: env.DISCORD_GUILD_ID,
      expectedChannelId: env.DISCORD_ATTENDANCE_CHANNEL_ID,
      botUserId,
      appBaseUrl: env.APP_BASE_URL,
      existingPanelMessageId: process.env.DISCORD_ATTENDANCE_PANEL_MESSAGE_ID?.trim() || null,
      dryRun,
    });

    console.info(
      JSON.stringify(
        {
          guildId: env.DISCORD_GUILD_ID,
          channelId: env.DISCORD_ATTENDANCE_CHANNEL_ID,
          ...result,
        },
        null,
        2,
      ),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[deploy:panel] Failed: ${redactBotSecrets(msg, secrets)}`);
    process.exitCode = 1;
  } finally {
    client.destroy();
  }
}

void main();
