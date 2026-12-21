import { describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  DEFAULT_ATTENDANCE_POLICY,
  detectStaleOpenSessions,
  parseStrictTimestamp,
  validateNoSessionOverlap,
  validateSupervisorAdjustment,
  validateTimeIn,
  validateTimeOut,
  type AttendancePolicyConfig,
  type AttendanceSession,
  type HolidayEntry,
} from "../src/index";

const HOLIDAYS: HolidayEntry[] = [
  { holidayDate: "2027-01-01", name: "New Year's Day", type: "OFF" },
  { holidayDate: "2027-02-25", name: "EDSA Anniversary", type: "WORKING" },
];

function session(overrides: Partial<AttendanceSession>): AttendanceSession {
  const start = overrides.startTimestamp ?? "2027-01-18T08:00:00+08:00";
  const end = overrides.endTimestamp !== undefined ? overrides.endTimestamp : "2027-01-18T11:00:00+08:00";
  return {
    sessionId: overrides.sessionId ?? "SES-1",
    internId: overrides.internId ?? "INT-001",
    attendanceDate: overrides.attendanceDate ?? "2027-01-18",
    startTimestamp: start,
    endTimestamp: end,
    durationMinutes: overrides.durationMinutes ?? (end ? 180 : null),
    source: overrides.source ?? "DISCORD",
    status: overrides.status ?? "COMPLETED",
    remarks: overrides.remarks ?? "",
    idempotencyKey: overrides.idempotencyKey ?? "discord:1",
    originalStartTimestamp: start,
    originalEndTimestamp: end,
    createdAt: start,
    updatedAt: end ?? start,
  };
}

describe("Attendance Validation Engine", () => {
  it("rejects invalid and naive timestamps without timezone offsets", () => {
    expect(parseStrictTimestamp("2027-01-18T08:00:00")).toBeNull(); // missing offset
    expect(parseStrictTimestamp("2027-02-30T08:00:00+08:00")).toBeNull(); // invalid date
    expect(parseStrictTimestamp("not-a-timestamp")).toBeNull();

    const res = validateTimeIn({
      existingSessions: [],
      nowTimestamp: "2027-01-18T08:00:00",
      holidays: HOLIDAYS,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe(API_ERROR_CODES.VALIDATION_ERROR);
  });

  it("rejects duplicate time-ins and unmatched time-outs", () => {
    const active = session({
      sessionId: "OPEN-1",
      status: "ACTIVE",
      endTimestamp: null,
      durationMinutes: null,
    });

    const dupTimeIn = validateTimeIn({
      existingSessions: [active],
      nowTimestamp: "2027-01-18T09:00:00+08:00",
      holidays: HOLIDAYS,
    });
    expect(dupTimeIn.ok).toBe(false);
    if (!dupTimeIn.ok) expect(dupTimeIn.code).toBe(API_ERROR_CODES.DUPLICATE_TIME_IN);

    const unmatchedTimeOut = validateTimeOut({
      existingSessions: [],
      nowTimestamp: "2027-01-18T17:00:00+08:00",
      holidays: HOLIDAYS,
    });
    expect(unmatchedTimeOut.ok).toBe(false);
    if (!unmatchedTimeOut.ok) expect(unmatchedTimeOut.code).toBe(API_ERROR_CODES.NO_ACTIVE_SESSION);
  });

  it("rejects multiple active sessions and end timestamps preceding start timestamps", () => {
    const open1 = session({ sessionId: "O1", status: "ACTIVE", endTimestamp: null });
    const open2 = session({ sessionId: "O2", status: "ACTIVE", endTimestamp: null });

    const multi = validateTimeOut({
      existingSessions: [open1, open2],
      nowTimestamp: "2027-01-18T12:00:00+08:00",
      holidays: HOLIDAYS,
    });
    expect(multi.ok).toBe(false);

    const reversed = validateTimeOut({
      existingSessions: [open1],
      nowTimestamp: "2027-01-18T07:59:00+08:00",
      holidays: HOLIDAYS,
    });
    expect(reversed.ok).toBe(false);
    if (!reversed.ok) expect(reversed.code).toBe(API_ERROR_CODES.VALIDATION_ERROR);
  });

  it("rejects overlapping sessions while permitting adjacent non-overlapping sessions", () => {
    const existing = [
      session({
        sessionId: "S1",
        startTimestamp: "2027-01-18T08:00:00+08:00",
        endTimestamp: "2027-01-18T11:00:00+08:00",
      }),
    ];

    // Overlapping [10:30, 12:00)
    const overlap = validateNoSessionOverlap(
      "2027-01-18T10:30:00+08:00",
      "2027-01-18T12:00:00+08:00",
      existing,
    );
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) expect(overlap.code).toBe(API_ERROR_CODES.OVERLAPPING_SESSION);

    // Adjacent [11:00, 14:00) is allowed
    const adjacent = validateNoSessionOverlap(
      "2027-01-18T11:00:00+08:00",
      "2027-01-18T14:00:00+08:00",
      existing,
    );
    expect(adjacent.ok).toBe(true);
  });

  it("flags stale open sessions exceeding 16 hours without fabricating endTimestamp", () => {
    const staleOpen = session({
      sessionId: "STALE-1",
      status: "ACTIVE",
      startTimestamp: "2027-01-18T08:00:00+08:00",
      endTimestamp: null,
      durationMinutes: null,
    });
    const freshOpen = session({
      sessionId: "FRESH-1",
      status: "ACTIVE",
      startTimestamp: "2027-01-18T20:00:00+08:00",
      endTimestamp: null,
      durationMinutes: null,
    });

    // At 2027-01-19T00:01:00+08:00 -> STALE-1 is 16h 01m (>16h), FRESH-1 is 4h 01m
    const flagged = detectStaleOpenSessions(
      [staleOpen, freshOpen],
      "2027-01-19T00:01:00+08:00",
      DEFAULT_ATTENDANCE_POLICY,
    );
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.sessionId).toBe("STALE-1");
    expect(flagged[0]?.endTimestamp).toBeNull(); // Never fabricated
  });

  it("routes weekend and holiday time-outs to PENDING_APPROVAL under provisional policy", () => {
    // 2027-01-23 is Saturday; 2027-01-01 is OFF holiday
    const satOpen = session({
      sessionId: "SAT-1",
      attendanceDate: "2027-01-23",
      status: "ACTIVE",
      startTimestamp: "2027-01-23T09:00:00+08:00",
      endTimestamp: null,
    });
    const satOut = validateTimeOut({
      existingSessions: [satOpen],
      nowTimestamp: "2027-01-23T13:00:00+08:00",
      holidays: HOLIDAYS,
    });
    expect(satOut.ok).toBe(true);
    if (satOut.ok) {
      expect(satOut.data.resultingStatus).toBe("PENDING_APPROVAL");
      expect(satOut.data.isWeekend).toBe(true);
    }

    const holOpen = session({
      sessionId: "HOL-1",
      attendanceDate: "2027-01-01",
      status: "ACTIVE",
      startTimestamp: "2027-01-01T09:00:00+08:00",
      endTimestamp: null,
    });
    const holOut = validateTimeOut({
      existingSessions: [holOpen],
      nowTimestamp: "2027-01-01T13:00:00+08:00",
      holidays: HOLIDAYS,
    });
    expect(holOut.ok).toBe(true);
    if (holOut.ok) {
      expect(holOut.data.resultingStatus).toBe("PENDING_APPROVAL");
      expect(holOut.data.isHoliday).toBe(true);
    }

    // If policy switches to BLOCK, Time In on weekend is rejected
    const blockPolicy: AttendancePolicyConfig = {
      ...DEFAULT_ATTENDANCE_POLICY,
      weekendAndHolidayPolicy: "BLOCK",
    };
    const blocked = validateTimeIn({
      existingSessions: [],
      nowTimestamp: "2027-01-23T09:00:00+08:00",
      holidays: HOLIDAYS,
      policy: blockPolicy,
    });
    expect(blocked.ok).toBe(false);
  });

  it("validates supervisor adjustments, enforces mandatory reason, and revalidates overlaps", () => {
    const s1 = session({
      sessionId: "S1",
      startTimestamp: "2027-01-18T08:00:00+08:00",
      endTimestamp: "2027-01-18T12:00:00+08:00",
    });
    const s2 = session({
      sessionId: "S2",
      startTimestamp: "2027-01-18T13:00:00+08:00",
      endTimestamp: "2027-01-18T17:00:00+08:00",
    });

    // Missing/short reason rejected
    const badReason = validateSupervisorAdjustment({
      targetSession: s1,
      patch: { endTimestamp: "2027-01-18T12:30:00+08:00" },
      existingSessions: [s1, s2],
      reason: "fix",
    });
    expect(badReason.ok).toBe(false);

    // Adjustment overlapping S2 rejected
    const overlapAdj = validateSupervisorAdjustment({
      targetSession: s1,
      patch: { endTimestamp: "2027-01-18T13:30:00+08:00" },
      existingSessions: [s1, s2],
      reason: "Intern reported extended morning block past 1pm",
    });
    expect(overlapAdj.ok).toBe(false);
    if (!overlapAdj.ok) expect(overlapAdj.code).toBe(API_ERROR_CODES.OVERLAPPING_SESSION);

    // Valid non-overlapping adjustment accepted
    const validAdj = validateSupervisorAdjustment({
      targetSession: s1,
      patch: { endTimestamp: "2027-01-18T12:30:00+08:00", remarks: "Verified via Discord logs" },
      existingSessions: [s1, s2],
      reason: "Approved intern correction for delayed Time Out",
    });
    expect(validAdj.ok).toBe(true);
    if (validAdj.ok) {
      expect(validAdj.data.durationMinutes).toBe(270);
      expect(validAdj.data.status).toBe("ADJUSTED");
    }
  });

  it("blocks new Time In while a FLAGGED_MISSING_OUT session is unresolved and validates supervisor resolution", () => {
    const flagged = session({
      sessionId: "FLAG-99",
      status: "FLAGGED_MISSING_OUT",
      startTimestamp: "2027-01-18T08:00:00+08:00",
      endTimestamp: null,
      durationMinutes: null,
    });

    // Time In blocked while FLAGGED_MISSING_OUT remains unresolved
    const blockedTimeIn = validateTimeIn({
      existingSessions: [flagged],
      nowTimestamp: "2027-01-19T08:00:00+08:00",
      holidays: HOLIDAYS,
    });
    expect(blockedTimeIn.ok).toBe(false);
    if (!blockedTimeIn.ok) {
      expect(blockedTimeIn.code).toBe(API_ERROR_CODES.UNRESOLVED_FLAGGED_SESSION);
    }

    // Overlap check also rejects adding a conflicting session after unresolved flagged session
    const overlapWithFlagged = validateNoSessionOverlap(
      "2027-01-19T08:00:00+08:00",
      "2027-01-19T12:00:00+08:00",
      [flagged],
    );
    expect(overlapWithFlagged.ok).toBe(false);
    if (!overlapWithFlagged.ok) {
      expect(overlapWithFlagged.code).toBe(API_ERROR_CODES.OVERLAPPING_SESSION);
    }

    // Supervisor cannot mark flagged session ADJUSTED without providing a real endTimestamp
    const missingEndResolution = validateSupervisorAdjustment({
      targetSession: flagged,
      patch: { status: "ADJUSTED" },
      existingSessions: [flagged],
      reason: "Attempting to approve without end timestamp",
    });
    expect(missingEndResolution.ok).toBe(false);

    // Supervisor resolves flagged session with verified endTimestamp -> ADJUSTED
    const resolved = validateSupervisorAdjustment({
      targetSession: flagged,
      patch: {
        endTimestamp: "2027-01-18T17:00:00+08:00",
        status: "ADJUSTED",
        remarks: "Verified end of shift with supervisor",
      },
      existingSessions: [flagged],
      reason: "Resolved missing Time Out using verified commit and standup timestamps",
    });
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.data.durationMinutes).toBe(540);
      expect(resolved.data.status).toBe("ADJUSTED");
    }

    // Supervisor can also VOID a flagged session without fabricating an endTimestamp
    const voided = validateSupervisorAdjustment({
      targetSession: flagged,
      patch: { status: "VOIDED", endTimestamp: null },
      existingSessions: [flagged],
      reason: "Intern accidentally clicked Time In on non-working day",
    });
    expect(voided.ok).toBe(true);
    if (voided.ok) {
      expect(voided.data.endTimestamp).toBeNull();
      expect(voided.data.status).toBe("VOIDED");
    }
  });
});
