import {
  formatMinutesAsDuration,
  type AccountStatus,
  type AttendanceSession,
  type CorrectionRequest,
  type DailySummary,
  type InternProfile,
  type InternshipProgress,
  type SessionStatus,
} from "@hiraiya/core";
import { getAppRuntime } from "@/lib/auth/runtime";
import {
  formatCorrectionTypeDisplayLabel,
  type InternCorrectionItem,
} from "./intern-corrections";
import { formatManilaIsoDate, formatManilaTimestamp } from "./intern-dashboard";
import {
  formatSessionClockManila,
  formatSessionSourceLabel,
  type DtrDayRecord,
  type DtrSessionItem,
} from "./intern-dtr";
import {
  DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
  filterSupervisorDirectory,
  type SupervisorAttendanceState,
  type SupervisorAttentionFilter,
  type SupervisorDirectoryFilters,
  type SupervisorDirectoryItem,
} from "./supervisor-directory-filter";

export {
  DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
  filterSupervisorDirectory,
  type SupervisorAttendanceState,
  type SupervisorAttentionFilter,
  type SupervisorDirectoryFilters,
  type SupervisorDirectoryItem,
};

export interface SupervisorOverviewMetrics {
  readonly totalAssignedInterns: number;
  readonly activeAssignedInterns: number;
  readonly completedRequirementInterns: number;
  readonly currentlyTimedInInterns: number;
  readonly internsWithFlaggedSessions: number;
  readonly flaggedSessionsCount: number;
  readonly pendingNonWorkingSessionsCount: number;
  readonly pendingCorrectionRequestsCount: number;
}

export interface SupervisorDashboardViewModel {
  readonly supervisor: {
    readonly internId: string;
    readonly fullName: string;
    readonly team: string;
    readonly canEditAttendance: boolean;
  };
  readonly metrics: SupervisorOverviewMetrics;
  readonly availableTeams: readonly string[];
  readonly interns: readonly SupervisorDirectoryItem[];
}

export type SupervisorDashboardLoadResult =
  | { readonly ok: true; readonly data: SupervisorDashboardViewModel }
  | { readonly ok: false; readonly errorMessage: string };

function toDtrSessionItem(session: AttendanceSession): DtrSessionItem {
  const startWasAdjusted =
    Boolean(session.originalStartTimestamp) &&
    session.originalStartTimestamp !== session.startTimestamp;
  const endWasAdjusted =
    session.endTimestamp !== null &&
    session.originalEndTimestamp !== null &&
    session.originalEndTimestamp !== session.endTimestamp;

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
      session.originalStartTimestamp || session.startTimestamp,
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
      session.durationMinutes !== null ? formatMinutesAsDuration(session.durationMinutes) : "Open",
    status: session.status,
    source: session.source,
    sourceLabel: formatSessionSourceLabel(session.source),
    remarks: session.remarks,
  };
}

export interface SupervisorInternBundle {
  readonly profile: InternProfile;
  readonly sessions: readonly AttendanceSession[];
  readonly dailySummaries: readonly DailySummary[];
  readonly progress: InternshipProgress | null;
  readonly corrections: readonly CorrectionRequest[];
}

/**
 * Pure view-model builder for `/supervisor` from authoritative assigned-intern bundles.
 */
export function buildSupervisorDashboardViewModel(params: {
  supervisor: InternProfile;
  bundles: readonly SupervisorInternBundle[];
}): SupervisorDashboardViewModel {
  const { supervisor, bundles } = params;

  let activeAssignedInterns = 0;
  let completedRequirementInterns = 0;
  let currentlyTimedInInterns = 0;
  let internsWithFlaggedSessions = 0;
  let flaggedSessionsCount = 0;
  let pendingNonWorkingSessionsCount = 0;
  let pendingCorrectionRequestsCount = 0;

  const teamSet = new Set<string>();
  const directoryItems: SupervisorDirectoryItem[] = [];

  for (const bundle of bundles) {
    const { profile, sessions, progress, corrections } = bundle;
    if (profile.team) teamSet.add(profile.team);

    if (profile.status === "ACTIVE") {
      activeAssignedInterns += 1;
    }

    const requiredMinutes = progress?.requiredMinutes ?? profile.requiredMinutes;
    const creditedMinutes = progress?.totalCreditedMinutes ?? 0;
    const remainingMinutes = progress?.remainingMinutes ?? Math.max(0, requiredMinutes - creditedMinutes);
    const completionPercent =
      progress?.completionPercent ??
      (requiredMinutes > 0
        ? Math.min(100, Math.round((creditedMinutes / requiredMinutes) * 1000) / 10)
        : 0);
    const requirementCompleted = remainingMinutes === 0 && requiredMinutes > 0;
    if (requirementCompleted) {
      completedRequirementInterns += 1;
    }

    const activeSession = sessions.find((s) => s.status === "ACTIVE") ?? null;
    const internFlaggedCount = sessions.filter((s) => s.status === "FLAGGED_MISSING_OUT").length;
    const internPendingNonWorkingCount = sessions.filter(
      (s) => s.status === "PENDING_APPROVAL",
    ).length;
    const internPendingCorrCount = corrections.filter((c) => c.status === "PENDING").length;

    if (activeSession) currentlyTimedInInterns += 1;
    if (internFlaggedCount > 0) internsWithFlaggedSessions += 1;
    flaggedSessionsCount += internFlaggedCount;
    pendingNonWorkingSessionsCount += internPendingNonWorkingCount;
    pendingCorrectionRequestsCount += internPendingCorrCount;

    let attendanceState: SupervisorAttendanceState = "NO_ACTIVE_SESSION";
    if (activeSession) {
      attendanceState = "TIMED_IN";
    } else if (internFlaggedCount > 0) {
      attendanceState = "FLAGGED";
    } else if (internPendingNonWorkingCount > 0) {
      attendanceState = "PENDING_APPROVAL";
    }

    directoryItems.push({
      internId: profile.internId,
      fullName: profile.fullName,
      team: profile.team,
      school: profile.school,
      course: profile.course,
      accountStatus: profile.status,
      requiredMinutes,
      creditedMinutes,
      remainingMinutes,
      completionPercent,
      requirementCompleted,
      projectedCompletionDate: progress?.projectedCompletionDate ?? null,
      attendanceState,
      activeSessionStartedManila: activeSession
        ? formatManilaTimestamp(activeSession.startTimestamp)
        : null,
      flaggedSessionsCount: internFlaggedCount,
      pendingNonWorkingSessionsCount: internPendingNonWorkingCount,
      pendingCorrectionRequestsCount: internPendingCorrCount,
      completedDaysCount: progress?.completedDaysCount ?? 0,
      lastActivityManila: progress?.lastActivityAt
        ? formatManilaTimestamp(progress.lastActivityAt)
        : null,
    });
  }

  // Deterministic ordering: needs-attention first, then alphabetical by fullName
  directoryItems.sort((a, b) => {
    const aAttn =
      a.flaggedSessionsCount + a.pendingNonWorkingSessionsCount + a.pendingCorrectionRequestsCount;
    const bAttn =
      b.flaggedSessionsCount + b.pendingNonWorkingSessionsCount + b.pendingCorrectionRequestsCount;
    if (aAttn > 0 && bAttn === 0) return -1;
    if (bAttn > 0 && aAttn === 0) return 1;
    return a.fullName.localeCompare(b.fullName);
  });

  return {
    supervisor: {
      internId: supervisor.internId,
      fullName: supervisor.fullName,
      team: supervisor.team,
      canEditAttendance: supervisor.canEditAttendance,
    },
    metrics: {
      totalAssignedInterns: bundles.length,
      activeAssignedInterns,
      completedRequirementInterns,
      currentlyTimedInInterns,
      internsWithFlaggedSessions,
      flaggedSessionsCount,
      pendingNonWorkingSessionsCount,
      pendingCorrectionRequestsCount,
    },
    availableTeams: Array.from(teamSet).sort((a, b) => a.localeCompare(b)),
    interns: directoryItems,
  };
}

/**
 * Authoritative Server Component loader for `/supervisor`.
 * Scopes strictly to `supervisorActor.internId` via `runtime.users.listBySupervisorId()`.
 */
export async function loadSupervisorDashboardData(
  supervisorActor: InternProfile,
): Promise<SupervisorDashboardLoadResult> {
  if (supervisorActor.role !== "SUPERVISOR" || supervisorActor.status !== "ACTIVE") {
    return {
      ok: false,
      errorMessage: "Supervisor access is required to view assigned intern records.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const assignedRoster = (await runtime.users.listBySupervisorId(supervisorActor.internId)).filter(
      (u) => u.role === "INTERN",
    );

    if (assignedRoster.length === 0) {
      return {
        ok: true,
        data: buildSupervisorDashboardViewModel({
          supervisor: supervisorActor,
          bundles: [],
        }),
      };
    }

    const assignedIds = assignedRoster.map((u) => u.internId);
    const allCorrections = await runtime.corrections.listByInternIds(assignedIds);
    const correctionsByIntern = new Map<string, CorrectionRequest[]>();
    for (const corr of allCorrections) {
      const list = correctionsByIntern.get(corr.internId) ?? [];
      list.push(corr);
      correctionsByIntern.set(corr.internId, list);
    }

    // Reuses the 5-second per-tab CachedSheetsTransport underneath (1 read per tab, avoiding N+1 external API calls)
    const bundles: SupervisorInternBundle[] = await Promise.all(
      assignedRoster.map(async (profile) => {
        const [sessions, dailySummaries, progress] = await Promise.all([
          runtime.attendance.listSessionsByIntern(profile.internId),
          runtime.attendance.listDailySummaries(profile.internId),
          runtime.attendance.getProgress(profile.internId),
        ]);
        return {
          profile,
          sessions,
          dailySummaries,
          progress,
          corrections: correctionsByIntern.get(profile.internId) ?? [],
        };
      }),
    );

    return {
      ok: true,
      data: buildSupervisorDashboardViewModel({
        supervisor: supervisorActor,
        bundles,
      }),
    };
  } catch {
    return {
      ok: false,
      errorMessage:
        "Unable to load assigned intern records from the attendance store right now. Please try again in a moment.",
    };
  }
}

export interface SupervisorInternDetailViewModel {
  readonly intern: {
    readonly internId: string;
    readonly fullName: string;
    readonly team: string;
    readonly school: string;
    readonly course: string;
    readonly accountStatus: AccountStatus;
    readonly supervisorName: string;
    readonly startDate: string;
  };
  readonly progress: {
    readonly requiredMinutes: number;
    readonly creditedMinutes: number;
    readonly remainingMinutes: number;
    readonly completionPercent: number;
    readonly completedDaysCount: number;
    readonly projectedCompletionDate: string | null;
    readonly formattedProjectedDate: string | null;
  };
  readonly attendanceOverview: {
    readonly currentState: SupervisorAttendanceState;
    readonly activeSessionStartManila: string | null;
    readonly flaggedSessionsCount: number;
    readonly pendingNonWorkingSessionsCount: number;
    readonly pendingCorrectionRequestsCount: number;
  };
  readonly days: readonly DtrDayRecord[];
  readonly unresolvedOrphanSessions: readonly DtrSessionItem[];
  readonly correctionCounts: {
    readonly total: number;
    readonly pending: number;
    readonly approved: number;
    readonly rejected: number;
  };
  readonly recentCorrections: readonly InternCorrectionItem[];
}

export type SupervisorInternDetailLoadResult =
  | { readonly ok: true; readonly data: SupervisorInternDetailViewModel }
  | {
      readonly ok: false;
      readonly reason: "forbidden" | "unavailable";
      readonly errorMessage: string;
    };

/**
 * Pure view-model builder for `/supervisor/interns/[internId]` (read-only).
 */
export function buildSupervisorInternDetailViewModel(
  bundle: SupervisorInternBundle,
): SupervisorInternDetailViewModel {
  const { profile, sessions, dailySummaries, progress, corrections } = bundle;

  const requiredMinutes = progress?.requiredMinutes ?? profile.requiredMinutes;
  const creditedMinutes = progress?.totalCreditedMinutes ?? 0;
  const remainingMinutes = progress?.remainingMinutes ?? Math.max(0, requiredMinutes - creditedMinutes);
  const completionPercent =
    progress?.completionPercent ??
    (requiredMinutes > 0
      ? Math.min(100, Math.round((creditedMinutes / requiredMinutes) * 1000) / 10)
      : 0);

  const activeSession = sessions.find((s) => s.status === "ACTIVE") ?? null;
  const flaggedSessionsCount = sessions.filter((s) => s.status === "FLAGGED_MISSING_OUT").length;
  const pendingNonWorkingSessionsCount = sessions.filter(
    (s) => s.status === "PENDING_APPROVAL",
  ).length;
  const pendingCorrectionRequestsCount = corrections.filter((c) => c.status === "PENDING").length;

  let currentState: SupervisorAttendanceState = "NO_ACTIVE_SESSION";
  if (activeSession) {
    currentState = "TIMED_IN";
  } else if (flaggedSessionsCount > 0) {
    currentState = "FLAGGED";
  } else if (pendingNonWorkingSessionsCount > 0) {
    currentState = "PENDING_APPROVAL";
  }

  // Group sessions chronologically by attendanceDate
  const sessionsByDate = new Map<string, DtrSessionItem[]>();
  const sessionById = new Map<string, AttendanceSession>();
  for (const s of sessions) {
    sessionById.set(s.sessionId, s);
    const list = sessionsByDate.get(s.attendanceDate) ?? [];
    list.push(toDtrSessionItem(s));
    sessionsByDate.set(s.attendanceDate, list);
  }
  for (const list of sessionsByDate.values()) {
    list.sort((a, b) => a.startTimestamp.localeCompare(b.startTimestamp));
  }

  const summaryDates = new Set<string>();
  const sortedSummaries = [...dailySummaries].sort((a, b) =>
    b.attendanceDate.localeCompare(a.attendanceDate),
  );
  const days: DtrDayRecord[] = sortedSummaries.map((summary) => {
    summaryDates.add(summary.attendanceDate);
    return {
      summary,
      formattedDate: formatManilaIsoDate(summary.attendanceDate),
      sessions: sessionsByDate.get(summary.attendanceDate) ?? [],
    };
  });

  const unresolvedStatuses: ReadonlySet<SessionStatus> = new Set([
    "ACTIVE",
    "FLAGGED_MISSING_OUT",
    "PENDING_APPROVAL",
  ]);
  const unresolvedOrphanSessions: DtrSessionItem[] = [];
  for (const [date, list] of sessionsByDate.entries()) {
    if (!summaryDates.has(date)) {
      for (const item of list) {
        if (unresolvedStatuses.has(item.status)) {
          unresolvedOrphanSessions.push(item);
        }
      }
    }
  }
  unresolvedOrphanSessions.sort((a, b) => b.startTimestamp.localeCompare(a.startTimestamp));

  const sortedCorrections = [...corrections].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const recentCorrections: InternCorrectionItem[] = sortedCorrections.slice(0, 10).map((req) => {
    const ref = req.targetSessionId ? (sessionById.get(req.targetSessionId) ?? null) : null;
    return {
      requestId: req.requestId,
      attendanceDate: req.attendanceDate,
      formattedAttendanceDate: formatManilaIsoDate(req.attendanceDate),
      requestType: req.requestType,
      requestTypeLabel: formatCorrectionTypeDisplayLabel(req.requestType),
      status: req.status,
      targetSessionId: req.targetSessionId,
      referencedSession: ref
        ? {
            sessionId: ref.sessionId,
            attendanceDate: ref.attendanceDate,
            startDisplayManila: formatSessionClockManila(ref.startTimestamp, ref.attendanceDate),
            endDisplayManila: ref.endTimestamp
              ? formatSessionClockManila(ref.endTimestamp, ref.attendanceDate)
              : null,
            durationDisplay:
              ref.durationMinutes !== null ? formatMinutesAsDuration(ref.durationMinutes) : "Open",
            status: ref.status,
            sourceLabel: formatSessionSourceLabel(ref.source),
          }
        : null,
      proposedStartDisplayManila: req.proposedStartTimestamp
        ? formatManilaTimestamp(req.proposedStartTimestamp)
        : null,
      proposedEndDisplayManila: req.proposedEndTimestamp
        ? formatManilaTimestamp(req.proposedEndTimestamp)
        : null,
      reason: req.reason,
      createdAt: req.createdAt,
      createdAtManila: formatManilaTimestamp(req.createdAt),
      reviewedAt: req.reviewedAt,
      reviewedAtManila: req.reviewedAt ? formatManilaTimestamp(req.reviewedAt) : null,
      reviewedById: req.reviewedBy,
      reviewerDisplayLabel: req.reviewedBy ?? null,
      reviewNotes: req.reviewNotes,
    };
  });

  const projected = progress?.projectedCompletionDate ?? null;

  return {
    intern: {
      internId: profile.internId,
      fullName: profile.fullName,
      team: profile.team,
      school: profile.school,
      course: profile.course,
      accountStatus: profile.status,
      supervisorName: profile.supervisorName,
      startDate: profile.startDate,
    },
    progress: {
      requiredMinutes,
      creditedMinutes,
      remainingMinutes,
      completionPercent,
      completedDaysCount: progress?.completedDaysCount ?? 0,
      projectedCompletionDate: projected,
      formattedProjectedDate: projected ? formatManilaIsoDate(projected) : null,
    },
    attendanceOverview: {
      currentState,
      activeSessionStartManila: activeSession
        ? formatManilaTimestamp(activeSession.startTimestamp)
        : null,
      flaggedSessionsCount,
      pendingNonWorkingSessionsCount,
      pendingCorrectionRequestsCount,
    },
    days,
    unresolvedOrphanSessions,
    correctionCounts: {
      total: corrections.length,
      pending: pendingCorrectionRequestsCount,
      approved: corrections.filter((c) => c.status === "APPROVED").length,
      rejected: corrections.filter((c) => c.status === "REJECTED").length,
    },
    recentCorrections,
  };
}

/**
 * Authoritative Server Component loader for `/supervisor/interns/[internId]`.
 * Enforces assignment ownership BEFORE reading attendance or correction records.
 */
export async function loadSupervisorInternDetailData(
  supervisorActor: InternProfile,
  targetInternId: string,
): Promise<SupervisorInternDetailLoadResult> {
  if (supervisorActor.role !== "SUPERVISOR" || supervisorActor.status !== "ACTIVE") {
    return {
      ok: false,
      reason: "forbidden",
      errorMessage: "You do not have permission to view this intern record.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const target = await runtime.users.findByInternId(targetInternId);

    // Authoritative assignment guard before retrieving restricted attendance or correction data
    if (!target || target.role !== "INTERN" || target.supervisorId !== supervisorActor.internId) {
      return {
        ok: false,
        reason: "forbidden",
        errorMessage: "You do not have permission to view this intern record.",
      };
    }

    const [sessions, dailySummaries, progress, corrections] = await Promise.all([
      runtime.attendance.listSessionsByIntern(target.internId),
      runtime.attendance.listDailySummaries(target.internId),
      runtime.attendance.getProgress(target.internId),
      runtime.corrections.listByIntern(target.internId),
    ]);

    return {
      ok: true,
      data: buildSupervisorInternDetailViewModel({
        profile: target,
        sessions,
        dailySummaries,
        progress,
        corrections,
      }),
    };
  } catch {
    return {
      ok: false,
      reason: "unavailable",
      errorMessage:
        "Unable to load intern attendance records from the attendance store right now. Please try again in a moment.",
    };
  }
}
