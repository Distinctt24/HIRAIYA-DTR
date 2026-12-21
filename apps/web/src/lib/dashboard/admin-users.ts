import type { InternProfile } from "@hiraiya/core";
import { getAppRuntime } from "@/lib/auth";
import { computeUserRevision } from "@/lib/sheets/admin-audit";
import type { AdminUserItem, EligibleSupervisorOption } from "@/lib/admin/users";
import { formatManilaTimestamp } from "./intern-dashboard";

export interface AdminUsersPageViewModel {
  readonly currentAdminId: string;
  readonly users: readonly AdminUserItem[];
  readonly eligibleSupervisors: readonly EligibleSupervisorOption[];
  readonly availableTeams: readonly string[];
}

export type AdminUsersLoadResult =
  | { readonly ok: true; readonly data: AdminUsersPageViewModel }
  | {
      readonly ok: false;
      readonly reason: "forbidden" | "unavailable";
      readonly errorMessage: string;
    };

export function buildAdminUsersViewModel(
  actor: InternProfile,
  allUsers: readonly InternProfile[],
): AdminUsersPageViewModel {
  const teamSet = new Set<string>();
  const eligibleSupervisors: EligibleSupervisorOption[] = [];

  const users: AdminUserItem[] = [...allUsers]
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .map((u) => {
      if (u.team.trim()) teamSet.add(u.team.trim());
      if (
        u.status === "ACTIVE" &&
        (u.role === "SUPERVISOR" || (u.role === "ADMIN" && u.canEditAttendance))
      ) {
        eligibleSupervisors.push({
          internId: u.internId,
          fullName: u.fullName,
          role: u.role,
          team: u.team,
        });
      }
      return {
        internId: u.internId,
        discordUserId: u.discordUserId,
        fullName: u.fullName,
        email: u.email ?? null,
        school: u.school,
        course: u.course,
        team: u.team,
        role: u.role,
        canEditAttendance: u.canEditAttendance,
        supervisorId: u.supervisorId ?? null,
        supervisorName: u.supervisorName,
        requiredMinutes: u.requiredMinutes,
        startDate: u.startDate,
        status: u.status,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
        updatedAtManila: formatManilaTimestamp(u.updatedAt),
        revision: computeUserRevision(u),
      };
    });

  return {
    currentAdminId: actor.internId,
    users,
    eligibleSupervisors,
    availableTeams: Array.from(teamSet).sort((a, b) => a.localeCompare(b)),
  };
}

export async function loadAdminUsersPageData(
  actor: InternProfile,
): Promise<AdminUsersLoadResult> {
  if (actor.role !== "ADMIN" || actor.status !== "ACTIVE") {
    return {
      ok: false,
      reason: "forbidden",
      errorMessage: "Active Administrator access is required to manage accounts.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const allUsers = await runtime.users.listAll();
    return {
      ok: true,
      data: buildAdminUsersViewModel(actor, allUsers),
    };
  } catch {
    return {
      ok: false,
      reason: "unavailable",
      errorMessage:
        "Unable to load user directory from the attendance store right now. Please try again in a moment.",
    };
  }
}
