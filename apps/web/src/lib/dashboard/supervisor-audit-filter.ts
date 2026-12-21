import type { AuditActionType } from "@hiraiya/core";

export interface AuditSessionSnapshot {
  readonly sessionId: string | null;
  readonly attendanceDate: string | null;
  readonly startTimestamp: string | null;
  readonly endTimestamp: string | null;
  readonly durationMinutes: number | null;
  readonly status: string | null;
  readonly source: string | null;
  readonly remarks: string | null;
}

export interface AuditDiffField {
  readonly field: string;
  readonly beforeValue: string;
  readonly afterValue: string;
  readonly changed: boolean;
}

export interface SupervisorAuditItem {
  readonly auditId: string;
  readonly internId: string;
  readonly internName: string;
  readonly targetSessionId: string;
  readonly actionType: AuditActionType;
  readonly actionLabel: string;
  readonly actorUserId: string;
  readonly actorName: string;
  readonly actorRole: string;
  readonly reason: string;
  readonly relatedRequestId: string | null;
  readonly createdAt: string;
  readonly createdAtManila: string;
  readonly createdDateManila: string; // YYYY-MM-DD
  readonly createdMonthManila: string; // YYYY-MM
  readonly diffFields: readonly AuditDiffField[];
}

export interface SupervisorAuditInternOption {
  readonly internId: string;
  readonly fullName: string;
}

export interface SupervisorAuditFilterState {
  readonly internId: string; // "ALL" or specific internId
  readonly actionType: "ALL" | AuditActionType;
  readonly month: string; // "ALL" or YYYY-MM
  readonly query: string;
}

export const DEFAULT_SUPERVISOR_AUDIT_FILTERS: SupervisorAuditFilterState = {
  internId: "ALL",
  actionType: "ALL",
  month: "ALL",
  query: "",
};

export function formatAuditActionLabel(actionType: AuditActionType): string {
  switch (actionType) {
    case "ADD_SESSION":
      return "Add Missing Session";
    case "EDIT_SESSION":
      return "Edit Attendance Session";
    case "RESOLVE_FLAGGED":
      return "Resolve Flagged Session";
    case "APPROVE_NON_WORKING_DAY":
      return "Approve Non-Working Day";
    case "REJECT_NON_WORKING_DAY":
      return "Reject Non-Working Day";
    case "VOID_SESSION":
      return "Void Attendance Session";
  }
}

export function parseAuditSessionSnapshot(rawJson: string): AuditSessionSnapshot | null {
  const trimmed = rawJson.trim();
  if (!trimmed || trimmed === "null") return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      sessionId: typeof parsed.sessionId === "string" ? parsed.sessionId : null,
      attendanceDate: typeof parsed.attendanceDate === "string" ? parsed.attendanceDate : null,
      startTimestamp: typeof parsed.startTimestamp === "string" ? parsed.startTimestamp : null,
      endTimestamp: typeof parsed.endTimestamp === "string" ? parsed.endTimestamp : null,
      durationMinutes: typeof parsed.durationMinutes === "number" ? parsed.durationMinutes : null,
      status: typeof parsed.status === "string" ? parsed.status : null,
      source: typeof parsed.source === "string" ? parsed.source : null,
      remarks: typeof parsed.remarks === "string" ? parsed.remarks : null,
    };
  } catch {
    return null;
  }
}

function formatManilaSnapshotTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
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

function formatMinutesLabel(minutes: number | null): string {
  if (minutes === null) return "—";
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function computeAuditBeforeAfterDiff(
  beforeJson: string,
  afterJson: string,
): AuditDiffField[] {
  const before = parseAuditSessionSnapshot(beforeJson);
  const after = parseAuditSessionSnapshot(afterJson);

  const rows: Array<{ field: string; beforeValue: string; afterValue: string }> = [
    {
      field: "Attendance Date",
      beforeValue: before?.attendanceDate ?? "None (new session)",
      afterValue: after?.attendanceDate ?? "—",
    },
    {
      field: "Time In (Asia/Manila)",
      beforeValue: before ? formatManilaSnapshotTimestamp(before.startTimestamp) : "None",
      afterValue: after ? formatManilaSnapshotTimestamp(after.startTimestamp) : "—",
    },
    {
      field: "Time Out (Asia/Manila)",
      beforeValue: before ? formatManilaSnapshotTimestamp(before.endTimestamp) : "None",
      afterValue: after ? formatManilaSnapshotTimestamp(after.endTimestamp) : "—",
    },
    {
      field: "Rendered Duration",
      beforeValue: before ? formatMinutesLabel(before.durationMinutes) : "None",
      afterValue: after ? formatMinutesLabel(after.durationMinutes) : "—",
    },
    {
      field: "Status",
      beforeValue: before?.status ?? "None",
      afterValue: after?.status ?? "—",
    },
    {
      field: "Remarks",
      beforeValue: before?.remarks ? before.remarks : "—",
      afterValue: after?.remarks ? after.remarks : "—",
    },
  ];

  return rows.map((row) => ({
    ...row,
    changed: row.beforeValue !== row.afterValue,
  }));
}

export function filterSupervisorAuditLogs(
  logs: readonly SupervisorAuditItem[],
  filters: SupervisorAuditFilterState,
): SupervisorAuditItem[] {
  const q = filters.query.trim().toLowerCase();

  return logs.filter((item) => {
    if (filters.internId !== "ALL" && item.internId !== filters.internId) {
      return false;
    }
    if (filters.actionType !== "ALL" && item.actionType !== filters.actionType) {
      return false;
    }
    if (filters.month !== "ALL" && item.createdMonthManila !== filters.month) {
      return false;
    }
    if (q.length > 0) {
      const haystack = [
        item.auditId,
        item.internId,
        item.internName,
        item.targetSessionId,
        item.actionLabel,
        item.reason,
        item.actorName,
        item.actorUserId,
        item.relatedRequestId ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}
