import { describe, expect, it, vi } from "vitest";
import { PermissionFlagsBits } from "discord.js";
import { createBotRuntime } from "../src/index";
import {
  ATTENDANCE_PANEL_TITLE,
  SAFE_ALLOWED_MENTIONS,
  SAFE_REST_ALLOWED_MENTIONS,
  buildAttendancePanelPayload,
} from "../src/panel/attendance-panel";
import {
  REQUIRED_PANEL_PERMISSIONS,
  deployAttendancePanel,
  type DeployableChannel,
  type DeployableMessage,
} from "../src/panel/deploy-panel";

describe("Attendance Panel Deployment & Offline Bot Bootstrap", () => {
  it("creates and pins the panel once, then updates in-place on re-deploy to prevent duplicates", async () => {
    const pinned: DeployableMessage[] = [];
    const pinFn = vi.fn(async () => {});
    const editFn = vi.fn(async () => {});

    const channel: DeployableChannel = {
      id: "CHAN-1",
      guildId: "GUILD-1",
      isTextBased: true,
      permissionsForBot: () =>
        new Set([...REQUIRED_PANEL_PERMISSIONS, PermissionFlagsBits.ManageMessages]),
      fetchPinnedMessages: async () => pinned,
      send: vi.fn(async (payload) => {
        const msg: DeployableMessage = {
          id: "MSG-1",
          authorId: "BOT-1",
          embeds: payload.embeds.map((e: { toJSON(): { title?: string } }) => ({
            title: e.toJSON().title,
          })),
          edit: editFn,
          pin: pinFn,
        };
        pinned.push(msg);
        return msg;
      }),
    };

    const first = await deployAttendancePanel({
      channel,
      expectedGuildId: "GUILD-1",
      expectedChannelId: "CHAN-1",
      botUserId: "BOT-1",
      appBaseUrl: "https://dtr.hiraiya.com",
    });
    expect(first).toEqual({
      action: "CREATED",
      messageId: "MSG-1",
      pinned: true,
      matchedVia: "NONE",
    });
    expect(pinFn).toHaveBeenCalledTimes(1);

    // Second deploy updates existing pinned panel instead of duplicating!
    const second = await deployAttendancePanel({
      channel,
      expectedGuildId: "GUILD-1",
      expectedChannelId: "CHAN-1",
      botUserId: "BOT-1",
      appBaseUrl: "https://dtr.hiraiya.com",
    });
    expect(second).toEqual({
      action: "UPDATED",
      messageId: "MSG-1",
      pinned: true,
      matchedVia: "PINNED",
    });
    expect(editFn).toHaveBeenCalledTimes(1);
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it("finds unpinned panels via recent history, handles missing ManageMessages, deleted configured IDs, and dry-run", async () => {
    const editFn = vi.fn(async () => {});
    const unpinnedMsg: DeployableMessage = {
      id: "MSG-UNPINNED",
      authorId: "BOT-1",
      embeds: [{ title: ATTENDANCE_PANEL_TITLE }],
      edit: editFn,
    };

    // Bot lacks ManageMessages, configured ID was deleted, panel exists unpinned in recent history
    const channel: DeployableChannel = {
      id: "CHAN-1",
      guildId: "GUILD-1",
      isTextBased: true,
      permissionsForBot: () => new Set([...REQUIRED_PANEL_PERMISSIONS]), // No ManageMessages!
      fetchMessageById: async () => null, // Simulated deleted configured message ID
      fetchPinnedMessages: async () => [], // Not pinned!
      fetchRecentMessages: async () => [unpinnedMsg],
      send: vi.fn(),
    };

    const dryRes = await deployAttendancePanel({
      channel,
      expectedGuildId: "GUILD-1",
      expectedChannelId: "CHAN-1",
      botUserId: "BOT-1",
      appBaseUrl: "https://dtr.hiraiya.com",
      existingPanelMessageId: "MSG-DELETED-999",
      dryRun: true,
    });
    expect(dryRes).toEqual({
      action: "DRY_RUN_UPDATE",
      messageId: "MSG-UNPINNED",
      pinned: false,
      matchedVia: "RECENT_HISTORY",
    });
    expect(editFn).not.toHaveBeenCalled();

    const liveRes = await deployAttendancePanel({
      channel,
      expectedGuildId: "GUILD-1",
      expectedChannelId: "CHAN-1",
      botUserId: "BOT-1",
      appBaseUrl: "https://dtr.hiraiya.com",
      existingPanelMessageId: "MSG-DELETED-999",
      dryRun: false,
    });
    expect(liveRes).toEqual({
      action: "UPDATED",
      messageId: "MSG-UNPINNED",
      pinned: false,
      matchedVia: "RECENT_HISTORY",
    });
    expect(editFn).toHaveBeenCalledTimes(1);
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("rejects missing least-privilege permissions and supports offline bot initialization", async () => {
    const channel: DeployableChannel = {
      id: "CHAN-1",
      guildId: "GUILD-1",
      isTextBased: true,
      permissionsForBot: () => new Set([PermissionFlagsBits.ViewChannel]), // missing SendMessages, EmbedLinks, ReadMessageHistory
      fetchPinnedMessages: async () => [],
      send: vi.fn(),
    };

    await expect(
      deployAttendancePanel({
        channel,
        expectedGuildId: "GUILD-1",
        expectedChannelId: "CHAN-1",
        botUserId: "BOT-1",
        appBaseUrl: "https://dtr.hiraiya.com",
      }),
    ).rejects.toThrow("missing required channel permissions");

    // Verify offline bot runtime initializes without connecting to Discord
    const runtime = createBotRuntime({
      DISCORD_APPLICATION_ID: "APP-1",
      DISCORD_BOT_TOKEN: "fake-offline-token",
      DISCORD_GUILD_ID: "GUILD-1",
      DISCORD_ATTENDANCE_CHANNEL_ID: "CHAN-1",
      BOT_SHARED_API_BASE_URL: "http://127.0.0.1:3000",
      BOT_API_SHARED_SECRET: "fake-shared-secret-32-chars-minimum-000",
      BOT_API_TIMEOUT_MS: 8000,
      BOT_API_MAX_RETRIES: 2,
      APP_BASE_URL: "http://localhost:3000",
      LOG_LEVEL: "info",
    });
    expect(runtime.client).toBeDefined();
    expect(runtime.client.options.allowedMentions).toEqual({
      parse: [],
      repliedUser: false,
    });
    expect(ATTENDANCE_PANEL_TITLE).toBe("Tokimori · 時守 — HIRAIYA Intern Attendance");
    await runtime.stop();
  });

  it("enforces application-level allowedMentions protection on panel payloads and REST constants", () => {
    const payload = buildAttendancePanelPayload("http://localhost:3000");
    expect(payload.allowedMentions).toEqual({
      parse: [],
      repliedUser: false,
    });
    expect(SAFE_ALLOWED_MENTIONS).toEqual({
      parse: [],
      repliedUser: false,
    });
    expect(SAFE_REST_ALLOWED_MENTIONS).toEqual({
      parse: [],
      replied_user: false,
    });
    expect(payload.embeds[0]?.toJSON().color).toBe(0x354d5c);
    expect(payload.embeds[0]?.toJSON().title).toBe(ATTENDANCE_PANEL_TITLE);
    expect(payload.embeds[0]?.toJSON().description).toContain("**TESTING ENVIRONMENT**");
    expect(payload.embeds[0]?.toJSON().description).toContain("subject to management approval");
    expect(payload.embeds[0]?.toJSON().description).toContain(
      "All confirmations, live timer snapshots, and error notices are sent privately.",
    );
  });
});
