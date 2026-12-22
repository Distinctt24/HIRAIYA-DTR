import crypto from "node:crypto";
import {
  IDEMPOTENCY_KEY_HEADER,
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  assertCanAdjustIntern,
  assertValidCsrfRequest,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  parseBoundedJson,
  readBoundedRawBody,
  resolveAuthenticatedUser,
} from "@/lib/auth";
import { WebAddSessionSchema } from "@/lib/auth/api-schemas";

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
    await runtime.rateLimiter.assertAllowed(
      RATE_LIMIT_RULES.WEB_MUTATION,
      actor.internId,
      runtime.nowMs(),
    );

    const rawBody = await readBoundedRawBody(request);
    const body = parseBoundedJson(rawBody, WebAddSessionSchema);

    await assertCanAdjustIntern(actor, body.internId, runtime.users);

    const idempotencyKey =
      request.headers.get(IDEMPOTENCY_KEY_HEADER)?.trim() ||
      body.idempotencyKey ||
      `web:${crypto.randomUUID()}`;

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey,
        operationType: "SUPERVISOR_ADD_SESSION",
        targetScope: `intern:${body.internId}`,
        actorUserId: actor.internId,
        actorDiscordUserId: actor.discordUserId,
        payload: {
          internId: body.internId,
          actionType: "ADD_SESSION",
          attendanceDate: body.attendanceDate,
          startTimestamp: body.startTimestamp,
          endTimestamp: body.endTimestamp,
          remarks: body.remarks ?? "",
          reason: body.reason,
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    const result = await runtime.dataService.applySupervisorAdjustment({
      internId: body.internId,
      targetSessionId: null,
      actionType: "ADD_SESSION",
      patch: {
        attendanceDate: body.attendanceDate,
        startTimestamp: body.startTimestamp,
        endTimestamp: body.endTimestamp,
        status: "ADJUSTED",
        remarks: body.remarks ?? "",
      },
      reason: body.reason,
      actor: { userId: actor.internId, fullName: actor.fullName, role: actor.role },
      idempotencyKey,
      nowTimestamp: runtime.nowIso(),
    });

    return jsonSuccess(result, result.idempotentReplay ? 200 : 201);
  } catch (err) {
    return jsonError(err);
  }
}
