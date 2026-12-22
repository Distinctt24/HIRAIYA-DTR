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
import { StrictIdSchema, WebReviewCorrectionSchema } from "@/lib/auth/api-schemas";
import { SheetsDataError } from "@/lib/sheets/errors";

export async function POST(
  request: Request,
  context: { params: Promise<{ requestId: string }> },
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

    const { requestId } = await context.params;
    if (!StrictIdSchema.safeParse(requestId).success) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid requestId parameter.",
        statusCode: 400,
      });
    }

    const existingReq = await runtime.corrections.findById(requestId);
    if (!existingReq) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "You do not have permission to review this correction request.",
        statusCode: 403,
      });
    }

    await assertCanAdjustIntern(actor, existingReq.internId, runtime.users);

    const rawBody = await readBoundedRawBody(request);
    const body = parseBoundedJson(rawBody, WebReviewCorrectionSchema);

    const idempotencyKey =
      request.headers.get(IDEMPOTENCY_KEY_HEADER)?.trim() ||
      body.idempotencyKey ||
      `web:${crypto.randomUUID()}`;

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey,
        operationType: "REVIEW_CORRECTION",
        targetScope: `intern:${existingReq.internId}`,
        actorUserId: actor.internId,
        actorDiscordUserId: actor.discordUserId,
        payload: {
          requestId,
          decision: body.decision,
          reviewNotes: body.reviewNotes,
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    const result = await runtime.dataService.reviewCorrectionRequest({
      requestId,
      decision: body.decision,
      reviewNotes: body.reviewNotes,
      actor: { userId: actor.internId, fullName: actor.fullName, role: actor.role },
      idempotencyKey,
      nowTimestamp: runtime.nowIso(),
    });

    return jsonSuccess(result, 200);
  } catch (err) {
    return jsonError(err);
  }
}
