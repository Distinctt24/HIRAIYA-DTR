import { describe, expect, it, vi } from "vitest";
import { API_ERROR_CODES } from "@hiraiya/core";
import {
  BotApiError,
  BotPendingOperationError,
  type SharedAttendanceApiClient,
} from "../src/api/client";
import {
  handleAttendanceInteraction,
  type BotButtonInteraction,
} from "../src/handlers/interactions";
import {
  APPROVAL_BUTTON_PREFIX,
  ATTENDANCE_PANEL_IDS,
  buildAttendancePanelPayload,
  buildRegistrationApprovalPayload,
} from "../src/panel/attendance-panel";

function mockBtn(overrides: Partial<BotButtonInteraction>): BotButtonInteraction {
  const btn: BotButtonInteraction = {
    id: "btn-1",
    customId: ATTENDANCE_PANEL_IDS.BREAK_OUT,
    guildId: "GUILD-1",
    channelId: "CHAN-ATT",
    user: { id: "D-USER-1" },
    replied: false,
    deferred: false,
    isButton: () => true,
    isModalSubmit: () => false,
    deferReply: vi.fn(async () => {
      btn.deferred = true;
    }),
    reply: vi.fn(async () => {
      btn.replied = true;
    }),
    editReply: vi.fn(async () => {
      btn.replied = true;
    }),
    showModal: vi.fn(async () => {
      btn.replied = true;
    }),
    ...overrides,
  };
  return btn;
}

describe("Tokimori 11-Action Flexible Shift Panel & Discord Onboarding Approval Workflow", () => {
  it("renders all 11 attendance actions in 4 Discord-compliant ActionRows with native My DTR link", () => {
    const payload = buildAttendancePanelPayload("https://hiraiya-dtr-staging.vercel.app");
    expect(payload.components).toHaveLength(4);
    const allButtons = payload.components.flatMap((row) => row.toJSON().components);
    expect(allButtons).toHaveLength(11);
    const labels = allButtons.map((b) => ("label" in b ? b.label : ""));
    expect(labels).toEqual([
      "Time In",
      "Time Out",
      "My Progress",
      "LB · 30m",
      "B1 · 15m",
      "B2 · 15m",
      "Break In",
      "Session Pause",
      "Session Resume",
      "Request Correction",
      "My DTR",
    ]);
  });

  it("handles Break-Out with authoritative timer snapshot and honest HTTP 202 pending UX without faking success", async () => {
    const api: SharedAttendanceApiClient = {
      timeIn: vi.fn(),
      timeOut: vi.fn(),
      getProgress: vi.fn(),
      submitCorrection: vi.fn(),
      recordShiftEvent: vi.fn(async () => ({
        event: {
          eventId: "SEV-1",
          shiftId: "SHF-1",
          internId: "INT-001",
          attributionDate: "2026-12-23",
          eventType: "BREAK_OUT" as const,
          eventTimestamp: "2026-12-24T01:00:00+08:00",
          resultingState: "ON_BREAK" as const,
          source: "DISCORD" as const,
          idempotencyKey: "discord:b1",
          notes: "",
          createdAt: "2026-12-24T01:00:00+08:00",
        },
        snapshot: {
          shiftId: "SHF-1",
          internId: "INT-001",
          attributionDate: "2026-12-23",
          policyVersion: "TOKIMORI_FLEXIBLE_V2" as const,
          state: "ON_BREAK" as const,
          timeInTimestamp: "2026-12-23T21:00:00+08:00",
          officialTimeInTimestamp: "2026-12-23T21:00:00+08:00",
          timeOutTimestamp: null,
          officialTimeOutTimestamp: null,
          lastEventTimestamp: "2026-12-24T01:00:00+08:00",
          isOvernight: true,
          awaitingOfficialStart: false,
          secondsUntilOfficialStart: 0,
          requiresSupervisorApproval: false,
          activeWorkSeconds: 14_400,
          remainingWorkSeconds: 14_400,
          excessWorkSeconds: 0,
          breakSeconds: 0,
          remainingBreakSeconds: 3_600,
          excessBreakSeconds: 0,
          breaks: {
            lbAllowanceSeconds: 1_800,
            lbConsumedSeconds: 0,
            lbRemainingSeconds: 1_800,
            b1AllowanceSeconds: 900,
            b1ConsumedSeconds: 0,
            b1RemainingSeconds: 900,
            b2AllowanceSeconds: 900,
            b2ConsumedSeconds: 0,
            b2RemainingSeconds: 900,
            totalAllowanceSeconds: 3_600,
            totalConsumedSeconds: 0,
            totalRemainingSeconds: 3_600,
            excessBreakSeconds: 0,
          },
          breakEligibility: {
            b1Available: false,
            b1Reason: "Already on break.",
            b2Available: false,
            b2Reason: "Already on break.",
            lbAvailable: false,
            lbReason: "Already on break.",
            secondsUntilB1Unlock: 0,
            secondsUntilLbUnlock: 0,
          },
          activeBreakType: "B1" as const,
          activeOverflowBucket: "B1" as const,
          activeBreakElapsedSeconds: 0,
          activeBreakRemainingBeforeExcessSeconds: 1_800,
          pausedSeconds: 0,
          creditedSeconds: 14_400,
          renderedMinutes: 240,
          breakMinutes: 0,
          excessBreakMinutes: 0,
          pausedMinutes: 0,
          creditedMinutes: 240,
          excessWorkMinutes: 0,
          targetMet: false,
          expectedCompletionTimestamp: null,
          intervals: [],
          events: [],
        },
        idempotentReplay: false,
      })),
    };

    const btn = mockBtn({ id: "b1", customId: ATTENDANCE_PANEL_IDS.BREAK_1_OUT });
    await handleAttendanceInteraction(btn, {
      guildId: "GUILD-1",
      attendanceChannelId: "CHAN-ATT",
      apiClient: api,
    });
    const embed = (btn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(embed.title).toBe("Break Started · Work Timer Frozen");
    expect(JSON.stringify(embed.fields)).toContain("04:00:00");

    // B2 rejected when B1 still remains
    (api.recordShiftEvent as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new BotApiError({
        code: API_ERROR_CODES.BREAK_2_REQUIRES_BREAK_1,
        message: "You must fully consume your Break 1 allowance before starting Break 2.",
        statusCode: 409,
      }),
    );
    const b2Btn = mockBtn({ id: "b2-reject", customId: ATTENDANCE_PANEL_IDS.BREAK_2_OUT });
    await handleAttendanceInteraction(b2Btn, {
      guildId: "GUILD-1",
      attendanceChannelId: "CHAN-ATT",
      apiClient: api,
    });
    const b2Err = (b2Btn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(b2Err.title).toBe("Break 2 Currently Unavailable");

    // HTTP 202 pending confirmation on Session Pause
    (api.recordShiftEvent as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new BotPendingOperationError({
        commandId: "CMD-99998888-7777-6666-5555-444433332222",
        operationState: "QUEUED",
        statusUrl: "/api/operations/CMD-99998888-7777-6666-5555-444433332222",
        message: "Queued for PC writer.",
      }),
    );
    const pauseBtn = mockBtn({ id: "b2", customId: ATTENDANCE_PANEL_IDS.SESSION_PAUSE });
    await handleAttendanceInteraction(pauseBtn, {
      guildId: "GUILD-1",
      attendanceChannelId: "CHAN-ATT",
      apiClient: api,
      pendingPollAttempts: 0,
    });
    const pendEmbed = (pauseBtn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(pendEmbed.title).toBe("Session Pause Accepted · Pending Confirmation");
  });

  it("enforces restricted #intern-approval-requests channel, privacy-safe approval card, and self-approval rejection", async () => {
    const card = buildRegistrationApprovalPayload({
      requestId: "REG-1234",
      discordUserId: "7770001",
      discordUsername: "applicant",
      guildNickname: "Applicant Nick",
      matchedRoleIds: ["ROLE-INT"],
      createdAt: "2026-12-23T12:00:00.000Z",
    });
    const cardJson = JSON.stringify(card.embeds[0]!.toJSON());
    expect(cardJson).toContain("REG-1234");
    expect(cardJson).not.toContain("school");

    const api: SharedAttendanceApiClient = {
      timeIn: vi.fn(),
      timeOut: vi.fn(),
      getProgress: vi.fn(),
      submitCorrection: vi.fn(),
      submitRegistrationDecision: vi.fn(async () => {
        throw new BotApiError({
          code: API_ERROR_CODES.SELF_APPROVAL_FORBIDDEN,
          message: "Self-approval is strictly forbidden.",
          statusCode: 403,
        });
      }),
    };

    // Wrong channel rejected!
    const wrongChanBtn = mockBtn({
      customId: `${APPROVAL_BUTTON_PREFIX.APPROVE}REG-1234`,
      channelId: "CHAN-ATT",
    });
    await handleAttendanceInteraction(wrongChanBtn, {
      guildId: "GUILD-1",
      attendanceChannelId: "CHAN-ATT",
      approvalChannelId: "CHAN-APPROVAL",
      apiClient: api,
    });
    expect(api.submitRegistrationDecision).not.toHaveBeenCalled();

    // Configured approval channel -> server rejects self-approval cleanly
    const selfBtn = mockBtn({
      customId: `${APPROVAL_BUTTON_PREFIX.APPROVE}REG-1234`,
      channelId: "CHAN-APPROVAL",
    });
    await handleAttendanceInteraction(selfBtn, {
      guildId: "GUILD-1",
      attendanceChannelId: "CHAN-ATT",
      approvalChannelId: "CHAN-APPROVAL",
      apiClient: api,
    });
    const errEmbed = (selfBtn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(errEmbed.title).toBe("Self-Approval Not Allowed");
  });
});
