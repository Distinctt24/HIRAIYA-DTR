import type {
  AdjustmentLog,
  AttendanceSession,
  AuditActionType,
  CorrectionRequest,
  InternProfile,
  InternshipProgress,
} from "@hiraiya/core";
import { getAppRuntime } from "@/lib/auth";
import { formatManilaTimestamp } from "./intern-dashboard";
import { formatAuditActionLabel } from "./supervisor-audit-filter";

export interface AccountCohortMetrics {
  readonly totalAccounts: number;
  readonly totalInterns: number;
  readonly activeInterns: number;
  readonly inactiveInterns: number;
  readonly totalSupervisors: number;
  readonly activeSupervisors: number;
  readonly totalAdmins: number;
  readonly activeAdmins: number;
  readonly internsWithSupervisor: number;
  readonly internsWithoutSupervisor: number;
  readonly activeInternsWithoutActiveSupervisor: number;
}

export interface CohortProgressSummary {
  readonly totalInterns: number;
  readonly internsWithProgressRecord: number;
  readonly internsMissingProgressRecord: number;
  readonly internsCompletedRequirement: number;
  readonly internsWithRemainingHours: number;
  readonly totalCreditedMinutes: number;
  readonly totalRemainingMinutes: number;
  readonly totalRequiredMinutes: number;
  /**
   * Weighted cohort completion percentage across interns with valid progress records:
   * `sum(min(totalCreditedMinutes, requiredMinutes)) / sum(requiredMinutes) * 100`.
   * Null when no valid positive required-minutes denominator exists.
   */
  readonly weightedCompletionPercent: number | null;
}

export interface OperationalAttentionSummary {
  readonly internsWithActiveSessions: number;
  readonly activeSessionsCount: number;
  readonly internsWithFlaggedSessions: number;
  readonly flaggedSessionsCount: number;
  readonly internsWithPendingNonWorking: number;
  readonly pendingNonWorkingSessionsCount: number;
  readonly internsWithPendingCorrections: number;
  readonly pendingCorrectionRequestsCount: number;
  readonly internsWithoutSupervisorCount: number;
  readonly internsMissingProgressCount: number;
}

export interface TeamOverviewRow {
  readonly teamName: string;
  readonly isUnassignedTeam: boolean;
  readonly totalInterns: number;
  readonly activeInterns: number;
  readonly assignedInterns: number;
  readonly internsWithProgress: number;
  readonly flaggedSessionsCount: number;
  readonly pendingNonWorkingSessionsCount: number;
  readonly pendingCorrectionRequestsCount: number;
}

export interface SupervisorCoverageRow {
  readonly supervisorId: string;
  readonly fullName: string;
  readonly team: string;
  readonly accountStatus: InternProfile["status"];
  readonly assignedInternCount: number;
  readonly activeAssignedInternCount: number;
  readonly flaggedSessionsCount: number;
  readonly pendingCorrectionRequestsCount: number;
}

export interface RecentAdminAuditItem {
  readonly logId: string;
  readonly actionType: AuditActionType;
  readonly actionLabel: string;
  readonly internId: string;
  readonly internName: string;
  readonly sessionId: string;
  readonly relatedRequestId: string | null;
  readonly actorName: string;
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly reason: string;
  readonly createdAt: string;
  readonly createdAtManila: string;
}

export interface AdminDashboardViewModel {
  readonly admin: {
    readonly internId: string;
    readonly fullName: string;
    readonly team: string;
    readonly canEditAttendance: boolean;
  };
  readonly accounts: AccountCohortMetrics;
  readonly progress: CohortProgressSummary;
  readonly attention: OperationalAttentionSummary;
  readonly teams: readonly TeamOverviewRow[];
  readonly supervisors: readonly SupervisorCoverageRow[];
  readonly recentActivity: readonly RecentAdminAuditItem[];
  readonly totalAuditLogsCount: number;
}

export type AdminDashboardLoadResult =
  | { readonly ok: true; readonly data: AdminDashboardViewModel }
  | {
      readonly ok: false;
      readonly reason: "forbidden" | "unavailable";
      readonly errorMessage: string;
    };

export interface AdminDashboardInput {
  readonly admin: InternProfile;
  readonly allUsers: readonly InternProfile[];
  readonly sessionsByInternId: ReadonlyMap<string, readonly AttendanceSession[]>;
  readonly progressByInternId: ReadonlyMap<string, InternshipProgress | null>;
  readonly corrections: readonly CorrectionRequest[];
  readonly auditLogs: readonly AdjustmentLog[];
}

const RECENT_AUDIT_LIMIT = 8;

export function buildAdminDashboardViewModel(
  input: AdminDashboardInput,
): AdminDashboardViewModel {
  const interns = input.allUsers.filter((u) => u.role === "INTERN");
  const supervisors = input.allUsers.filter((u) => u.role === "SUPERVISOR");
  const admins = input.allUsers.filter((u) => u.role === "ADMIN");

  const activeSupervisorIds = new Set(
    supervisors.filter((s) => s.status === "ACTIVE").map((s) => s.internId),
  );
  const internNameById = new Map(interns.map((i) => [i.internId, i.fullName]));

  // 1. Account & Cohort Metrics
  let activeInterns = 0;
  let inactiveInterns = 0;
  let internsWithSupervisor = 0;
  let internsWithoutSupervisor = 0;
  let activeInternsWithoutActiveSupervisor = 0;

  for (const intern of interns) {
    const isActive = intern.status === "ACTIVE";
    if (isActive) activeInterns += 1;
    else inactiveInterns += 1;

    const supId = intern.supervisorId?.trim() ?? "";
    if (supId.length > 0) {
      internsWithSupervisor += 1;
      if (isActive && !activeSupervisorIds.has(supId)) {
        activeInternsWithoutActiveSupervisor += 1;
      }
    } else {
      internsWithoutSupervisor += 1;
      if (isActive) {
        activeInternsWithoutActiveSupervisor += 1;
      }
    }
  }

  const accounts: AccountCohortMetrics = {
    totalAccounts: input.allUsers.length,
    totalInterns: interns.length,
    activeInterns,
    inactiveInterns,
    totalSupervisors: supervisors.length,
    activeSupervisors: supervisors.filter((s) => s.status === "ACTIVE").length,
    totalAdmins: admins.length,
    activeAdmins: admins.filter((a) => a.status === "ACTIVE").length,
    internsWithSupervisor,
    internsWithoutSupervisor,
    activeInternsWithoutActiveSupervisor,
  };

  // 2. Cohort Progress Summary (strictly from authoritative InternshipProgress rows)
  let internsWithProgressRecord = 0;
  let internsCompletedRequirement = 0;
  let internsWithRemainingHours = 0;
  let totalCreditedMinutes = 0;
  let totalRemainingMinutes = 0;
  let totalRequiredMinutes = 0;
  let totalBoundedCreditedMinutes = 0;

  for (const intern of interns) {
    const prog = input.progressByInternId.get(intern.internId) ?? null;
    if (!prog) continue;
    internsWithProgressRecord += 1;

    const credited = Math.max(0, prog.totalCreditedMinutes);
    const required = Math.max(0, prog.requiredMinutes);
    const remaining = Math.max(0, prog.remainingMinutes);

    totalCreditedMinutes += credited;
    totalRemainingMinutes += remaining;
    totalRequiredMinutes += required;
    totalBoundedCreditedMinutes += required > 0 ? Math.min(credited, required) : 0;

    if (required > 0 && credited >= required) {
      internsCompletedRequirement += 1;
    } else if (remaining > 0) {
      internsWithRemainingHours += 1;
    }
  }

  const internsMissingProgressRecord = interns.length - internsWithProgressRecord;
  const weightedCompletionPercent =
    totalRequiredMinutes > 0
      ? Math.round((totalBoundedCreditedMinutes / totalRequiredMinutes) * 1000) / 10
      : null;

  const progress: CohortProgressSummary = {
    totalInterns: interns.length,
    internsWithProgressRecord,
    internsMissingProgressRecord,
    internsCompletedRequirement,
    internsWithRemainingHours,
    totalCreditedMinutes,
    totalRemainingMinutes,
    totalRequiredMinutes,
    weightedCompletionPercent,
  };

  // 3. Operational Attention Summary (distinct intern counts vs. session/request counts)
  const pendingCorrectionsByIntern = new Map<string, number>();
  for (const cor of input.corrections) {
    if (cor.status === "PENDING") {
      pendingCorrectionsByIntern.set(
        cor.internId,
        (pendingCorrectionsByIntern.get(cor.internId) ?? 0) + 1,
      );
    }
  }

  let internsWithActiveSessions = 0;
  let activeSessionsCount = 0;
  let internsWithFlaggedSessions = 0;
  let flaggedSessionsCount = 0;
  let internsWithPendingNonWorking = 0;
  let pendingNonWorkingSessionsCount = 0;
  let internsWithPendingCorrections = 0;
  let pendingCorrectionRequestsCount = 0;

  // Groupings for Team & Supervisor tables
  const teamBuckets = new Map<
    string,
    {
      teamName: string;
      isUnassignedTeam: boolean;
      totalInterns: number;
      activeInterns: number;
      assignedInterns: number;
      internsWithProgress: number;
      flaggedSessionsCount: number;
      pendingNonWorkingSessionsCount: number;
      pendingCorrectionRequestsCount: number;
    }
  >();

  const supervisorBuckets = new Map<
    string,
    {
      assignedInternCount: number;
      activeAssignedInternCount: number;
      flaggedSessionsCount: number;
      pendingCorrectionRequestsCount: number;
    }
  >();

  for (const intern of interns) {
    const sessions = input.sessionsByInternId.get(intern.internId) ?? [];
    const activeCnt = sessions.filter((s) => s.status === "ACTIVE").length;
    const flaggedCnt = sessions.filter((s) => s.status === "FLAGGED_MISSING_OUT").length;
    const pendingNwCnt = sessions.filter((s) => s.status === "PENDING_APPROVAL").length;
    const pendingCorCnt = pendingCorrectionsByIntern.get(intern.internId) ?? 0;

    if (activeCnt > 0) internsWithActiveSessions += 1;
    activeSessionsCount += activeCnt;
    if (flaggedCnt > 0) internsWithFlaggedSessions += 1;
    flaggedSessionsCount += flaggedCnt;
    if (pendingNwCnt > 0) internsWithPendingNonWorking += 1;
    pendingNonWorkingSessionsCount += pendingNwCnt;
    if (pendingCorCnt > 0) internsWithPendingCorrections += 1;
    pendingCorrectionRequestsCount += pendingCorCnt;

    // Team bucket
    const rawTeam = intern.team?.trim() ?? "";
    const isUnassignedTeam = rawTeam.length === 0;
    const teamKey = isUnassignedTeam ? "__UNASSIGNED__" : rawTeam;
    const teamName = isUnassignedTeam ? "No Team Recorded" : rawTeam;
    const bucket = teamBuckets.get(teamKey) ?? {
      teamName,
      isUnassignedTeam,
      totalInterns: 0,
      activeInterns: 0,
      assignedInterns: 0,
      internsWithProgress: 0,
      flaggedSessionsCount: 0,
      pendingNonWorkingSessionsCount: 0,
      pendingCorrectionRequestsCount: 0,
    };
    bucket.totalInterns += 1;
    if (intern.status === "ACTIVE") bucket.activeInterns += 1;
    if ((intern.supervisorId?.trim() ?? "").length > 0) bucket.assignedInterns += 1;
    if (input.progressByInternId.get(intern.internId) != null) bucket.internsWithProgress += 1;
    bucket.flaggedSessionsCount += flaggedCnt;
    bucket.pendingNonWorkingSessionsCount += pendingNwCnt;
    bucket.pendingCorrectionRequestsCount += pendingCorCnt;
    teamBuckets.set(teamKey, bucket);

    // Supervisor bucket
    const supId = intern.supervisorId?.trim() ?? "";
    if (supId.length > 0) {
      const sBucket = supervisorBuckets.get(supId) ?? {
        assignedInternCount: 0,
        activeAssignedInternCount: 0,
        flaggedSessionsCount: 0,
        pendingCorrectionRequestsCount: 0,
      };
      sBucket.assignedInternCount += 1;
      if (intern.status === "ACTIVE") sBucket.activeAssignedInternCount += 1;
      sBucket.flaggedSessionsCount += flaggedCnt;
      sBucket.pendingCorrectionRequestsCount += pendingCorCnt;
      supervisorBuckets.set(supId, sBucket);
    }
  }

  const attention: OperationalAttentionSummary = {
    internsWithActiveSessions,
    activeSessionsCount,
    internsWithFlaggedSessions,
    flaggedSessionsCount,
    internsWithPendingNonWorking,
    pendingNonWorkingSessionsCount,
    internsWithPendingCorrections,
    pendingCorrectionRequestsCount,
    internsWithoutSupervisorCount: internsWithoutSupervisor,
    internsMissingProgressCount: internsMissingProgressRecord,
  };

  const teams: TeamOverviewRow[] = Array.from(teamBuckets.values()).sort((a, b) => {
    if (a.isUnassignedTeam !== b.isUnassignedTeam) return a.isUnassignedTeam ? 1 : -1;
    return a.teamName.localeCompare(b.teamName);
  });

  const supervisorRows: SupervisorCoverageRow[] = [...supervisors]
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((sup) => {
      const stats = supervisorBuckets.get(sup.internId);
      return {
        supervisorId: sup.internId,
        fullName: sup.fullName,
        team: sup.team?.trim() || "—",
        accountStatus: sup.status,
        assignedInternCount: stats?.assignedInternCount ?? 0,
        activeAssignedInternCount: stats?.activeAssignedInternCount ?? 0,
        flaggedSessionsCount: stats?.flaggedSessionsCount ?? 0,
        pendingCorrectionRequestsCount: stats?.pendingCorrectionRequestsCount ?? 0,
      };
    });

  // 4. Recent Administrative Activity (privacy-safe subset, newest-first)
  const sortedAudit = [...input.auditLogs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const recentActivity: RecentAdminAuditItem[] = sortedAudit
    .slice(0, RECENT_AUDIT_LIMIT)
    .map((log) => ({
      logId: log.logId,
      actionType: log.actionType,
      actionLabel: formatAuditActionLabel(log.actionType),
      internId: log.internId,
      internName: internNameById.get(log.internId) ?? log.internId,
      sessionId: log.sessionId,
      relatedRequestId: log.relatedRequestId,
      actorName: log.actorName,
      actorUserId: log.actorUserId,
      actorRole: log.actorRole,
      reason: log.reason,
      createdAt: log.createdAt,
      createdAtManila: formatManilaTimestamp(log.createdAt),
    }));

  return {
    admin: {
      internId: input.admin.internId,
      fullName: input.admin.fullName,
      team: input.admin.team,
      canEditAttendance: input.admin.canEditAttendance,
    },
    accounts,
    progress,
    attention,
    teams,
    supervisors: supervisorRows,
    recentActivity,
    totalAuditLogsCount: sortedAudit.length,
  };
}

/**
 * Authoritative Server Component loader for `/admin`.
 * Enforces `ADMIN` role + `ACTIVE` status before touching any repository.
 * Uses batched reads (`listAll`, `listByInternIds`) and the transport's 5s per-tab cache.
 */
export async function loadAdminDashboardData(
  actor: InternProfile,
): Promise<AdminDashboardLoadResult> {
  if (actor.role !== "ADMIN" || actor.status !== "ACTIVE") {
    return {
      ok: false,
      reason: "forbidden",
      errorMessage: "Active Administrator access is required to view the system overview.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const allUsers = await runtime.users.listAll();
    const internIds = allUsers.filter((u) => u.role === "INTERN").map((u) => u.internId);

    if (internIds.length === 0) {
      return {
        ok: true,
        data: buildAdminDashboardViewModel({
          admin: actor,
          allUsers,
          sessionsByInternId: new Map(),
          progressByInternId: new Map(),
          corrections: [],
          auditLogs: [],
        }),
      };
    }

    // Batched reads for corrections & audit logs + per-tab cached reads for sessions & progress
    const [corrections, auditLogs, sessionEntries, progressEntries] = await Promise.all([
      runtime.corrections.listByInternIds(internIds),
      runtime.auditLogs.listByInternIds(internIds),
      Promise.all(
        internIds.map(async (id) => [id, await runtime.attendance.listSessionsByIntern(id)] as const),
      ),
      Promise.all(
        internIds.map(async (id) => [id, await runtime.attendance.getProgress(id)] as const),
      ),
    ]);

    return {
      ok: true,
      data: buildAdminDashboardViewModel({
        admin: actor,
        allUsers,
        sessionsByInternId: new Map(sessionEntries),
        progressByInternId: new Map(progressEntries),
        corrections,
        auditLogs,
      }),
    };
  } catch {
    return {
      ok: false,
      reason: "unavailable",
      errorMessage:
        "Unable to load system-wide attendance overview from the attendance store right now. Please try again in a moment.",
    };
  }
}
