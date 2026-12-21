import {
  formatMinutesAsDuration,
  type AttendanceSession,
  type CorrectionRequest,
  type CorrectionRequestStatus,
  type CorrectionRequestType,
  type InternProfile,
} from "@hiraiya/core";
import { getAppRuntime } from "@/lib/auth/runtime";
import { formatManilaIsoDate, formatManilaTimestamp } from "./intern-dashboard";
import { formatSessionClockManila, formatSessionSourceLabel } from "./intern-dtr";
import type { SelectableCorrectionSession } from "@/lib/corrections/submission";

export type CorrectionStatusFilter = "ALL" | CorrectionRequestStatus;

export interface ParsedCorrectionStatusFilter {
  readonly status: CorrectionStatusFilter;
  readonly invalidFilterNotice: string | null;
}

export interface ReferencedSessionSummary {
  readonly sessionId: string;
  readonly attendanceDate: string;
  readonly startDisplayManila: string;
  readonly endDisplayManila: string | null;
  readonly durationDisplay: string;
  readonly status: AttendanceSession["status"];
  readonly sourceLabel: string;
}

export interface InternCorrectionItem {
  readonly requestId: string;
  readonly attendanceDate: string;
  readonly formattedAttendanceDate: string;
  readonly requestType: CorrectionRequestType;
  readonly requestTypeLabel: string;
  readonly status: CorrectionRequestStatus;
  readonly targetSessionId: string | null;
  readonly referencedSession: ReferencedSessionSummary | null;
  readonly proposedStartDisplayManila: string | null;
  readonly proposedEndDisplayManila: string | null;
  readonly reason: string;
  readonly createdAt: string;
  readonly createdAtManila: string;
  readonly reviewedAt: string | null;
  readonly reviewedAtManila: string | null;
  readonly reviewedById: string | null;
  readonly reviewerDisplayLabel: string | null;
  readonly reviewNotes: string | null;
}

export interface InternCorrectionStatusCounts {
  readonly all: number;
  readonly pending: number;
  readonly approved: number;
  readonly rejected: number;
}

export interface InternCorrectionsViewModel {
  readonly identity: {
    readonly internId: string;
    readonly fullName: string;
    readonly team: string;
    readonly supervisorId: string | null;
    readonly supervisorName: string;
  };
  readonly defaultAttendanceDate: string;
  readonly filter: ParsedCorrectionStatusFilter;
  readonly counts: InternCorrectionStatusCounts;
  readonly requests: readonly InternCorrectionItem[];
  readonly selectableSessions: readonly SelectableCorrectionSession[];
}

export type InternCorrectionsLoadResult =
  | { readonly ok: true; readonly data: InternCorrectionsViewModel }
  | { readonly ok: false; readonly errorMessage: string };

const VALID_STATUS_SET: ReadonlySet<string> = new Set<CorrectionRequestStatus>([
  "PENDING",
  "APPROVED",
  "REJECTED",
]);

const CORRECTION_TYPE_DISPLAY_LABELS: Record<CorrectionRequestType, string> = {
  EDIT_TIME: "Edit Attendance Time",
  ADD_MISSING_SESSION: "Add Missing Session",
  RESOLVE_MISSING_OUT: "Resolve Missing Time-Out",
  REMARK_UPDATE: "Update Attendance Remarks",
};

export function formatCorrectionTypeDisplayLabel(type: CorrectionRequestType): string {
  return CORRECTION_TYPE_DISPLAY_LABELS[type] ?? type;
}

/**
 * Validates and normalizes the `/intern/corrections?status=...` query parameter.
 * - Absent / empty -> `ALL`
 * - `PENDING` | `APPROVED` | `REJECTED` -> validated filter
 * - Invalid / duplicate -> safe fallback to `ALL` with warning notice
 */
export function parseCorrectionStatusFilter(
  rawStatus?: string | string[],
): ParsedCorrectionStatusFilter {
  if (Array.isArray(rawStatus)) {
    return {
      status: "ALL",
      invalidFilterNotice:
        "Duplicate status filter parameters were ignored. Showing all correction requests.",
    };
  }

  const trimmed = rawStatus?.trim();
  if (!trimmed) {
    return { status: "ALL", invalidFilterNotice: null };
  }

  const normalized = trimmed.toUpperCase();
  if (VALID_STATUS_SET.has(normalized)) {
    return { status: normalized as CorrectionRequestStatus, invalidFilterNotice: null };
  }

  return {
    status: "ALL",
    invalidFilterNotice:
      "Unsupported status filter requested. Showing all correction requests.",
  };
}

function formatReviewerLabel(
  reviewedBy: string | null,
  profile: InternProfile,
): string | null {
  if (!reviewedBy) return null;
  // Only associate assigned supervisor's display name when reviewer ID explicitly matches
  if (profile.supervisorId && reviewedBy === profile.supervisorId && profile.supervisorName) {
    return `${profile.supervisorName} (${reviewedBy})`;
  }
  return reviewedBy;
}

export function getCurrentManilaDateIso(nowIso: string): string {
  const dt = new Date(nowIso);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(Number.isNaN(dt.getTime()) ? new Date() : dt);
}

/**
 * Pure correction history view-model builder.
 * Derives status counts across all authorized requests, sorts newest-first by `createdAt`,
 * enriches referenced sessions from pre-fetched intern sessions (zero N+1 lookups), and
 * strips all internal idempotency/hash/Discord fields.
 */
export function buildInternCorrectionsViewModel(params: {
  profile: InternProfile;
  allRequests: readonly CorrectionRequest[];
  allSessions: readonly AttendanceSession[];
  filter: ParsedCorrectionStatusFilter;
  defaultAttendanceDate?: string;
}): InternCorrectionsViewModel {
  const { profile, allRequests, allSessions, filter } = params;
  const defaultAttendanceDate =
    params.defaultAttendanceDate ?? getCurrentManilaDateIso(new Date().toISOString());

  // Defensive ownership filter: ensure only this intern's requests are ever included
  const ownedRequests = allRequests.filter((r) => r.internId === profile.internId);

  const counts: InternCorrectionStatusCounts = {
    all: ownedRequests.length,
    pending: ownedRequests.filter((r) => r.status === "PENDING").length,
    approved: ownedRequests.filter((r) => r.status === "APPROVED").length,
    rejected: ownedRequests.filter((r) => r.status === "REJECTED").length,
  };

  const sessionMap = new Map<string, ReferencedSessionSummary>();
  const selectableSessions: SelectableCorrectionSession[] = [];
  const sortedOwnedSessions = allSessions
    .filter((s) => s.internId === profile.internId)
    .sort((a, b) => a.startTimestamp.localeCompare(b.startTimestamp));

  for (const s of sortedOwnedSessions) {
    const startDisplayManila = formatSessionClockManila(s.startTimestamp, s.attendanceDate);
    const endDisplayManila = s.endTimestamp
      ? formatSessionClockManila(s.endTimestamp, s.attendanceDate)
      : null;
    const sourceLabel = formatSessionSourceLabel(s.source);

    sessionMap.set(s.sessionId, {
      sessionId: s.sessionId,
      attendanceDate: s.attendanceDate,
      startDisplayManila,
      endDisplayManila,
      durationDisplay: s.durationMinutes !== null ? formatMinutesAsDuration(s.durationMinutes) : "—",
      status: s.status,
      sourceLabel,
    });

    selectableSessions.push({
      sessionId: s.sessionId,
      attendanceDate: s.attendanceDate,
      startTimestamp: s.startTimestamp,
      endTimestamp: s.endTimestamp,
      startDisplayManila,
      endDisplayManila,
      originalStartDisplayManila: formatSessionClockManila(
        s.originalStartTimestamp,
        s.attendanceDate,
      ),
      originalEndDisplayManila: s.originalEndTimestamp
        ? formatSessionClockManila(s.originalEndTimestamp, s.attendanceDate)
        : null,
      startWasAdjusted: s.startTimestamp !== s.originalStartTimestamp,
      endWasAdjusted:
        s.originalEndTimestamp !== null &&
        s.endTimestamp !== null &&
        s.endTimestamp !== s.originalEndTimestamp,
      status: s.status,
      sourceLabel,
      remarks: s.remarks,
    });
  }

  const filtered =
    filter.status === "ALL"
      ? ownedRequests
      : ownedRequests.filter((r) => r.status === filter.status);

  const sorted = [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const requests: InternCorrectionItem[] = sorted.map((req) => ({
    requestId: req.requestId,
    attendanceDate: req.attendanceDate,
    formattedAttendanceDate: formatManilaIsoDate(req.attendanceDate),
    requestType: req.requestType,
    requestTypeLabel: formatCorrectionTypeDisplayLabel(req.requestType),
    status: req.status,
    targetSessionId: req.targetSessionId,
    referencedSession: req.targetSessionId ? (sessionMap.get(req.targetSessionId) ?? null) : null,
    proposedStartDisplayManila: req.proposedStartTimestamp
      ? formatSessionClockManila(req.proposedStartTimestamp, req.attendanceDate)
      : null,
    proposedEndDisplayManila: req.proposedEndTimestamp
      ? formatSessionClockManila(req.proposedEndTimestamp, req.attendanceDate)
      : null,
    reason: req.reason,
    createdAt: req.createdAt,
    createdAtManila: formatManilaTimestamp(req.createdAt),
    reviewedAt: req.reviewedAt,
    reviewedAtManila: req.reviewedAt ? formatManilaTimestamp(req.reviewedAt) : null,
    reviewedById: req.reviewedBy,
    reviewerDisplayLabel: formatReviewerLabel(req.reviewedBy, profile),
    reviewNotes: req.reviewNotes,
  }));

  return {
    identity: {
      internId: profile.internId,
      fullName: profile.fullName,
      team: profile.team,
      supervisorId: profile.supervisorId ?? null,
      supervisorName: profile.supervisorName,
    },
    defaultAttendanceDate,
    filter,
    counts,
    requests,
    selectableSessions,
  };
}

/**
 * Authoritative server-side data loader for `/intern/corrections`.
 * Enforces `actor.role === "INTERN"` and scopes all reads strictly to `actor.internId`.
 */
export async function loadInternCorrectionsData(params: {
  actor: InternProfile;
  status?: string | string[];
}): Promise<InternCorrectionsLoadResult> {
  const { actor, status } = params;
  if (actor.role !== "INTERN") {
    return {
      ok: false,
      errorMessage: "You do not have permission to view this correction history.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const filter = parseCorrectionStatusFilter(status);

    const [allRequests, allSessions] = await Promise.all([
      runtime.corrections.listByIntern(actor.internId),
      runtime.attendance.listSessionsByIntern(actor.internId),
    ]);

    return {
      ok: true,
      data: buildInternCorrectionsViewModel({
        profile: actor,
        allRequests,
        allSessions,
        filter,
        defaultAttendanceDate: getCurrentManilaDateIso(runtime.nowIso()),
      }),
    };
  } catch {
    return {
      ok: false,
      errorMessage:
        "Your correction request history is temporarily unavailable. Please refresh the page shortly.",
    };
  }
}
