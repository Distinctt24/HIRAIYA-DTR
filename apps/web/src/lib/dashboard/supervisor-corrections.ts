import {
  formatMinutesAsDuration,
  type AttendanceSession,
  type CorrectionRequest,
  type InternProfile,
} from "@hiraiya/core";
import { getAppRuntime } from "@/lib/auth/runtime";
import type {
  SupervisorCorrectionQueueItem,
  SupervisorQueueTargetSession,
} from "@/lib/corrections/review";
import { formatCorrectionTypeDisplayLabel } from "./intern-corrections";
import { formatManilaIsoDate, formatManilaTimestamp } from "./intern-dashboard";
import { formatSessionClockManila, formatSessionSourceLabel } from "./intern-dtr";

export interface SupervisorCorrectionQueueCounts {
  readonly total: number;
  readonly pending: number;
  readonly approved: number;
  readonly rejected: number;
  readonly affectedInternsCount: number;
}

export interface SupervisorCorrectionQueueViewModel {
  readonly supervisor: {
    readonly internId: string;
    readonly fullName: string;
    readonly team: string;
    readonly canEditAttendance: boolean;
  };
  readonly counts: SupervisorCorrectionQueueCounts;
  readonly items: readonly SupervisorCorrectionQueueItem[];
}

export type SupervisorCorrectionQueueLoadResult =
  | { readonly ok: true; readonly data: SupervisorCorrectionQueueViewModel }
  | { readonly ok: false; readonly errorMessage: string };

function toTargetSessionSummary(session: AttendanceSession): SupervisorQueueTargetSession {
  return {
    sessionId: session.sessionId,
    attendanceDate: session.attendanceDate,
    currentStartManila: formatSessionClockManila(session.startTimestamp, session.attendanceDate),
    currentEndManila: session.endTimestamp
      ? formatSessionClockManila(session.endTimestamp, session.attendanceDate)
      : null,
    currentDurationDisplay:
      session.durationMinutes !== null ? formatMinutesAsDuration(session.durationMinutes) : "Open",
    currentStatus: session.status,
    currentSourceLabel: formatSessionSourceLabel(session.source),
    currentRemarks: session.remarks,
  };
}

/**
 * Pure view-model builder for `/supervisor/corrections` from server-authorized assigned records.
 */
export function buildSupervisorCorrectionQueueViewModel(params: {
  supervisor: InternProfile;
  assignedInterns: readonly InternProfile[];
  requests: readonly CorrectionRequest[];
  sessionsByInternId: ReadonlyMap<string, readonly AttendanceSession[]>;
}): SupervisorCorrectionQueueViewModel {
  const { supervisor, assignedInterns, requests, sessionsByInternId } = params;
  const internMap = new Map<string, InternProfile>();
  for (const intern of assignedInterns) {
    internMap.set(intern.internId, intern);
  }

  const affectedInterns = new Set<string>();
  const items: SupervisorCorrectionQueueItem[] = [];

  for (const req of requests) {
    const intern = internMap.get(req.internId);
    if (!intern) continue; // strict server-side defense-in-depth

    affectedInterns.add(intern.internId);
    const internSessions = sessionsByInternId.get(intern.internId) ?? [];
    const target = req.targetSessionId
      ? (internSessions.find((s) => s.sessionId === req.targetSessionId) ?? null)
      : null;

    items.push({
      requestId: req.requestId,
      internId: intern.internId,
      internFullName: intern.fullName,
      internTeam: intern.team,
      attendanceDate: req.attendanceDate,
      formattedAttendanceDate: formatManilaIsoDate(req.attendanceDate),
      requestType: req.requestType,
      requestTypeLabel: formatCorrectionTypeDisplayLabel(req.requestType),
      status: req.status,
      targetSessionId: req.targetSessionId,
      targetSession: target ? toTargetSessionSummary(target) : null,
      proposedStartTimestamp: req.proposedStartTimestamp,
      proposedEndTimestamp: req.proposedEndTimestamp,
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
      reviewedByLabel: req.reviewedBy,
      reviewNotes: req.reviewNotes,
    });
  }

  // Pending first (oldest-first or newest-first: newest-first within each group for consistency)
  items.sort((a, b) => {
    if (a.status === "PENDING" && b.status !== "PENDING") return -1;
    if (b.status === "PENDING" && a.status !== "PENDING") return 1;
    return b.createdAt.localeCompare(a.createdAt);
  });

  return {
    supervisor: {
      internId: supervisor.internId,
      fullName: supervisor.fullName,
      team: supervisor.team,
      canEditAttendance: supervisor.canEditAttendance,
    },
    counts: {
      total: items.length,
      pending: items.filter((i) => i.status === "PENDING").length,
      approved: items.filter((i) => i.status === "APPROVED").length,
      rejected: items.filter((i) => i.status === "REJECTED").length,
      affectedInternsCount: affectedInterns.size,
    },
    items,
  };
}

/**
 * Authoritative Server Component loader for `/supervisor/corrections`.
 * Scopes strictly to interns assigned to `supervisorActor.internId`.
 */
export async function loadSupervisorCorrectionQueueData(
  supervisorActor: InternProfile,
): Promise<SupervisorCorrectionQueueLoadResult> {
  if (supervisorActor.role !== "SUPERVISOR" || supervisorActor.status !== "ACTIVE") {
    return {
      ok: false,
      errorMessage: "Supervisor access is required to view assigned correction requests.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const assignedInterns = (await runtime.users.listBySupervisorId(supervisorActor.internId)).filter(
      (u) => u.role === "INTERN",
    );

    if (assignedInterns.length === 0) {
      return {
        ok: true,
        data: buildSupervisorCorrectionQueueViewModel({
          supervisor: supervisorActor,
          assignedInterns: [],
          requests: [],
          sessionsByInternId: new Map(),
        }),
      };
    }

    const assignedIds = assignedInterns.map((i) => i.internId);
    const requests = await runtime.corrections.listByInternIds(assignedIds);

    // Only load sessions for interns who actually have correction requests targeting a session
    const internIdsNeedingSessions = Array.from(
      new Set(requests.filter((r) => Boolean(r.targetSessionId)).map((r) => r.internId)),
    );
    const sessionsByInternId = new Map<string, readonly AttendanceSession[]>();
    await Promise.all(
      internIdsNeedingSessions.map(async (internId) => {
        const list = await runtime.attendance.listSessionsByIntern(internId);
        sessionsByInternId.set(internId, list);
      }),
    );

    return {
      ok: true,
      data: buildSupervisorCorrectionQueueViewModel({
        supervisor: supervisorActor,
        assignedInterns,
        requests,
        sessionsByInternId,
      }),
    };
  } catch {
    return {
      ok: false,
      errorMessage:
        "Unable to load assigned correction requests right now. Please try again in a moment.",
    };
  }
}
