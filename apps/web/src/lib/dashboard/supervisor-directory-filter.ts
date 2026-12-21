import type { AccountStatus } from "@hiraiya/core";

export type SupervisorAttendanceState =
  | "TIMED_IN"
  | "FLAGGED"
  | "PENDING_APPROVAL"
  | "NO_ACTIVE_SESSION";

export interface SupervisorDirectoryItem {
  readonly internId: string;
  readonly fullName: string;
  readonly team: string;
  readonly school: string;
  readonly course: string;
  readonly accountStatus: AccountStatus;
  readonly requiredMinutes: number;
  readonly creditedMinutes: number;
  readonly remainingMinutes: number;
  readonly completionPercent: number;
  readonly requirementCompleted: boolean;
  readonly projectedCompletionDate: string | null;
  readonly attendanceState: SupervisorAttendanceState;
  readonly activeSessionStartedManila: string | null;
  readonly flaggedSessionsCount: number;
  readonly pendingNonWorkingSessionsCount: number;
  readonly pendingCorrectionRequestsCount: number;
  readonly completedDaysCount: number;
  readonly lastActivityManila: string | null;
}

export type SupervisorAttentionFilter =
  | "ALL"
  | "NEEDS_ATTENTION"
  | "TIMED_IN"
  | "FLAGGED"
  | "PENDING_NON_WORKING"
  | "PENDING_CORRECTIONS"
  | "COMPLETED_REQ";

export interface SupervisorDirectoryFilters {
  readonly search: string;
  readonly team: string; // "ALL" or exact team name
  readonly accountStatus: "ALL" | AccountStatus;
  readonly attention: SupervisorAttentionFilter;
}

export const DEFAULT_SUPERVISOR_DIRECTORY_FILTERS: SupervisorDirectoryFilters = {
  search: "",
  team: "ALL",
  accountStatus: "ALL",
  attention: "ALL",
};

/**
 * Pure, client-safe deterministic filtering over an already server-authorized
 * assigned intern roster. Executes in-memory with zero external API reads.
 */
export function filterSupervisorDirectory(
  items: readonly SupervisorDirectoryItem[],
  filters: SupervisorDirectoryFilters,
): readonly SupervisorDirectoryItem[] {
  const query = filters.search.trim().toLowerCase();

  return items.filter((item) => {
    if (query) {
      const hay = `${item.fullName} ${item.team} ${item.school} ${item.course}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }

    if (filters.team !== "ALL" && item.team !== filters.team) {
      return false;
    }

    if (filters.accountStatus !== "ALL" && item.accountStatus !== filters.accountStatus) {
      return false;
    }

    switch (filters.attention) {
      case "ALL":
        return true;
      case "NEEDS_ATTENTION":
        return (
          item.flaggedSessionsCount > 0 ||
          item.pendingNonWorkingSessionsCount > 0 ||
          item.pendingCorrectionRequestsCount > 0
        );
      case "TIMED_IN":
        return item.attendanceState === "TIMED_IN";
      case "FLAGGED":
        return item.flaggedSessionsCount > 0;
      case "PENDING_NON_WORKING":
        return item.pendingNonWorkingSessionsCount > 0;
      case "PENDING_CORRECTIONS":
        return item.pendingCorrectionRequestsCount > 0;
      case "COMPLETED_REQ":
        return item.requirementCompleted;
    }
  });
}
