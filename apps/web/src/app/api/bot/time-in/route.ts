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
import { BotTimeMutationSchema } from "@/lib/auth/api-schemas";
import { SheetsDataError } from "@/lib/sheets/errors";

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
        message: "X-Idempotency-Key header is required for attendance mutations.",
        statusCode: 400,
      });
    }

    const body = parseBoundedJson(rawBody, BotTimeMutationSchema);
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
        operationType: "TIME_IN",
        targetScope: `intern:${intern.internId}`,
        actorUserId: intern.internId,
        actorDiscordUserId: intern.discordUserId,
        payload: {
          discordUserId: body.discordUserId,
          source: "DISCORD",
          requestedAt: runtime.nowIso(),
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    const result = await runtime.dataService.recordTimeIn({
      internId: intern.internId,
      nowTimestamp: runtime.nowIso(),
      idempotencyKey,
      source: "DISCORD",
    });

    return jsonSuccess(result, result.idempotentReplay ? 200 : 201);
  } catch (err) {
    return jsonError(err);
  }
}
