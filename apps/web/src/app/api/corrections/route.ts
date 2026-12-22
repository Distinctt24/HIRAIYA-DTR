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
import { WebCreateCorrectionSchema } from "@/lib/auth/api-schemas";

export async function GET(request: Request) {
  try {
    const runtime = getAppRuntime();
    const actor = await resolveAuthenticatedUser({
      sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate: new Date(runtime.nowMs()),
    });
    await runtime.rateLimiter.assertAllowed(RATE_LIMIT_RULES.WEB_READ, actor.internId, runtime.nowMs());

    if (actor.role === "INTERN") {
      const requests = await runtime.corrections.listByIntern(actor.internId);
      return jsonSuccess({ requests });
    }

    if (actor.role === "SUPERVISOR") {
      const assigned = await runtime.users.listBySupervisorId(actor.internId);
      const requests = await runtime.corrections.listByInternIds(assigned.map((i) => i.internId));
      return jsonSuccess({ requests });
    }

    // ADMIN: read-only visibility across all interns
    const allUsers = await runtime.users.listAll();
    const requests = await runtime.corrections.listByInternIds(allUsers.map((i) => i.internId));
    return jsonSuccess({ requests });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(request: Request) {
  try {
    const runtime = getAppRuntime();
    assertValidCsrfRequest(request, runtime.authConfig.trustedCsrfOrigins);

    const actor = await resolveAuthenticatedUser({
      sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate: new Date(runtime.nowMs()),
    });
    assertRole(actor, ["INTERN"]);

    await runtime.rateLimiter.assertAllowed(
      RATE_LIMIT_RULES.WEB_MUTATION,
      actor.internId,
      runtime.nowMs(),
    );

    const rawBody = await readBoundedRawBody(request);
    const body = parseBoundedJson(rawBody, WebCreateCorrectionSchema);

    const idempotencyKey =
      request.headers.get(IDEMPOTENCY_KEY_HEADER)?.trim() ||
      body.idempotencyKey ||
      `web:${crypto.randomUUID()}`;

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey,
        operationType: "SUBMIT_CORRECTION",
        targetScope: `intern:${actor.internId}`,
        actorUserId: actor.internId,
        actorDiscordUserId: actor.discordUserId,
        payload: {
          targetSessionId: body.targetSessionId ?? null,
          attendanceDate: body.attendanceDate,
          requestType: body.requestType,
          proposedStartTimestamp: body.proposedStartTimestamp ?? null,
          proposedEndTimestamp: body.proposedEndTimestamp ?? null,
          reason: body.reason,
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    const result = await runtime.dataService.submitCorrectionRequest({
      internId: actor.internId,
      targetSessionId: body.targetSessionId ?? null,
      attendanceDate: body.attendanceDate,
      requestType: body.requestType,
      proposedStartTimestamp: body.proposedStartTimestamp ?? null,
      proposedEndTimestamp: body.proposedEndTimestamp ?? null,
      reason: body.reason,
      idempotencyKey,
      nowTimestamp: runtime.nowIso(),
    });

    return jsonSuccess(result, result.idempotentReplay ? 200 : 201);
  } catch (err) {
    return jsonError(err);
  }
}
