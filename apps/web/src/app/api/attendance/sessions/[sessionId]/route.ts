import crypto from "node:crypto";
import { API_ERROR_CODES } from "@hiraiya/core";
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
import { StrictIdSchema, WebAdjustSessionSchema } from "@/lib/auth/api-schemas";
import { SheetsDataError } from "@/lib/sheets/errors";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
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

    const { sessionId } = await context.params;
    if (!StrictIdSchema.safeParse(sessionId).success) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid sessionId parameter.",
        statusCode: 400,
      });
    }

    const rawBody = await readBoundedRawBody(request);
    const body = parseBoundedJson(rawBody, WebAdjustSessionSchema);

    await assertCanAdjustIntern(actor, body.internId, runtime.users);

    const idempotencyKey =
      request.headers.get(IDEMPOTENCY_KEY_HEADER)?.trim() ||
      body.idempotencyKey ||
      `web:${crypto.randomUUID()}`;

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey,
        operationType: "SUPERVISOR_EDIT_SESSION",
        targetScope: `intern:${body.internId}`,
        actorUserId: actor.internId,
        actorDiscordUserId: actor.discordUserId,
        payload: {
          internId: body.internId,
          targetSessionId: sessionId,
          actionType: body.actionType,
          attendanceDate: body.attendanceDate ?? null,
          startTimestamp: body.startTimestamp ?? null,
          endTimestamp: body.endTimestamp ?? null,
          status: body.status ?? null,
          remarks: body.remarks ?? null,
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
      targetSessionId: sessionId,
      actionType: body.actionType,
      patch: {
        attendanceDate: body.attendanceDate,
        startTimestamp: body.startTimestamp,
        endTimestamp: body.endTimestamp,
        status: body.status,
        remarks: body.remarks,
      },
      reason: body.reason,
      actor: { userId: actor.internId, fullName: actor.fullName, role: actor.role },
      idempotencyKey,
      nowTimestamp: runtime.nowIso(),
    });

    return jsonSuccess(result, 200);
  } catch (err) {
    return jsonError(err);
  }
}
