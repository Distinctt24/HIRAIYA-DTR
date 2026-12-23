import crypto from "node:crypto";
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
import { computeUserRevision } from "@/lib/sheets/admin-audit";
import { executeAdminUserMutation } from "@/lib/sheets/admin-mutations";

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
          permissions: body.permissions ?? [],
          supervisorId: body.supervisorId?.trim() ?? "",
          requiredMinutes: body.requiredMinutes,
          startDate: body.startDate,
          status: body.status,
          expectedRevision: body.expectedRevision ?? null,
          expectedUpdatedAt: body.expectedUpdatedAt ?? null,
          reason: body.reason ?? null,
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    const result = await executeAdminUserMutation(
      {
        users: runtime.users,
        holidays: runtime.holidays,
        adminAudit: runtime.adminAudit,
        dataService: runtime.dataService,
        locks: runtime.locks,
        nowIso: () => runtime.nowIso(),
      },
      {
        mode,
        actorUserId: actor.internId,
        idempotencyKey,
        ...body,
      },
    );

    return jsonSuccess(
      {
        user: result.user,
        userRevision: result.userRevision,
        idempotentReplay: result.idempotentReplay,
      },
      result.created ? 201 : 200,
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
