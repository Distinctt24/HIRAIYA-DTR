import { describe, expect, it } from "vitest";
import {
  DEFAULT_ATTENDANCE_POLICY,
  attributeSessionSlices,
  calculateDailyCredit,
  calculateSessionDurationMinutes,
  calculateSessionDurationMs,
  computeAllDailySummaries,
  epochMsToManilaDate,
  parseStrictTimestamp,
  type AttendancePolicyConfig,
  type AttendanceSession,
} from "../src/index";

function makeSession(overrides: Partial<AttendanceSession>): AttendanceSession {
  const start = overrides.startTimestamp ?? "2027-01-18T08:00:00+08:00";
  const end = overrides.endTimestamp !== undefined ? overrides.endTimestamp : "2027-01-18T11:00:00+08:00";
  return {
    sessionId: overrides.sessionId ?? "SES-1",
    internId: overrides.internId ?? "INT-001",
    attendanceDate: overrides.attendanceDate ?? "2027-01-18",
    startTimestamp: start,
    endTimestamp: end,
    durationMinutes:
      overrides.durationMinutes !== undefined
        ? overrides.durationMinutes
        : end
          ? calculateSessionDurationMinutes(start, end)
          : null,
    source: overrides.source ?? "DISCORD",
    status: overrides.status ?? "COMPLETED",
    remarks: overrides.remarks ?? "",
    idempotencyKey: overrides.idempotencyKey ?? "discord:1",
    originalStartTimestamp: overrides.originalStartTimestamp ?? start,
    originalEndTimestamp: overrides.originalEndTimestamp !== undefined ? overrides.originalEndTimestamp : end,
    createdAt: overrides.createdAt ?? start,
    updatedAt: overrides.updatedAt ?? (end ?? start),
  };
}

describe("Attendance Calculation Engine", () => {
  it("evaluates all required Project Plan daily credit scenarios accurately", () => {
    // 7 rendered hours -> 6 credited hours (360 min)
    expect(calculateDailyCredit(7 * 60)).toEqual({
      totalRenderedMinutes: 420,
      breakDeductionMinutes: 60,
      creditedMinutes: 360,
      excessMinutes: 0,
    });

    // 10 rendered hours -> 8 credited hours (480 min) + 1h excess (60 min)
    expect(calculateDailyCredit(10 * 60)).toEqual({
      totalRenderedMinutes: 600,
      breakDeductionMinutes: 60,
      creditedMinutes: 480,
      excessMinutes: 60,
    });

    // 30 rendered minutes -> 0 credited hours
    expect(calculateDailyCredit(30)).toEqual({
      totalRenderedMinutes: 30,
      breakDeductionMinutes: 60,
      creditedMinutes: 0,
      excessMinutes: 0,
    });

    // 60 rendered minutes -> 0 credited hours
    expect(calculateDailyCredit(60)).toEqual({
      totalRenderedMinutes: 60,
      breakDeductionMinutes: 60,
      creditedMinutes: 0,
      excessMinutes: 0,
    });

    // 9 rendered hours -> 8 credited hours, 0 excess
    expect(calculateDailyCredit(9 * 60)).toEqual({
      totalRenderedMinutes: 540,
      breakDeductionMinutes: 60,
      creditedMinutes: 480,
      excessMinutes: 0,
    });
  });

  it("handles exact daily credit boundaries (0m, 59m, 60m, 61m, 539m, 540m, 541m)", () => {
    expect(calculateDailyCredit(0).creditedMinutes).toBe(0);
    expect(calculateDailyCredit(0).breakDeductionMinutes).toBe(0);
    expect(calculateDailyCredit(59).creditedMinutes).toBe(0);
    expect(calculateDailyCredit(60).creditedMinutes).toBe(0);
    expect(calculateDailyCredit(61).creditedMinutes).toBe(1);
    expect(calculateDailyCredit(539).creditedMinutes).toBe(479);
    expect(calculateDailyCredit(539).excessMinutes).toBe(0);
    expect(calculateDailyCredit(540).creditedMinutes).toBe(480);
    expect(calculateDailyCredit(540).excessMinutes).toBe(0);
    expect(calculateDailyCredit(541).creditedMinutes).toBe(480);
    expect(calculateDailyCredit(541).excessMinutes).toBe(1);
  });

  it("applies the fixed 1-hour break ONCE daily across 3 + 3 + 3 hour sessions -> 8 credited hours", () => {
    const sessions = [
      makeSession({
        sessionId: "S1",
        startTimestamp: "2027-01-18T08:00:00+08:00",
        endTimestamp: "2027-01-18T11:00:00+08:00",
      }),
      makeSession({
        sessionId: "S2",
        startTimestamp: "2027-01-18T13:00:00+08:00",
        endTimestamp: "2027-01-18T16:00:00+08:00",
      }),
      makeSession({
        sessionId: "S3",
        startTimestamp: "2027-01-18T19:00:00+08:00",
        endTimestamp: "2027-01-18T22:00:00+08:00",
      }),
    ];

    const summaries = computeAllDailySummaries({
      internId: "INT-001",
      sessions,
      holidays: [],
      recalculatedAt: "2027-01-18T22:05:00+08:00",
    });

    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      attendanceDate: "2027-01-18",
      completedSessionCount: 3,
      totalRenderedMinutes: 540,
      breakDeductionMinutes: 60,
      creditedMinutes: 480,
      excessMinutes: 0,
    });
  });

  it("prevents cumulative rounding drift by summing exact milliseconds before flooring once per day", () => {
    // Two sessions each 1h 30m 30s -> per-session floor would give 90 + 90 = 180m.
    // Exact daily sum is 3h 01m 00s = 181m -> minus 60m break = 121m credited.
    const sessions = [
      makeSession({
        sessionId: "S1",
        startTimestamp: "2027-01-18T08:00:00+08:00",
        endTimestamp: "2027-01-18T09:30:30+08:00",
      }),
      makeSession({
        sessionId: "S2",
        startTimestamp: "2027-01-18T13:00:00+08:00",
        endTimestamp: "2027-01-18T14:30:30+08:00",
      }),
    ];

    expect(calculateSessionDurationMs(sessions[0]!.startTimestamp, sessions[0]!.endTimestamp!)).toBe(
      5_430_000,
    );

    const summaries = computeAllDailySummaries({
      internId: "INT-001",
      sessions,
      holidays: [],
      recalculatedAt: "2027-01-18T15:00:00+08:00",
    });

    expect(summaries[0]?.totalRenderedMinutes).toBe(181);
    expect(summaries[0]?.creditedMinutes).toBe(121);
  });

  it("attributes cross-midnight sessions according to configured policy (START_DATE vs SPLIT_AT_MIDNIGHT)", () => {
    const overnightSession = makeSession({
      sessionId: "OVERNIGHT",
      attendanceDate: "2027-01-31",
      startTimestamp: "2027-01-31T22:00:00+08:00",
      endTimestamp: "2027-02-01T02:00:00+08:00",
    });

    // Provisional MVP: START_DATE (all 4 hours on 2027-01-31)
    const startSlices = attributeSessionSlices(overnightSession, DEFAULT_ATTENDANCE_POLICY);
    expect(startSlices).toHaveLength(1);
    expect(startSlices[0]?.attendanceDate).toBe("2027-01-31");
    expect(startSlices[0]?.durationMs).toBe(4 * 60 * 60_000);

    // Configurable alternative: SPLIT_AT_MIDNIGHT (2h on Jan 31, 2h on Feb 1 — month boundary)
    const splitPolicy: AttendancePolicyConfig = {
      ...DEFAULT_ATTENDANCE_POLICY,
      overnightAttribution: "SPLIT_AT_MIDNIGHT",
    };
    const splitSlices = attributeSessionSlices(overnightSession, splitPolicy);
    expect(splitSlices).toHaveLength(2);
    expect(splitSlices[0]?.attendanceDate).toBe("2027-01-31");
    expect(splitSlices[0]?.durationMs).toBe(2 * 60 * 60_000);
    expect(splitSlices[1]?.attendanceDate).toBe("2027-02-01");
    expect(splitSlices[1]?.durationMs).toBe(2 * 60 * 60_000);
  });

  it("handles year-boundary overnight sessions and remains timezone-independent from host TZ", () => {
    // 2026-12-31T16:30:00Z === 2027-01-01T00:30:00+08:00 in Asia/Manila
    const utcTimestamp = "2026-12-31T16:30:00Z";
    const parsed = parseStrictTimestamp(utcTimestamp);
    expect(parsed).not.toBeNull();
    expect(parsed?.manilaDate).toBe("2027-01-01");
    expect(parsed?.manilaMonthKey).toBe("2027-01");
    expect(epochMsToManilaDate(Date.parse("2026-12-31T15:59:59Z"))).toBe("2026-12-31");

    const yearCrossSession = makeSession({
      sessionId: "NEW-YEAR",
      attendanceDate: "2026-12-31",
      startTimestamp: "2026-12-31T23:00:00+08:00",
      endTimestamp: "2027-01-01T02:00:00+08:00",
    });

    const splitPolicy: AttendancePolicyConfig = {
      ...DEFAULT_ATTENDANCE_POLICY,
      overnightAttribution: "SPLIT_AT_MIDNIGHT",
    };
    const slices = attributeSessionSlices(yearCrossSession, splitPolicy);
    expect(slices.map((s) => s.attendanceDate)).toEqual(["2026-12-31", "2027-01-01"]);
  });

  it("respects custom policy configuration overrides without hardcoded constants", () => {
    const customPolicy: AttendancePolicyConfig = {
      ...DEFAULT_ATTENDANCE_POLICY,
      maxDailyCreditedMinutes: 360, // 6h cap
      fixedDailyBreakMinutes: 30, // 30m break
    };
    // 7h rendered (420m) - 30m break = 390m -> capped at 360m, 30m excess
    expect(calculateDailyCredit(420, customPolicy)).toEqual({
      totalRenderedMinutes: 420,
      breakDeductionMinutes: 30,
      creditedMinutes: 360,
      excessMinutes: 30,
    });
  });
});
