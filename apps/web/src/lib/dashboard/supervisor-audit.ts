import type { AdjustmentLog, InternProfile } from "@hiraiya/core";
import { assertCanViewAuditLogs, getAppRuntime } from "@/lib/auth";
import { formatManilaTimestamp } from "./intern-dashboard";
import {
  computeAuditBeforeAfterDiff,
  formatAuditActionLabel,
  type SupervisorAuditInternOption,
  type SupervisorAuditItem,
} from "./supervisor-audit-filter";

export interface SupervisorAuditViewModel {
  readonly viewer: {
    readonly internId: string;
    readonly fullName: string;
    readonly role: InternProfile["role"];
  };
  readonly scopeLabel: string;
  readonly assignedInterns: readonly SupervisorAuditInternOption[];
  readonly availableMonths: readonly string[];
  readonly totalLogs: number;
  readonly logs: readonly SupervisorAuditItem[];
}

export type SupervisorAuditLoadResult =
  | { readonly ok: true; readonly data: SupervisorAuditViewModel }
  | { readonly ok: false; readonly reason: "forbidden" | "unavailable"; readonly errorMessage: string };

function extractManilaDateParts(iso: string): { dateYmd: string; monthYm: string } {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    const fallback = iso.slice(0, 10);
    return { dateYmd: fallback, monthYm: fallback.slice(0, 7) };
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const map = new Map(parts.map((p) => [p.type, p.value]));
  const year = map.get("year") ?? "0000";
  const month = map.get("month") ?? "00";
  const day = map.get("day") ?? "00";
  return {
    dateYmd: `${year}-${month}-${day}`,
    monthYm: `${year}-${month}`,
  };
}

export function buildSupervisorAuditViewModel(params: {
  viewer: InternProfile;
  scopedInterns: readonly InternProfile[];
  rawLogs: readonly AdjustmentLog[];
  scopeLabel: string;
}): SupervisorAuditViewModel {
  const internNameById = new Map(params.scopedInterns.map((u) => [u.internId, u.fullName]));
  const allowedIds = new Set(params.scopedInterns.map((u) => u.internId));
  const monthSet = new Set<string>();

  // Enforce strict scope defensively so foreign records can never be serialized
  const scopedLogs = params.rawLogs
    .filter((log) => allowedIds.has(log.internId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const items: SupervisorAuditItem[] = scopedLogs.map((log) => {
    const { dateYmd, monthYm } = extractManilaDateParts(log.createdAt);
    monthSet.add(monthYm);
    return {
      auditId: log.logId,
      internId: log.internId,
      internName: internNameById.get(log.internId) ?? log.internId,
      targetSessionId: log.sessionId,
      actionType: log.actionType,
      actionLabel: formatAuditActionLabel(log.actionType),
      actorUserId: log.actorUserId,
      actorName: log.actorName,
      actorRole: log.actorRole,
      reason: log.reason,
      relatedRequestId: log.relatedRequestId,
      createdAt: log.createdAt,
      createdAtManila: formatManilaTimestamp(log.createdAt),
      createdDateManila: dateYmd,
      createdMonthManila: monthYm,
      diffFields: computeAuditBeforeAfterDiff(log.beforeJson, log.afterJson),
    };
  });

  const assignedInterns: SupervisorAuditInternOption[] = [...params.scopedInterns]
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((u) => ({
      internId: u.internId,
      fullName: u.fullName,
    }));

  const availableMonths = Array.from(monthSet).sort((a, b) => b.localeCompare(a));

  return {
    viewer: {
      internId: params.viewer.internId,
      fullName: params.viewer.fullName,
      role: params.viewer.role,
    },
    scopeLabel: params.scopeLabel,
    assignedInterns,
    availableMonths,
    totalLogs: items.length,
    logs: items,
  };
}

/**
 * Authoritative Server Component loader for `/supervisor/audit`.
 * Enforces `assertCanViewAuditLogs` so SUPERVISOR sees only assigned interns,
 * ADMIN has read-only cohort visibility, and INTERN/inactive accounts are denied.
 */
export async function loadSupervisorAuditHistoryData(
  actor: InternProfile,
): Promise<SupervisorAuditLoadResult> {
  if (actor.status !== "ACTIVE" || (actor.role !== "SUPERVISOR" && actor.role !== "ADMIN")) {
    return {
      ok: false,
      reason: "forbidden",
      errorMessage: "You do not have permission to view attendance adjustment audit history.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const scope = await assertCanViewAuditLogs(actor, null, runtime.users);

    let scopedInterns: InternProfile[];
    let rawLogs: AdjustmentLog[];
    let scopeLabel: string;

    if (scope === "ALL") {
      scopedInterns = (await runtime.users.listAll()).filter((u) => u.role === "INTERN");
      rawLogs =
        scopedInterns.length > 0
          ? await runtime.auditLogs.listByInternIds(scopedInterns.map((u) => u.internId))
          : [];
      scopeLabel = "All registered interns (Read-Only Admin Audit View)";
    } else {
      const assignedAll = await runtime.users.listBySupervisorId(actor.internId);
      scopedInterns = assignedAll.filter((u) => u.role === "INTERN");
      rawLogs =
        scopedInterns.length > 0
          ? await runtime.auditLogs.listByInternIds(scopedInterns.map((u) => u.internId))
          : [];
      scopeLabel = `Assigned interns only (${scopedInterns.length} intern${scopedInterns.length === 1 ? "" : "s"})`;
    }

    return {
      ok: true,
      data: buildSupervisorAuditViewModel({
        viewer: actor,
        scopedInterns,
        rawLogs,
        scopeLabel,
      }),
    };
  } catch {
    return {
      ok: false,
      reason: "unavailable",
      errorMessage:
        "Unable to load attendance adjustment audit logs right now. Please try again in a moment.",
    };
  }
}
