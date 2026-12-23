import { PermissionFlagsBits } from "discord.js";
import {
  ATTENDANCE_PANEL_IDS,
  ATTENDANCE_PANEL_TITLE,
  LEGACY_ATTENDANCE_PANEL_TITLE,
  buildAttendancePanelPayload,
} from "./attendance-panel";

/**
 * Least-privilege Discord permissions required inside #intern-attendance.
 * Administrator permission and privileged Gateway intents are NEVER required.
 * ManageMessages is optional (used only to pin newly created panels).
 */
export const REQUIRED_PANEL_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ReadMessageHistory,
] as const;

export interface DeployableMessage {
  readonly id: string;
  readonly authorId: string;
  readonly embeds: readonly { readonly title?: string | null }[];
  readonly componentIds?: readonly string[];
  edit(payload: ReturnType<typeof buildAttendancePanelPayload>): Promise<unknown>;
  pin?(): Promise<unknown>;
}

export interface DeployableChannel {
  readonly id: string;
  readonly guildId: string;
  readonly isTextBased: boolean;
  permissionsForBot(): ReadonlySet<bigint>;
  fetchMessageById?(messageId: string): Promise<DeployableMessage | null>;
  fetchPinnedMessages(): Promise<readonly DeployableMessage[]>;
  fetchRecentMessages?(limit: number): Promise<readonly DeployableMessage[]>;
  send(payload: ReturnType<typeof buildAttendancePanelPayload>): Promise<DeployableMessage>;
}

export interface PanelDeployResult {
  readonly action: "CREATED" | "UPDATED" | "DRY_RUN_CREATE" | "DRY_RUN_UPDATE";
  readonly messageId: string | null;
  readonly pinned: boolean;
  readonly matchedVia: "CONFIGURED_ID" | "PINNED" | "RECENT_HISTORY" | "NONE";
}

function isHiraiyaAttendancePanel(msg: DeployableMessage, botUserId: string): boolean {
  if (msg.authorId !== botUserId) return false;
  if (
    msg.embeds.some(
      (e) => e.title === ATTENDANCE_PANEL_TITLE || e.title === LEGACY_ATTENDANCE_PANEL_TITLE,
    )
  ) {
    return true;
  }
  if (msg.componentIds?.some((id) => id === ATTENDANCE_PANEL_IDS.TIME_IN)) return true;
  return false;
}

/**
 * Controlled, idempotent panel deployment helper with multi-tier duplicate prevention.
 *
 * Discovery order (does NOT rely solely on pinned messages):
 * 1. Configured `existingPanelMessageId` (`DISCORD_ATTENDANCE_PANEL_MESSAGE_ID`), if present & not deleted.
 * 2. Pinned messages in `#intern-attendance`.
 * 3. Recent channel messages (up to 50) so unpinned panels or channels without ManageMessages are still found.
 */
export async function deployAttendancePanel(params: {
  channel: DeployableChannel;
  expectedGuildId: string;
  expectedChannelId: string;
  botUserId: string;
  appBaseUrl: string;
  existingPanelMessageId?: string | null;
  dryRun?: boolean;
}): Promise<PanelDeployResult> {
  if (
    params.channel.guildId !== params.expectedGuildId ||
    params.channel.id !== params.expectedChannelId
  ) {
    throw new Error(
      `Channel mismatch: expected guild=${params.expectedGuildId}, channel=${params.expectedChannelId}.`,
    );
  }

  if (!params.channel.isTextBased) {
    throw new Error("Configured attendance channel is not a text-based channel.");
  }

  const perms = params.channel.permissionsForBot();
  const missing = REQUIRED_PANEL_PERMISSIONS.filter((p) => !perms.has(p));
  if (missing.length > 0) {
    throw new Error(
      "Bot is missing required channel permissions in #intern-attendance (ViewChannel, SendMessages, EmbedLinks, ReadMessageHistory).",
    );
  }

  const payload = buildAttendancePanelPayload(params.appBaseUrl);

  let existingPanel: DeployableMessage | null = null;
  let matchedVia: PanelDeployResult["matchedVia"] = "NONE";

  // Tier 1: Persistent configured panel message ID (gracefully falls through if deleted)
  if (params.existingPanelMessageId && params.channel.fetchMessageById) {
    const byId = await params.channel
      .fetchMessageById(params.existingPanelMessageId)
      .catch(() => null);
    if (byId && isHiraiyaAttendancePanel(byId, params.botUserId)) {
      existingPanel = byId;
      matchedVia = "CONFIGURED_ID";
    }
  }

  // Tier 2: Pinned messages
  if (!existingPanel) {
    const pinnedMessages = await params.channel.fetchPinnedMessages();
    const pinnedMatch = pinnedMessages.find((m) => isHiraiyaAttendancePanel(m, params.botUserId));
    if (pinnedMatch) {
      existingPanel = pinnedMatch;
      matchedVia = "PINNED";
    }
  }

  // Tier 3: Recent channel history (handles unpinned panels & bots lacking ManageMessages)
  if (!existingPanel && params.channel.fetchRecentMessages) {
    const recent = await params.channel.fetchRecentMessages(50);
    const recentMatch = recent.find((m) => isHiraiyaAttendancePanel(m, params.botUserId));
    if (recentMatch) {
      existingPanel = recentMatch;
      matchedVia = "RECENT_HISTORY";
    }
  }

  if (existingPanel) {
    if (params.dryRun) {
      return {
        action: "DRY_RUN_UPDATE",
        messageId: existingPanel.id,
        pinned: matchedVia === "PINNED",
        matchedVia,
      };
    }
    await existingPanel.edit(payload);
    return {
      action: "UPDATED",
      messageId: existingPanel.id,
      pinned: matchedVia === "PINNED",
      matchedVia,
    };
  }

  if (params.dryRun) {
    return {
      action: "DRY_RUN_CREATE",
      messageId: null,
      pinned: perms.has(PermissionFlagsBits.ManageMessages),
      matchedVia: "NONE",
    };
  }

  const created = await params.channel.send(payload);
  let pinned = false;
  if (perms.has(PermissionFlagsBits.ManageMessages) && created.pin) {
    await created.pin();
    pinned = true;
  }

  return { action: "CREATED", messageId: created.id, pinned, matchedVia: "NONE" };
}
