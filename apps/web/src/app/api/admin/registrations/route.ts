import crypto from "node:crypto";
import {
  API_ERROR_CODES,
  hasAccountPermission,
} from "@hiraiya/core";
import {
  IDEMPOTENCY_KEY_HEADER,
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  assertValidCsrfRequest,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  parseBoundedJson,
  readBoundedRawBody,
  resolveAuthenticatedUser,
} from "@/lib/auth";
import { ActivateApprovedInternSchema } from "@/lib/auth/api-schemas";
import { SheetsDataError } from "@/lib/sheets/errors";
import { z } from "zod";

const WebRegistrationPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("REVIEW"),
    requestId: z.string().min(4).max(128),
    decision: z.enum(["APPROVED", "DENIED"]),
    reviewNotes: z.string().trim().max(500).optional(),
    idempotencyKey: z.string().min(4).max(128).optional(),
  }),
  z.object({
    action: z.literal("ACTIVATE"),
    requestId: z.string().min(4).max(128),
    profile: ActivateApprovedInternSchema,
  }),
]);

export async function GET(request: Request) {
  try {
    const runtime = getAppRuntime();
    const actor = await resolveAuthenticatedUser({
      sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate: new Date(runtime.nowMs()),
    });

    if (!hasAccountPermission(actor, "ONBOARDING_REVIEW")) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "You do not have permission to view registration requests.",
        statusCode: 403,
      });
    }

    await runtime.rateLimiter.assertAllowed(RATE_LIMIT_RULES.WEB_READ, actor.internId, runtime.nowMs());

    if (!runtime.registrations) {
      return jsonSuccess({ requests: [] });
    }
    let requests = [];
    try {
      requests = await runtime.registrations.listAll();
    } catch {
      return jsonSuccess({ requests: [] });
    }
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

    if (!hasAccountPermission(actor, "ONBOARDING_REVIEW")) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "You do not have permission to manage registration requests.",
        statusCode: 403,
      });
    }

    await runtime.rateLimiter.assertAllowed(
      RATE_LIMIT_RULES.ADMIN_MUTATION,
      actor.internId,
      runtime.nowMs(),
    );

    const rawBody = await readBoundedRawBody(request);
    const body = parseBoundedJson(rawBody, WebRegistrationPostSchema);
    const headerKey = request.headers.get(IDEMPOTENCY_KEY_HEADER)?.trim() || null;

    if (body.action === "REVIEW") {
      const idempotencyKey = headerKey || body.idempotencyKey?.trim() || `web-reg-review:${crypto.randomUUID()}`;
      if (runtime.mutationDispatcher) {
        const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
          idempotencyKey,
          operationType: "REVIEW_REGISTRATION_REQUEST",
          targetScope: `registration:${body.requestId}`,
          actorUserId: actor.internId,
          actorDiscordUserId: actor.discordUserId,
          payload: {
            requestId: body.requestId,
            decision: body.decision,
            reviewNotes: body.reviewNotes ?? "",
          },
        });
        return jsonSuccess(
          dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
          dispatched.statusCode,
        );
      }
      if (!runtime.onboardingService) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
          message: "Onboarding service is not configured.",
          statusCode: 503,
        });
      }
      const res = await runtime.onboardingService.reviewRegistrationRequest({
        requestId: body.requestId,
        reviewerUserId: actor.internId,
        decision: body.decision,
        reviewNotes: body.reviewNotes,
        idempotencyKey,
      });
      return jsonSuccess(res);
    }

    // ACTIVATE requires full ADMIN role so incomplete/unauthorized activations are impossible
    if (actor.role !== "ADMIN") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "Only an active Administrator can activate an approved intern profile.",
        statusCode: 403,
      });
    }

    const idempotencyKey =
      headerKey || body.profile.idempotencyKey?.trim() || `web-reg-activate:${crypto.randomUUID()}`;

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey,
        operationType: "ACTIVATE_APPROVED_INTERN",
        targetScope: `registration:${body.requestId}`,
        actorUserId: actor.internId,
        actorDiscordUserId: actor.discordUserId,
        payload: {
          requestId: body.requestId,
          ...body.profile,
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    if (!runtime.onboardingService) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Onboarding service is not configured.",
        statusCode: 503,
      });
    }
    const res = await runtime.onboardingService.activateApprovedIntern({
      requestId: body.requestId,
      actorUserId: actor.internId,
      ...body.profile,
      idempotencyKey,
    });
    return jsonSuccess(res, 201);
  } catch (err) {
    return jsonError(err);
  }
}
