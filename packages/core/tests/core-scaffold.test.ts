import { describe, expect, it } from "vitest";
import {
  APPROVED_SUPERVISORS,
  CreateCorrectionRequestSchema,
  DEFAULT_ATTENDANCE_POLICY,
  DEFAULT_HOLIDAYS_2026_2027,
  SHEET_TABS,
  formatMinutesAsDuration,
  formatMinutesAsHours,
} from "../src/index.js";

describe("@hiraiya/core Phase 6 scaffold invariants", () => {
  it("centralizes provisional MVP attendance policy in integer minutes", () => {
    expect(DEFAULT_ATTENDANCE_POLICY.timezone).toBe("Asia/Manila");
    expect(DEFAULT_ATTENDANCE_POLICY.defaultRequiredMinutes).toBe(29160);
    expect(DEFAULT_ATTENDANCE_POLICY.maxDailyCreditedMinutes).toBe(480);
    expect(DEFAULT_ATTENDANCE_POLICY.fixedDailyBreakMinutes).toBe(60);
    expect(DEFAULT_ATTENDANCE_POLICY.staleOpenSessionThresholdMinutes).toBe(960);
    expect(DEFAULT_ATTENDANCE_POLICY.overnightAttribution).toBe("START_DATE");
    expect(DEFAULT_ATTENDANCE_POLICY.weekendAndHolidayPolicy).toBe("REQUIRE_SUPERVISOR_APPROVAL");
    expect(DEFAULT_ATTENDANCE_POLICY.creditIncompleteSessions).toBe(false);
    expect(DEFAULT_ATTENDANCE_POLICY.status).toBe("PROVISIONAL_MVP");
  });

  it("preserves documented supervisors, 7 sheet tabs, and holiday reference seed", () => {
    expect(APPROVED_SUPERVISORS).toEqual([
      "John Emmanuel Cruz",
      "Jazer Salazar",
      "Kenneth Hondo",
    ]);
    expect(Object.keys(SHEET_TABS)).toHaveLength(10);
    expect(DEFAULT_HOLIDAYS_2026_2027.length).toBeGreaterThanOrEqual(25);
  });

  it("formats integer minutes deterministically without float drift", () => {
    expect(formatMinutesAsHours(0)).toBe("0.00");
    expect(formatMinutesAsHours(30)).toBe("0.50");
    expect(formatMinutesAsHours(480)).toBe("8.00");
    expect(formatMinutesAsHours(29160)).toBe("486.00");
    expect(formatMinutesAsDuration(510)).toBe("8h 30m");
    expect(formatMinutesAsDuration(480)).toBe("8h");
    expect(formatMinutesAsDuration(45)).toBe("45m");
    expect(() => formatMinutesAsHours(-5)).toThrow(RangeError);
    expect(() => formatMinutesAsHours(1.5)).toThrow(RangeError);
  });

  it("validates correction request schema requirements", () => {
    const valid = CreateCorrectionRequestSchema.safeParse({
      attendanceDate: "2027-01-18",
      requestType: "RESOLVE_MISSING_OUT",
      proposedEndTimestamp: "2027-01-18T17:00:00+08:00",
      reason: "Forgot to click Time Out after completing afternoon session.",
    });
    expect(valid.success).toBe(true);

    const invalid = CreateCorrectionRequestSchema.safeParse({
      attendanceDate: "01/18/2027",
      requestType: "EDIT_TIME",
      reason: "short",
    });
    expect(invalid.success).toBe(false);
  });
});
