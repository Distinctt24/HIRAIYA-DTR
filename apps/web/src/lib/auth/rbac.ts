import {
  API_ERROR_CODES,
  type InternProfile,
  type UserRepository,
  type UserRole,
} from "@hiraiya/core";
import { SheetsDataError } from "@/lib/sheets/errors";
import { verifySessionToken } from "./session";

/**
 * Revalidates the signed session cookie against live server-side user records.
 * Immediately rejects disabled, removed, or tampered accounts without relying
 * on stale role/assignment claims inside the cookie.
 */
export async function resolveAuthenticatedUser(params: {
  sessionCookie: string | undefined;
  sessionSecret: string;
  users: UserRepository;
  nowDate?: Date;
}): Promise<InternProfile> {
  if (!params.sessionCookie) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Authentication required.",
      statusCode: 401,
    });
  }

  const verified = await verifySessionToken(
    params.sessionCookie,
    params.sessionSecret,
    params.nowDate,
  );
  if (!verified) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Session is invalid or expired.",
      statusCode: 401,
    });
  }

  const profile = await params.users.findByInternId(verified.sub);
  if (
    !profile ||
    profile.discordUserId !== verified.discordUserId ||
    profile.status !== "ACTIVE"
  ) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Account is inactive or no longer authorized.",
      statusCode: 401,
    });
  }

  return profile;
}

export function assertRole(actor: InternProfile, allowedRoles: readonly UserRole[]): void {
  if (!allowedRoles.includes(actor.role)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.FORBIDDEN,
      message: "You do not have permission to access this resource.",
      statusCode: 403,
    });
  }
}

/**
 * Enforces read access to a target intern's attendance, progress, or DTR.
 * Returns uniform 403 Forbidden to avoid disclosing whether an unauthorized intern ID exists.
 */
export async function assertCanReadIntern(
  actor: InternProfile,
  targetInternId: string,
  users: UserRepository,
): Promise<InternProfile> {
  if (actor.role === "INTERN") {
    if (actor.internId !== targetInternId) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "You do not have permission to access this record.",
        statusCode: 403,
      });
    }
    return actor;
  }

  const target = await users.findByInternId(targetInternId);
  if (actor.role === "ADMIN") {
    if (!target) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: "Record not found.",
        statusCode: 404,
      });
    }
    return target;
  }

  // SUPERVISOR: assigned interns only (never disclose unassigned intern existence)
  if (!target || target.supervisorId !== actor.internId) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.FORBIDDEN,
      message: "You do not have permission to access this record.",
      statusCode: 403,
    });
  }
  return target;
}

/**
 * Enforces attendance mutation authority (edit, add missing, approve/reject, void, resolve flagged).
 *
 * CRITICAL RULE (Project Plan p.3):
 * - Interns: NEVER permitted.
 * - Supervisors: Permitted ONLY for assigned interns (`target.supervisorId === actor.internId`).
 * - Administrators: DENIED by default unless separately granted `canEditAttendance === true`
 *   AND assigned as the target intern's supervisor.
 */
export async function assertCanAdjustIntern(
  actor: InternProfile,
  targetInternId: string,
  users: UserRepository,
): Promise<InternProfile> {
  const hasEditAuthority =
    actor.role === "SUPERVISOR" || (actor.role === "ADMIN" && actor.canEditAttendance === true);

  if (!hasEditAuthority) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.FORBIDDEN,
      message: "You do not have attendance adjustment authority.",
      statusCode: 403,
    });
  }

  const target = await users.findByInternId(targetInternId);
  if (!target || target.supervisorId !== actor.internId) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.FORBIDDEN,
      message: "You may only adjust attendance records for your assigned interns.",
      statusCode: 403,
    });
  }
  return target;
}

export async function assertCanViewAuditLogs(
  actor: InternProfile,
  targetInternId: string | null,
  users: UserRepository,
): Promise<string[] | "ALL"> {
  if (actor.role === "INTERN") {
    throw new SheetsDataError({
      code: API_ERROR_CODES.FORBIDDEN,
      message: "Interns cannot access adjustment audit logs.",
      statusCode: 403,
    });
  }

  if (actor.role === "ADMIN") {
    return targetInternId ? [targetInternId] : "ALL";
  }

  // SUPERVISOR: assigned interns only
  const assigned = await users.listBySupervisorId(actor.internId);
  const assignedIds = assigned.map((i) => i.internId);
  if (targetInternId) {
    if (!assignedIds.includes(targetInternId)) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "You do not have permission to view audit logs for this intern.",
        statusCode: 403,
      });
    }
    return [targetInternId];
  }
  return assignedIds;
}

export function defaultHomeRouteForRole(role: UserRole): string {
  switch (role) {
    case "ADMIN":
      return "/admin";
    case "SUPERVISOR":
      return "/supervisor";
    case "INTERN":
    default:
      return "/intern";
  }
}
