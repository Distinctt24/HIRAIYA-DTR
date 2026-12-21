import { describe, expect, it } from "vitest";
import {
  DEFAULT_ATTENDANCE_POLICY,
  calculateProjectedCompletionDate,
  computeAllDailySummaries,
  computeInternshipProgress,
  computeMonthlySummary,
  type AttendancePolicyConfig,
  type AttendanceSession,
  type HolidayEntry,
} from "../src/index";

const HOLIDAYS: HolidayEntry[] = [
  { holidayDate: "2027-01-01", name: "New Year's Day", type: "OFF" },
  { holidayDate: "2027-01-21", name: "Sample Non-Working Holiday", type: "OFF" },
];

function makeSession(overrides: Partial<AttendanceSession>): AttendanceSession {
  const start = overrides.startTimestamp ?? "2027-01-18T08:00:00+08:00";
  const end = overrides.endTimestamp !== undefined ? overrides.endTimestamp : "2027-01-18T17:00:00+08:00";
  return {
    sessionId: overrides.sessionId ?? "S-1",
    internId: overrides.internId ?? "INT-001",
    attendanceDate: overrides.attendanceDate ?? "2027-01-18",
    startTimestamp: start,
    endTimestamp: end,
    durationMinutes: overrides.durationMinutes ?? (end ? 540 : null),
    source: overrides.source ?? "DISCORD",
    status: overrides.status ?? "COMPLETED",
    remarks: overrides.remarks ?? "",
    idempotencyKey: overrides.idempotencyKey ?? "k1",
    originalStartTimestamp: start,
    originalEndTimestamp: end,
    createdAt: start,
    updatedAt: end ?? start,
  };
}

describe("Daily Summaries, Monthly Totals, Cumulative Progress & Projections", () => {
  it("excludes incomplete, pending, rejected, and voided sessions from credited hours", () => {
    const sessions: AttendanceSession[] = [
      // Incomplete ACTIVE session -> 0 credit
      makeSession({
        sessionId: "ACTIVE-1",
        attendanceDate: "2027-01-18",
        status: "ACTIVE",
        endTimestamp: null,
        durationMinutes: null,
      }),
      // Flagged missing time-out -> 0 credit, counted in flaggedSessionCount
      makeSession({
        sessionId: "FLAG-1",
        attendanceDate: "2027-01-19",
        status: "FLAGGED_MISSING_OUT",
        startTimestamp: "2027-01-19T08:00:00+08:00",
        endTimestamp: null,
        durationMinutes: null,
      }),
      // Weekend PENDING_APPROVAL -> 0 credit until approved
      makeSession({
        sessionId: "SAT-PENDING",
        attendanceDate: "2027-01-23",
        status: "PENDING_APPROVAL",
        startTimestamp: "2027-01-23T08:00:00+08:00",
        endTimestamp: "2027-01-23T17:00:00+08:00",
      }),
      // Holiday COMPLETED without supervisor approval -> 0 credit under provisional policy
      makeSession({
        sessionId: "HOL-UNAPPROVED",
        attendanceDate: "2027-01-21",
        status: "COMPLETED",
        startTimestamp: "2027-01-21T08:00:00+08:00",
        endTimestamp: "2027-01-21T17:00:00+08:00",
      }),
      // REJECTED session -> 0 credit
      makeSession({
        sessionId: "REJ-1",
        attendanceDate: "2027-01-24",
        status: "REJECTED",
        startTimestamp: "2027-01-24T08:00:00+08:00",
        endTimestamp: "2027-01-24T17:00:00+08:00",
      }),
      // VOIDED session -> excluded completely
      makeSession({
        sessionId: "VOID-1",
        attendanceDate: "2027-01-20",
        status: "VOIDED",
        startTimestamp: "2027-01-20T08:00:00+08:00",
        endTimestamp: "2027-01-20T17:00:00+08:00",
      }),
    ];

    const summaries = computeAllDailySummaries({
      internId: "INT-001",
      sessions,
      holidays: HOLIDAYS,
      recalculatedAt: "2027-01-25T09:00:00+08:00",
    });

    for (const s of summaries) {
      expect(s.creditedMinutes).toBe(0);
    }

    const flaggedDay = summaries.find((s) => s.attendanceDate === "2027-01-19");
    expect(flaggedDay?.flaggedSessionCount).toBe(1);

    const satDay = summaries.find((s) => s.attendanceDate === "2027-01-23");
    expect(satDay?.pendingSessionCount).toBe(1);
    expect(satDay?.pendingRenderedMinutes).toBe(540);

    const holDay = summaries.find((s) => s.attendanceDate === "2027-01-21");
    expect(holDay?.pendingSessionCount).toBe(1);
    expect(holDay?.creditedMinutes).toBe(0);

    // Once supervisor approves the weekend session (status -> ADJUSTED), it credits 8h
    const approvedSat = sessions.map((s) =>
      s.sessionId === "SAT-PENDING" ? { ...s, status: "ADJUSTED" as const } : s,
    );
    const recalculated = computeAllDailySummaries({
      internId: "INT-001",
      sessions: approvedSat,
      holidays: HOLIDAYS,
      recalculatedAt: "2027-01-25T09:05:00+08:00",
    });
    expect(recalculated.find((s) => s.attendanceDate === "2027-01-23")?.creditedMinutes).toBe(480);
  });

  it("guarantees monthly totals equal sum of daily credits and cumulative progress clamps remaining to 0", () => {
    const sessions: AttendanceSession[] = [
      // Jan 18: 9h rendered -> 8h (480m) credited
      makeSession({
        sessionId: "S1",
        attendanceDate: "2027-01-18",
        startTimestamp: "2027-01-18T08:00:00+08:00",
        endTimestamp: "2027-01-18T17:00:00+08:00",
      }),
      // Jan 19: 7h rendered -> 6h (360m) credited
      makeSession({
        sessionId: "S2",
        attendanceDate: "2027-01-19",
        startTimestamp: "2027-01-19T09:00:00+08:00",
        endTimestamp: "2027-01-19T16:00:00+08:00",
      }),
      // Feb 01: 10h rendered -> 8h (480m) credited + 1h excess
      makeSession({
        sessionId: "S3",
        attendanceDate: "2027-02-01",
        startTimestamp: "2027-02-01T08:00:00+08:00",
        endTimestamp: "2027-02-01T18:00:00+08:00",
      }),
    ];

    const daily = computeAllDailySummaries({
      internId: "INT-001",
      sessions,
      holidays: HOLIDAYS,
      recalculatedAt: "2027-02-02T09:00:00+08:00",
    });

    const jan = computeMonthlySummary({
      internId: "INT-001",
      monthKey: "2027-01",
      dailySummaries: daily,
    });
    expect(jan.totalCreditedMinutes).toBe(480 + 360);
    expect(jan.totalCreditedMinutes).toBe(
      jan.dailySummaries.reduce((acc, d) => acc + d.creditedMinutes, 0),
    );

    const feb = computeMonthlySummary({
      internId: "INT-001",
      monthKey: "2027-02",
      dailySummaries: daily,
    });
    expect(feb.totalCreditedMinutes).toBe(480);
    expect(feb.totalExcessMinutes).toBe(60);

    // Cumulative total = 480 + 360 + 480 = 1320m
    const progress = computeInternshipProgress({
      internId: "INT-001",
      dailySummaries: daily,
      sessions,
      holidays: HOLIDAYS,
      nowTimestamp: "2027-02-02T09:00:00+08:00",
    });
    expect(progress.totalCreditedMinutes).toBe(1320);
    expect(progress.remainingMinutes).toBe(29160 - 1320);

    // Clamps remainingMinutes to 0 when totalCredited >= requiredMinutes
    const exceeded = computeInternshipProgress({
      internId: "INT-001",
      dailySummaries: daily,
      requiredMinutes: 1000,
      holidays: HOLIDAYS,
      nowTimestamp: "2027-02-02T09:00:00+08:00",
    });
    expect(exceeded.remainingMinutes).toBe(0);
    expect(exceeded.completionPercent).toBe(100);
    expect(exceeded.projectedCompletionDate).toBeNull();
  });

  it("handles empty attendance history cleanly", () => {
    const daily = computeAllDailySummaries({
      internId: "INT-EMPTY",
      sessions: [],
      holidays: HOLIDAYS,
      recalculatedAt: "2027-01-18T08:00:00+08:00",
    });
    expect(daily).toEqual([]);

    const progress = computeInternshipProgress({
      internId: "INT-EMPTY",
      dailySummaries: daily,
      holidays: HOLIDAYS,
      nowTimestamp: "2027-01-18T08:00:00+08:00",
    });
    expect(progress.totalCreditedMinutes).toBe(0);
    expect(progress.remainingMinutes).toBe(29160);
    expect(progress.completionPercent).toBe(0);
    expect(progress.projectedCompletionDate).not.toBeNull();
  });

  it("calculates projected completion deterministically skipping weekends and OFF holidays", () => {
    // Remaining: 20 hours (1200m) -> ceil(1200 / 480) = 3 eligible workdays.
    // Reference: 2027-01-20 (Wed) -> Day 1: Wed Jan 20, Thu Jan 21 is OFF holiday (skipped),
    // Day 2: Fri Jan 22, Sat/Sun skipped, Day 3: Mon Jan 25.
    const projected = calculateProjectedCompletionDate({
      remainingMinutes: 20 * 60,
      referenceDate: "2027-01-20",
      holidays: HOLIDAYS,
      policy: DEFAULT_ATTENDANCE_POLICY,
    });
    expect(projected).toBe("2027-01-25");

    // Static start-date mode produces deterministic 61-workday end date for 486h
    const staticPolicy: AttendancePolicyConfig = {
      ...DEFAULT_ATTENDANCE_POLICY,
      projectedCompletionMode: "STATIC_START_DATE",
    };
    const staticProjected = calculateProjectedCompletionDate({
      remainingMinutes: 29160,
      referenceDate: "2027-01-20",
      startDate: "2027-01-04",
      requiredMinutes: 29160,
      holidays: HOLIDAYS,
      policy: staticPolicy,
    });
    expect(staticProjected).toBe("2027-03-30");
  });
});
