import { EmbedBuilder } from "discord.js";
import {
  API_ERROR_CODES,
  formatMinutesAsDuration,
  formatMinutesAsHours,
  formatSecondsAsHms,
  formatSecondsAsMmSs,
} from "@hiraiya/core";
import {
  BotApiError,
  type BotCorrectionResponse,
  type BotOperationState,
  type BotProgressResponse,
  type BotRegistrationDecisionResponse,
  type BotShiftEventResponse,
  type BotTimeInResponse,
  type BotTimeOutResponse,
} from "../api/client";

const COLORS = {
  SLATE: 0x354d5c,
  ORANGE: 0xf47721,
  SUCCESS: 0x1f7a4c,
  WARNING: 0xb45309,
  DANGER: 0xb91c1c,
} as const;

export function formatTimeInEmbed(res: BotTimeInResponse): EmbedBuilder {
  const shift = res.shift ?? null;
  const actualTimeIn = shift?.timeInTimestamp ?? res.session.originalStartTimestamp ?? res.session.startTimestamp;
  const officialTimeIn = shift?.officialTimeInTimestamp ?? res.session.startTimestamp;

  const embed = new EmbedBuilder()
    .setColor(res.requiresSupervisorApproval ? COLORS.WARNING : COLORS.SUCCESS)
    .setTitle("Time In Recorded")
    .addFields(
      { name: "Attendance Date", value: shift?.attributionDate ?? res.session.attendanceDate, inline: true },
      { name: "Actual Time In", value: actualTimeIn, inline: true },
      { name: "Official Rounded Time In", value: officialTimeIn, inline: true },
      { name: "Work Target", value: "08:00:00 (8h active)", inline: true },
      {
        name: "Estimated Completion",
        value: shift?.expectedCompletionTimestamp ?? "8h active from official start",
        inline: true,
      },
      { name: "Session ID", value: res.session.sessionId, inline: true },
      {
        name: "Break Eligibility",
        value: "B1 (15m) unlocks after 1h active work · B2 after B1 · LB (30m) after 3h active work",
        inline: false,
      },
    )
    .setFooter({ text: "Tokimori · 時守 (Keeper of Time) · HIRAIYA Private Confirmation" });

  if (res.requiresSupervisorApproval) {
    embed.setDescription(
      "Your session is active. Because today is a weekend or non-working holiday, hours will require supervisor approval before being credited.",
    );
  } else if (shift?.awaitingOfficialStart) {
    embed.setDescription(
      `Your attendance session is recorded. The 8-hour active countdown begins at your official rounded start (**${officialTimeIn}**).`,
    );
  } else {
    embed.setDescription(
      "Your flexible attendance shift is now active. Remember to click **Time Out** when you finish.",
    );
  }

  return embed;
}

export function formatTimeOutEmbed(res: BotTimeOutResponse): EmbedBuilder {
  const isPending = res.session.status === "PENDING_APPROVAL";
  const shift = res.shift ?? null;
  const todaySummary = res.dailySummaries.find(
    (d) => d.attendanceDate === (shift?.attributionDate ?? res.session.attendanceDate),
  );

  const embed = new EmbedBuilder()
    .setColor(isPending ? COLORS.WARNING : COLORS.SUCCESS)
    .setTitle(isPending ? "Time Out Recorded · Pending Approval" : "Time Out Recorded")
    .addFields(
      {
        name: "Actual Time In / Out",
        value: `${shift?.timeInTimestamp ?? res.session.originalStartTimestamp ?? res.session.startTimestamp} → ${shift?.timeOutTimestamp ?? res.session.originalEndTimestamp ?? res.session.endTimestamp ?? "—"}`,
        inline: false,
      },
      {
        name: "Official Time In / Out",
        value: `${shift?.officialTimeInTimestamp ?? res.session.startTimestamp} → ${shift?.officialTimeOutTimestamp ?? res.session.endTimestamp ?? "—"}`,
        inline: false,
      },
      {
        name: "Active Work Completed",
        value: shift
          ? formatSecondsAsHms(shift.activeWorkSeconds)
          : res.session.durationMinutes !== null
            ? formatMinutesAsDuration(res.session.durationMinutes)
            : "—",
        inline: true,
      },
    )
    .setFooter({ text: "Tokimori · 時守 (Keeper of Time) · HIRAIYA Private Confirmation" });

  if (shift) {
    embed.addFields(
      {
        name: "Break Breakdown",
        value: `LB ${formatSecondsAsMmSs(shift.breaks.lbConsumedSeconds)} · B1 ${formatSecondsAsMmSs(shift.breaks.b1ConsumedSeconds)} · B2 ${formatSecondsAsMmSs(shift.breaks.b2ConsumedSeconds)}`,
        inline: true,
      },
      {
        name: "Excess Break",
        value:
          shift.excessBreakSeconds > 0
            ? `+${formatSecondsAsHms(shift.excessBreakSeconds)}`
            : "00:00:00",
        inline: true,
      },
      { name: "Paused Duration", value: formatSecondsAsHms(shift.pausedSeconds), inline: true },
      {
        name: "Credited Hours",
        value: `${formatMinutesAsHours(shift.creditedMinutes)} h`,
        inline: true,
      },
    );
  } else if (todaySummary) {
    embed.addFields(
      {
        name: "Daily Rendered",
        value: `${formatMinutesAsHours(todaySummary.totalRenderedMinutes)} h`,
        inline: true,
      },
      {
        name: "Daily Break",
        value: `${formatMinutesAsHours(todaySummary.breakDeductionMinutes)} h`,
        inline: true,
      },
      {
        name: "Daily Credited",
        value: `${formatMinutesAsHours(todaySummary.creditedMinutes)} h`,
        inline: true,
      },
    );
  }

  if (isPending) {
    embed.setDescription(
      "Your weekend or holiday session has been saved as **Pending Supervisor Approval** and is not yet included in credited hours.",
    );
  }

  return embed;
}

export function formatProgressEmbed(res: BotProgressResponse): EmbedBuilder {
  const p = res.progress;
  const isCompleted = p !== null && p.remainingMinutes === 0;

  const embed = new EmbedBuilder()
    .setColor(isCompleted ? COLORS.ORANGE : COLORS.SLATE)
    .setTitle(isCompleted ? "Internship Requirement Fulfilled" : "My Internship Progress")
    .setFooter({ text: `Tokimori · 時守 · HIRAIYA Attendance · ${res.fullName}` });

  if (!p) {
    embed.setDescription(
      "No completed attendance summaries recorded yet. Click **Time In** to start your first session.",
    );
    return embed;
  }

  embed.addFields(
    { name: "Required Hours", value: `${formatMinutesAsHours(p.requiredMinutes)} h`, inline: true },
    {
      name: "Credited Hours",
      value: `${formatMinutesAsHours(p.totalCreditedMinutes)} h`,
      inline: true,
    },
    {
      name: "Remaining Hours",
      value: `${formatMinutesAsHours(p.remainingMinutes)} h`,
      inline: true,
    },
    { name: "Completion", value: `${p.completionPercent.toFixed(1)}%`, inline: true },
    {
      name: "Projected Completion",
      value: isCompleted ? "Completed" : (p.projectedCompletionDate ?? "Pending"),
      inline: true,
    },
    {
      name: "Active Session",
      value: res.activeSession ? `Active since ${res.activeSession.startTimestamp}` : "None",
      inline: true,
    },
  );

  if (res.openShift) {
    const s = res.openShift;
    const b = s.breaks;
    embed.addFields(
      { name: "Shift State", value: s.state, inline: true },
      { name: "Remaining Work", value: formatSecondsAsHms(s.remainingWorkSeconds), inline: true },
      {
        name: "Breaks Left (LB / B1 / B2)",
        value: b
          ? `${formatSecondsAsMmSs(b.lbRemainingSeconds)} / ${formatSecondsAsMmSs(b.b1RemainingSeconds)} / ${formatSecondsAsMmSs(b.b2RemainingSeconds)}${s.excessBreakSeconds > 0 ? ` (+${formatSecondsAsHms(s.excessBreakSeconds)} over)` : ""}`
          : formatSecondsAsHms(s.remainingBreakSeconds),
        inline: true,
      },
    );
  }

  const notices: string[] = [];
  if (isCompleted) {
    notices.push("Congratulations — you have fulfilled your required credited internship hours.");
  }
  if (p.flaggedSessionsCount > 0) {
    notices.push(
      `Warning: You have **${p.flaggedSessionsCount}** flagged session(s) missing a Time Out. Submit a correction request so your supervisor can review.`,
    );
  }
  if (notices.length > 0) {
    embed.setDescription(notices.join("\n"));
  }

  return embed;
}

export function formatShiftEventEmbed(res: BotShiftEventResponse): EmbedBuilder {
  const s = res.snapshot;
  const evType = res.event.eventType;
  const titleMap: Record<string, string> = {
    LUNCH_BREAK_OUT: "Lunch Break (LB) Started · Work Timer Frozen",
    BREAK_1_OUT: "Break 1 (B1) Started · Work Timer Frozen",
    BREAK_2_OUT: "Break 2 (B2) Started · Work Timer Frozen",
    BREAK_OUT: "Break Started · Work Timer Frozen",
    BREAK_IN: "Break Ended · Work Timer Resumed",
    SESSION_PAUSE: "Session Paused · Work Timer Frozen",
    SESSION_RESUME: "Session Resumed · Working",
  };
  const title = titleMap[evType] ?? "Shift Updated";
  const color =
    s.excessBreakSeconds > 0
      ? COLORS.WARNING
      : s.state === "WORKING"
        ? COLORS.SUCCESS
        : COLORS.ORANGE;

  const b = s.breaks;
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .addFields(
      { name: "Current State", value: s.state, inline: true },
      { name: "Active Work", value: formatSecondsAsHms(s.activeWorkSeconds), inline: true },
      { name: "Remaining Work", value: formatSecondsAsHms(s.remainingWorkSeconds), inline: true },
      {
        name: "LB (30m)",
        value: b
          ? `Used ${formatSecondsAsMmSs(b.lbConsumedSeconds)} · Left ${formatSecondsAsMmSs(b.lbRemainingSeconds)}`
          : "30:00",
        inline: true,
      },
      {
        name: "B1 (15m)",
        value: b
          ? `Used ${formatSecondsAsMmSs(b.b1ConsumedSeconds)} · Left ${formatSecondsAsMmSs(b.b1RemainingSeconds)}`
          : "15:00",
        inline: true,
      },
      {
        name: "B2 (15m)",
        value: b
          ? `Used ${formatSecondsAsMmSs(b.b2ConsumedSeconds)} · Left ${formatSecondsAsMmSs(b.b2RemainingSeconds)}`
          : "15:00",
        inline: true,
      },
      {
        name: "Excess Break",
        value: s.excessBreakSeconds > 0 ? `+${formatSecondsAsHms(s.excessBreakSeconds)}` : "00:00:00",
        inline: true,
      },
      { name: "Paused Total", value: formatSecondsAsHms(s.pausedSeconds), inline: true },
      {
        name: "Event Time (Actual)",
        value: res.event.eventTimestamp,
        inline: true,
      },
    )
    .setFooter({ text: "Tokimori · 時守 (Keeper of Time) · Authoritative Private Snapshot" });

  const notes: string[] = [];
  if (evType === "LUNCH_BREAK_OUT") {
    notes.push("Overflow sequence: `LB → B1 → B2 → Excess Break` (strict zero grace).");
  } else if (evType === "BREAK_1_OUT") {
    notes.push("Overflow sequence: `B1 → B2 → Excess Break` (short breaks never consume Lunch).");
  } else if (evType === "BREAK_2_OUT") {
    notes.push("Overflow sequence: `B2 → Excess Break` (short breaks never consume Lunch).");
  }

  if (s.excessBreakSeconds > 0) {
    notes.push(
      `Excess break recorded: **+${formatSecondsAsHms(s.excessBreakSeconds)}** (excluded from active work without double-deduction).`,
    );
  }
  if (s.targetMet) {
    notes.push("8-hour active work target reached (`08:00:00`). You may click **Time Out** whenever ready.");
  } else if (s.expectedCompletionTimestamp && s.state === "WORKING") {
    notes.push(`Updated estimated completion (if uninterrupted): \`${s.expectedCompletionTimestamp}\`.`);
  }
  if (notes.length > 0) {
    embed.setDescription(notes.join("\n"));
  }
  return embed;
}

export function formatRegistrationDecisionEmbed(res: BotRegistrationDecisionResponse): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(res.request.status === "APPROVED" ? COLORS.SUCCESS : COLORS.WARNING)
    .setTitle(`Registration Request ${res.request.status}`)
    .setDescription(
      res.request.status === "APPROVED"
        ? "Decision recorded. Complete the intern's verified profile fields in the Admin portal to activate access."
        : "Registration request has been denied and audited.",
    )
    .addFields(
      { name: "Request ID", value: `\`${res.request.requestId}\``, inline: true },
      { name: "Decision", value: res.request.status, inline: true },
      { name: "Reviewer", value: res.request.reviewedBy ?? "Authorized Reviewer", inline: true },
    )
    .setFooter({ text: "Tokimori · 時守 · HIRAIYA Onboarding · Private Audit Confirmation" });
}

export function formatPendingOperationEmbed(params: {
  actionLabel: string;
  commandId: string;
  state: BotOperationState;
  message?: string;
}): EmbedBuilder {
  const isAmbiguous = params.state === "AMBIGUOUS";
  return new EmbedBuilder()
    .setColor(isAmbiguous ? COLORS.WARNING : COLORS.ORANGE)
    .setTitle(
      isAmbiguous
        ? `${params.actionLabel} · Reconciliation Pending`
        : `${params.actionLabel} Accepted · Pending Confirmation`,
    )
    .setDescription(
      isAmbiguous
        ? params.message ??
            "Your request reached the writer, but Google Sheets confirmation is currently uncertain and pending automatic reconciliation. Do **not** submit a duplicate request; check **My Progress** or **My DTR** shortly."
        : params.message ??
            "Your request has been accepted and queued for authoritative Google Sheets persistence. It is **not yet confirmed** — please do **not** click again; check **My Progress** or **My DTR** in a moment to confirm.",
    )
    .addFields(
      { name: "Operation ID", value: `\`${params.commandId}\``, inline: true },
      { name: "Current Status", value: params.state, inline: true },
    )
    .setFooter({ text: "Tokimori · 時守 · HIRAIYA Attendance · Private Status Notice" });
}

export function formatCorrectionConfirmationEmbed(res: BotCorrectionResponse): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.SLATE)
    .setTitle("Correction Request Submitted")
    .setDescription(
      "Your request has been queued for your assigned supervisor. Attendance records are updated only after supervisor review.",
    )
    .addFields(
      { name: "Request ID", value: res.request.requestId, inline: true },
      { name: "Attendance Date", value: res.request.attendanceDate, inline: true },
      { name: "Status", value: res.request.status, inline: true },
    )
    .setFooter({ text: "Tokimori · 時守 · HIRAIYA Attendance · Private Confirmation" });
}

/**
 * Centralized error translator mapping backend ApiErrorCode values to concise,
 * actionable user-facing Discord messages without leaking internal details.
 */
export function formatBotErrorEmbed(err: unknown): EmbedBuilder {
  let title = "Unable to Complete Request";
  let description =
    "The attendance service is temporarily unavailable. Please try again in a moment.";
  let color: number = COLORS.DANGER;

  if (err instanceof BotApiError) {
    switch (err.code) {
      case API_ERROR_CODES.DUPLICATE_TIME_IN:
        title = "Active Session Already Open";
        description =
          "You already have an active attendance session. Click **Time Out** to close it first, or submit a correction request.";
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.NO_ACTIVE_SESSION:
        title = "No Active Session Found";
        description =
          "No active attendance session was found to close. Click **Time In** first, or submit a correction request if you missed a clock-in.";
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.UNRESOLVED_FLAGGED_SESSION:
        title = "Previous Session Requires Correction";
        description =
          "Your previous attendance session is flagged for a missing Time Out. Submit a **Request Correction** or contact your supervisor before clocking in again.";
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.UNREGISTERED_DISCORD_USER:
        title = "Account Not Registered";
        description =
          "Your Discord account is not registered as an active HIRAIYA intern. Contact your HIRAIYA Administrator to provision access.";
        break;
      case API_ERROR_CODES.RATE_LIMITED:
        title = "Too Many Requests";
        description = "You are sending requests too quickly. Please wait a few seconds and try again.";
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.VALIDATION_ERROR:
        title = "Invalid Request Details";
        description = err.message;
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.BREAK_2_REQUIRES_BREAK_1:
        title = "Break 2 Currently Unavailable";
        description = err.message;
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.BREAK_NOT_ELIGIBLE:
      case API_ERROR_CODES.BREAK_EXHAUSTED:
        title = "Break Currently Unavailable";
        description = err.message;
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.INVALID_ROUNDED_INTERVAL:
        title = "Official Shift Interval Conflict";
        description = err.message;
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.INVALID_SHIFT_TRANSITION:
      case API_ERROR_CODES.SHIFT_ALREADY_OPEN:
      case API_ERROR_CODES.NO_OPEN_SHIFT:
        title = "Invalid Shift Action";
        description = err.message;
        color = COLORS.WARNING;
        break;
      case API_ERROR_CODES.SELF_APPROVAL_FORBIDDEN:
        title = "Self-Approval Not Allowed";
        description = err.message;
        color = COLORS.DANGER;
        break;
      case API_ERROR_CODES.FORBIDDEN:
        title = "Not Authorized";
        description = err.message;
        color = COLORS.DANGER;
        break;
      case API_ERROR_CODES.IDEMPOTENCY_CONFLICT:
        title = "Duplicate Request Conflict";
        description =
          "This request could not be processed because a conflicting operation was already recorded.";
        color = COLORS.WARNING;
        break;
      default:
        description =
          "The attendance service is temporarily unavailable. Please try again shortly.";
    }
  }

  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: "Tokimori · 時守 · HIRAIYA Attendance · Private Notice" });
}
