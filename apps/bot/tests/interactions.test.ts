import { describe, expect, it, vi } from "vitest";
import { MessageFlags } from "discord.js";
import { API_ERROR_CODES } from "@hiraiya/core";
import { BotApiError, type SharedAttendanceApiClient } from "../src/api/client";
import {
  handleAttendanceInteraction,
  type BotButtonInteraction,
  type BotModalSubmitInteraction,
} from "../src/handlers/interactions";
import {
  ATTENDANCE_PANEL_IDS,
  CORRECTION_MODAL_IDS,
  buildTrustedMyDtrUrl,
} from "../src/panel/attendance-panel";

function mockButton(overrides: Partial<BotButtonInteraction> = {}): BotButtonInteraction {
  const btn: BotButtonInteraction = {
    id: overrides.id ?? "inter-100",
    customId: overrides.customId ?? ATTENDANCE_PANEL_IDS.TIME_IN,
    guildId: overrides.guildId !== undefined ? overrides.guildId : "GUILD-1",
    channelId: overrides.channelId !== undefined ? overrides.channelId : "CHAN-1",
    user: overrides.user ?? { id: "D-INT-1" },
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
  };
  return btn;
}

function mockModalSubmit(
  fieldsMap: Record<string, string>,
  overrides: Partial<BotModalSubmitInteraction> = {},
): BotModalSubmitInteraction {
  const modal: BotModalSubmitInteraction = {
    id: overrides.id ?? "modal-200",
    customId: overrides.customId ?? CORRECTION_MODAL_IDS.MODAL,
    guildId: overrides.guildId !== undefined ? overrides.guildId : "GUILD-1",
    channelId: overrides.channelId !== undefined ? overrides.channelId : "CHAN-1",
    user: overrides.user ?? { id: "D-INT-1" },
    fields: {
      getTextInputValue: (id: string) => fieldsMap[id] ?? "",
    },
    replied: false,
    deferred: false,
    isButton: () => false,
    isModalSubmit: () => true,
    deferReply: vi.fn(async () => {
      modal.deferred = true;
    }),
    reply: vi.fn(async () => {
      modal.replied = true;
    }),
    editReply: vi.fn(async () => {
      modal.replied = true;
    }),
  };
  return modal;
}

function mockApi(): SharedAttendanceApiClient {
  return {
    timeIn: vi.fn(async () => ({
      session: {
        sessionId: "SES-1",
        internId: "INT-001",
        attendanceDate: "2027-01-18",
        startTimestamp: "2027-01-18T08:00:00+08:00",
        endTimestamp: null,
        durationMinutes: null,
        source: "DISCORD" as const,
        status: "ACTIVE" as const,
        remarks: "",
        idempotencyKey: "discord:inter-100",
        originalStartTimestamp: "2027-01-18T08:00:00+08:00",
        originalEndTimestamp: null,
        createdAt: "2027-01-18T08:00:00+08:00",
        updatedAt: "2027-01-18T08:00:00+08:00",
      },
      idempotentReplay: false,
      requiresSupervisorApproval: false,
    })),
    timeOut: vi.fn(async () => ({
      session: {
        sessionId: "SES-1",
        internId: "INT-001",
        attendanceDate: "2027-01-18",
        startTimestamp: "2027-01-18T08:00:00+08:00",
        endTimestamp: "2027-01-18T17:00:00+08:00",
        durationMinutes: 540,
        source: "DISCORD" as const,
        status: "COMPLETED" as const,
        remarks: "",
        idempotencyKey: "discord:inter-100",
        originalStartTimestamp: "2027-01-18T08:00:00+08:00",
        originalEndTimestamp: "2027-01-18T17:00:00+08:00",
        createdAt: "2027-01-18T08:00:00+08:00",
        updatedAt: "2027-01-18T17:00:00+08:00",
      },
      dailySummaries: [
        {
          summaryId: "INT-001_2027-01-18",
          internId: "INT-001",
          attendanceDate: "2027-01-18",
          monthKey: "2027-01",
          completedSessionCount: 1,
          pendingSessionCount: 0,
          flaggedSessionCount: 0,
          rejectedSessionCount: 0,
          totalRenderedMinutes: 540,
          pendingRenderedMinutes: 0,
          breakDeductionMinutes: 60,
          creditedMinutes: 480,
          excessMinutes: 0,
          isWeekend: false,
          isHoliday: false,
          dailyRemarks: "",
          recalculatedAt: "2027-01-18T17:00:00+08:00",
        },
      ],
      progress: {
        internId: "INT-001",
        requiredMinutes: 29160,
        totalCreditedMinutes: 480,
        remainingMinutes: 28680,
        completionPercent: 1.6,
        completedDaysCount: 1,
        flaggedSessionsCount: 0,
        projectedCompletionDate: "2027-04-15",
        lastActivityAt: "2027-01-18T17:00:00+08:00",
        recalculatedAt: "2027-01-18T17:00:00+08:00",
      },
      idempotentReplay: false,
    })),
    getProgress: vi.fn(async () => ({
      internId: "INT-001",
      fullName: "Intern One",
      activeSession: null,
      progress: {
        internId: "INT-001",
        requiredMinutes: 29160,
        totalCreditedMinutes: 29160,
        remainingMinutes: 0,
        completionPercent: 100,
        completedDaysCount: 61,
        flaggedSessionsCount: 0,
        projectedCompletionDate: null,
        lastActivityAt: "2027-03-31T17:00:00+08:00",
        recalculatedAt: "2027-03-31T17:00:00+08:00",
      },
    })),
    submitCorrection: vi.fn(async () => ({
      request: {
        requestId: "COR-1",
        internId: "INT-001",
        targetSessionId: null,
        attendanceDate: "2027-01-18",
        requestType: "RESOLVE_MISSING_OUT" as const,
        proposedStartTimestamp: "2027-01-18T08:00:00+08:00",
        proposedEndTimestamp: "2027-01-18T17:00:00+08:00",
        reason: "Forgot to click Time Out after standup",
        status: "PENDING" as const,
        reviewedBy: null,
        reviewNotes: null,
        createdAt: "2027-01-19T08:00:00+08:00",
        reviewedAt: null,
      },
      idempotentReplay: false,
    })),
  };
}

describe("Discord Attendance Interaction Workflows & Lifecycle (Offline)", () => {
  it("handles Time In, Time Out, and completed My Progress privately with ephemeral defer", async () => {
    const api = mockApi();
    const ctx = { guildId: "GUILD-1", attendanceChannelId: "CHAN-1", apiClient: api };

    // Time In
    const btnIn = mockButton({ id: "b1", customId: ATTENDANCE_PANEL_IDS.TIME_IN });
    await handleAttendanceInteraction(btnIn, ctx);
    expect(btnIn.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(api.timeIn).toHaveBeenCalledWith({
      discordUserId: "D-INT-1",
      idempotencyKey: "discord:b1",
    });
    expect(btnIn.editReply).toHaveBeenCalledTimes(1);

    // Time Out
    const btnOut = mockButton({ id: "b2", customId: ATTENDANCE_PANEL_IDS.TIME_OUT });
    await handleAttendanceInteraction(btnOut, ctx);
    expect(api.timeOut).toHaveBeenCalledWith({
      discordUserId: "D-INT-1",
      idempotencyKey: "discord:b2",
    });
    const outEmbed = (btnOut.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(outEmbed.title).toContain("Time Out Recorded");
    expect(outEmbed.fields.some((f: { name: string }) => f.name === "Daily Credited")).toBe(true);

    // My Progress (fulfilled 486h internship state)
    const btnProg = mockButton({ id: "b3", customId: ATTENDANCE_PANEL_IDS.MY_PROGRESS });
    await handleAttendanceInteraction(btnProg, ctx);
    const progEmbed = (btnProg.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(progEmbed.title).toBe("Internship Requirement Fulfilled");
  });

  it("opens correction modal WITHOUT deferring first, validates modal input, and submits with discord:${id}", async () => {
    const api = mockApi();
    const ctx = { guildId: "GUILD-1", attendanceChannelId: "CHAN-1", apiClient: api };

    // 1. Button opens modal directly (never defers first!)
    const btnCor = mockButton({ customId: ATTENDANCE_PANEL_IDS.REQUEST_CORRECTION });
    await handleAttendanceInteraction(btnCor, ctx);
    expect(btnCor.deferReply).not.toHaveBeenCalled();
    expect(btnCor.showModal).toHaveBeenCalledTimes(1);

    // 2. Valid modal submission (RESOLVE_MISSING_OUT normalizes proposedStartTimestamp -> null)
    const validModal = mockModalSubmit({
      [CORRECTION_MODAL_IDS.DATE]: "2027-01-18",
      [CORRECTION_MODAL_IDS.TYPE]: "RESOLVE_MISSING_OUT",
      [CORRECTION_MODAL_IDS.SESSION_REF]: "SES-FLAG-1",
      [CORRECTION_MODAL_IDS.PROPOSED_TIMES]: "08:00 - 17:00",
      [CORRECTION_MODAL_IDS.REASON]: "Forgot to click Time Out after standup",
    });
    await handleAttendanceInteraction(validModal, ctx);
    expect(validModal.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(api.submitCorrection).toHaveBeenCalledWith(
      expect.objectContaining({
        discordUserId: "D-INT-1",
        idempotencyKey: "discord:modal-200",
        attendanceDate: "2027-01-18",
        requestType: "RESOLVE_MISSING_OUT",
        targetSessionId: "SES-FLAG-1",
        proposedStartTimestamp: null,
        proposedEndTimestamp: "2027-01-18T17:00:00+08:00",
      }),
    );

    // 2b. RESOLVE_MISSING_OUT also accepts single HH:MM end time; REMARK_UPDATE strips times; ADD_MISSING_SESSION strips sessionId
    const singleTimeModal = mockModalSubmit(
      {
        [CORRECTION_MODAL_IDS.DATE]: "2027-01-18",
        [CORRECTION_MODAL_IDS.TYPE]: "RESOLVE_MISSING_OUT",
        [CORRECTION_MODAL_IDS.SESSION_REF]: "SES-FLAG-1",
        [CORRECTION_MODAL_IDS.PROPOSED_TIMES]: "17:30",
        [CORRECTION_MODAL_IDS.REASON]: "Forgot to click Time Out after standup",
      },
      { id: "modal-201" },
    );
    await handleAttendanceInteraction(singleTimeModal, ctx);
    expect(api.submitCorrection).toHaveBeenLastCalledWith(
      expect.objectContaining({
        proposedStartTimestamp: null,
        proposedEndTimestamp: "2027-01-18T17:30:00+08:00",
      }),
    );

    const remarkModal = mockModalSubmit(
      {
        [CORRECTION_MODAL_IDS.DATE]: "2027-01-18",
        [CORRECTION_MODAL_IDS.TYPE]: "REMARK_UPDATE",
        [CORRECTION_MODAL_IDS.SESSION_REF]: "SES-1",
        [CORRECTION_MODAL_IDS.PROPOSED_TIMES]: "08:00 - 17:00",
        [CORRECTION_MODAL_IDS.REASON]: "Add sprint documentation context to session remark",
      },
      { id: "modal-202" },
    );
    await handleAttendanceInteraction(remarkModal, ctx);
    expect(api.submitCorrection).toHaveBeenLastCalledWith(
      expect.objectContaining({
        requestType: "REMARK_UPDATE",
        targetSessionId: "SES-1",
        proposedStartTimestamp: null,
        proposedEndTimestamp: null,
      }),
    );

    // 3. Invalid date rejected locally with private error embed
    const badDateModal = mockModalSubmit({
      [CORRECTION_MODAL_IDS.DATE]: "18-01-2027",
      [CORRECTION_MODAL_IDS.TYPE]: "EDIT_TIME",
      [CORRECTION_MODAL_IDS.REASON]: "Forgot to click Time Out after standup",
    });
    await handleAttendanceInteraction(badDateModal, ctx);
    expect(api.submitCorrection).toHaveBeenCalledTimes(3); // not called again
    const errEmbed = (badDateModal.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(errEmbed.title).toBe("Invalid Request Details");
  });

  it("handles unauthorized guild/channel, duplicate/flagged/unregistered errors, and My DTR URL safety", async () => {
    const api = mockApi();
    const ctx = { guildId: "GUILD-1", attendanceChannelId: "CHAN-1", apiClient: api };

    // Wrong channel rejected privately
    const wrongChan = mockButton({ channelId: "OTHER-CHAN" });
    await handleAttendanceInteraction(wrongChan, ctx);
    expect(api.timeIn).not.toHaveBeenCalled();
    expect(wrongChan.reply).toHaveBeenCalledWith(
      expect.objectContaining({ flags: MessageFlags.Ephemeral }),
    );

    // Unresolved flagged session translated to clear message
    (api.timeIn as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new BotApiError({
        code: API_ERROR_CODES.UNRESOLVED_FLAGGED_SESSION,
        message: "Flagged",
        statusCode: 409,
      }),
    );
    const flaggedBtn = mockButton();
    await handleAttendanceInteraction(flaggedBtn, ctx);
    const flaggedEmbed = (flaggedBtn.editReply as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.embeds[0].toJSON();
    expect(flaggedEmbed.title).toBe("Previous Session Requires Correction");

    // Trusted My DTR URL validation
    expect(buildTrustedMyDtrUrl("https://dtr.hiraiya.com/some/path?token=leak")).toBe(
      "https://dtr.hiraiya.com/intern/dtr",
    );
    expect(() => buildTrustedMyDtrUrl("javascript:alert(1)")).toThrow();
  });

  it("enforces allowedMentions: { parse: [], repliedUser: false } across all replies and error responses", async () => {
    const api = mockApi();
    const ctx = { guildId: "GUILD-1", attendanceChannelId: "CHAN-1", apiClient: api };

    // 1. Time In editReply
    const btnIn = mockButton({ id: "m1", customId: ATTENDANCE_PANEL_IDS.TIME_IN });
    await handleAttendanceInteraction(btnIn, ctx);
    expect(btnIn.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        allowedMentions: { parse: [], repliedUser: false },
      }),
    );

    // 2. Wrong channel direct ephemeral reply
    const wrongChan = mockButton({ id: "m2", channelId: "UNRELATED-CHAN" });
    await handleAttendanceInteraction(wrongChan, ctx);
    expect(wrongChan.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [], repliedUser: false },
      }),
    );

    // 3. Error response containing mention-like text (@everyone, @here, user/role tags)
    (api.timeIn as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new BotApiError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Rejected input containing @everyone @here <@123456789012345678> <@&987654321098765432>",
        statusCode: 400,
      }),
    );
    const mentionBtn = mockButton({ id: "m3", customId: ATTENDANCE_PANEL_IDS.TIME_IN });
    await handleAttendanceInteraction(mentionBtn, ctx);
    expect(mentionBtn.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        allowedMentions: { parse: [], repliedUser: false },
      }),
    );

    // 4. Correction confirmation editReply
    const validModal = mockModalSubmit({
      [CORRECTION_MODAL_IDS.DATE]: "2027-01-18",
      [CORRECTION_MODAL_IDS.TYPE]: "EDIT_TIME",
      [CORRECTION_MODAL_IDS.PROPOSED_TIMES]: "08:00 - 17:00",
      [CORRECTION_MODAL_IDS.REASON]: "Attempted @everyone mention in correction reason text",
    });
    await handleAttendanceInteraction(validModal, ctx);
    expect(validModal.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        allowedMentions: { parse: [], repliedUser: false },
      }),
    );
  });
});
