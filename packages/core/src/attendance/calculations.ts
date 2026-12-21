import {
  DEFAULT_ATTENDANCE_POLICY,
  type AttendancePolicyConfig,
} from "../config/attendance-policy";
import type { AttendanceSession, HolidayEntry } from "../types/index";
import { assertSafeMinutes, msToWholeMinutes } from "./precision";
import {
  MS_PER_MINUTE,
  addCalendarDays,
  isNonWorkingHoliday,
  isWeekendDate,
  manilaMidnightEpochMs,
  parseStrictTimestamp,
} from "./timezone";

export interface DailyCreditBreakdown {
  readonly totalRenderedMinutes: number;
  readonly breakDeductionMinutes: number;
  readonly creditedMinutes: number;
  readonly excessMinutes: number;
}

export interface AttributedSessionSlice {
  readonly attendanceDate: string; // YYYY-MM-DD (Asia/Manila)
  readonly durationMs: number;
  readonly session: AttendanceSession;
}

/**
 * Calculates exact positive duration in milliseconds between two strict ISO timestamps.
 * Throws RangeError if either timestamp is invalid or end <= start.
 */
export function calculateSessionDurationMs(startTimestamp: string, endTimestamp: string): number {
  const start = parseStrictTimestamp(startTimestamp);
  const end = parseStrictTimestamp(endTimestamp);
  if (!start || !end) {
    throw new RangeError("Both startTimestamp and endTimestamp must be valid ISO-8601 timestamps with timezone offset.");
  }
  const diff = end.epochMs - start.epochMs;
  if (diff <= 0) {
    throw new RangeError("endTimestamp must be strictly after startTimestamp.");
  }
  return diff;
}

/**
 * Calculates whole completed integer minutes for a single completed session.
 */
export function calculateSessionDurationMinutes(
  startTimestamp: string,
  endTimestamp: string,
): number {
  return msToWholeMinutes(calculateSessionDurationMs(startTimestamp, endTimestamp));
}

/**
 * Determines the attributed Asia/Manila attendance date(s) and exact millisecond
 * slices for a session according to the configured overnight attribution policy.
 *
 * - START_DATE (Provisional MVP): entire session is attributed to start date.
 * - SPLIT_AT_MIDNIGHT: session is split across Asia/Manila midnight boundaries.
 */
export function attributeSessionSlices(
  session: AttendanceSession,
  policy: AttendancePolicyConfig = DEFAULT_ATTENDANCE_POLICY,
): AttributedSessionSlice[] {
  if (!session.endTimestamp) return [];

  const start = parseStrictTimestamp(session.startTimestamp);
  const end = parseStrictTimestamp(session.endTimestamp);
  if (!start || !end || end.epochMs <= start.epochMs) {
    return [];
  }

  if (policy.overnightAttribution === "START_DATE") {
    return [
      {
        attendanceDate: session.attendanceDate || start.manilaDate,
        durationMs: end.epochMs - start.epochMs,
        session,
      },
    ];
  }

  // SPLIT_AT_MIDNIGHT: partition [start.epochMs, end.epochMs) across Manila 00:00 boundaries
  const slices: AttributedSessionSlice[] = [];
  let cursorMs = start.epochMs;
  let currentDate = start.manilaDate;

  while (cursorMs < end.epochMs) {
    const nextDate = addCalendarDays(currentDate, 1);
    const nextMidnightMs = manilaMidnightEpochMs(nextDate);
    const sliceEndMs = Math.min(end.epochMs, nextMidnightMs);

    if (sliceEndMs > cursorMs) {
      slices.push({
        attendanceDate: currentDate,
        durationMs: sliceEndMs - cursorMs,
        session,
      });
    }

    cursorMs = sliceEndMs;
    currentDate = nextDate;
  }

  return slices;
}

/**
 * Determines whether a session's rendered time is eligible to count toward
 * credited daily hours under the active policy.
 *
 * Status semantics:
 * - COMPLETED: Credited on eligible workdays. On weekends/holidays:
 *     - REQUIRE_SUPERVISOR_APPROVAL -> NOT credited (treated as pending approval)
 *     - BLOCK -> NOT credited
 *     - CREDIT_NORMALLY -> Credited
 * - ADJUSTED: Supervisor-authorized/approved session -> Credited.
 * - PENDING_APPROVAL: Awaiting supervisor approval -> NOT credited.
 * - REJECTED: Rejected by supervisor -> NOT credited.
 * - ACTIVE / FLAGGED_MISSING_OUT: Incomplete -> NEVER credited.
 * - VOIDED: Voided -> NEVER credited.
 */
export function classifySessionForDate(
  session: AttendanceSession,
  attendanceDate: string,
  holidays: readonly Pick<HolidayEntry, "holidayDate" | "type">[],
  policy: AttendancePolicyConfig = DEFAULT_ATTENDANCE_POLICY,
): "CREDITED" | "PENDING_APPROVAL" | "FLAGGED" | "REJECTED" | "EXCLUDED" {
  if (session.status === "VOIDED") return "EXCLUDED";
  if (session.status === "REJECTED") return "REJECTED";
  if (session.status === "FLAGGED_MISSING_OUT") return "FLAGGED";
  if (session.status === "ACTIVE" || !session.endTimestamp) return "EXCLUDED";
  if (session.status === "PENDING_APPROVAL") return "PENDING_APPROVAL";
  if (session.status === "ADJUSTED") return "CREDITED";

  // session.status === "COMPLETED"
  const nonWorkingDay =
    isWeekendDate(attendanceDate) || isNonWorkingHoliday(attendanceDate, holidays);

  if (nonWorkingDay) {
    if (policy.weekendAndHolidayPolicy === "REQUIRE_SUPERVISOR_APPROVAL") {
      return "PENDING_APPROVAL";
    }
    if (policy.weekendAndHolidayPolicy === "BLOCK") {
      return "EXCLUDED";
    }
  }

  return "CREDITED";
}

/**
 * Core HIRAIYA daily credit formula (integer minutes):
 *   Daily Credited Minutes = min(maxDailyCreditedMinutes, max(0, Total Rendered - fixedDailyBreak))
 *
 * Excess rendered minutes beyond (maxDailyCredited + fixedDailyBreak) are
 * recorded for audit visibility and never carried forward when carryForwardExcessCredit=false.
 */
export function calculateDailyCredit(
  totalRenderedMinutes: number,
  policy: AttendancePolicyConfig = DEFAULT_ATTENDANCE_POLICY,
): DailyCreditBreakdown {
  const rendered = assertSafeMinutes(totalRenderedMinutes);
  const breakDeduction = rendered > 0 ? policy.fixedDailyBreakMinutes : 0;
  const netAfterBreak = Math.max(0, rendered - breakDeduction);
  const credited = Math.min(policy.maxDailyCreditedMinutes, netAfterBreak);
  const fullCreditThreshold = policy.maxDailyCreditedMinutes + policy.fixedDailyBreakMinutes;
  const excess = rendered > fullCreditThreshold ? rendered - fullCreditThreshold : 0;

  return {
    totalRenderedMinutes: rendered,
    breakDeductionMinutes: breakDeduction,
    creditedMinutes: credited,
    excessMinutes: excess,
  };
}

/**
 * Computes exact rendered minutes for a collection of attributed slices by
 * summing exact milliseconds first and flooring once at the daily boundary.
 */
export function sumAttributedSlicesToMinutes(slices: readonly AttributedSessionSlice[]): number {
  let totalMs = 0;
  for (const slice of slices) {
    if (slice.durationMs > 0) {
      totalMs += slice.durationMs;
    } else if (slice.session.durationMinutes && slice.session.durationMinutes > 0) {
      totalMs += slice.session.durationMinutes * MS_PER_MINUTE;
    }
  }
  return msToWholeMinutes(totalMs);
}
