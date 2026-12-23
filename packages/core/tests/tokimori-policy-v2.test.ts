import { describe, expect, it } from "vitest";
import {
  ATTENDANCE_POLICY_VERSIONS,
  computeAllDailySummaries,
  reconstructShiftSnapshot,
  roundAttendanceTimestampManila,
  validateBreakEligibility,
  validateShiftTransition,
  type AttendanceSession,
  type ShiftEvent,
} from "../src/index";

function makeV2Event(overrides: Partial<ShiftEvent> & Pick<ShiftEvent, "eventType" | "eventTimestamp" | "resultingState">): ShiftEvent {
  const rounded =
    overrides.eventType === "TIME_IN" || overrides.eventType === "TIME_OUT"
      ? roundAttendanceTimestampManila(overrides.eventTimestamp)
      : null;
  return {
    eventId: `SEV-${Math.random().toString(36).slice(2, 8)}`,
    shiftId: "SHF-V2-001",
    internId: "INT-001",
    attributionDate: overrides.attributionDate ?? rounded?.officialDateKey ?? "2026-12-23",
    eventType: overrides.eventType,
    eventTimestamp: overrides.eventTimestamp,
    officialTimestamp: overrides.officialTimestamp ?? rounded?.officialTimestamp ?? null,
    breakType: overrides.breakType ?? null,
    policyVersion: overrides.policyVersion ?? ATTENDANCE_POLICY_VERSIONS.TOKIMORI_FLEXIBLE_V2,
    resultingState: overrides.resultingState,
    source: "DISCORD",
    idempotencyKey: `idem-${Math.random().toString(36).slice(2, 8)}`,
    notes: "",
    createdAt: overrides.eventTimestamp,
  };
}

describe("Tokimori Attendance Policy v2 — TP-01 / TP-07 Rounding", () => {
  it("rounds all documented Asia/Manila boundary cases with 15th minute inclusive", () => {
    const cases: Array<[string, string, string]> = [
      ["2026-12-23T14:00:00+08:00", "2026-12-23T14:00:00+08:00", "2026-12-23"],
      ["2026-12-23T14:15:00+08:00", "2026-12-23T14:00:00+08:00", "2026-12-23"],
      ["2026-12-23T14:15:59.999+08:00", "2026-12-23T14:00:00+08:00", "2026-12-23"],
      ["2026-12-23T14:16:00+08:00", "2026-12-23T14:30:00+08:00", "2026-12-23"],
      ["2026-12-23T14:29:59+08:00", "2026-12-23T14:30:00+08:00", "2026-12-23"],
      ["2026-12-23T14:30:00+08:00", "2026-12-23T14:30:00+08:00", "2026-12-23"],
      ["2026-12-23T14:44:59.999+08:00", "2026-12-23T14:30:00+08:00", "2026-12-23"],
      ["2026-12-23T14:45:00+08:00", "2026-12-23T15:00:00+08:00", "2026-12-23"],
      ["2026-12-23T14:50:00+08:00", "2026-12-23T15:00:00+08:00", "2026-12-23"],
      ["2026-12-23T15:15:59+08:00", "2026-12-23T15:00:00+08:00", "2026-12-23"],
      ["2026-12-23T15:16:00+08:00", "2026-12-23T15:30:00+08:00", "2026-12-23"],
      ["2026-12-23T15:44:59+08:00", "2026-12-23T15:30:00+08:00", "2026-12-23"],
      ["2026-12-23T15:45:00+08:00", "2026-12-23T16:00:00+08:00", "2026-12-23"],
      ["2026-12-23T15:59:59+08:00", "2026-12-23T16:00:00+08:00", "2026-12-23"],
      // Midnight, month-end, year-end, and leap-year rollovers
      ["2026-12-23T23:45:00+08:00", "2026-12-24T00:00:00+08:00", "2026-12-24"],
      ["2026-12-31T23:45:00+08:00", "2027-01-01T00:00:00+08:00", "2027-01-01"],
      ["2027-01-31T23:50:00+08:00", "2027-02-01T00:00:00+08:00", "2027-02-01"],
      ["2028-02-28T23:45:00+08:00", "2028-02-29T00:00:00+08:00", "2028-02-29"],
      ["2028-02-29T23:45:00+08:00", "2028-03-01T00:00:00+08:00", "2028-03-01"],
    ];

    for (const [actual, expectedOfficial, expectedDate] of cases) {
      const res = roundAttendanceTimestampManila(actual);
      expect(res.actualTimestamp).toBe(actual);
      expect(res.officialTimestamp).toBe(expectedOfficial);
      expect(res.officialDateKey).toBe(expectedDate);
    }
  });

  it("handles future official rounded Time In without negative active work and blocks pre-start breaks", () => {
    const events: ShiftEvent[] = [
      makeV2Event({
        eventType: "TIME_IN",
        eventTimestamp: "2026-12-23T20:50:00+08:00", // rounds forward to 21:00:00
        resultingState: "WORKING",
      }),
    ];

    const snap = reconstructShiftSnapshot(events, "2026-12-23T20:55:00+08:00")!;
    expect(snap.timeInTimestamp).toBe("2026-12-23T20:50:00+08:00");
    expect(snap.officialTimeInTimestamp).toBe("2026-12-23T21:00:00+08:00");
    expect(snap.awaitingOfficialStart).toBe(true);
    expect(snap.secondsUntilOfficialStart).toBe(300);
    expect(snap.activeWorkSeconds).toBe(0);
    expect(snap.remainingWorkSeconds).toBe(28_800);
    expect(validateBreakEligibility(snap, "B1").allowed).toBe(false);
    expect(validateBreakEligibility(snap, "LB").allowed).toBe(false);
  });
});

describe("Tokimori Attendance Policy v2 — Flexible Shifts, Overnight & Unlimited Pauses (TP-06)", () => {
  it("tracks overnight 8:50 PM (official 9:00 PM) -> 6:00 AM shift with 1h break as exact 8h credited", () => {
    const events: ShiftEvent[] = [
      makeV2Event({
        eventType: "TIME_IN",
        eventTimestamp: "2026-12-23T20:50:00+08:00", // official 21:00
        resultingState: "WORKING",
      }),
      makeV2Event({
        eventType: "LUNCH_BREAK_OUT",
        breakType: "LB",
        eventTimestamp: "2026-12-24T00:00:00+08:00", // after 3h active work
        resultingState: "ON_BREAK",
      }),
      makeV2Event({
        eventType: "BREAK_IN",
        eventTimestamp: "2026-12-24T01:00:00+08:00", // 60m -> LB 30 + B1 15 + B2 15, 0 excess
        resultingState: "WORKING",
      }),
      makeV2Event({
        eventType: "TIME_OUT",
        eventTimestamp: "2026-12-24T05:55:00+08:00", // official 06:00
        resultingState: "CLOSED",
      }),
    ];

    const snap = reconstructShiftSnapshot(events, "2026-12-24T06:00:00+08:00")!;
    expect(snap.attributionDate).toBe("2026-12-23");
    expect(snap.isOvernight).toBe(true);
    expect(snap.officialTimeInTimestamp).toBe("2026-12-23T21:00:00+08:00");
    expect(snap.officialTimeOutTimestamp).toBe("2026-12-24T06:00:00+08:00");
    expect(snap.activeWorkSeconds).toBe(28_800);
    expect(snap.creditedMinutes).toBe(480);
    expect(snap.excessWorkMinutes).toBe(0);
    expect(snap.breaks.lbConsumedSeconds).toBe(1_800);
    expect(snap.breaks.b1ConsumedSeconds).toBe(900);
    expect(snap.breaks.b2ConsumedSeconds).toBe(900);
    expect(snap.excessBreakSeconds).toBe(0);
  });

  it("supports unlimited Session Pause (3h pause) without consuming breaks or advancing break unlock", () => {
    const events: ShiftEvent[] = [
      makeV2Event({
        eventType: "TIME_IN",
        eventTimestamp: "2026-12-23T15:00:00+08:00",
        resultingState: "WORKING",
      }),
      makeV2Event({
        eventType: "SESSION_PAUSE",
        eventTimestamp: "2026-12-23T17:00:00+08:00", // 2h active work
        resultingState: "PAUSED",
      }),
      makeV2Event({
        eventType: "SESSION_RESUME",
        eventTimestamp: "2026-12-23T20:00:00+08:00", // 3h paused
        resultingState: "WORKING",
      }),
    ];

    const snap = reconstructShiftSnapshot(events, "2026-12-23T20:00:00+08:00")!;
    expect(snap.activeWorkSeconds).toBe(7_200); // 2h
    expect(snap.remainingWorkSeconds).toBe(21_600); // 6h
    expect(snap.pausedSeconds).toBe(10_800); // 3h
    expect(snap.breaks.lbRemainingSeconds).toBe(1_800);
    expect(snap.breaks.b1RemainingSeconds).toBe(900);
    expect(snap.breaks.b2RemainingSeconds).toBe(900);
    expect(snap.excessBreakSeconds).toBe(0);
    // LB requires 3h active work — 3h pause must NOT unlock LB!
    expect(validateBreakEligibility(snap, "LB").allowed).toBe(false);
    expect(validateBreakEligibility(snap, "B1").allowed).toBe(true);
  });

  it("rejects ON_BREAK -> PAUSED and PAUSED -> break transitions", () => {
    expect(validateShiftTransition("ON_BREAK", "SESSION_PAUSE").valid).toBe(false);
    expect(validateShiftTransition("PAUSED", "BREAK_1_OUT").valid).toBe(false);
    expect(validateShiftTransition("PAUSED", "LUNCH_BREAK_OUT").valid).toBe(false);
    expect(validateShiftTransition("PAUSED", "BREAK_2_OUT").valid).toBe(false);
  });
});

describe("Tokimori Attendance Policy v2 — Break Eligibility, Partial & Asymmetric Overflow (TP-02–TP-05)", () => {
  it("enforces exact 1h B1 unlock, 3h LB unlock, and B1 exhaustion prerequisite for B2", () => {
    const startEv = makeV2Event({
      eventType: "TIME_IN",
      eventTimestamp: "2026-12-23T09:00:00+08:00",
      resultingState: "WORKING",
    });

    // At 59:59 active work -> B1 denied
    const at5959 = reconstructShiftSnapshot([startEv], "2026-12-23T09:59:59+08:00")!;
    expect(validateBreakEligibility(at5959, "B1").allowed).toBe(false);

    // At exact 1:00:00 -> B1 allowed, B2 denied (B1 remaining), LB denied
    const at1h = reconstructShiftSnapshot([startEv], "2026-12-23T10:00:00+08:00")!;
    expect(validateBreakEligibility(at1h, "B1").allowed).toBe(true);
    const b2Check = validateBreakEligibility(at1h, "B2");
    expect(b2Check.allowed).toBe(false);
    if (!b2Check.allowed) expect(b2Check.code).toBe("BREAK_2_REQUIRES_BREAK_1");
    expect(validateBreakEligibility(at1h, "LB").allowed).toBe(false);

    // At 2:59:59 -> LB denied; at exact 3:00:00 -> LB allowed
    const at25959 = reconstructShiftSnapshot([startEv], "2026-12-23T11:59:59+08:00")!;
    expect(validateBreakEligibility(at25959, "LB").allowed).toBe(false);
    const at3h = reconstructShiftSnapshot([startEv], "2026-12-23T12:00:00+08:00")!;
    expect(validateBreakEligibility(at3h, "LB").allowed).toBe(true);
  });

  it("supports partial B1 consumption (TP-02) and B1 -> B2 -> EXCESS overflow (TP-03)", () => {
    const events: ShiftEvent[] = [
      makeV2Event({ eventType: "TIME_IN", eventTimestamp: "2026-12-23T09:00:00+08:00", resultingState: "WORKING" }),
      // First B1 segment: 10 minutes (leaves 5 minutes)
      makeV2Event({ eventType: "BREAK_1_OUT", breakType: "B1", eventTimestamp: "2026-12-23T10:00:00+08:00", resultingState: "ON_BREAK" }),
      makeV2Event({ eventType: "BREAK_IN", eventTimestamp: "2026-12-23T10:10:00+08:00", resultingState: "WORKING" }),
    ];
    const after10m = reconstructShiftSnapshot(events, "2026-12-23T10:15:00+08:00")!;
    expect(after10m.breaks.b1ConsumedSeconds).toBe(600);
    expect(after10m.breaks.b1RemainingSeconds).toBe(300);
    expect(validateBreakEligibility(after10m, "B2").allowed).toBe(false);

    // Second B1 segment: 23 minutes -> 5m B1 + 15m B2 + 3m EXCESS
    events.push(
      makeV2Event({ eventType: "BREAK_1_OUT", breakType: "B1", eventTimestamp: "2026-12-23T10:20:00+08:00", resultingState: "ON_BREAK" }),
      makeV2Event({ eventType: "BREAK_IN", eventTimestamp: "2026-12-23T10:43:00+08:00", resultingState: "WORKING" }),
    );
    const after23m = reconstructShiftSnapshot(events, "2026-12-23T10:45:00+08:00")!;
    expect(after23m.breaks.b1ConsumedSeconds).toBe(900);
    expect(after23m.breaks.b1RemainingSeconds).toBe(0);
    expect(after23m.breaks.b2ConsumedSeconds).toBe(900);
    expect(after23m.breaks.b2RemainingSeconds).toBe(0);
    expect(after23m.excessBreakSeconds).toBe(180); // 3 minutes
    expect(after23m.breaks.lbRemainingSeconds).toBe(1_800); // LB untouched!
  });

  it("enforces LB -> B1 -> B2 -> EXCESS overflow and skips exhausted buckets (TP-04)", () => {
    // Example 1: 70m uninterrupted lunch -> 30 LB + 15 B1 + 15 B2 + 10 Excess
    const ex1 = reconstructShiftSnapshot(
      [
        makeV2Event({ eventType: "TIME_IN", eventTimestamp: "2026-12-23T09:00:00+08:00", resultingState: "WORKING" }),
        makeV2Event({ eventType: "LUNCH_BREAK_OUT", breakType: "LB", eventTimestamp: "2026-12-23T12:00:00+08:00", resultingState: "ON_BREAK" }),
        makeV2Event({ eventType: "BREAK_IN", eventTimestamp: "2026-12-23T13:10:00+08:00", resultingState: "WORKING" }),
      ],
      "2026-12-23T13:15:00+08:00",
    )!;
    expect(ex1.breaks.lbConsumedSeconds).toBe(1_800);
    expect(ex1.breaks.b1ConsumedSeconds).toBe(900);
    expect(ex1.breaks.b2ConsumedSeconds).toBe(900);
    expect(ex1.excessBreakSeconds).toBe(600);

    // Example 2: B1 exhausted (15m) + 5m of B2 used -> 45m lunch consumes 30 LB + 0 B1 + 10 B2 + 5 Excess
    const ex2 = reconstructShiftSnapshot(
      [
        makeV2Event({ eventType: "TIME_IN", eventTimestamp: "2026-12-23T09:00:00+08:00", resultingState: "WORKING" }),
        makeV2Event({ eventType: "BREAK_1_OUT", breakType: "B1", eventTimestamp: "2026-12-23T10:00:00+08:00", resultingState: "ON_BREAK" }),
        makeV2Event({ eventType: "BREAK_IN", eventTimestamp: "2026-12-23T10:20:00+08:00", resultingState: "WORKING" }), // 15m B1 + 5m B2
        makeV2Event({ eventType: "LUNCH_BREAK_OUT", breakType: "LB", eventTimestamp: "2026-12-23T12:30:00+08:00", resultingState: "ON_BREAK" }),
        makeV2Event({ eventType: "BREAK_IN", eventTimestamp: "2026-12-23T13:15:00+08:00", resultingState: "WORKING" }), // 45m lunch
      ],
      "2026-12-23T13:20:00+08:00",
    )!;
    expect(ex2.breaks.lbConsumedSeconds).toBe(1_800);
    expect(ex2.breaks.b1ConsumedSeconds).toBe(900);
    expect(ex2.breaks.b2ConsumedSeconds).toBe(900);
    expect(ex2.excessBreakSeconds).toBe(300); // 5m
  });

  it("enforces CRITICAL ASYMMETRIC RULE: B1/B2 NEVER consume LB even after 4h active work, with zero grace (TP-04, TP-05)", () => {
    const snap = reconstructShiftSnapshot(
      [
        makeV2Event({ eventType: "TIME_IN", eventTimestamp: "2026-12-23T09:00:00+08:00", resultingState: "WORKING" }),
        // After 4h active work, intern starts B1 for 40m
        makeV2Event({ eventType: "BREAK_1_OUT", breakType: "B1", eventTimestamp: "2026-12-23T13:00:00+08:00", resultingState: "ON_BREAK" }),
        makeV2Event({ eventType: "BREAK_IN", eventTimestamp: "2026-12-23T13:40:00+08:00", resultingState: "WORKING" }),
      ],
      "2026-12-23T13:45:00+08:00",
    )!;
    expect(snap.breaks.b1ConsumedSeconds).toBe(900);
    expect(snap.breaks.b2ConsumedSeconds).toBe(900);
    expect(snap.excessBreakSeconds).toBe(600); // 10m excess
    expect(snap.breaks.lbRemainingSeconds).toBe(1_800); // LB STILL 30m!
    expect(validateBreakEligibility(snap, "LB").allowed).toBe(true);

    // Zero grace: 1 second beyond B1+B2 becomes 1s excess
    const oneSecOver = reconstructShiftSnapshot(
      [
        makeV2Event({ eventType: "TIME_IN", eventTimestamp: "2026-12-23T09:00:00+08:00", resultingState: "WORKING" }),
        makeV2Event({ eventType: "BREAK_1_OUT", breakType: "B1", eventTimestamp: "2026-12-23T10:00:00+08:00", resultingState: "ON_BREAK" }),
        makeV2Event({ eventType: "BREAK_IN", eventTimestamp: "2026-12-23T10:30:01+08:00", resultingState: "WORKING" }),
      ],
      "2026-12-23T10:35:00+08:00",
    )!;
    expect(oneSecOver.excessBreakSeconds).toBe(1);
  });

  it("replaces legacy 1h daily deduction with actual v2 break accounting without double deduction", () => {
    const v2Snap = reconstructShiftSnapshot(
      [
        makeV2Event({ eventType: "TIME_IN", eventTimestamp: "2026-12-23T09:00:00+08:00", resultingState: "WORKING" }),
        makeV2Event({ eventType: "LUNCH_BREAK_OUT", breakType: "LB", eventTimestamp: "2026-12-23T12:00:00+08:00", resultingState: "ON_BREAK" }),
        makeV2Event({ eventType: "BREAK_IN", eventTimestamp: "2026-12-23T13:12:00+08:00", resultingState: "WORKING" }), // 60m + 12m excess
        makeV2Event({ eventType: "TIME_OUT", eventTimestamp: "2026-12-23T18:16:00+08:00", resultingState: "CLOSED" }), // rounds to 18:30 -> 9h30 span - 72m break = 8h18m active
      ],
      "2026-12-23T18:30:00+08:00",
    )!;
    expect(v2Snap.creditedMinutes).toBe(480);
    expect(v2Snap.excessBreakMinutes).toBe(12);

    const session: AttendanceSession = {
      sessionId: "SES-V2-1",
      internId: "INT-001",
      attendanceDate: "2026-12-23",
      startTimestamp: "2026-12-23T09:00:00+08:00",
      endTimestamp: "2026-12-23T18:30:00+08:00",
      durationMinutes: 570,
      source: "DISCORD",
      status: "COMPLETED",
      remarks: "",
      idempotencyKey: "k1",
      originalStartTimestamp: "2026-12-23T09:00:00+08:00",
      originalEndTimestamp: "2026-12-23T18:16:00+08:00",
      createdAt: "2026-12-23T09:00:00+08:00",
      updatedAt: "2026-12-23T18:16:00+08:00",
    };

    const summaries = computeAllDailySummaries({
      internId: "INT-001",
      sessions: [session],
      holidays: [],
      recalculatedAt: "2026-12-23T18:30:00+08:00",
      shiftSnapshots: [v2Snap],
    });
    expect(summaries).toHaveLength(1);
    expect(summaries[0]!.creditedMinutes).toBe(480); // 8h credited, NOT double-deducted!
    expect(summaries[0]!.dailyRemarks).toContain("Excess Break — 12 minutes.");
  });
});
