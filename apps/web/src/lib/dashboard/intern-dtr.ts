import {
  computeMonthlySummary,
  formatMinutesAsDuration,
  type AttendanceSession,
  type DailySummary,
  type InternProfile,
  type InternshipProgress,
  type SessionSource,
} from "@hiraiya/core";
import { getAppRuntime } from "@/lib/auth/runtime";
import { formatManilaIsoDate, formatManilaTimestamp } from "./intern-dashboard";

export type DtrFilterMode = "month" | "all";

export interface ParsedDtrPeriodFilter {
  readonly mode: DtrFilterMode;
  readonly monthKey: string | null; // YYYY-MM when mode === "month"
  readonly invalidFilterNotice: string | null;
}

export interface DtrSessionItem {
  readonly sessionId: string;
  readonly attendanceDate: string;
  readonly startTimestamp: string;
  readonly endTimestamp: string | null;
  readonly startDisplayManila: string;
  readonly endDisplayManila: string | null;
  readonly originalStartDisplayManila: string;
  readonly originalEndDisplayManila: string | null;
  readonly startWasAdjusted: boolean;
  readonly endWasAdjusted: boolean;
  readonly adjustedWithUnchangedTimestamps: boolean;
  readonly durationMinutes: number | null;
  readonly durationDisplay: string;
  readonly status: AttendanceSession["status"];
  readonly source: SessionSource;
  readonly sourceLabel: string;
  readonly remarks: string;
}

export interface DtrDayRecord {
  readonly summary: DailySummary;
  readonly formattedDate: string;
  readonly sessions: readonly DtrSessionItem[];
}

export interface DtrPeriodTotals {
  readonly label: string;
  readonly daysCount: number;
  readonly completedSessionCount: number;
  readonly pendingSessionCount: number;
  readonly flaggedSessionCount: number;
  readonly totalRenderedMinutes: number;
  readonly totalBreakDeductionMinutes: number;
  readonly totalCreditedMinutes: number;
  readonly totalExcessMinutes: number;
}

export interface InternDtrViewModel {
  readonly identity: {
    readonly internId: string;
    readonly fullName: string;
    readonly team: string;
    readonly supervisorName: string;
  };
  readonly filter: ParsedDtrPeriodFilter;
  readonly currentManilaMonthKey: string;
  readonly availableMonths: readonly string[];
  readonly periodTotals: DtrPeriodTotals;
  readonly cumulativeProgress: {
    readonly requiredMinutes: number;
    readonly totalCreditedMinutes: number;
    readonly remainingMinutes: number;
    readonly completionPercent: number;
  } | null;
  readonly days: readonly DtrDayRecord[];
  readonly unresolvedOrphanSessions: readonly DtrSessionItem[];
  readonly totalAllTimeSummariesCount: number;
}

export type InternDtrLoadResult =
  | { readonly ok: true; readonly data: InternDtrViewModel }
  | { readonly ok: false; readonly errorMessage: string };

const MONTH_KEY_PATTERN = /^(20\d{2})-(0[1-9]|1[0-2])$/;

const SESSION_SOURCE_LABELS: Record<SessionSource, string> = {
  DISCORD: "Discord",
  SUPERVISOR_MANUAL: "Supervisor Manual",
  CORRECTION_APPROVAL: "Correction Approval",
};

export function formatSessionSourceLabel(source: SessionSource): string {
  return SESSION_SOURCE_LABELS[source] ?? source;
}

export function getCurrentManilaMonthKey(nowIso: string): string {
  const dt = new Date(nowIso);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(Number.isNaN(dt.getTime()) ? new Date() : dt);
  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${year}-${month}`;
}

export function formatMonthKeyLabel(monthKey: string): string {
  const match = MONTH_KEY_PATTERN.exec(monthKey);
  if (!match) return monthKey;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 15, 4, 0, 0));
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "long",
  }).format(dt);
}

/**
 * Formats an ISO-8601 timestamp in Asia/Manila.
 * Includes calendar date when the timestamp's Manila date differs from `attendanceDate`
 * (e.g., overnight shifts) to prevent ambiguity.
 */
export function formatSessionClockManila(
  isoTimestamp: string,
  attendanceDate: string,
): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return isoTimestamp;

  const manilaDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(parsed);

  if (manilaDate !== attendanceDate) {
    return formatManilaTimestamp(isoTimestamp);
  }

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(parsed);
}

/**
 * Validates and normalizes `/intern/dtr` query parameters (`month`, `view`).
 * - `/intern/dtr` (no params) -> defaults to current Asia/Manila calendar month.
 * - `/intern/dtr?view=all` -> explicit all-records mode.
 * - `/intern/dtr?month=YYYY-MM` -> validated calendar month.
 * - Duplicate, malformed, or ambiguous parameters -> safe fallback to current month + notice.
 */
export function parseDtrPeriodFilter(params: {
  month?: string | string[];
  view?: string | string[];
  currentManilaMonthKey: string;
}): ParsedDtrPeriodFilter {
  const { month, view, currentManilaMonthKey } = params;

  if (Array.isArray(month) || Array.isArray(view)) {
    return {
      mode: "month",
      monthKey: currentManilaMonthKey,
      invalidFilterNotice:
        "Duplicate period filter parameters were ignored. Showing the current month (Asia/Manila).",
    };
  }

  const trimmedView = view?.trim();
  const trimmedMonth = month?.trim();

  if (trimmedView && trimmedMonth) {
    return {
      mode: "month",
      monthKey: MONTH_KEY_PATTERN.test(trimmedMonth) ? trimmedMonth : currentManilaMonthKey,
      invalidFilterNotice:
        "Conflicting period filters were provided. Showing a single validated calendar month.",
    };
  }

  if (trimmedView !== undefined && trimmedView !== "") {
    if (trimmedView === "all") {
      return { mode: "all", monthKey: null, invalidFilterNotice: null };
    }
    return {
      mode: "month",
      monthKey: currentManilaMonthKey,
      invalidFilterNotice:
        "Unsupported view parameter. Showing the current month (Asia/Manila).",
    };
  }

  if (trimmedMonth !== undefined && trimmedMonth !== "") {
    if (MONTH_KEY_PATTERN.test(trimmedMonth)) {
      return { mode: "month", monthKey: trimmedMonth, invalidFilterNotice: null };
    }
    return {
      mode: "month",
      monthKey: currentManilaMonthKey,
      invalidFilterNotice:
        "Invalid month format requested. Expected YYYY-MM; showing the current month (Asia/Manila).",
    };
  }

  return {
    mode: "month",
    monthKey: currentManilaMonthKey,
    invalidFilterNotice: null,
  };
}

function toDtrSessionItem(session: AttendanceSession): DtrSessionItem {
  const startWasAdjusted = session.startTimestamp !== session.originalStartTimestamp;
  const endWasAdjusted =
    session.originalEndTimestamp !== null &&
    session.endTimestamp !== null &&
    session.endTimestamp !== session.originalEndTimestamp;
  const adjustedWithUnchangedTimestamps =
    session.status === "ADJUSTED" && !startWasAdjusted && !endWasAdjusted;

  return {
    sessionId: session.sessionId,
    attendanceDate: session.attendanceDate,
    startTimestamp: session.startTimestamp,
    endTimestamp: session.endTimestamp,
    startDisplayManila: formatSessionClockManila(session.startTimestamp, session.attendanceDate),
    endDisplayManila: session.endTimestamp
      ? formatSessionClockManila(session.endTimestamp, session.attendanceDate)
      : null,
    originalStartDisplayManila: formatSessionClockManila(
      session.originalStartTimestamp,
      session.attendanceDate,
    ),
    originalEndDisplayManila: session.originalEndTimestamp
      ? formatSessionClockManila(session.originalEndTimestamp, session.attendanceDate)
      : null,
    startWasAdjusted,
    endWasAdjusted,
    adjustedWithUnchangedTimestamps,
    durationMinutes: session.durationMinutes,
    durationDisplay:
      session.durationMinutes !== null ? formatMinutesAsDuration(session.durationMinutes) : "—",
    status: session.status,
    source: session.source,
    sourceLabel: formatSessionSourceLabel(session.source),
    remarks: session.remarks,
  };
}

/**
 * Pure personal DTR view-model builder.
 * Consumes authoritative DailySummary, AttendanceSession, and InternshipProgress records
 * and delegates monthly aggregation strictly to `@hiraiya/core`'s `computeMonthlySummary`.
 */
export function buildInternDtrViewModel(params: {
  profile: InternProfile;
  allSessions: readonly AttendanceSession[];
  allDailySummaries: readonly DailySummary[];
  progress: InternshipProgress | null;
  filter: ParsedDtrPeriodFilter;
  currentManilaMonthKey: string;
}): InternDtrViewModel {
  const { profile, allSessions, allDailySummaries, progress, filter, currentManilaMonthKey } =
    params;

  // Collect all distinct available months (newest-first) + current Manila month
  const monthSet = new Set<string>([currentManilaMonthKey]);
  for (const d of allDailySummaries) {
    if (MONTH_KEY_PATTERN.test(d.monthKey)) monthSet.add(d.monthKey);
  }
  for (const s of allSessions) {
    const mk = s.attendanceDate.slice(0, 7);
    if (MONTH_KEY_PATTERN.test(mk)) monthSet.add(mk);
  }
  if (filter.mode === "month" && filter.monthKey) {
    monthSet.add(filter.monthKey);
  }
  const availableMonths = [...monthSet].sort((a, b) => b.localeCompare(a));

  const scopedSummaries =
    filter.mode === "month" && filter.monthKey
      ? allDailySummaries.filter((d) => d.monthKey === filter.monthKey)
      : [...allDailySummaries];

  const scopedSessions =
    filter.mode === "month" && filter.monthKey
      ? allSessions.filter((s) => s.attendanceDate.startsWith(filter.monthKey!))
      : [...allSessions];

  // Period totals derived strictly through @hiraiya/core computeMonthlySummary
  let periodTotals: DtrPeriodTotals;
  if (filter.mode === "month" && filter.monthKey) {
    const monthly = computeMonthlySummary({
      internId: profile.internId,
      monthKey: filter.monthKey,
      dailySummaries: allDailySummaries,
    });
    periodTotals = {
      label: `${formatMonthKeyLabel(filter.monthKey)} Totals`,
      daysCount: monthly.workingDaysLogged,
      completedSessionCount: monthly.completedSessionCount,
      pendingSessionCount: monthly.pendingSessionCount,
      flaggedSessionCount: monthly.flaggedSessionCount,
      totalRenderedMinutes: monthly.totalRenderedMinutes,
      totalBreakDeductionMinutes: monthly.totalBreakDeductionMinutes,
      totalCreditedMinutes: monthly.totalCreditedMinutes,
      totalExcessMinutes: monthly.totalExcessMinutes,
    };
  } else {
    const distinctMonths = [...new Set(allDailySummaries.map((d) => d.monthKey))];
    const agg = distinctMonths.reduce(
      (acc, mk) => {
        const m = computeMonthlySummary({
          internId: profile.internId,
          monthKey: mk,
          dailySummaries: allDailySummaries,
        });
        return {
          daysCount: acc.daysCount + m.workingDaysLogged,
          completedSessionCount: acc.completedSessionCount + m.completedSessionCount,
          pendingSessionCount: acc.pendingSessionCount + m.pendingSessionCount,
          flaggedSessionCount: acc.flaggedSessionCount + m.flaggedSessionCount,
          totalRenderedMinutes: acc.totalRenderedMinutes + m.totalRenderedMinutes,
          totalBreakDeductionMinutes: acc.totalBreakDeductionMinutes + m.totalBreakDeductionMinutes,
          totalCreditedMinutes: acc.totalCreditedMinutes + m.totalCreditedMinutes,
          totalExcessMinutes: acc.totalExcessMinutes + m.totalExcessMinutes,
        };
      },
      {
        daysCount: 0,
        completedSessionCount: 0,
        pendingSessionCount: 0,
        flaggedSessionCount: 0,
        totalRenderedMinutes: 0,
        totalBreakDeductionMinutes: 0,
        totalCreditedMinutes: 0,
        totalExcessMinutes: 0,
      },
    );
    periodTotals = {
      label: "All Recorded Periods Totals",
      ...agg,
    };
  }

  // Group sessions chronologically within each authoritative attendanceDate
  const sessionsByDate = new Map<string, DtrSessionItem[]>();
  const sortedScopedSessions = [...scopedSessions].sort((a, b) =>
    a.startTimestamp.localeCompare(b.startTimestamp),
  );
  for (const session of sortedScopedSessions) {
    const arr = sessionsByDate.get(session.attendanceDate) ?? [];
    arr.push(toDtrSessionItem(session));
    sessionsByDate.set(session.attendanceDate, arr);
  }

  const summaryDates = new Set(scopedSummaries.map((d) => d.attendanceDate));

  // Daily attendance history sorted newest-first
  const days: DtrDayRecord[] = [...scopedSummaries]
    .sort((a, b) => b.attendanceDate.localeCompare(a.attendanceDate))
    .map((summary) => ({
      summary,
      formattedDate: formatManilaIsoDate(summary.attendanceDate),
      sessions: sessionsByDate.get(summary.attendanceDate) ?? [],
    }));

  // Unresolved sessions whose attendanceDate has no DailySummary row
  const unresolvedOrphanSessions: DtrSessionItem[] = sortedScopedSessions
    .filter(
      (s) =>
        !summaryDates.has(s.attendanceDate) &&
        (s.status === "ACTIVE" ||
          s.status === "FLAGGED_MISSING_OUT" ||
          s.status === "PENDING_APPROVAL"),
    )
    .map(toDtrSessionItem);

  return {
    identity: {
      internId: profile.internId,
      fullName: profile.fullName,
      team: profile.team,
      supervisorName: profile.supervisorName,
    },
    filter,
    currentManilaMonthKey,
    availableMonths,
    periodTotals,
    cumulativeProgress: progress
      ? {
          requiredMinutes: progress.requiredMinutes,
          totalCreditedMinutes: progress.totalCreditedMinutes,
          remainingMinutes: progress.remainingMinutes,
          completionPercent: progress.completionPercent,
        }
      : null,
    days,
    unresolvedOrphanSessions,
    totalAllTimeSummariesCount: allDailySummaries.length,
  };
}

/**
 * Authoritative server-side data loader for `/intern/dtr`.
 * Enforces `actor.role === "INTERN"` and scopes all queries strictly to `actor.internId`.
 */
export async function loadInternDtrData(params: {
  actor: InternProfile;
  month?: string | string[];
  view?: string | string[];
}): Promise<InternDtrLoadResult> {
  const { actor, month, view } = params;
  if (actor.role !== "INTERN") {
    return {
      ok: false,
      errorMessage: "You do not have permission to view this personal DTR.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const currentManilaMonthKey = getCurrentManilaMonthKey(runtime.nowIso());
    const filter = parseDtrPeriodFilter({ month, view, currentManilaMonthKey });

    const [allSessions, allDailySummaries, progress] = await Promise.all([
      runtime.attendance.listSessionsByIntern(actor.internId),
      runtime.attendance.listDailySummaries(actor.internId),
      runtime.attendance.getProgress(actor.internId),
    ]);

    return {
      ok: true,
      data: buildInternDtrViewModel({
        profile: actor,
        allSessions,
        allDailySummaries,
        progress,
        filter,
        currentManilaMonthKey,
      }),
    };
  } catch {
    return {
      ok: false,
      errorMessage:
        "Your attendance history is temporarily unavailable. Please refresh the page shortly.",
    };
  }
}
