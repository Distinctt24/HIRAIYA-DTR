import {
  DEFAULT_ATTENDANCE_POLICY,
  computeMonthlySummary,
  type AccountStatus,
  type AttendanceSession,
  type DailySummary,
  type HolidayEntry,
  type InternProfile,
  type InternshipProgress,
  type SessionSource,
  type SessionStatus,
} from "@hiraiya/core";

export type DtrReportMode = "monthly" | "consolidated";

export const OFFICIAL_DTR_CERTIFICATION_STATEMENT =
  "I hereby certify that the attendance records reflected in this Daily Time Record are true, accurate, and complete to the best of my knowledge.";

export interface DtrReportProfile {
  readonly internId: string;
  readonly fullName: string;
  readonly school: string;
  readonly course: string;
  readonly team: string;
  readonly supervisorId: string | null;
  readonly supervisorName: string | null;
  readonly startDate: string;
  readonly requiredMinutes: number;
  readonly accountStatus: AccountStatus;
}

export interface DtrReportPeriod {
  readonly mode: DtrReportMode;
  readonly monthKey: string | null; // YYYY-MM for monthly, null for consolidated
  readonly periodLabel: string;
  readonly scopeDescription: string;
  readonly timezone: "Asia/Manila";
  readonly generatedAtIso: string;
  readonly generatedAtManila: string;
}

export interface DtrReportSessionRow {
  readonly sessionId: string;
  readonly attendanceDate: string;
  readonly startTimestamp: string;
  readonly endTimestamp: string | null;
  readonly startDisplayManila: string;
  readonly endDisplayManila: string | null;
  readonly originalStartDisplayManila: string;
  readonly originalEndDisplayManila: string | null;
  readonly wasAdjusted: boolean;
  readonly durationMinutes: number | null;
  readonly status: SessionStatus;
  /** True ONLY for COMPLETED and ADJUSTED sessions; excluded statuses are always false. */
  readonly countsTowardCredit: boolean;
  readonly source: SessionSource;
  readonly remarks: string;
}

export interface DtrReportDaySubtotal {
  readonly summaryId: string;
  readonly completedSessionCount: number;
  readonly pendingSessionCount: number;
  readonly flaggedSessionCount: number;
  readonly rejectedSessionCount: number;
  readonly totalRenderedMinutes: number;
  readonly breakDeductionMinutes: number;
  readonly creditedMinutes: number;
  readonly excessMinutes: number;
  readonly isWeekend: boolean;
  readonly isHoliday: boolean;
  readonly dailyRemarks: string;
}

export interface DtrReportDayHolidayContext {
  readonly type: HolidayEntry["type"];
  readonly name: string;
}

export interface DtrReportDayGroup {
  readonly attendanceDate: string; // YYYY-MM-DD (Asia/Manila)
  readonly monthKey: string; // YYYY-MM
  readonly formattedDateManila: string;
  readonly sessions: readonly DtrReportSessionRow[];
  /** Authoritative persisted daily subtotal; null if no persisted DailySummary exists for this date. */
  readonly summary: DtrReportDaySubtotal | null;
  /** True if COMPLETED/ADJUSTED sessions exist on this date without a persisted DailySummary row. */
  readonly hasMissingSummary: boolean;
  /** Shared calendar holiday context (strictly informational, separate from recorded attendance). */
  readonly holidayContext: DtrReportDayHolidayContext | null;
}

export interface DtrReportTotals {
  readonly scope: "SELECTED_MONTH" | "ALL_RECORDED_ATTENDANCE";
  readonly workingDaysLogged: number;
  readonly completedSessionCount: number;
  readonly pendingSessionCount: number;
  readonly flaggedSessionCount: number;
  readonly totalRenderedMinutes: number;
  readonly totalBreakDeductionMinutes: number;
  readonly totalCreditedMinutes: number;
  readonly totalExcessMinutes: number;
}

export interface DtrReportMonthSection {
  readonly monthKey: string; // YYYY-MM
  readonly monthLabel: string;
  readonly days: readonly DtrReportDayGroup[];
  readonly totals: DtrReportTotals;
}

export interface DtrReportOverallProgress {
  readonly status: "AVAILABLE" | "MISSING_PROGRESS_RECORD" | "CONSISTENCY_WARNING";
  readonly requiredMinutes: number;
  readonly totalCreditedMinutes: number | null;
  readonly remainingMinutes: number | null;
  readonly completionPercent: number | null;
  readonly completedDaysCount: number | null;
  readonly flaggedSessionsCount: number | null;
  readonly projectedCompletionDate: string | null;
  readonly projectedCompletionIsEstimate: true;
  readonly lastActivityAt: string | null;
  readonly recalculatedAt: string | null;
}

export interface DtrReportCertification {
  readonly statement: string;
  readonly internSignatoryName: string;
  readonly supervisorSignatoryName: string | null;
  readonly supervisorAssignmentMissing: boolean;
  readonly assignmentHistoricalCaveat: string;
  /** Unsigned reports are never marked certified. */
  readonly isSigned: false;
}

export interface DtrReportIntegrityStatus {
  readonly status: "VERIFIED_CONSISTENT" | "RECONCILIATION_REQUIRED";
  readonly warnings: readonly string[];
  readonly hasUnresolvedSessionsInPeriod: boolean;
  readonly snapshotCaveat: string;
}

export interface DtrReportPolicyContext {
  readonly timezone: "Asia/Manila";
  readonly maxDailyCreditedMinutes: number;
  readonly fixedDailyBreakMinutes: number;
  readonly policyStatus: typeof DEFAULT_ATTENDANCE_POLICY.status;
}

export interface AuthoritativeDtrReportModel {
  readonly profile: DtrReportProfile;
  readonly period: DtrReportPeriod;
  readonly days: readonly DtrReportDayGroup[];
  readonly monthlySections: readonly DtrReportMonthSection[];
  readonly periodTotals: DtrReportTotals;
  readonly overallProgress: DtrReportOverallProgress;
  readonly certification: DtrReportCertification;
  readonly integrity: DtrReportIntegrityStatus;
  readonly policyContext: DtrReportPolicyContext;
}

const VALID_MONTH_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidDtrMonthKey(monthKey: string): boolean {
  return VALID_MONTH_KEY_REGEX.test(monthKey.trim());
}

export function formatDtrMonthLabel(monthKey: string): string {
  if (!isValidDtrMonthKey(monthKey)) return monthKey;
  const [y, m] = monthKey.split("-");
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, 15));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
  }).format(dt);
}

function formatManilaDateLong(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 4, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "2-digit",
  }).format(dt);
}

function formatManilaClock(isoTimestamp: string): string {
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) return isoTimestamp;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(ms));
}

function formatManilaDateTime(isoTimestamp: string): string {
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) return isoTimestamp;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(ms));
}

export interface BuildDtrReportInput {
  readonly mode: DtrReportMode;
  readonly monthKey: string | null;
  readonly profile: InternProfile;
  /** Sessions scoped to the report period (monthly or all for consolidated). */
  readonly sessions: readonly AttendanceSession[];
  /** DailySummary rows scoped to the report period. */
  readonly dailySummaries: readonly DailySummary[];
  /** Authoritative overall InternshipProgress row (may be null if not yet persisted). */
  readonly progress: InternshipProgress | null;
  /** Optional shared holiday calendar for informational date context only. */
  readonly holidays?: readonly HolidayEntry[];
  readonly generatedAtIso: string;
}

/**
 * Pure, deterministic builder for the authoritative DTR Reporting Data Model.
 * - Uses integer minutes internally and persisted authoritative DailySummary/InternshipProgress values.
 * - Never recalculates credited hours from raw timestamps or fabricates zero values for missing records.
 * - Excludes Discord IDs, emails, idempotency keys, payload hashes, and raw audit JSON.
 */
export function buildAuthoritativeDtrReportModel(
  input: BuildDtrReportInput,
): AuthoritativeDtrReportModel {
  const holidayByDate = new Map(
    (input.holidays ?? []).map((h) => [h.holidayDate, { type: h.type, name: h.name }]),
  );

  // Filter strictly by attendanceDate monthKey in monthly mode (Asia/Manila start-date attribution)
  const scopedSessions =
    input.mode === "monthly" && input.monthKey
      ? input.sessions.filter((s) => s.attendanceDate.startsWith(`${input.monthKey}-`))
      : [...input.sessions];

  const scopedSummaries =
    input.mode === "monthly" && input.monthKey
      ? input.dailySummaries.filter((d) => d.monthKey === input.monthKey)
      : [...input.dailySummaries];

  const summaryByDate = new Map(scopedSummaries.map((d) => [d.attendanceDate, d]));
  const sessionsByDate = new Map<string, AttendanceSession[]>();

  for (const s of scopedSessions) {
    const list = sessionsByDate.get(s.attendanceDate) ?? [];
    list.push(s);
    sessionsByDate.set(s.attendanceDate, list);
  }

  const allDates = new Set<string>([
    ...sessionsByDate.keys(),
    ...summaryByDate.keys(),
  ]);
  const sortedDates = Array.from(allDates).sort((a, b) => a.localeCompare(b));

  const warnings: string[] = [];
  let hasUnresolvedSessionsInPeriod = false;

  const days: DtrReportDayGroup[] = sortedDates.map((date) => {
    const rawSessions = [...(sessionsByDate.get(date) ?? [])].sort((a, b) =>
      a.startTimestamp.localeCompare(b.startTimestamp),
    );
    const persistedSummary = summaryByDate.get(date) ?? null;

    const sessionRows: DtrReportSessionRow[] = rawSessions.map((s) => {
      const countsTowardCredit = s.status === "COMPLETED" || s.status === "ADJUSTED";
      if (
        s.status === "ACTIVE" ||
        s.status === "FLAGGED_MISSING_OUT" ||
        s.status === "PENDING_APPROVAL"
      ) {
        hasUnresolvedSessionsInPeriod = true;
      }
      return {
        sessionId: s.sessionId,
        attendanceDate: s.attendanceDate,
        startTimestamp: s.startTimestamp,
        endTimestamp: s.endTimestamp,
        startDisplayManila: formatManilaClock(s.startTimestamp),
        endDisplayManila: s.endTimestamp ? formatManilaClock(s.endTimestamp) : null,
        originalStartDisplayManila: formatManilaClock(s.originalStartTimestamp),
        originalEndDisplayManila: s.originalEndTimestamp
          ? formatManilaClock(s.originalEndTimestamp)
          : null,
        wasAdjusted: s.status === "ADJUSTED",
        durationMinutes: s.durationMinutes,
        status: s.status,
        countsTowardCredit,
        source: s.source,
        remarks: s.remarks,
      };
    });

    const hasEligibleSessions = sessionRows.some((r) => r.countsTowardCredit);
    const hasMissingSummary = hasEligibleSessions && persistedSummary === null;
    if (hasMissingSummary) {
      warnings.push(
        `Missing persisted Daily Summary for ${date} despite completed/adjusted attendance sessions.`,
      );
    }

    const summarySubtotal: DtrReportDaySubtotal | null = persistedSummary
      ? {
          summaryId: persistedSummary.summaryId,
          completedSessionCount: persistedSummary.completedSessionCount,
          pendingSessionCount: persistedSummary.pendingSessionCount,
          flaggedSessionCount: persistedSummary.flaggedSessionCount,
          rejectedSessionCount: persistedSummary.rejectedSessionCount,
          totalRenderedMinutes: persistedSummary.totalRenderedMinutes,
          breakDeductionMinutes: persistedSummary.breakDeductionMinutes,
          creditedMinutes: persistedSummary.creditedMinutes,
          excessMinutes: persistedSummary.excessMinutes,
          isWeekend: persistedSummary.isWeekend,
          isHoliday: persistedSummary.isHoliday,
          dailyRemarks: persistedSummary.dailyRemarks,
        }
      : null;

    return {
      attendanceDate: date,
      monthKey: date.slice(0, 7),
      formattedDateManila: formatManilaDateLong(date),
      sessions: sessionRows,
      summary: summarySubtotal,
      hasMissingSummary,
      holidayContext: holidayByDate.get(date) ?? null,
    };
  });

  // Group days by monthKey chronologically for both Monthly (1 section) and Consolidated (N sections)
  const monthKeysSet = new Set<string>(days.map((d) => d.monthKey));
  if (input.mode === "monthly" && input.monthKey) {
    monthKeysSet.add(input.monthKey);
  }
  const sortedMonthKeys = Array.from(monthKeysSet).sort((a, b) => a.localeCompare(b));

  const monthlySections: DtrReportMonthSection[] = sortedMonthKeys.map((mk) => {
    const monthDays = days.filter((d) => d.monthKey === mk);
    const monthSummaries = scopedSummaries.filter((s) => s.monthKey === mk);
    const computed = computeMonthlySummary({
      internId: input.profile.internId,
      monthKey: mk,
      dailySummaries: monthSummaries,
    });

    return {
      monthKey: mk,
      monthLabel: formatDtrMonthLabel(mk),
      days: monthDays,
      totals: {
        scope: "SELECTED_MONTH",
        workingDaysLogged: computed.workingDaysLogged,
        completedSessionCount: computed.completedSessionCount,
        pendingSessionCount: computed.pendingSessionCount,
        flaggedSessionCount: computed.flaggedSessionCount,
        totalRenderedMinutes: computed.totalRenderedMinutes,
        totalBreakDeductionMinutes: computed.totalBreakDeductionMinutes,
        totalCreditedMinutes: computed.totalCreditedMinutes,
        totalExcessMinutes: computed.totalExcessMinutes,
      },
    };
  });

  // Period totals strictly aggregate persisted DailySummary values within the selected scope
  const periodTotals: DtrReportTotals = {
    scope: input.mode === "monthly" ? "SELECTED_MONTH" : "ALL_RECORDED_ATTENDANCE",
    workingDaysLogged: monthlySections.reduce((acc, m) => acc + m.totals.workingDaysLogged, 0),
    completedSessionCount: monthlySections.reduce(
      (acc, m) => acc + m.totals.completedSessionCount,
      0,
    ),
    pendingSessionCount: monthlySections.reduce((acc, m) => acc + m.totals.pendingSessionCount, 0),
    flaggedSessionCount: monthlySections.reduce((acc, m) => acc + m.totals.flaggedSessionCount, 0),
    totalRenderedMinutes: monthlySections.reduce(
      (acc, m) => acc + m.totals.totalRenderedMinutes,
      0,
    ),
    totalBreakDeductionMinutes: monthlySections.reduce(
      (acc, m) => acc + m.totals.totalBreakDeductionMinutes,
      0,
    ),
    totalCreditedMinutes: monthlySections.reduce(
      (acc, m) => acc + m.totals.totalCreditedMinutes,
      0,
    ),
    totalExcessMinutes: monthlySections.reduce((acc, m) => acc + m.totals.totalExcessMinutes, 0),
  };

  // Overall Internship Progress consistency safeguards (never fabricate 0 when missing!)
  let progressStatus: DtrReportOverallProgress["status"] = "AVAILABLE";
  if (input.progress === null) {
    progressStatus = "MISSING_PROGRESS_RECORD";
    if (scopedSummaries.length > 0 || scopedSessions.length > 0) {
      warnings.push(
        "Persisted Internship Progress record is missing despite recorded attendance sessions.",
      );
    }
  } else if (
    input.mode === "consolidated" &&
    input.progress.totalCreditedMinutes !== periodTotals.totalCreditedMinutes
  ) {
    progressStatus = "CONSISTENCY_WARNING";
    warnings.push(
      `Consolidated Daily Summary credited total (${periodTotals.totalCreditedMinutes} min) differs from persisted Internship Progress (${input.progress.totalCreditedMinutes} min). Reconciliation required.`,
    );
  }

  const overallProgress: DtrReportOverallProgress = {
    status: progressStatus,
    requiredMinutes: input.progress?.requiredMinutes ?? input.profile.requiredMinutes,
    totalCreditedMinutes: input.progress ? input.progress.totalCreditedMinutes : null,
    remainingMinutes: input.progress ? input.progress.remainingMinutes : null,
    completionPercent: input.progress ? input.progress.completionPercent : null,
    completedDaysCount: input.progress ? input.progress.completedDaysCount : null,
    flaggedSessionsCount: input.progress ? input.progress.flaggedSessionsCount : null,
    projectedCompletionDate: input.progress ? input.progress.projectedCompletionDate : null,
    projectedCompletionIsEstimate: true,
    lastActivityAt: input.progress ? input.progress.lastActivityAt : null,
    recalculatedAt: input.progress ? input.progress.recalculatedAt : null,
  };

  const trimmedSupName = input.profile.supervisorName?.trim() ?? "";
  const supervisorName = trimmedSupName.length > 0 ? trimmedSupName : null;

  const periodLabel =
    input.mode === "monthly" && input.monthKey
      ? formatDtrMonthLabel(input.monthKey)
      : "Consolidated Internship History";

  return {
    profile: {
      internId: input.profile.internId,
      fullName: input.profile.fullName,
      school: input.profile.school,
      course: input.profile.course,
      team: input.profile.team,
      supervisorId: input.profile.supervisorId ?? null,
      supervisorName,
      startDate: input.profile.startDate,
      requiredMinutes: input.profile.requiredMinutes,
      accountStatus: input.profile.status,
    },
    period: {
      mode: input.mode,
      monthKey: input.mode === "monthly" ? input.monthKey : null,
      periodLabel,
      scopeDescription:
        input.mode === "monthly" && input.monthKey
          ? `Recorded attendance for ${periodLabel} (${input.monthKey}, Asia/Manila). Overall internship progress is shown separately.`
          : "All recorded attendance sessions and daily summaries across the internship period (Asia/Manila).",
      timezone: DEFAULT_ATTENDANCE_POLICY.timezone,
      generatedAtIso: input.generatedAtIso,
      generatedAtManila: formatManilaDateTime(input.generatedAtIso),
    },
    days,
    monthlySections,
    periodTotals,
    overallProgress,
    certification: {
      statement: OFFICIAL_DTR_CERTIFICATION_STATEMENT,
      internSignatoryName: input.profile.fullName,
      supervisorSignatoryName: supervisorName,
      supervisorAssignmentMissing: supervisorName === null,
      assignmentHistoricalCaveat:
        "Reflects current assigned supervisor profile; historical supervisor assignments at past attendance dates are not separately snapshotted.",
      isSigned: false,
    },
    integrity: {
      status: warnings.length === 0 ? "VERIFIED_CONSISTENT" : "RECONCILIATION_REQUIRED",
      warnings,
      hasUnresolvedSessionsInPeriod,
      snapshotCaveat:
        "Read-only report compiled from Google Sheets tabs without multi-tab atomic snapshot isolation.",
    },
    policyContext: {
      timezone: DEFAULT_ATTENDANCE_POLICY.timezone,
      maxDailyCreditedMinutes: DEFAULT_ATTENDANCE_POLICY.maxDailyCreditedMinutes,
      fixedDailyBreakMinutes: DEFAULT_ATTENDANCE_POLICY.fixedDailyBreakMinutes,
      policyStatus: DEFAULT_ATTENDANCE_POLICY.status,
    },
  };
}
