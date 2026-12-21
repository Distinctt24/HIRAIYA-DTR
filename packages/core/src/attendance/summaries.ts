import {
  DEFAULT_ATTENDANCE_POLICY,
  type AttendancePolicyConfig,
} from "../config/attendance-policy";
import type {
  AttendanceSession,
  DailySummary,
  HolidayEntry,
  InternshipProgress,
  MonthlySummary,
} from "../types/index";
import {
  attributeSessionSlices,
  calculateDailyCredit,
  classifySessionForDate,
  sumAttributedSlicesToMinutes,
  type AttributedSessionSlice,
} from "./calculations";
import { assertSafeMinutes } from "./precision";
import { calculateProjectedCompletionDate } from "./scheduling";
import {
  epochMsToManilaDate,
  isNonWorkingHoliday,
  isWeekendDate,
  parseStrictTimestamp,
} from "./timezone";

/**
 * Computes deterministic DailySummary records for all attendance dates present
 * in an intern's session history, sorted ascending by attendanceDate.
 *
 * Key invariants:
 * - Multiple eligible sessions on the same date sum exact milliseconds FIRST
 *   and floor once to integer minutes before applying the single daily break.
 * - Incomplete (ACTIVE / FLAGGED_MISSING_OUT), PENDING_APPROVAL, REJECTED, and
 *   VOIDED sessions contribute 0 credited minutes.
 */
export function computeAllDailySummaries(params: {
  internId: string;
  sessions: readonly AttendanceSession[];
  holidays: readonly Pick<HolidayEntry, "holidayDate" | "type">[];
  policy?: AttendancePolicyConfig;
  recalculatedAt: string;
}): DailySummary[] {
  const policy = params.policy ?? DEFAULT_ATTENDANCE_POLICY;

  interface DateBucket {
    creditedSlices: AttributedSessionSlice[];
    pendingSlices: AttributedSessionSlice[];
    completedSessionIds: Set<string>;
    pendingSessionIds: Set<string>;
    flaggedSessionIds: Set<string>;
    rejectedSessionIds: Set<string>;
    remarks: string[];
  }

  const buckets = new Map<string, DateBucket>();

  const ensureBucket = (dateStr: string): DateBucket => {
    let bucket = buckets.get(dateStr);
    if (!bucket) {
      bucket = {
        creditedSlices: [],
        pendingSlices: [],
        completedSessionIds: new Set(),
        pendingSessionIds: new Set(),
        flaggedSessionIds: new Set(),
        rejectedSessionIds: new Set(),
        remarks: [],
      };
      buckets.set(dateStr, bucket);
    }
    return bucket;
  };

  for (const session of params.sessions) {
    if (session.internId !== params.internId) continue;

    // Handle incomplete or un-sliced sessions (ACTIVE, FLAGGED_MISSING_OUT, VOIDED, REJECTED without end)
    if (!session.endTimestamp) {
      const parsedStart = parseStrictTimestamp(session.startTimestamp);
      const dateStr = session.attendanceDate || parsedStart?.manilaDate;
      if (!dateStr) continue;
      if (session.status === "FLAGGED_MISSING_OUT") {
        const bucket = ensureBucket(dateStr);
        bucket.flaggedSessionIds.add(session.sessionId);
        if (session.remarks.trim()) bucket.remarks.push(session.remarks.trim());
      } else if (session.status === "REJECTED") {
        const bucket = ensureBucket(dateStr);
        bucket.rejectedSessionIds.add(session.sessionId);
      }
      continue;
    }

    const slices = attributeSessionSlices(session, policy);
    for (const slice of slices) {
      const classification = classifySessionForDate(
        session,
        slice.attendanceDate,
        params.holidays,
        policy,
      );

      if (classification === "EXCLUDED") continue;

      const bucket = ensureBucket(slice.attendanceDate);
      if (session.remarks.trim() && !bucket.remarks.includes(session.remarks.trim())) {
        bucket.remarks.push(session.remarks.trim());
      }

      if (classification === "CREDITED") {
        bucket.creditedSlices.push(slice);
        bucket.completedSessionIds.add(session.sessionId);
      } else if (classification === "PENDING_APPROVAL") {
        bucket.pendingSlices.push(slice);
        bucket.pendingSessionIds.add(session.sessionId);
      } else if (classification === "FLAGGED") {
        bucket.flaggedSessionIds.add(session.sessionId);
      } else if (classification === "REJECTED") {
        bucket.rejectedSessionIds.add(session.sessionId);
      }
    }
  }

  const sortedDates = [...buckets.keys()].sort((a, b) => a.localeCompare(b));

  return sortedDates.map((attendanceDate) => {
    const bucket = buckets.get(attendanceDate)!;
    const totalRenderedMinutes = sumAttributedSlicesToMinutes(bucket.creditedSlices);
    const pendingRenderedMinutes = sumAttributedSlicesToMinutes(bucket.pendingSlices);
    const credit = calculateDailyCredit(totalRenderedMinutes, policy);

    return {
      summaryId: `${params.internId}_${attendanceDate}`,
      internId: params.internId,
      attendanceDate,
      monthKey: attendanceDate.slice(0, 7),
      completedSessionCount: bucket.completedSessionIds.size,
      pendingSessionCount: bucket.pendingSessionIds.size,
      flaggedSessionCount: bucket.flaggedSessionIds.size,
      rejectedSessionCount: bucket.rejectedSessionIds.size,
      totalRenderedMinutes: credit.totalRenderedMinutes,
      pendingRenderedMinutes,
      breakDeductionMinutes: credit.breakDeductionMinutes,
      creditedMinutes: credit.creditedMinutes,
      excessMinutes: credit.excessMinutes,
      isWeekend: isWeekendDate(attendanceDate),
      isHoliday: isNonWorkingHoliday(attendanceDate, params.holidays),
      dailyRemarks: bucket.remarks.join("; "),
      recalculatedAt: params.recalculatedAt,
    };
  });
}

/**
 * Computes a MonthlySummary for a specific YYYY-MM month key.
 * Guarantees totalCreditedMinutes === sum of dailySummaries.creditedMinutes.
 */
export function computeMonthlySummary(params: {
  internId: string;
  monthKey: string; // YYYY-MM
  dailySummaries: readonly DailySummary[];
}): MonthlySummary {
  const rows = params.dailySummaries
    .filter((d) => d.internId === params.internId && d.monthKey === params.monthKey)
    .sort((a, b) => a.attendanceDate.localeCompare(b.attendanceDate));

  let workingDaysLogged = 0;
  let completedSessionCount = 0;
  let pendingSessionCount = 0;
  let flaggedSessionCount = 0;
  let totalRenderedMinutes = 0;
  let totalBreakDeductionMinutes = 0;
  let totalCreditedMinutes = 0;
  let totalExcessMinutes = 0;

  for (const row of rows) {
    if (row.completedSessionCount > 0) workingDaysLogged += 1;
    completedSessionCount += row.completedSessionCount;
    pendingSessionCount += row.pendingSessionCount;
    flaggedSessionCount += row.flaggedSessionCount;
    totalRenderedMinutes += row.totalRenderedMinutes;
    totalBreakDeductionMinutes += row.breakDeductionMinutes;
    totalCreditedMinutes += row.creditedMinutes;
    totalExcessMinutes += row.excessMinutes;
  }

  return {
    internId: params.internId,
    monthKey: params.monthKey,
    workingDaysLogged,
    completedSessionCount,
    pendingSessionCount,
    flaggedSessionCount,
    totalRenderedMinutes,
    totalBreakDeductionMinutes,
    totalCreditedMinutes,
    totalExcessMinutes,
    dailySummaries: rows,
  };
}

/**
 * Computes cumulative InternshipProgress from DailySummary records.
 *
 * Remaining Minutes = max(0, Required Minutes - Total Credited Minutes)
 * Completion Percent = min(100, round((Total Credited / Required) * 1000) / 10)
 */
export function computeInternshipProgress(params: {
  internId: string;
  dailySummaries: readonly DailySummary[];
  sessions?: readonly AttendanceSession[];
  requiredMinutes?: number;
  startDate?: string;
  holidays: readonly Pick<HolidayEntry, "holidayDate" | "type">[];
  nowTimestamp: string;
  policy?: AttendancePolicyConfig;
}): InternshipProgress {
  const policy = params.policy ?? DEFAULT_ATTENDANCE_POLICY;
  const requiredMinutes = assertSafeMinutes(
    params.requiredMinutes ?? policy.defaultRequiredMinutes,
  );
  const parsedNow = parseStrictTimestamp(params.nowTimestamp);
  if (!parsedNow) {
    throw new RangeError("nowTimestamp must be a valid ISO-8601 timestamp with timezone offset.");
  }

  let totalCreditedMinutes = 0;
  let completedDaysCount = 0;
  let flaggedSessionsCount = 0;

  for (const summary of params.dailySummaries) {
    if (summary.internId !== params.internId) continue;
    totalCreditedMinutes += summary.creditedMinutes;
    if (summary.creditedMinutes > 0) completedDaysCount += 1;
    flaggedSessionsCount += summary.flaggedSessionCount;
  }

  const remainingMinutes = Math.max(0, requiredMinutes - totalCreditedMinutes);
  const rawPercent = requiredMinutes > 0 ? (totalCreditedMinutes / requiredMinutes) * 100 : 100;
  const completionPercent = Math.min(100, Math.round(rawPercent * 10) / 10);

  let lastActivityAt: string | null = null;
  if (params.sessions && params.sessions.length > 0) {
    let latestMs = -1;
    for (const session of params.sessions) {
      if (session.internId !== params.internId) continue;
      const candidateTs = session.endTimestamp ?? session.startTimestamp;
      const parsed = parseStrictTimestamp(candidateTs);
      if (parsed && parsed.epochMs > latestMs) {
        latestMs = parsed.epochMs;
        lastActivityAt = candidateTs;
      }
    }
  }

  const referenceDate = epochMsToManilaDate(parsedNow.epochMs);
  const projectedCompletionDate = calculateProjectedCompletionDate({
    remainingMinutes,
    referenceDate,
    startDate: params.startDate,
    requiredMinutes,
    holidays: params.holidays,
    policy,
  });

  return {
    internId: params.internId,
    requiredMinutes,
    totalCreditedMinutes,
    remainingMinutes,
    completionPercent,
    completedDaysCount,
    flaggedSessionsCount,
    projectedCompletionDate,
    lastActivityAt,
    recalculatedAt: params.nowTimestamp,
  };
}
