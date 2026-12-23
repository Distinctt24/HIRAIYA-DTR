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
  ShiftSnapshot,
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
  /**
   * Optional closed flexible-shift snapshots (`TOKIMORI_FLEXIBLE_V2`).
   * For dates covered by v2 shifts, actual tracked break and pause accounting
   * replaces the legacy automatic 1-hour daily break deduction so mixed legacy
   * and v2 attendance is never double-deducted or double-counted.
   */
  shiftSnapshots?: readonly ShiftSnapshot[];
}): DailySummary[] {
  const policy = params.policy ?? DEFAULT_ATTENDANCE_POLICY;

  // Group closed TOKIMORI_FLEXIBLE_V2 shifts by attributionDate
  const v2ShiftsByDate = new Map<string, ShiftSnapshot[]>();
  if (params.shiftSnapshots) {
    for (const snap of params.shiftSnapshots) {
      if (snap.internId !== params.internId) continue;
      if (snap.state !== "CLOSED" || snap.policyVersion !== "TOKIMORI_FLEXIBLE_V2") continue;
      const list = v2ShiftsByDate.get(snap.attributionDate) ?? [];
      list.push(snap);
      v2ShiftsByDate.set(snap.attributionDate, list);
    }
  }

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
    const pendingRenderedMinutes = sumAttributedSlicesToMinutes(bucket.pendingSlices);
    const v2Shifts = v2ShiftsByDate.get(attendanceDate);

    // If this date is governed by TOKIMORI_FLEXIBLE_V2 shifts (no legacy sessions
    // mixed on the same date, or all credited sessions match v2 shifts), use actual
    // v2 active-work & break accounting with ZERO legacy 1-hour auto-deduction.
    if (v2Shifts && v2Shifts.length > 0 && bucket.creditedSlices.length <= v2Shifts.length) {
      let totalActiveWorkMinutes = 0;
      let totalBreakMinutes = 0;
      let totalExcessBreakMinutes = 0;
      const remarks = [...bucket.remarks];

      for (const sh of v2Shifts) {
        totalActiveWorkMinutes += sh.renderedMinutes;
        totalBreakMinutes += sh.breakMinutes;
        totalExcessBreakMinutes += sh.excessBreakMinutes;
        if (sh.isOvernight && !remarks.includes("Overnight Shift")) {
          remarks.push("Overnight Shift");
        }
        if (sh.excessBreakMinutes > 0) {
          const msg = `Excess Break — ${sh.excessBreakMinutes} minutes.`;
          if (!remarks.includes(msg)) remarks.push(msg);
        }
      }

      const creditedMinutes = Math.min(totalActiveWorkMinutes, policy.maxDailyCreditedMinutes);
      const excessMinutes = Math.max(0, totalActiveWorkMinutes - policy.maxDailyCreditedMinutes);

      return {
        summaryId: `${params.internId}_${attendanceDate}`,
        internId: params.internId,
        attendanceDate,
        monthKey: attendanceDate.slice(0, 7),
        completedSessionCount: bucket.completedSessionIds.size,
        pendingSessionCount: bucket.pendingSessionIds.size,
        flaggedSessionCount: bucket.flaggedSessionIds.size,
        rejectedSessionCount: bucket.rejectedSessionIds.size,
        totalRenderedMinutes: totalActiveWorkMinutes,
        pendingRenderedMinutes,
        breakDeductionMinutes: totalBreakMinutes,
        creditedMinutes,
        excessMinutes,
        isWeekend: isWeekendDate(attendanceDate),
        isHoliday: isNonWorkingHoliday(attendanceDate, params.holidays),
        dailyRemarks:
          totalExcessBreakMinutes > 0 && remarks.length === 0
            ? `Excess Break — ${totalExcessBreakMinutes} minutes.`
            : remarks.join("; "),
        recalculatedAt: params.recalculatedAt,
      };
    }

    const totalRenderedMinutes = sumAttributedSlicesToMinutes(bucket.creditedSlices);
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
