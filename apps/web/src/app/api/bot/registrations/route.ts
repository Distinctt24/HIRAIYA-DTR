import crypto from "node:crypto";
import { API_ERROR_CODES, canReviewRegistrationRequest } from "@hiraiya/core";
import {
  RATE_LIMIT_RULES,
  getAppRuntime,
  jsonError,
  jsonSuccess,
  parseBoundedJson,
  readBoundedRawBody,
  verifyBotHmacRequest,
} from "@/lib/auth";
import { SheetsDataError } from "@/lib/sheets/errors";
import { z } from "zod";

const BotRegistrationPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("MARK_NOTIFIED"),
    requestId: z.string().min(4).max(128),
    discordMessageId: z.string().min(1).max(64),
    discordChannelId: z.string().min(1).max(64),
  }),
  z.object({
    action: z.literal("REVIEW_DECISION"),
    requestId: z.string().min(4).max(128),
    reviewerDiscordUserId: z.string().min(1).max(64),
    decision: z.enum(["APPROVED", "DENIED"]),
    reviewNotes: z.string().trim().max(500).optional(),
  }),
]);

/**
 * Signed Tokimori endpoint to poll durably queued PENDING registration requests
 * (survives Tokimori downtime without losing onboarding requests).
 * Returns privacy-safe metadata ONLY (no legal names, school details, or credentials).
 */
export async function GET(request: Request) {
  try {
    const runtime = getAppRuntime();
    await verifyBotHmacRequest({
      request,
      rawBody: "",
      secret: runtime.authConfig.botApiSharedSecret,
      nonceCache: runtime.nonceCache,
      nowMs: runtime.nowMs(),
    });

    if (!runtime.registrations) {
      return jsonSuccess({ queued: [] });
    }

    let queued = [];
    try {
      queued = await runtime.registrations.listQueuedForNotification();
    } catch {
      // Legacy 8-tab sheets without Registration Requests tab return empty queue gracefully
      return jsonSuccess({ queued: [] });
    }

    return jsonSuccess({
      queued: queued.map((r) => ({
        requestId: r.requestId,
        discordUserId: r.discordUserId,
        discordUsername: r.discordUsername,
        guildNickname: r.guildNickname,
        guildId: r.guildId,
        matchedRoleIds: r.matchedRoleIds,
        status: r.status,
        createdAt: r.createdAt,
      })),
    });
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * Signed Tokimori endpoint for:
 * - `MARK_NOTIFIED`: records delivered Discord message ID for idempotent notification tracking.
 * - `REVIEW_DECISION`: records an Approve / Deny button click from `#intern-approval-requests`,
 *   re-verifying the reviewer's server-side `ONBOARDING_REVIEW` or `ADMIN` permission and
 *   preventing self-approval or conflicting simultaneous decisions.
 */
export async function POST(request: Request) {
  try {
    const runtime = getAppRuntime();
    const rawBody = await readBoundedRawBody(request);
    const { idempotencyKey } = await verifyBotHmacRequest({
      request,
      rawBody,
      secret: runtime.authConfig.botApiSharedSecret,
      nonceCache: runtime.nonceCache,
      nowMs: runtime.nowMs(),
    });

    const body = parseBoundedJson(rawBody, BotRegistrationPostSchema);

    if (body.action === "MARK_NOTIFIED") {
      if (runtime.mutationDispatcher) {
        const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
          idempotencyKey: idempotencyKey ?? `notify:${body.requestId}`,
          operationType: "MARK_REGISTRATION_NOTIFIED",
          targetScope: `registration:${body.requestId}`,
          actorUserId: "SYSTEM-ONBOARDING",
          payload: {
            requestId: body.requestId,
            discordMessageId: body.discordMessageId,
            discordChannelId: body.discordChannelId,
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
      const updated = await runtime.onboardingService.markNotificationDelivered({
        requestId: body.requestId,
        discordMessageId: body.discordMessageId,
        discordChannelId: body.discordChannelId,
      });
      return jsonSuccess({ request: updated });
    }

    // REVIEW_DECISION: resolve reviewer by Discord User ID and verify ONBOARDING_REVIEW / ADMIN
    await runtime.rateLimiter.assertAllowed(
      RATE_LIMIT_RULES.BOT_MUTATION,
      `discord-review:${body.reviewerDiscordUserId}`,
      runtime.nowMs(),
    );

    const reviewer = await runtime.users.findByDiscordUserId(body.reviewerDiscordUserId);
    if (!reviewer || reviewer.status !== "ACTIVE") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message: "Reviewer account is not registered or active in HIRAIYA DTR.",
        statusCode: 403,
      });
    }

    const existingReq = runtime.registrations
      ? await runtime.registrations.findById(body.requestId)
      : null;
    if (existingReq) {
      const precheck = canReviewRegistrationRequest(reviewer, existingReq.discordUserId);
      if (!precheck.allowed) {
        throw new SheetsDataError({
          code:
            precheck.code === "SELF_APPROVAL_FORBIDDEN"
              ? API_ERROR_CODES.SELF_APPROVAL_FORBIDDEN
              : API_ERROR_CODES.FORBIDDEN,
          message: precheck.reason,
          statusCode: 403,
        });
      }
    }

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey: idempotencyKey ?? `reg-review:${crypto.randomUUID()}`,
        operationType: "REVIEW_REGISTRATION_REQUEST",
        targetScope: `registration:${body.requestId}`,
        actorUserId: reviewer.internId,
        actorDiscordUserId: reviewer.discordUserId,
        payload: {
          requestId: body.requestId,
          decision: body.decision,
          reviewNotes: body.reviewNotes ?? `Reviewed via Discord by ${reviewer.internId}`,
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
      reviewerUserId: reviewer.internId,
      decision: body.decision,
      reviewNotes: body.reviewNotes ?? `Reviewed via Discord by ${reviewer.internId}`,
      idempotencyKey,
    });
    return jsonSuccess(res);
  } catch (err) {
    return jsonError(err);
  }
}
