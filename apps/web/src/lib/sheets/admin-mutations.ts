import crypto from "node:crypto";
import {
  API_ERROR_CODES,
  isValidIsoDate,
  type HolidayEntry,
  type InternProfile,
  type WriteLockManager,
} from "@hiraiya/core";
import {
  buildPrivacySafeUserSnapshot,
  classifyUserAdminAction,
  computeAdminPayloadHash,
  computeCalendarRevision,
  computeUserRevision,
  type SheetsAdminAuditRepository,
} from "./admin-audit";
import { SheetsDataError } from "./errors";
import type { AttendanceDataService } from "./orchestrator";
import type {
  SheetsHolidayRepository,
  SheetsUserRepository,
} from "./repositories";

export interface AdminMutationServices {
  readonly users: Pick<SheetsUserRepository, "listAll" | "findByInternId" | "upsertUser">;
  readonly holidays: Pick<SheetsHolidayRepository, "listAll" | "saveAll">;
  readonly adminAudit: Pick<
    SheetsAdminAuditRepository,
    "verifyAvailable" | "findByIdempotencyKey" | "append"
  >;
  readonly dataService: Pick<AttendanceDataService, "recalculateInternSummaries">;
  readonly locks: WriteLockManager;
  readonly nowIso?: () => string;
}

export interface AdminUserMutationInput {
  readonly mode: "create_only" | "update_only";
  readonly actorUserId: string;
  readonly idempotencyKey: string | null;
  readonly internId: string;
  readonly discordUserId: string;
  readonly fullName: string;
  readonly email?: string;
  readonly school: string;
  readonly course: string;
  readonly team: string;
  readonly role: InternProfile["role"];
  readonly canEditAttendance: boolean;
  readonly permissions?: readonly ("ONBOARDING_REVIEW")[];
  readonly supervisorId?: string;
  readonly requiredMinutes: number;
  readonly startDate: string;
  readonly status: InternProfile["status"];
  readonly expectedRevision?: string;
  readonly expectedUpdatedAt?: string;
  readonly reason?: string;
}

export interface AdminUserMutationResult {
  readonly user: InternProfile;
  readonly userRevision: string;
  readonly created: boolean;
  readonly idempotentReplay: boolean;
}

export interface AdminHolidaysMutationInput {
  readonly actorUserId: string;
  readonly idempotencyKey: string | null;
  readonly holidays: ReadonlyArray<{
    readonly holidayDate: string;
    readonly name: string;
    readonly type: HolidayEntry["type"];
    readonly notes?: string;
  }>;
  readonly expectedCalendarVersion?: string;
  readonly reason?: string;
}

export interface AdminHolidaysMutationResult {
  readonly holidays: HolidayEntry[];
  readonly calendarVersion: string;
  readonly idempotentReplay: boolean;
}

function isEligibleSupervisorAccount(user: {
  role: InternProfile["role"];
  status: InternProfile["status"];
  canEditAttendance: boolean;
}): boolean {
  if (user.status !== "ACTIVE") return false;
  return user.role === "SUPERVISOR" || (user.role === "ADMIN" && user.canEditAttendance === true);
}

/**
 * Shared authoritative administrator user creation/update service.
 * Used identically by both `single_instance` API routes and the outbound-only
 * PC authoritative writer so validation, RBAC, optimistic concurrency,
 * persistent idempotency, historical DTR preservation (`INACTIVE`), and
 * `Admin Audit Logs` persistence remain 100% consistent.
 */
export async function executeAdminUserMutation(
  services: AdminMutationServices,
  input: AdminUserMutationInput,
): Promise<AdminUserMutationResult> {
  const nowIsoFn = services.nowIso ?? (() => new Date().toISOString());
  const now = nowIsoFn();
  const idempotencyKey = input.idempotencyKey?.trim() || null;

  const payloadHash = computeAdminPayloadHash({
    mode: input.mode,
    internId: input.internId,
    discordUserId: input.discordUserId.trim(),
    fullName: input.fullName,
    email: input.email ?? "",
    school: input.school,
    course: input.course,
    team: input.team,
    role: input.role,
    canEditAttendance: input.canEditAttendance,
    permissions: input.permissions ?? [],
    supervisorId: input.supervisorId?.trim() ?? "",
    requiredMinutes: input.requiredMinutes,
    startDate: input.startDate,
    status: input.status,
  });

  const outcome = await services.locks.withNamedLock("tab:interns", async () => {
    // Fail closed if mandatory Admin Audit Logs tab is missing or unreadable
    await services.adminAudit.verifyAvailable();

    const allUsers = await services.users.listAll();

    // Re-verify live actor authorization immediately before persistence inside lock (DEF-8D4-01)
    const liveActor = allUsers.find((u) => u.internId === input.actorUserId);
    if (!liveActor || liveActor.status !== "ACTIVE") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Account is inactive or no longer authorized.",
        statusCode: 401,
      });
    }
    if (liveActor.role !== "ADMIN") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "You do not have permission to access this resource.",
        statusCode: 403,
      });
    }

    // Persistent idempotency check via Admin Audit Logs operation journal
    if (idempotencyKey) {
      const priorEvents = await services.adminAudit.findByIdempotencyKey(idempotencyKey);
      if (priorEvents.length > 0) {
        const conflicting = priorEvents.find(
          (e) => e.payloadHash && e.payloadHash !== payloadHash,
        );
        if (conflicting) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: "This idempotency key was already used with a different request payload.",
            statusCode: 409,
          });
        }
        const completed = priorEvents.find(
          (e) => e.operationState === "APPLIED" || e.operationState === "RECONCILED",
        );
        const currentTarget = allUsers.find((u) => u.internId === input.internId) ?? null;
        if (completed && currentTarget) {
          return {
            saved: currentTarget,
            created: false,
            idempotentReplay: true,
            shouldRecalculateProgress: false,
            operationId: completed.operationId,
            action: completed.action,
            beforeSnapshot: completed.beforeJson,
          };
        }
        // Interrupted create OR update where entity was already persisted before APPLIED event
        const prepared = priorEvents.find((e) => e.operationState === "PREPARED");
        if (prepared && currentTarget) {
          const currentSnapshotJson = JSON.stringify(buildPrivacySafeUserSnapshot(currentTarget));
          const entityMatchesPrepared =
            input.mode === "create_only" || currentSnapshotJson === prepared.afterJson;
          if (entityMatchesPrepared) {
            const needsProgressRecovery =
              currentTarget.role === "INTERN" &&
              (prepared.action === "REQUIRED_MINUTES_CHANGE" ||
                priorEvents.some(
                  (e) =>
                    e.operationState === "FAILED" &&
                    e.reason.includes("Internship Progress recalculation failed"),
                ));

            if (needsProgressRecovery) {
              return {
                saved: currentTarget,
                created: false,
                idempotentReplay: true,
                shouldRecalculateProgress: true,
                reconcileState: "RECONCILED" as const,
                operationId: prepared.operationId,
                action: prepared.action,
                beforeSnapshot: prepared.beforeJson,
              };
            }

            await services.adminAudit.append({
              eventId: `ADM-EVT-${crypto.randomUUID()}`,
              operationId: prepared.operationId,
              operationState: "RECONCILED",
              actorUserId: liveActor.internId,
              entityType: "USER",
              entityId: currentTarget.internId,
              action: prepared.action,
              beforeJson: prepared.beforeJson,
              afterJson: currentSnapshotJson,
              reason: "Reconciled interrupted admin user operation on identical idempotent replay.",
              idempotencyKey,
              payloadHash,
              createdAt: now,
            });
            return {
              saved: currentTarget,
              created: false,
              idempotentReplay: true,
              shouldRecalculateProgress: false,
              reconcileState: "APPLIED" as const,
              operationId: prepared.operationId,
              action: prepared.action,
              beforeSnapshot: prepared.beforeJson,
            };
          }
        }
      }
    }

    const existing = allUsers.find((u) => u.internId === input.internId) ?? null;

    if (input.mode === "create_only" && existing) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.CONFLICT,
        message: `Account "${input.internId}" already exists. Use PATCH to update an existing account.`,
        statusCode: 409,
      });
    }

    if (input.mode === "update_only" && !existing) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: `Account "${input.internId}" does not exist.`,
        statusCode: 404,
      });
    }

    if (input.mode === "update_only" && existing) {
      const expectedRev = input.expectedRevision?.trim();
      const expectedUpd = input.expectedUpdatedAt?.trim();
      if (!expectedRev && !expectedUpd) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message:
            "Missing concurrency precondition (expectedRevision or expectedUpdatedAt). Refresh the user directory and try again.",
          statusCode: 400,
        });
      }
      const currentRevision = computeUserRevision(existing);
      if (
        (expectedRev && expectedRev !== currentRevision) ||
        (expectedUpd && expectedUpd !== existing.updatedAt)
      ) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message:
            "This account was modified by another administrator. Refresh the directory to review the latest values before saving.",
          statusCode: 409,
        });
      }
    }

    // 1. Authoritative Discord identity uniqueness check (string comparison only)
    const trimmedDiscordId = input.discordUserId.trim();
    if (!trimmedDiscordId) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Discord User ID cannot be blank.",
        statusCode: 400,
      });
    }
    const duplicateDiscordOwner = allUsers.find(
      (u) => u.discordUserId === trimmedDiscordId && u.internId !== input.internId,
    );
    if (duplicateDiscordOwner) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.CONFLICT,
        message: "This Discord User ID is already mapped to another application account.",
        statusCode: 409,
      });
    }

    // 2. Administrator self-modification & last-active-admin continuity guards
    if (input.actorUserId === input.internId) {
      if (input.status !== "ACTIVE") {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "You cannot deactivate your own active administrator account.",
          statusCode: 400,
        });
      }
      if (input.role !== "ADMIN") {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "You cannot remove your own ADMIN role.",
          statusCode: 400,
        });
      }
    }

    const wasActiveAdmin = existing?.role === "ADMIN" && existing.status === "ACTIVE";
    const willBeActiveAdmin = input.role === "ADMIN" && input.status === "ACTIVE";
    if (wasActiveAdmin && !willBeActiveAdmin) {
      const otherActiveAdmins = allUsers.filter(
        (u) => u.internId !== input.internId && u.role === "ADMIN" && u.status === "ACTIVE",
      );
      if (otherActiveAdmins.length === 0) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message: "Cannot deactivate or demote the last active Administrator account.",
          statusCode: 409,
        });
      }
    }

    // 3. Supervisor assignment integrity
    let resolvedSupervisorId: string | undefined = undefined;
    let resolvedSupervisorName = "";
    const requestedSupervisorId = input.supervisorId?.trim() ?? "";

    if (requestedSupervisorId.length > 0) {
      if (requestedSupervisorId === input.internId) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "An account cannot be assigned as its own supervisor.",
          statusCode: 400,
        });
      }
      const targetSupervisor = allUsers.find((u) => u.internId === requestedSupervisorId);
      if (!targetSupervisor || !isEligibleSupervisorAccount(targetSupervisor)) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message:
            "Selected supervisor must be an existing ACTIVE Supervisor (or separately authorized Administrator).",
          statusCode: 400,
        });
      }
      resolvedSupervisorId = targetSupervisor.internId;
      resolvedSupervisorName = targetSupervisor.fullName;
    }

    // 4. Prevent orphaning assigned interns when deactivating or removing supervisor eligibility
    if (existing) {
      const hasAssignedInterns = allUsers.some(
        (u) => u.role === "INTERN" && u.supervisorId === existing.internId,
      );
      if (hasAssignedInterns && !isEligibleSupervisorAccount(input)) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message:
            "Reassign all assigned interns before deactivating or removing supervisor eligibility from this account.",
          statusCode: 409,
        });
      }
    }

    const prevMs = existing ? Date.parse(existing.updatedAt) : Number.NaN;
    const nowMs = Date.parse(now);
    const effectiveUpdatedAt =
      existing && existing.updatedAt === now && Number.isFinite(prevMs)
        ? new Date(Math.max(prevMs, Number.isFinite(nowMs) ? nowMs : prevMs) + 1).toISOString()
        : now;

    const nextProfile: InternProfile = {
      internId: input.internId,
      discordUserId: trimmedDiscordId,
      fullName: input.fullName,
      email: input.email,
      school: input.school,
      course: input.course,
      team: input.team,
      role: input.role,
      canEditAttendance: input.canEditAttendance,
      ...(input.permissions && input.permissions.length > 0 ? { permissions: [...new Set(input.permissions)] } : {}),
      supervisorId: resolvedSupervisorId,
      supervisorName: resolvedSupervisorName,
      requiredMinutes: input.requiredMinutes,
      startDate: input.startDate,
      status: input.status,
      createdAt: existing?.createdAt ?? now,
      updatedAt: effectiveUpdatedAt,
    };

    const operationId = `ADM-OP-${crypto.randomUUID()}`;
    const action = classifyUserAdminAction(existing, nextProfile);
    const beforeSnapshot = JSON.stringify(buildPrivacySafeUserSnapshot(existing));
    const afterSnapshot = JSON.stringify(buildPrivacySafeUserSnapshot(nextProfile));
    const reasonText =
      input.reason?.trim() ||
      (existing ? "Administrative account update" : "Administrative account creation");

    await services.adminAudit.append({
      eventId: `ADM-EVT-${crypto.randomUUID()}`,
      operationId,
      operationState: "PREPARED",
      actorUserId: liveActor.internId,
      entityType: "USER",
      entityId: nextProfile.internId,
      action,
      beforeJson: beforeSnapshot,
      afterJson: afterSnapshot,
      reason: reasonText,
      idempotencyKey,
      payloadHash,
      createdAt: now,
    });

    let savedProfile: InternProfile;
    try {
      savedProfile = await services.users.upsertUser(nextProfile);
    } catch (persistErr) {
      await services.adminAudit
        .append({
          eventId: `ADM-EVT-${crypto.randomUUID()}`,
          operationId,
          operationState: "FAILED",
          actorUserId: liveActor.internId,
          entityType: "USER",
          entityId: nextProfile.internId,
          action,
          beforeJson: beforeSnapshot,
          afterJson: afterSnapshot,
          reason: `Entity persistence failed: ${persistErr instanceof Error ? persistErr.message : "unknown error"}`,
          idempotencyKey,
          payloadHash,
          createdAt: nowIsoFn(),
        })
        .catch(() => {});
      throw persistErr;
    }

    const needsRecalc =
      Boolean(existing) &&
      savedProfile.role === "INTERN" &&
      existing!.requiredMinutes !== savedProfile.requiredMinutes;

    if (!needsRecalc) {
      await services.adminAudit.append({
        eventId: `ADM-EVT-${crypto.randomUUID()}`,
        operationId,
        operationState: "APPLIED",
        actorUserId: liveActor.internId,
        entityType: "USER",
        entityId: savedProfile.internId,
        action,
        beforeJson: beforeSnapshot,
        afterJson: JSON.stringify(buildPrivacySafeUserSnapshot(savedProfile)),
        reason: reasonText,
        idempotencyKey,
        payloadHash,
        createdAt: nowIsoFn(),
      });
    }

    return {
      saved: savedProfile,
      created: !existing,
      idempotentReplay: false,
      shouldRecalculateProgress: needsRecalc,
      reconcileState: "APPLIED" as const,
      operationId,
      action,
      beforeSnapshot,
    };
  });

  if (outcome.shouldRecalculateProgress) {
    try {
      await services.dataService.recalculateInternSummaries(outcome.saved.internId, now);
      await services.adminAudit.append({
        eventId: `ADM-EVT-${crypto.randomUUID()}`,
        operationId: outcome.operationId,
        operationState: outcome.reconcileState ?? "APPLIED",
        actorUserId: input.actorUserId,
        entityType: "USER",
        entityId: outcome.saved.internId,
        action: outcome.action,
        beforeJson: outcome.beforeSnapshot,
        afterJson: JSON.stringify(buildPrivacySafeUserSnapshot(outcome.saved)),
        reason:
          outcome.reconcileState === "RECONCILED"
            ? "Reconciled interrupted required-minutes update and recalculated Internship Progress."
            : "Required minutes updated and Internship Progress recalculated.",
        idempotencyKey,
        payloadHash,
        createdAt: nowIsoFn(),
      });
    } catch (recalcErr) {
      await services.adminAudit
        .append({
          eventId: `ADM-EVT-${crypto.randomUUID()}`,
          operationId: outcome.operationId,
          operationState: "FAILED",
          actorUserId: input.actorUserId,
          entityType: "USER",
          entityId: outcome.saved.internId,
          action: outcome.action,
          beforeJson: outcome.beforeSnapshot,
          afterJson: JSON.stringify(buildPrivacySafeUserSnapshot(outcome.saved)),
          reason: `Profile saved but Internship Progress recalculation failed: ${recalcErr instanceof Error ? recalcErr.message : "unknown error"}`,
          idempotencyKey,
          payloadHash,
          createdAt: nowIsoFn(),
        })
        .catch(() => {});
      throw recalcErr;
    }
  }

  return {
    user: outcome.saved,
    userRevision: computeUserRevision(outcome.saved),
    created: outcome.created,
    idempotentReplay: outcome.idempotentReplay,
  };
}

/**
 * Shared authoritative administrator holiday calendar replacement service.
 * Used identically by both `single_instance` API routes and the outbound-only
 * PC authoritative writer.
 */
export async function executeAdminHolidaysMutation(
  services: AdminMutationServices,
  input: AdminHolidaysMutationInput,
): Promise<AdminHolidaysMutationResult> {
  const nowIsoFn = services.nowIso ?? (() => new Date().toISOString());
  const now = nowIsoFn();
  const idempotencyKey = input.idempotencyKey?.trim() || null;

  const seenDates = new Set<string>();
  for (const h of input.holidays) {
    if (!isValidIsoDate(h.holidayDate)) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: `Invalid calendar date "${h.holidayDate}". Provide a real YYYY-MM-DD date.`,
        statusCode: 400,
      });
    }
    if (seenDates.has(h.holidayDate)) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: `Duplicate holiday date "${h.holidayDate}" is not permitted.`,
        statusCode: 400,
      });
    }
    seenDates.add(h.holidayDate);
  }

  const canonicalHolidays = [...input.holidays]
    .map((h) => ({
      holidayDate: h.holidayDate,
      name: h.name.trim(),
      type: h.type,
      notes: (h.notes ?? "").trim(),
    }))
    .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
  const payloadHash = computeAdminPayloadHash({ holidays: canonicalHolidays });

  return services.locks.withGlobalLock(async () => {
    await services.adminAudit.verifyAvailable();

    const liveActor = await services.users.findByInternId(input.actorUserId);
    if (!liveActor || liveActor.status !== "ACTIVE") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Account is inactive or no longer authorized.",
        statusCode: 401,
      });
    }
    if (liveActor.role !== "ADMIN") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "You do not have permission to access this resource.",
        statusCode: 403,
      });
    }

    const existing = await services.holidays.listAll();
    const currentVersion = computeCalendarRevision(existing);

    if (idempotencyKey) {
      const priorEvents = await services.adminAudit.findByIdempotencyKey(idempotencyKey);
      if (priorEvents.length > 0) {
        const conflicting = priorEvents.find(
          (e) => e.payloadHash && e.payloadHash !== payloadHash,
        );
        if (conflicting) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: "This idempotency key was already used with a different holiday payload.",
            statusCode: 409,
          });
        }
        const completed = priorEvents.find(
          (e) => e.operationState === "APPLIED" || e.operationState === "RECONCILED",
        );
        if (completed) {
          return {
            holidays: existing,
            calendarVersion: currentVersion,
            idempotentReplay: true,
          };
        }
        const prepared = priorEvents.find((e) => e.operationState === "PREPARED");
        if (prepared) {
          const currentCanonical = [...existing]
            .map((h) => ({
              holidayDate: h.holidayDate,
              name: h.name.trim(),
              type: h.type,
              notes: (h.notes ?? "").trim(),
            }))
            .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
          if (JSON.stringify(currentCanonical) === JSON.stringify(canonicalHolidays)) {
            await services.adminAudit.append({
              eventId: `ADM-EVT-${crypto.randomUUID()}`,
              operationId: prepared.operationId,
              operationState: "RECONCILED",
              actorUserId: liveActor.internId,
              entityType: "HOLIDAY_CALENDAR",
              entityId: "GLOBAL_CALENDAR",
              action: prepared.action,
              beforeJson: prepared.beforeJson,
              afterJson: prepared.afterJson,
              reason: "Reconciled interrupted holiday calendar save on identical idempotent replay.",
              idempotencyKey,
              payloadHash,
              createdAt: now,
            });
            return {
              holidays: existing,
              calendarVersion: currentVersion,
              idempotentReplay: true,
            };
          }
        }
      }
    }

    const expectedVersion = input.expectedCalendarVersion?.trim();
    if (!expectedVersion) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message:
          "Missing expectedCalendarVersion concurrency token. Refresh the holiday calendar and try again.",
        statusCode: 400,
      });
    }
    if (expectedVersion !== currentVersion) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.CONFLICT,
        message:
          "The holiday calendar was modified by another administrator. Refresh to review the latest entries before saving.",
        statusCode: 409,
      });
    }

    const existingByDate = new Map(existing.map((e) => [e.holidayDate, e]));
    const entries: HolidayEntry[] = input.holidays
      .map((h) => {
        const trimmedName = h.name.trim();
        const normalizedNotes = (h.notes ?? "").trim() || undefined;
        const prev = existingByDate.get(h.holidayDate);
        const isUnchanged =
          prev !== undefined &&
          prev.name === trimmedName &&
          prev.type === h.type &&
          (prev.notes ?? undefined) === normalizedNotes;

        return {
          holidayDate: h.holidayDate,
          name: trimmedName,
          type: h.type,
          notes: normalizedNotes,
          updatedBy: isUnchanged ? (prev.updatedBy ?? liveActor.internId) : liveActor.internId,
          updatedAt: isUnchanged ? (prev.updatedAt ?? now) : now,
        };
      })
      .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));

    const operationId = `ADM-OP-${crypto.randomUUID()}`;
    const beforeSummary = JSON.stringify({
      count: existing.length,
      calendarVersion: currentVersion,
      dates: existing.map((e) => `${e.holidayDate}:${e.type}`),
    });
    const nextVersion = computeCalendarRevision(entries);
    const afterSummary = JSON.stringify({
      count: entries.length,
      calendarVersion: nextVersion,
      dates: entries.map((e) => `${e.holidayDate}:${e.type}`),
    });
    const reasonText = input.reason?.trim() || "Administrative holiday calendar update";

    await services.adminAudit.append({
      eventId: `ADM-EVT-${crypto.randomUUID()}`,
      operationId,
      operationState: "PREPARED",
      actorUserId: liveActor.internId,
      entityType: "HOLIDAY_CALENDAR",
      entityId: "GLOBAL_CALENDAR",
      action: "HOLIDAY_CALENDAR_REPLACE",
      beforeJson: beforeSummary,
      afterJson: afterSummary,
      reason: reasonText,
      idempotencyKey,
      payloadHash,
      createdAt: now,
    });

    try {
      await services.holidays.saveAll(entries);
    } catch (persistErr) {
      await services.adminAudit
        .append({
          eventId: `ADM-EVT-${crypto.randomUUID()}`,
          operationId,
          operationState: "FAILED",
          actorUserId: liveActor.internId,
          entityType: "HOLIDAY_CALENDAR",
          entityId: "GLOBAL_CALENDAR",
          action: "HOLIDAY_CALENDAR_REPLACE",
          beforeJson: beforeSummary,
          afterJson: afterSummary,
          reason: `Holiday calendar save failed: ${persistErr instanceof Error ? persistErr.message : "unknown error"}`,
          idempotencyKey,
          payloadHash,
          createdAt: nowIsoFn(),
        })
        .catch(() => {});
      throw persistErr;
    }

    await services.adminAudit.append({
      eventId: `ADM-EVT-${crypto.randomUUID()}`,
      operationId,
      operationState: "APPLIED",
      actorUserId: liveActor.internId,
      entityType: "HOLIDAY_CALENDAR",
      entityId: "GLOBAL_CALENDAR",
      action: "HOLIDAY_CALENDAR_REPLACE",
      beforeJson: beforeSummary,
      afterJson: afterSummary,
      reason: reasonText,
      idempotencyKey,
      payloadHash,
      createdAt: nowIsoFn(),
    });

    return {
      holidays: entries,
      calendarVersion: nextVersion,
      idempotentReplay: false,
    };
  });
}
