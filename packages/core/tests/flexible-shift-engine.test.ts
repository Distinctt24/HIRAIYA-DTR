import { describe, expect, it } from "vitest";
import {
  SHIFT_BREAK_ALLOWANCE_SECONDS,
  SHIFT_WORK_TARGET_SECONDS,
  canReviewRegistrationRequest,
  formatSecondsAsHms,
  hasAccountPermission,
  reconstructShiftSnapshot,
  validateShiftTransition,
  type ShiftEvent,
} from "../src/index";

function makeEvent(
  idx: number,
  eventType: ShiftEvent["eventType"],
  resultingState: ShiftEvent["resultingState"],
  eventTimestamp: string,
  attributionDate = "2026-12-23",
): ShiftEvent {
  return {
    eventId: `SEV-${idx}`,
    shiftId: "SHF-001",
    internId: "INT-001",
    attributionDate,
    eventType,
    eventTimestamp,
    resultingState,
    source: "DISCORD",
    idempotencyKey: `idem-${idx}`,
    notes: "",
    createdAt: eventTimestamp,
  };
}

describe("Flexible Shift Attendance Engine (Parts 4–8)", () => {
  it("computes the Dec 23 9:00 PM -> Dec 24 6:00 AM overnight shift with exact 28,800s work, 3,600s break, 0 overage, and Dec 23 attribution", () => {
    const events: ShiftEvent[] = [
      makeEvent(1, "TIME_IN", "WORKING", "2026-12-23T21:00:00+08:00", "2026-12-23"),
      makeEvent(2, "BREAK_OUT", "ON_BREAK", "2026-12-24T01:00:00+08:00", "2026-12-23"),
      makeEvent(3, "BREAK_IN", "WORKING", "2026-12-24T02:00:00+08:00", "2026-12-23"),
      makeEvent(4, "TIME_OUT", "CLOSED", "2026-12-24T06:00:00+08:00", "2026-12-23"),
    ];

    const snap = reconstructShiftSnapshot(events, "2026-12-24T06:00:00+08:00")!;
    expect(snap.state).toBe("CLOSED");
    expect(snap.attributionDate).toBe("2026-12-23");
    expect(snap.isOvernight).toBe(true);
    expect(snap.activeWorkSeconds).toBe(SHIFT_WORK_TARGET_SECONDS); // 28,800s
    expect(snap.remainingWorkSeconds).toBe(0);
    expect(snap.breakSeconds).toBe(SHIFT_BREAK_ALLOWANCE_SECONDS); // 3,600s
    expect(snap.remainingBreakSeconds).toBe(0);
    expect(snap.excessBreakSeconds).toBe(0);
    expect(snap.pausedSeconds).toBe(0);
    expect(snap.creditedMinutes).toBe(480); // 8.00h — never double-deducted!
    expect(snap.targetMet).toBe(true);
  });

  it("handles month-end and year-end overnight continuations without splitting or resetting", () => {
    const yearEnd: ShiftEvent[] = [
      makeEvent(1, "TIME_IN", "WORKING", "2026-12-31T22:00:00+08:00", "2026-12-31"),
      makeEvent(2, "TIME_OUT", "CLOSED", "2027-01-01T06:00:00+08:00", "2026-12-31"),
    ];
    const snap = reconstructShiftSnapshot(yearEnd, "2027-01-01T06:00:00+08:00")!;
    expect(snap.attributionDate).toBe("2026-12-31");
    expect(snap.isOvernight).toBe(true);
    expect(snap.activeWorkSeconds).toBe(28_800);
    expect(snap.creditedMinutes).toBe(480);
  });

  it("enforces strict 3,600s break allowance with zero grace period across multiple break segments and keeps pauses distinct", () => {
    const events: ShiftEvent[] = [
      makeEvent(1, "TIME_IN", "WORKING", "2027-01-18T08:00:00+08:00", "2027-01-18"),
      // Break 1: 30m 00s (1800s)
      makeEvent(2, "BREAK_OUT", "ON_BREAK", "2027-01-18T10:00:00+08:00", "2027-01-18"),
      makeEvent(3, "BREAK_IN", "WORKING", "2027-01-18T10:30:00+08:00", "2027-01-18"),
      // Pause 1: 45m 30s (2730s) — distinct from break!
      makeEvent(4, "SESSION_PAUSE", "PAUSED", "2027-01-18T12:00:00+08:00", "2027-01-18"),
      makeEvent(5, "SESSION_RESUME", "WORKING", "2027-01-18T12:45:30+08:00", "2027-01-18"),
      // Break 2: 30m 01s (1801s) -> total break 3,601s -> 1s excess break (ZERO grace!)
      makeEvent(6, "BREAK_OUT", "ON_BREAK", "2027-01-18T14:00:00+08:00", "2027-01-18"),
      makeEvent(7, "BREAK_IN", "WORKING", "2027-01-18T14:30:01+08:00", "2027-01-18"),
      // Time out at 17:45:31 -> active work = 2h + 1h30m + 1h14m30s + 3h15m30s = 8h00m00s exact!
      makeEvent(8, "TIME_OUT", "CLOSED", "2027-01-18T17:45:31+08:00", "2027-01-18"),
    ];
    const snap = reconstructShiftSnapshot(events, "2027-01-18T17:45:31+08:00")!;
    expect(snap.breakSeconds).toBe(3_601);
    expect(snap.remainingBreakSeconds).toBe(0);
    expect(snap.excessBreakSeconds).toBe(1);
    expect(snap.pausedSeconds).toBe(2_730);
    expect(snap.activeWorkSeconds).toBe(28_800);
    expect(snap.creditedMinutes).toBe(480);
  });

  it("preserves actual rendered time on early Time Out, closes cleanly from ON_BREAK or PAUSED, and caps normal credited work at 8h with excess tracked", () => {
    // Early Time Out while ON_BREAK after 3h30m15s work
    const earlyEvents: ShiftEvent[] = [
      makeEvent(1, "TIME_IN", "WORKING", "2027-01-18T08:00:00+08:00", "2027-01-18"),
      makeEvent(2, "BREAK_OUT", "ON_BREAK", "2027-01-18T11:30:15+08:00", "2027-01-18"),
      makeEvent(3, "TIME_OUT", "CLOSED", "2027-01-18T12:00:15+08:00", "2027-01-18"),
    ];
    const earlySnap = reconstructShiftSnapshot(earlyEvents, "2027-01-18T12:00:15+08:00")!;
    expect(earlySnap.state).toBe("CLOSED");
    expect(earlySnap.activeWorkSeconds).toBe(12_615);
    expect(earlySnap.creditedMinutes).toBe(210); // Never silently awards 480m!
    expect(earlySnap.breakSeconds).toBe(1_800);
    expect(earlySnap.targetMet).toBe(false);

    // Overtime shift: 9h30m active work -> credited capped at 480m, excess 90m tracked separately
    const overtimeEvents: ShiftEvent[] = [
      makeEvent(1, "TIME_IN", "WORKING", "2027-01-18T08:00:00+08:00", "2027-01-18"),
      makeEvent(2, "TIME_OUT", "CLOSED", "2027-01-18T17:30:00+08:00", "2027-01-18"),
    ];
    const otSnap = reconstructShiftSnapshot(overtimeEvents, "2027-01-18T17:30:00+08:00")!;
    expect(otSnap.creditedMinutes).toBe(480);
    expect(otSnap.excessWorkMinutes).toBe(90);
    expect(formatSecondsAsHms(otSnap.remainingWorkSeconds)).toBe("00:00:00");
  });

  it("validates shift state transitions and least-privilege ONBOARDING_REVIEW authorization", () => {
    expect(validateShiftTransition("OFF_DUTY", "TIME_IN").valid).toBe(true);
    expect(validateShiftTransition("OFF_DUTY", "BREAK_OUT").valid).toBe(false);
    expect(validateShiftTransition("ON_BREAK", "SESSION_PAUSE").valid).toBe(false);
    expect(validateShiftTransition("ON_BREAK", "BREAK_OUT").valid).toBe(false);
    expect(validateShiftTransition("PAUSED", "BREAK_IN").valid).toBe(false);
    expect(validateShiftTransition("PAUSED", "TIME_OUT").valid).toBe(true);
    expect(validateShiftTransition("WORKING", "TIME_IN").valid).toBe(false);

    const reviewerIntern = {
      status: "ACTIVE" as const,
      role: "INTERN" as const,
      permissions: ["ONBOARDING_REVIEW" as const],
      discordUserId: "111",
    };
    const plainIntern = {
      status: "ACTIVE" as const,
      role: "INTERN" as const,
      discordUserId: "222",
    };
    expect(hasAccountPermission(reviewerIntern, "ONBOARDING_REVIEW")).toBe(true);
    expect(hasAccountPermission(plainIntern, "ONBOARDING_REVIEW")).toBe(false);
    expect(canReviewRegistrationRequest(reviewerIntern, "333").allowed).toBe(true);
    // Self-approval strictly forbidden!
    const selfCheck = canReviewRegistrationRequest(reviewerIntern, "111");
    expect(selfCheck.allowed).toBe(false);
    if (!selfCheck.allowed) expect(selfCheck.code).toBe("SELF_APPROVAL_FORBIDDEN");
  });
});
