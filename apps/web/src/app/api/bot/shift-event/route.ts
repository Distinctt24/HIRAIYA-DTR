import { API_ERROR_CODES } from "@hiraiya/core";
import {
  RATE_LIMIT_RULES,
  getAppRuntime,
  jsonError,
  jsonSuccess,
  parseBoundedJson,
  readBoundedRawBody,
  verifyBotHmacRequest,
} from "@/lib/auth";
import { BotShiftEventSchema } from "@/lib/auth/api-schemas";
import { SheetsDataError } from "@/lib/sheets/errors";

const OP_BY_EVENT = {
  BREAK_OUT: "SHIFT_BREAK_OUT",
  LUNCH_BREAK_OUT: "SHIFT_LUNCH_BREAK_OUT",
  BREAK_1_OUT: "SHIFT_BREAK_1_OUT",
  BREAK_2_OUT: "SHIFT_BREAK_2_OUT",
  BREAK_IN: "SHIFT_BREAK_IN",
  SESSION_PAUSE: "SHIFT_PAUSE",
  SESSION_RESUME: "SHIFT_RESUME",
} as const;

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

    if (!idempotencyKey || idempotencyKey.length < 4 || idempotencyKey.length > 128) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "X-Idempotency-Key header is required for shift attendance transitions.",
        statusCode: 400,
      });
    }

    const body = parseBoundedJson(rawBody, BotShiftEventSchema);
    await runtime.rateLimiter.assertAllowed(
      RATE_LIMIT_RULES.BOT_MUTATION,
      `discord:${body.discordUserId}`,
      runtime.nowMs(),
    );

    const intern = await runtime.users.findByDiscordUserId(body.discordUserId);
    if (!intern || intern.status !== "ACTIVE" || intern.role !== "INTERN") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNREGISTERED_DISCORD_USER,
        message: "Your Discord account is not registered as an active HIRAIYA intern.",
        statusCode: 403,
      });
    }

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey,
        operationType: OP_BY_EVENT[body.eventType],
        targetScope: `intern:${intern.internId}`,
        actorUserId: intern.internId,
        actorDiscordUserId: intern.discordUserId,
        payload: {
          discordUserId: body.discordUserId,
          eventType: body.eventType,
          ...(body.notes ? { notes: body.notes } : {}),
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    if (!runtime.shiftService) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Shift attendance service is not configured in this environment.",
        statusCode: 503,
      });
    }

    const result = await runtime.shiftService.recordShiftEvent({
      internId: intern.internId,
      eventType: body.eventType,
      nowTimestamp: runtime.nowIso(),
      idempotencyKey,
      source: "DISCORD",
      notes: body.notes,
    });

    return jsonSuccess(result, result.idempotentReplay ? 200 : 201);
  } catch (err) {
    return jsonError(err);
  }
}
