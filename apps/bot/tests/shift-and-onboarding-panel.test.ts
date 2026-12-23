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

describe("JOEY 9-Action Flexible Shift Panel & Discord Onboarding Approval Workflow", () => {
  it("renders all 9 attendance actions in 3 Discord-compliant ActionRows with native My DTR link", () => {
    const payload = buildAttendancePanelPayload("https://hiraiya-dtr-staging.vercel.app");
    expect(payload.components).toHaveLength(3);
    const allButtons = payload.components.flatMap((row) => row.toJSON().components);
    expect(allButtons).toHaveLength(9);
    const labels = allButtons.map((b) => ("label" in b ? b.label : ""));
    expect(labels).toEqual([
      "Time In",
      "Time Out",
      "Break-Out",
      "Break-In",
      "Session Pause",
      "Session Resume",
      "My Progress",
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
          state: "ON_BREAK" as const,
          timeInTimestamp: "2026-12-23T21:00:00+08:00",
          timeOutTimestamp: null,
          lastEventTimestamp: "2026-12-24T01:00:00+08:00",
          isOvernight: true,
          requiresSupervisorApproval: false,
          activeWorkSeconds: 14_400,
          remainingWorkSeconds: 14_400,
          excessWorkSeconds: 0,
          breakSeconds: 0,
          remainingBreakSeconds: 3_600,
          excessBreakSeconds: 0,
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

    const btn = mockBtn({ id: "b1", customId: ATTENDANCE_PANEL_IDS.BREAK_OUT });
    await handleAttendanceInteraction(btn, {
      guildId: "GUILD-1",
      attendanceChannelId: "CHAN-ATT",
      apiClient: api,
    });
    const embed = (btn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(embed.title).toBe("Break Started · Work Timer Paused");
    expect(JSON.stringify(embed.fields)).toContain("04:00:00");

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
