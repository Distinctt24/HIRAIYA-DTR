import {
  DEFAULT_ATTENDANCE_POLICY,
  type AttendancePolicyConfig,
} from "../config/attendance-policy";
import type { HolidayEntry } from "../types/index";
import { assertSafeMinutes } from "./precision";
import {
  addCalendarDays,
  isNonWorkingHoliday,
  isValidIsoDate,
  isWeekendDate,
} from "./timezone";

export function isEligibleWorkday(
  dateStr: string,
  holidays: readonly Pick<HolidayEntry, "holidayDate" | "type">[],
): boolean {
  if (!isValidIsoDate(dateStr)) return false;
  return !isWeekendDate(dateStr) && !isNonWorkingHoliday(dateStr, holidays);
}

/**
 * Deterministic projected internship completion date calculator.
 *
 * - Returns null when remainingMinutes === 0 (internship hours already fulfilled).
 * - Under DYNAMIC_REMAINING_WORKDAYS (Provisional MVP):
 *     daysNeeded = ceil(remainingMinutes / policy.maxDailyCreditedMinutes)
 *     Counts eligible Mon–Fri non-holiday workdays starting from referenceDate (inclusive).
 * - Under STATIC_START_DATE:
 *     Counts eligible workdays from startDate (inclusive) needed to fulfill requiredMinutes.
 */
export function calculateProjectedCompletionDate(params: {
  remainingMinutes: number;
  referenceDate: string; // YYYY-MM-DD (Asia/Manila)
  startDate?: string;
  requiredMinutes?: number;
  holidays: readonly Pick<HolidayEntry, "holidayDate" | "type">[];
  policy?: AttendancePolicyConfig;
}): string | null {
  const policy = params.policy ?? DEFAULT_ATTENDANCE_POLICY;
  const remaining = assertSafeMinutes(params.remainingMinutes);

  if (remaining === 0) {
    return null;
  }

  const dailyCap = policy.maxDailyCreditedMinutes;
  if (dailyCap <= 0) {
    throw new RangeError("maxDailyCreditedMinutes must be positive.");
  }

  const useStatic =
    policy.projectedCompletionMode === "STATIC_START_DATE" &&
    params.startDate &&
    isValidIsoDate(params.startDate);

  const cursorStart = useStatic ? params.startDate! : params.referenceDate;
  if (!isValidIsoDate(cursorStart)) {
    throw new RangeError(`Invalid reference date: ${cursorStart}`);
  }

  const targetMinutes = useStatic
    ? assertSafeMinutes(params.requiredMinutes ?? policy.defaultRequiredMinutes)
    : remaining;

  const workdaysNeeded = Math.ceil(targetMinutes / dailyCap);
  let cursor = cursorStart;
  let counted = 0;

  // Bounded safety guard (max ~10 years) prevents infinite loops on malformed holiday calendars
  for (let guard = 0; guard < 3660; guard++) {
    if (isEligibleWorkday(cursor, params.holidays)) {
      counted += 1;
      if (counted >= workdaysNeeded) {
        return cursor;
      }
    }
    cursor = addCalendarDays(cursor, 1);
  }

  return null;
}
