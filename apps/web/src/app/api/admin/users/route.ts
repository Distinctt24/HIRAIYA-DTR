import crypto from "node:crypto";
import { API_ERROR_CODES, type InternProfile } from "@hiraiya/core";
import {
  IDEMPOTENCY_KEY_HEADER,
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  assertRole,
  assertValidCsrfRequest,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  parseBoundedJson,
  readBoundedRawBody,
  resolveAuthenticatedUser,
} from "@/lib/auth";
import { AdminUpsertUserSchema } from "@/lib/auth/api-schemas";
import {
  buildPrivacySafeUserSnapshot,
  classifyUserAdminAction,
  computeAdminPayloadHash,
  computeUserRevision,
} from "@/lib/sheets/admin-audit";
import { SheetsDataError } from "@/lib/sheets/errors";

function isEligibleSupervisorAccount(user: {
  role: InternProfile["role"];
  status: InternProfile["status"];
  canEditAttendance: boolean;
}): boolean {
  if (user.status !== "ACTIVE") return false;
  return user.role === "SUPERVISOR" || (user.role === "ADMIN" && user.canEditAttendance === true);
}

export async function GET(request: Request) {
  try {
    const runtime = getAppRuntime();
    const actor = await resolveAuthenticatedUser({
      sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate: new Date(runtime.nowMs()),
    });
    assertRole(actor, ["ADMIN"]);
    await runtime.rateLimiter.assertAllowed(RATE_LIMIT_RULES.WEB_READ, actor.internId, runtime.nowMs());

    const users = await runtime.users.listAll();
    const userRevisions: Record<string, string> = {};
    for (const u of users) {
      userRevisions[u.internId] = computeUserRevision(u);
    }
    return jsonSuccess({ users, userRevisions });
  } catch (err) {
    return jsonError(err);
  }
}

async function handleAdminUserMutation(request: Request, mode: "create_only" | "update_only") {
  try {
    const runtime = getAppRuntime();
    assertValidCsrfRequest(request, runtime.authConfig.trustedCsrfOrigins);

    const actor = await resolveAuthenticatedUser({
      sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate: new Date(runtime.nowMs()),
    });
    assertRole(actor, ["ADMIN"]);
    await runtime.rateLimiter.assertAllowed(
      RATE_LIMIT_RULES.ADMIN_MUTATION,
      actor.internId,
      runtime.nowMs(),
    );

    const rawBody = await readBoundedRawBody(request);
    const body = parseBoundedJson(rawBody, AdminUpsertUserSchema);
    const idempotencyKey =
      request.headers.get(IDEMPOTENCY_KEY_HEADER)?.trim() || body.idempotencyKey?.trim() || null;

    // Canonical payload hash excludes volatile concurrency hints so identical retries match cleanly
    const payloadHash = computeAdminPayloadHash({
      mode,
      internId: body.internId,
      discordUserId: body.discordUserId.trim(),
      fullName: body.fullName,
      email: body.email ?? "",
      school: body.school,
      course: body.course,
      team: body.team,
      role: body.role,
      canEditAttendance: body.canEditAttendance,
      supervisorId: body.supervisorId?.trim() ?? "",
      requiredMinutes: body.requiredMinutes,
      startDate: body.startDate,
      status: body.status,
    });

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey: idempotencyKey ?? `admin-user:${crypto.randomUUID()}`,
        operationType: mode === "create_only" ? "ADMIN_CREATE_USER" : "ADMIN_UPDATE_USER",
        targetScope: "tab:interns",
        actorUserId: actor.internId,
        actorDiscordUserId: actor.discordUserId,
        payload: {
          mode,
          internId: body.internId,
          discordUserId: body.discordUserId.trim(),
          fullName: body.fullName,
          email: body.email ?? "",
          school: body.school,
          course: body.course,
          team: body.team,
          role: body.role,
          canEditAttendance: body.canEditAttendance,
          supervisorId: body.supervisorId?.trim() ?? "",
          requiredMinutes: body.requiredMinutes,
          startDate: body.startDate,
          status: body.status,
          expectedRevision: body.expectedRevision ?? null,
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    const now = runtime.nowIso();

    const outcome = await runtime.locks.withNamedLock("tab:interns", async () => {
      // Fail closed if mandatory Admin Audit Logs tab is missing or unreadable
      await runtime.adminAudit.verifyAvailable();

      const allUsers = await runtime.users.listAll();

      // Re-verify live actor authorization immediately before persistence inside lock (DEF-8D4-01)
      const liveActor = allUsers.find((u) => u.internId === actor.internId);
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
        const priorEvents = await runtime.adminAudit.findByIdempotencyKey(idempotencyKey);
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
          const currentTarget = allUsers.find((u) => u.internId === body.internId) ?? null;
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
              mode === "create_only" || currentSnapshotJson === prepared.afterJson;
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

              await runtime.adminAudit.append({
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

      const existing = allUsers.find((u) => u.internId === body.internId) ?? null;

      // Strict POST (create-only) vs PATCH (update-only) contract enforcement
      if (mode === "create_only" && existing) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message: `Account "${body.internId}" already exists. Use PATCH to update an existing account.`,
          statusCode: 409,
        });
      }

      if (mode === "update_only" && !existing) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.NOT_FOUND,
          message: `Account "${body.internId}" does not exist.`,
          statusCode: 404,
        });
      }

      // Mandatory optimistic concurrency check on PATCH inside write lock (A-02)
      if (mode === "update_only" && existing) {
        const expectedRev = body.expectedRevision?.trim();
        const expectedUpd = body.expectedUpdatedAt?.trim();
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
      const trimmedDiscordId = body.discordUserId.trim();
      if (!trimmedDiscordId) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Discord User ID cannot be blank.",
          statusCode: 400,
        });
      }
      const duplicateDiscordOwner = allUsers.find(
        (u) => u.discordUserId === trimmedDiscordId && u.internId !== body.internId,
      );
      if (duplicateDiscordOwner) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message: "This Discord User ID is already mapped to another application account.",
          statusCode: 409,
        });
      }

      // 2. Administrator self-modification & last-active-admin continuity guards (synchronized under lock)
      if (actor.internId === body.internId) {
        if (body.status !== "ACTIVE") {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "You cannot deactivate your own active administrator account.",
            statusCode: 400,
          });
        }
        if (body.role !== "ADMIN") {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "You cannot remove your own ADMIN role.",
            statusCode: 400,
          });
        }
      }

      const wasActiveAdmin = existing?.role === "ADMIN" && existing.status === "ACTIVE";
      const willBeActiveAdmin = body.role === "ADMIN" && body.status === "ACTIVE";
      if (wasActiveAdmin && !willBeActiveAdmin) {
        const otherActiveAdmins = allUsers.filter(
          (u) => u.internId !== body.internId && u.role === "ADMIN" && u.status === "ACTIVE",
        );
        if (otherActiveAdmins.length === 0) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.CONFLICT,
            message: "Cannot deactivate or demote the last active Administrator account.",
            statusCode: 409,
          });
        }
      }

      // 3. Supervisor assignment integrity (target must exist, be ACTIVE, and be eligible; never self)
      let resolvedSupervisorId: string | undefined = undefined;
      let resolvedSupervisorName = "";
      const requestedSupervisorId = body.supervisorId?.trim() ?? "";

      if (requestedSupervisorId.length > 0) {
        if (requestedSupervisorId === body.internId) {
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
        if (hasAssignedInterns && !isEligibleSupervisorAccount(body)) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.CONFLICT,
            message:
              "Reassign all assigned interns before deactivating or removing supervisor eligibility from this account.",
            statusCode: 409,
          });
        }
      }

      // Guarantee strictly monotonic updatedAt across rapid same-millisecond updates
      const prevMs = existing ? Date.parse(existing.updatedAt) : Number.NaN;
      const nowMs = Date.parse(now);
      const effectiveUpdatedAt =
        existing && existing.updatedAt === now && Number.isFinite(prevMs)
          ? new Date(Math.max(prevMs, Number.isFinite(nowMs) ? nowMs : prevMs) + 1).toISOString()
          : now;

      const nextProfile: InternProfile = {
        internId: body.internId,
        discordUserId: trimmedDiscordId,
        fullName: body.fullName,
        email: body.email,
        school: body.school,
        course: body.course,
        team: body.team,
        role: body.role,
        canEditAttendance: body.canEditAttendance,
        supervisorId: resolvedSupervisorId,
        supervisorName: resolvedSupervisorName,
        requiredMinutes: body.requiredMinutes,
        startDate: body.startDate,
        status: body.status,
        createdAt: existing?.createdAt ?? now,
        updatedAt: effectiveUpdatedAt,
      };

      const operationId = `ADM-OP-${crypto.randomUUID()}`;
      const action = classifyUserAdminAction(existing, nextProfile);
      const beforeSnapshot = JSON.stringify(buildPrivacySafeUserSnapshot(existing));
      const afterSnapshot = JSON.stringify(buildPrivacySafeUserSnapshot(nextProfile));
      const reasonText =
        body.reason?.trim() || (existing ? "Administrative account update" : "Administrative account creation");

      // Write-ahead PREPARED journal entry before entity mutation
      await runtime.adminAudit.append({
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
        savedProfile = await runtime.users.upsertUser(nextProfile);
      } catch (persistErr) {
        await runtime.adminAudit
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
            createdAt: runtime.nowIso(),
          })
          .catch(() => {});
        throw persistErr;
      }

      const needsRecalc =
        Boolean(existing) &&
        savedProfile.role === "INTERN" &&
        existing!.requiredMinutes !== savedProfile.requiredMinutes;

      if (!needsRecalc) {
        await runtime.adminAudit.append({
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
          createdAt: runtime.nowIso(),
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

    // Recalculate derived Internship Progress when an intern's requiredMinutes changes;
    // only append APPLIED/RECONCILED after progress persistence succeeds, else append FAILED.
    if (outcome.shouldRecalculateProgress) {
      try {
        await runtime.dataService.recalculateInternSummaries(outcome.saved.internId, now);
        await runtime.adminAudit.append({
          eventId: `ADM-EVT-${crypto.randomUUID()}`,
          operationId: outcome.operationId,
          operationState: outcome.reconcileState ?? "APPLIED",
          actorUserId: actor.internId,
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
          createdAt: runtime.nowIso(),
        });
      } catch (recalcErr) {
        await runtime.adminAudit
          .append({
            eventId: `ADM-EVT-${crypto.randomUUID()}`,
            operationId: outcome.operationId,
            operationState: "FAILED",
            actorUserId: actor.internId,
            entityType: "USER",
            entityId: outcome.saved.internId,
            action: outcome.action,
            beforeJson: outcome.beforeSnapshot,
            afterJson: JSON.stringify(buildPrivacySafeUserSnapshot(outcome.saved)),
            reason: `Profile saved but Internship Progress recalculation failed: ${recalcErr instanceof Error ? recalcErr.message : "unknown error"}`,
            idempotencyKey,
            payloadHash,
            createdAt: runtime.nowIso(),
          })
          .catch(() => {});
        throw recalcErr;
      }
    }

    return jsonSuccess(
      {
        user: outcome.saved,
        userRevision: computeUserRevision(outcome.saved),
        idempotentReplay: outcome.idempotentReplay,
      },
      outcome.created ? 201 : 200,
    );
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(request: Request) {
  return handleAdminUserMutation(request, "create_only");
}

export async function PATCH(request: Request) {
  return handleAdminUserMutation(request, "update_only");
}
