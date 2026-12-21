import {
  formatMinutesAsDuration,
  formatMinutesAsHours,
  type AttendanceSession,
  type CorrectionRequest,
  type CorrectionRequestType,
  type DailySummary,
  type InternProfile,
  type InternshipProgress,
  type SessionStatus,
} from "@hiraiya/core";
import { getAppRuntime } from "@/lib/auth/runtime";

export type CurrentAttendanceBannerState =
  | {
      readonly kind: "ACTIVE";
      readonly sessionId: string;
      readonly attendanceDate: string;
      readonly startTimestamp: string;
      readonly formattedStartManila: string;
      readonly status: Extract<SessionStatus, "ACTIVE">;
    }
  | {
      readonly kind: "FLAGGED_MISSING_OUT";
      readonly sessionId: string;
      readonly attendanceDate: string;
      readonly startTimestamp: string;
      readonly formattedStartManila: string;
      readonly flaggedCount: number;
      readonly status: Extract<SessionStatus, "FLAGGED_MISSING_OUT">;
    }
  | {
      readonly kind: "PENDING_APPROVAL";
      readonly pendingCount: number;
      readonly latestDate: string;
      readonly status: Extract<SessionStatus, "PENDING_APPROVAL">;
    }
  | {
      readonly kind: "NO_ACTIVE_SESSION";
    };

export interface InternDashboardViewModel {
  readonly identity: {
    readonly internId: string;
    readonly fullName: string;
    readonly team: string;
    readonly supervisorName: string;
    readonly role: InternProfile["role"];
  };
  readonly currentStatus: CurrentAttendanceBannerState;
  readonly metrics: {
    readonly requiredMinutes: number;
    readonly creditedMinutes: number;
    readonly remainingMinutes: number;
    readonly completionPercent: number;
    readonly completedDaysCount: number;
    readonly flaggedSessionsCount: number;
    readonly projectedCompletionDate: string | null;
    readonly hasRecordedProgress: boolean;
    readonly isCompleted: boolean;
  };
  readonly recentDailySummaries: readonly DailySummary[];
  readonly totalDailySummariesCount: number;
  readonly recentCorrections: readonly CorrectionRequest[];
  readonly totalCorrectionsCount: number;
}

export type InternDashboardLoadResult =
  | { readonly ok: true; readonly data: InternDashboardViewModel }
  | { readonly ok: false; readonly errorMessage: string };

const MAX_RECENT_DAILY_SUMMARIES = 5;
const MAX_RECENT_CORRECTIONS = 5;

const CORRECTION_TYPE_LABELS: Record<CorrectionRequestType, string> = {
  EDIT_TIME: "Edit Time",
  ADD_MISSING_SESSION: "Add Missing Session",
  RESOLVE_MISSING_OUT: "Resolve Missing Out",
  REMARK_UPDATE: "Remark Update",
};

export function formatCorrectionTypeLabel(type: CorrectionRequestType): string {
  return CORRECTION_TYPE_LABELS[type] ?? type;
}

export function formatHoursAndMinutes(minutes: number): {
  readonly primary: string;
  readonly secondary: string;
} {
  const safeMinutes = Math.max(0, Math.trunc(minutes));
  const wholeHours = Math.floor(safeMinutes / 60);
  const remMins = safeMinutes % 60;
  const primary =
    remMins === 0
      ? `${wholeHours} ${wholeHours === 1 ? "hour" : "hours"}`
      : formatMinutesAsDuration(safeMinutes);
  const secondary = `${formatMinutesAsHours(safeMinutes)} h (${safeMinutes.toLocaleString("en-US")} min)`;
  return { primary, secondary };
}

export function formatManilaTimestamp(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(parsed);
}

export function formatManilaIsoDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 4, 0, 0));
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "2-digit",
    weekday: "short",
  }).format(dt);
}

export function deriveCurrentAttendanceStatus(
  sessions: readonly AttendanceSession[],
): CurrentAttendanceBannerState {
  const flagged = sessions
    .filter((s) => s.status === "FLAGGED_MISSING_OUT")
    .sort((a, b) => b.startTimestamp.localeCompare(a.startTimestamp));
  if (flagged.length > 0) {
    const latest = flagged[0]!;
    return {
      kind: "FLAGGED_MISSING_OUT",
      sessionId: latest.sessionId,
      attendanceDate: latest.attendanceDate,
      startTimestamp: latest.startTimestamp,
      formattedStartManila: formatManilaTimestamp(latest.startTimestamp),
      flaggedCount: flagged.length,
      status: "FLAGGED_MISSING_OUT",
    };
  }

  const active = sessions
    .filter((s) => s.status === "ACTIVE")
    .sort((a, b) => b.startTimestamp.localeCompare(a.startTimestamp));
  if (active.length > 0) {
    const current = active[0]!;
    return {
      kind: "ACTIVE",
      sessionId: current.sessionId,
      attendanceDate: current.attendanceDate,
      startTimestamp: current.startTimestamp,
      formattedStartManila: formatManilaTimestamp(current.startTimestamp),
      status: "ACTIVE",
    };
  }

  const pending = sessions
    .filter((s) => s.status === "PENDING_APPROVAL")
    .sort((a, b) => b.attendanceDate.localeCompare(a.attendanceDate));
  if (pending.length > 0) {
    return {
      kind: "PENDING_APPROVAL",
      pendingCount: pending.length,
      latestDate: pending[0]!.attendanceDate,
      status: "PENDING_APPROVAL",
    };
  }

  return { kind: "NO_ACTIVE_SESSION" };
}

/**
 * Pure view-model builder for the Intern Dashboard.
 * Strictly consumes authoritative backend totals without recalculating official
 * break deductions, daily credit caps, completion percentages, or projections.
 */
export function buildInternDashboardViewModel(params: {
  profile: InternProfile;
  sessions: readonly AttendanceSession[];
  dailySummaries: readonly DailySummary[];
  progress: InternshipProgress | null;
  corrections: readonly CorrectionRequest[];
}): InternDashboardViewModel {
  const { profile, sessions, dailySummaries, progress, corrections } = params;

  const requiredMinutes = progress ? progress.requiredMinutes : profile.requiredMinutes;
  const creditedMinutes = progress ? progress.totalCreditedMinutes : 0;
  const remainingMinutes = progress ? progress.remainingMinutes : profile.requiredMinutes;
  const completionPercent = progress ? progress.completionPercent : 0;
  const completedDaysCount = progress ? progress.completedDaysCount : 0;
  const flaggedSessionsCount = progress
    ? progress.flaggedSessionsCount
    : sessions.filter((s) => s.status === "FLAGGED_MISSING_OUT").length;

  const sortedSummaries = [...dailySummaries].sort((a, b) =>
    b.attendanceDate.localeCompare(a.attendanceDate),
  );
  const sortedCorrections = [...corrections].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );

  return {
    identity: {
      internId: profile.internId,
      fullName: profile.fullName,
      team: profile.team,
      supervisorName: profile.supervisorName,
      role: profile.role,
    },
    currentStatus: deriveCurrentAttendanceStatus(sessions),
    metrics: {
      requiredMinutes,
      creditedMinutes,
      remainingMinutes,
      completionPercent,
      completedDaysCount,
      flaggedSessionsCount,
      projectedCompletionDate: progress?.projectedCompletionDate ?? null,
      hasRecordedProgress: progress !== null,
      isCompleted: remainingMinutes === 0 && creditedMinutes >= requiredMinutes && requiredMinutes > 0,
    },
    recentDailySummaries: sortedSummaries.slice(0, MAX_RECENT_DAILY_SUMMARIES),
    totalDailySummariesCount: sortedSummaries.length,
    recentCorrections: sortedCorrections.slice(0, MAX_RECENT_CORRECTIONS),
    totalCorrectionsCount: sortedCorrections.length,
  };
}

/**
 * Server-side authoritative data loader for `/intern`.
 * Always scopes reads strictly to the authenticated `actor.internId`.
 */
export async function loadInternDashboardData(
  actor: InternProfile,
): Promise<InternDashboardLoadResult> {
  if (actor.role !== "INTERN") {
    return {
      ok: false,
      errorMessage: "You do not have permission to view the intern dashboard.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const [sessions, dailySummaries, progress, corrections] = await Promise.all([
      runtime.attendance.listSessionsByIntern(actor.internId),
      runtime.attendance.listDailySummaries(actor.internId),
      runtime.attendance.getProgress(actor.internId),
      runtime.corrections.listByIntern(actor.internId),
    ]);

    return {
      ok: true,
      data: buildInternDashboardViewModel({
        profile: actor,
        sessions,
        dailySummaries,
        progress,
        corrections,
      }),
    };
  } catch {
    return {
      ok: false,
      errorMessage:
        "Attendance records are temporarily unavailable. Please refresh the page shortly.",
    };
  }
}
