import { EmbedBuilder, MessageFlags } from "discord.js";
import { API_ERROR_CODES, isValidIsoDate, type CorrectionRequestType } from "@hiraiya/core";
import {
  BotApiError,
  BotPendingOperationError,
  type BotCorrectionResponse,
  type BotOperationState,
  type BotRegistrationDecisionResponse,
  type BotShiftEventResponse,
  type BotTimeInResponse,
  type BotTimeOutResponse,
  type SharedAttendanceApiClient,
} from "../api/client";
import {
  formatBotErrorEmbed,
  formatCorrectionConfirmationEmbed,
  formatPendingOperationEmbed,
  formatProgressEmbed,
  formatRegistrationDecisionEmbed,
  formatShiftEventEmbed,
  formatTimeInEmbed,
  formatTimeOutEmbed,
} from "../formatters/embeds";
import {
  APPROVAL_BUTTON_PREFIX,
  ATTENDANCE_PANEL_IDS,
  CORRECTION_MODAL_IDS,
  SAFE_ALLOWED_MENTIONS,
  buildCorrectionRequestModal,
} from "../panel/attendance-panel";

/**
 * Minimal structural interfaces matching Discord.js v14 ButtonInteraction and
 * ModalSubmitInteraction so handlers can be unit-tested cleanly offline.
 */
export interface SafeAllowedMentionsOption {
  readonly parse: readonly never[];
  readonly repliedUser: false;
}

export interface BotButtonInteraction {
  readonly id: string;
  readonly customId: string;
  readonly guildId: string | null;
  readonly channelId: string | null;
  readonly user: { readonly id: string };
  replied: boolean;
  deferred: boolean;
  isButton(): boolean;
  isModalSubmit(): boolean;
  deferReply(options: { flags: MessageFlags.Ephemeral }): Promise<unknown>;
  reply(options: {
    embeds: EmbedBuilder[];
    flags: MessageFlags.Ephemeral;
    allowedMentions: SafeAllowedMentionsOption;
  }): Promise<unknown>;
  editReply(options: {
    embeds: EmbedBuilder[];
    allowedMentions: SafeAllowedMentionsOption;
  }): Promise<unknown>;
  showModal(modal: ReturnType<typeof buildCorrectionRequestModal>): Promise<unknown>;
}

export interface BotModalSubmitInteraction {
  readonly id: string;
  readonly customId: string;
  readonly guildId: string | null;
  readonly channelId: string | null;
  readonly user: { readonly id: string };
  readonly fields: { getTextInputValue(customId: string): string };
  replied: boolean;
  deferred: boolean;
  isButton(): boolean;
  isModalSubmit(): boolean;
  deferReply(options: { flags: MessageFlags.Ephemeral }): Promise<unknown>;
  reply(options: {
    embeds: EmbedBuilder[];
    flags: MessageFlags.Ephemeral;
    allowedMentions: SafeAllowedMentionsOption;
  }): Promise<unknown>;
  editReply(options: {
    embeds: EmbedBuilder[];
    allowedMentions: SafeAllowedMentionsOption;
  }): Promise<unknown>;
}

export type SupportedInteraction = BotButtonInteraction | BotModalSubmitInteraction;

export const DEFAULT_INTERACTION_DEBOUNCE_MS = 3_000;

/**
 * Per-user, per-action in-flight lock and short duplicate-click debounce guard.
 *
 * Prevents accidental mouse double-clicks from dispatching redundant API calls
 * while NEVER blocking distinct users, distinct actions, or legitimate retries
 * after a failure. Complements — never replaces — server-side idempotency and RBAC.
 */
export class InteractionDebounceGuard {
  private readonly inFlight = new Set<string>();
  private readonly lastSucceededAt = new Map<string, number>();
  private readonly debounceWindowMs: number;
  private readonly nowMs: () => number;

  constructor(options?: { debounceWindowMs?: number; nowMs?: () => number }) {
    this.debounceWindowMs = options?.debounceWindowMs ?? DEFAULT_INTERACTION_DEBOUNCE_MS;
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  private key(userId: string, actionId: string): string {
    return `${userId}:${actionId}`;
  }

  public tryAcquire(
    userId: string,
    actionId: string,
  ): { allowed: true } | { allowed: false; reason: "in_flight" | "debounced" } {
    const k = this.key(userId, actionId);
    if (this.inFlight.has(k)) {
      return { allowed: false, reason: "in_flight" };
    }
    const prev = this.lastSucceededAt.get(k);
    if (prev !== undefined && this.nowMs() - prev < this.debounceWindowMs) {
      return { allowed: false, reason: "debounced" };
    }
    this.inFlight.add(k);
    return { allowed: true };
  }

  public release(userId: string, actionId: string, succeeded: boolean): void {
    const k = this.key(userId, actionId);
    this.inFlight.delete(k);
    if (succeeded) {
      this.lastSucceededAt.set(k, this.nowMs());
    } else {
      this.lastSucceededAt.delete(k);
    }
  }
}

export interface InteractionHandlerContext {
  readonly guildId: string;
  readonly attendanceChannelId: string;
  readonly approvalChannelId?: string;
  readonly apiClient: SharedAttendanceApiClient;
  readonly debounceGuard?: InteractionDebounceGuard;
  readonly pendingPollAttempts?: number;
  readonly pendingPollIntervalMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly logError?: (message: string) => void;
}

const defaultBotSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * When a mutation returns HTTP 202 (`BotPendingOperationError`), performs a bounded,
 * read-only owner-scoped operation-status check without creating any duplicate write.
 * Never reports success until authoritative Google Sheets persistence is confirmed.
 */
async function resolvePendingOperation<T>(params: {
  err: BotPendingOperationError;
  discordUserId: string;
  actionLabel: string;
  ctx: InteractionHandlerContext;
}): Promise<
  | { kind: "SUCCEEDED"; data: T }
  | { kind: "PENDING"; commandId: string; state: BotOperationState; message: string }
> {
  const { err, discordUserId, ctx } = params;
  const maxPolls = ctx.pendingPollAttempts ?? 3;
  const intervalMs = ctx.pendingPollIntervalMs ?? 1_500;
  const sleep = ctx.sleep ?? defaultBotSleep;

  let latestState: BotOperationState = err.operationState;
  let latestMessage = err.message;

  if (ctx.apiClient.getOperationStatus && err.operationState !== "AMBIGUOUS") {
    for (let i = 0; i < maxPolls; i++) {
      await sleep(intervalMs);
      try {
        const status = await ctx.apiClient.getOperationStatus({
          commandId: err.commandId,
          discordUserId,
        });
        if (!status) continue;
        latestState = status.state;
        if (status.state === "SUCCEEDED" && status.resultData) {
          return { kind: "SUCCEEDED", data: status.resultData as unknown as T };
        }
        if (status.state === "FAILED" || status.state === "EXPIRED") {
          throw new BotApiError({
            code: status.errorCode ?? API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message:
              status.errorMessage ??
              "The attendance operation could not be completed by the authoritative writer.",
            statusCode: status.statusCode >= 400 ? status.statusCode : 503,
          });
        }
        if (status.state === "AMBIGUOUS") {
          latestMessage =
            status.errorMessage ??
            "Operation outcome is currently uncertain pending authoritative Google Sheets reconciliation.";
          break;
        }
      } catch (pollErr) {
        if (pollErr instanceof BotApiError && pollErr.statusCode >= 400 && pollErr.statusCode < 500) {
          throw pollErr;
        }
        // Transient status poll failure: fall back to honest pending notice with Operation ID
        break;
      }
    }
  }

  return {
    kind: "PENDING",
    commandId: err.commandId,
    state: latestState,
    message: latestMessage,
  };
}

const CORRECTION_TYPE_ALIASES: Record<string, CorrectionRequestType> = {
  EDIT_TIME: "EDIT_TIME",
  EDIT: "EDIT_TIME",
  ADD_MISSING_SESSION: "ADD_MISSING_SESSION",
  ADD_MISSING: "ADD_MISSING_SESSION",
  MISSING_SESSION: "ADD_MISSING_SESSION",
  RESOLVE_MISSING_OUT: "RESOLVE_MISSING_OUT",
  MISSING_OUT: "RESOLVE_MISSING_OUT",
  REMARK_UPDATE: "REMARK_UPDATE",
  REMARK: "REMARK_UPDATE",
};

function parseProposedTimes(
  dateStr: string,
  raw: string,
  requestType: CorrectionRequestType,
): { start: string | null; end: string | null } {
  if (requestType === "REMARK_UPDATE") {
    return { start: null, end: null };
  }

  const trimmed = raw.trim();
  if (!trimmed) return { start: null, end: null };

  // Support single HH:MM end time for RESOLVE_MISSING_OUT
  if (requestType === "RESOLVE_MISSING_OUT") {
    const single = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
    if (single) {
      return {
        start: null,
        end: `${dateStr}T${single[1]}:${single[2]}:00+08:00`,
      };
    }
  }

  const match = /^([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (!match) {
    throw new BotApiError({
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message:
        requestType === "RESOLVE_MISSING_OUT"
          ? "Proposed Time Out must use 24-hour format `HH:MM` or `HH:MM - HH:MM` (e.g., `17:00` or `08:00 - 17:00`)."
          : "Proposed times must use 24-hour format `HH:MM - HH:MM` (e.g., `08:00 - 17:00`).",
      statusCode: 400,
    });
  }

  // RESOLVE_MISSING_OUT normalizes proposedStartTimestamp to null for shared server-side compatibility
  if (requestType === "RESOLVE_MISSING_OUT") {
    return {
      start: null,
      end: `${dateStr}T${match[3]}:${match[4]}:00+08:00`,
    };
  }

  return {
    start: `${dateStr}T${match[1]}:${match[2]}:00+08:00`,
    end: `${dateStr}T${match[3]}:${match[4]}:00+08:00`,
  };
}

async function sendPrivateError(
  interaction: SupportedInteraction,
  err: unknown,
): Promise<void> {
  const embed = formatBotErrorEmbed(err);
  if (interaction.deferred && !interaction.replied) {
    await interaction.editReply({ embeds: [embed], allowedMentions: SAFE_ALLOWED_MENTIONS });
  } else if (!interaction.replied && !interaction.deferred) {
    await interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
      allowedMentions: SAFE_ALLOWED_MENTIONS,
    });
  }
}

/**
 * Central Discord.js v14 interaction router for #intern-attendance.
 *
 * Lifecycle discipline:
 * - Button actions calling the Shared API defer privately (`MessageFlags.Ephemeral`)
 *   immediately before network I/O, then edit the deferred reply.
 * - `REQUEST_CORRECTION` calls `showModal` directly without deferring first.
 * - Modal submission defers privately, validates inputs, calls `/api/bot/corrections`
 *   with `discord:${interaction.id}`, and edits the private confirmation.
 * - Prevents double acknowledgment and isolates unexpected exceptions.
 */
async function sendPrivateDebounceNotice(
  interaction: SupportedInteraction,
  reason: "in_flight" | "debounced",
): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor(0xf47721)
    .setTitle(reason === "in_flight" ? "Request Already In Progress" : "Duplicate Click Ignored")
    .setDescription(
      reason === "in_flight"
        ? "Your previous request is still being processed. Please wait a moment for the confirmation reply."
        : "Your previous click was just processed. Please wait 3 seconds before clicking again.",
    )
    .setFooter({ text: "Tokimori · 時守 · HIRAIYA Attendance · Private Notice" });

  if (!interaction.replied && !interaction.deferred) {
    await interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
      allowedMentions: SAFE_ALLOWED_MENTIONS,
    });
  }
}

export async function handleAttendanceInteraction(
  interaction: SupportedInteraction,
  ctx: InteractionHandlerContext,
): Promise<void> {
  // Handle restricted #intern-approval-requests Approve/Deny buttons
  const isApproveBtn = interaction.customId.startsWith(APPROVAL_BUTTON_PREFIX.APPROVE);
  const isDenyBtn = interaction.customId.startsWith(APPROVAL_BUTTON_PREFIX.DENY);
  if (isApproveBtn || isDenyBtn) {
    if (
      !ctx.approvalChannelId ||
      interaction.guildId !== ctx.guildId ||
      interaction.channelId !== ctx.approvalChannelId
    ) {
      await sendPrivateError(
        interaction,
        new BotApiError({
          code: API_ERROR_CODES.FORBIDDEN,
          message: "Registration review actions are only permitted in the configured #intern-approval-requests channel.",
          statusCode: 403,
        }),
      );
      return;
    }
    const requestId = interaction.customId.slice(
      isApproveBtn ? APPROVAL_BUTTON_PREFIX.APPROVE.length : APPROVAL_BUTTON_PREFIX.DENY.length,
    );
    const decision = isApproveBtn ? "APPROVED" : "DENIED";
    try {
      if (!interaction.replied && !interaction.deferred) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      }
      if (!ctx.apiClient.submitRegistrationDecision) {
        throw new BotApiError({
          code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
          message: "Registration review API client is not configured.",
          statusCode: 503,
        });
      }
      const res: BotRegistrationDecisionResponse = await ctx.apiClient.submitRegistrationDecision({
        requestId,
        reviewerDiscordUserId: interaction.user.id,
        decision,
        idempotencyKey: `discord:${interaction.id}`,
      });
      await interaction.editReply({
        embeds: [formatRegistrationDecisionEmbed(res)],
        allowedMentions: SAFE_ALLOWED_MENTIONS,
      });
    } catch (err) {
      ctx.logError?.(err instanceof Error ? err.message : "Registration decision error");
      try {
        await sendPrivateError(interaction, err);
      } catch {
        // Ignore expired token
      }
    }
    return;
  }

  // Ignore unrelated components cleanly
  const knownIds: readonly string[] = [
    ...Object.values(ATTENDANCE_PANEL_IDS),
    CORRECTION_MODAL_IDS.MODAL,
  ];
  if (!knownIds.includes(interaction.customId)) {
    return;
  }

  // Enforce configured guild & #intern-attendance channel scope
  if (
    interaction.guildId !== ctx.guildId ||
    interaction.channelId !== ctx.attendanceChannelId
  ) {
    await sendPrivateError(
      interaction,
      new BotApiError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Attendance actions are only permitted inside the designated #intern-attendance channel.",
        statusCode: 403,
      }),
    );
    return;
  }

  const guard = ctx.debounceGuard;
  const userId = interaction.user.id;
  const actionId = interaction.customId;
  if (guard) {
    const attempt = guard.tryAcquire(userId, actionId);
    if (!attempt.allowed) {
      try {
        await sendPrivateDebounceNotice(interaction, attempt.reason);
      } catch {
        // Ignore expired Discord token
      }
      return;
    }
  }

  let succeeded = false;
  try {
    if (interaction.isButton()) {
      const btn = interaction as BotButtonInteraction;

      if (btn.customId === ATTENDANCE_PANEL_IDS.REQUEST_CORRECTION) {
        if (!btn.replied && !btn.deferred) {
          await btn.showModal(buildCorrectionRequestModal());
          succeeded = true;
        }
        return;
      }

      if (!btn.replied && !btn.deferred) {
        await btn.deferReply({ flags: MessageFlags.Ephemeral });
      }

      const idempotencyKey = `discord:${btn.id}`;
      const discordUserId = btn.user.id;

      if (btn.customId === ATTENDANCE_PANEL_IDS.TIME_IN) {
        try {
          const res = await ctx.apiClient.timeIn({ discordUserId, idempotencyKey });
          await btn.editReply({
            embeds: [formatTimeInEmbed(res)],
            allowedMentions: SAFE_ALLOWED_MENTIONS,
          });
        } catch (err) {
          if (err instanceof BotPendingOperationError) {
            const resolved = await resolvePendingOperation<BotTimeInResponse>({
              err,
              discordUserId,
              actionLabel: "Time In",
              ctx,
            });
            await btn.editReply({
              embeds: [
                resolved.kind === "SUCCEEDED"
                  ? formatTimeInEmbed(resolved.data)
                  : formatPendingOperationEmbed({
                      actionLabel: "Time In",
                      commandId: resolved.commandId,
                      state: resolved.state,
                      message: resolved.message,
                    }),
              ],
              allowedMentions: SAFE_ALLOWED_MENTIONS,
            });
          } else {
            throw err;
          }
        }
        succeeded = true;
        return;
      }

      if (btn.customId === ATTENDANCE_PANEL_IDS.TIME_OUT) {
        try {
          const res = await ctx.apiClient.timeOut({ discordUserId, idempotencyKey });
          await btn.editReply({
            embeds: [formatTimeOutEmbed(res)],
            allowedMentions: SAFE_ALLOWED_MENTIONS,
          });
        } catch (err) {
          if (err instanceof BotPendingOperationError) {
            const resolved = await resolvePendingOperation<BotTimeOutResponse>({
              err,
              discordUserId,
              actionLabel: "Time Out",
              ctx,
            });
            await btn.editReply({
              embeds: [
                resolved.kind === "SUCCEEDED"
                  ? formatTimeOutEmbed(resolved.data)
                  : formatPendingOperationEmbed({
                      actionLabel: "Time Out",
                      commandId: resolved.commandId,
                      state: resolved.state,
                      message: resolved.message,
                    }),
              ],
              allowedMentions: SAFE_ALLOWED_MENTIONS,
            });
          } else {
            throw err;
          }
        }
        succeeded = true;
        return;
      }

      if (btn.customId === ATTENDANCE_PANEL_IDS.MY_PROGRESS) {
        const res = await ctx.apiClient.getProgress(discordUserId);
        await btn.editReply({
          embeds: [formatProgressEmbed(res)],
          allowedMentions: SAFE_ALLOWED_MENTIONS,
        });
        succeeded = true;
        return;
      }

      const shiftEventMap: Partial<
        Record<
          string,
          {
            eventType:
              | "BREAK_OUT"
              | "LUNCH_BREAK_OUT"
              | "BREAK_1_OUT"
              | "BREAK_2_OUT"
              | "BREAK_IN"
              | "SESSION_PAUSE"
              | "SESSION_RESUME";
            label: string;
          }
        >
      > = {
        [ATTENDANCE_PANEL_IDS.LUNCH_BREAK_OUT]: {
          eventType: "LUNCH_BREAK_OUT",
          label: "Lunch Break (LB)",
        },
        [ATTENDANCE_PANEL_IDS.BREAK_1_OUT]: { eventType: "BREAK_1_OUT", label: "Break 1 (B1)" },
        [ATTENDANCE_PANEL_IDS.BREAK_2_OUT]: { eventType: "BREAK_2_OUT", label: "Break 2 (B2)" },
        [ATTENDANCE_PANEL_IDS.BREAK_OUT]: { eventType: "BREAK_OUT", label: "Break-Out" },
        [ATTENDANCE_PANEL_IDS.BREAK_IN]: { eventType: "BREAK_IN", label: "Break In" },
        [ATTENDANCE_PANEL_IDS.SESSION_PAUSE]: {
          eventType: "SESSION_PAUSE",
          label: "Session Pause",
        },
        [ATTENDANCE_PANEL_IDS.SESSION_RESUME]: {
          eventType: "SESSION_RESUME",
          label: "Session Resume",
        },
      };
      const shiftAction = shiftEventMap[btn.customId];
      if (shiftAction) {
        if (!ctx.apiClient.recordShiftEvent) {
          throw new BotApiError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: "Flexible shift actions are not configured on this bot client.",
            statusCode: 503,
          });
        }
        try {
          const res = await ctx.apiClient.recordShiftEvent({
            discordUserId,
            eventType: shiftAction.eventType,
            idempotencyKey,
          });
          await btn.editReply({
            embeds: [formatShiftEventEmbed(res)],
            allowedMentions: SAFE_ALLOWED_MENTIONS,
          });
        } catch (err) {
          if (err instanceof BotPendingOperationError) {
            const resolved = await resolvePendingOperation<BotShiftEventResponse>({
              err,
              discordUserId,
              actionLabel: shiftAction.label,
              ctx,
            });
            await btn.editReply({
              embeds: [
                resolved.kind === "SUCCEEDED"
                  ? formatShiftEventEmbed(resolved.data)
                  : formatPendingOperationEmbed({
                      actionLabel: shiftAction.label,
                      commandId: resolved.commandId,
                      state: resolved.state,
                      message: resolved.message,
                    }),
              ],
              allowedMentions: SAFE_ALLOWED_MENTIONS,
            });
          } else {
            throw err;
          }
        }
        succeeded = true;
        return;
      }
      return;
    }

    if (interaction.isModalSubmit()) {
      const modal = interaction as BotModalSubmitInteraction;
      if (modal.customId !== CORRECTION_MODAL_IDS.MODAL) return;

      if (!modal.replied && !modal.deferred) {
        await modal.deferReply({ flags: MessageFlags.Ephemeral });
      }

      const attendanceDate = modal.fields.getTextInputValue(CORRECTION_MODAL_IDS.DATE).trim();
      const rawType = modal.fields.getTextInputValue(CORRECTION_MODAL_IDS.TYPE).trim().toUpperCase();
      const targetSessionId =
        modal.fields.getTextInputValue(CORRECTION_MODAL_IDS.SESSION_REF).trim() || null;
      const proposedRaw = modal.fields.getTextInputValue(CORRECTION_MODAL_IDS.PROPOSED_TIMES);
      const reason = modal.fields.getTextInputValue(CORRECTION_MODAL_IDS.REASON).trim();

      if (!isValidIsoDate(attendanceDate)) {
        throw new BotApiError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Attendance date must be a valid `YYYY-MM-DD` date (e.g., `2027-01-18`).",
          statusCode: 400,
        });
      }

      const requestType = CORRECTION_TYPE_ALIASES[rawType];
      if (!requestType) {
        throw new BotApiError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message:
            "Request type must be one of `EDIT_TIME`, `ADD_MISSING_SESSION`, `RESOLVE_MISSING_OUT`, or `REMARK_UPDATE`.",
          statusCode: 400,
        });
      }

      if (reason.length < 10 || reason.length > 500) {
        throw new BotApiError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Reason must be between 10 and 500 characters.",
          statusCode: 400,
        });
      }

      if (targetSessionId && targetSessionId.length > 64) {
        throw new BotApiError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Session ID must be 64 characters or fewer.",
          statusCode: 400,
        });
      }

      const normalizedTargetSessionId =
        requestType === "ADD_MISSING_SESSION" ? null : targetSessionId;
      const proposed = parseProposedTimes(attendanceDate, proposedRaw, requestType);
      try {
        const res = await ctx.apiClient.submitCorrection({
          discordUserId: modal.user.id,
          idempotencyKey: `discord:${modal.id}`,
          attendanceDate,
          requestType,
          targetSessionId: normalizedTargetSessionId,
          proposedStartTimestamp: proposed.start,
          proposedEndTimestamp: proposed.end,
          reason,
        });

        await modal.editReply({
          embeds: [formatCorrectionConfirmationEmbed(res)],
          allowedMentions: SAFE_ALLOWED_MENTIONS,
        });
      } catch (err) {
        if (err instanceof BotPendingOperationError) {
          const resolved = await resolvePendingOperation<BotCorrectionResponse>({
            err,
            discordUserId: modal.user.id,
            actionLabel: "Correction Request",
            ctx,
          });
          await modal.editReply({
            embeds: [
              resolved.kind === "SUCCEEDED"
                ? formatCorrectionConfirmationEmbed(resolved.data)
                : formatPendingOperationEmbed({
                    actionLabel: "Correction Request",
                    commandId: resolved.commandId,
                    state: resolved.state,
                    message: resolved.message,
                  }),
            ],
            allowedMentions: SAFE_ALLOWED_MENTIONS,
          });
        } else {
          throw err;
        }
      }
      succeeded = true;
    }
  } catch (err) {
    ctx.logError?.(err instanceof Error ? err.message : "Unexpected interaction error");
    try {
      await sendPrivateError(interaction, err);
    } catch {
      // Never crash the bot process if Discord interaction token expired
    }
  } finally {
    guard?.release(userId, actionId, succeeded);
  }
}
