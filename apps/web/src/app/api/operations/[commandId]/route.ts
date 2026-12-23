import { API_ERROR_CODES, BOT_AUTH_HEADERS } from "@hiraiya/core";
import {
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  resolveAuthenticatedUser,
  verifyBotHmacRequest,
} from "@/lib/auth";
import { SheetsDataError, parseGoogleSheetsConfig } from "@/lib/sheets";
import { FetchUpstashCommandClient } from "@/lib/state/upstash-rest";
import { UpstashWriteCommandQueue } from "@/lib/writer/upstash-command-queue";
import { lookupOwnedOperationStatus } from "@/lib/writer/mutation-dispatcher";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ commandId: string }> },
) {
  try {
    const runtime = getAppRuntime();
    let actorUserId: string;

    const hasBotSignature = Boolean(request.headers.get(BOT_AUTH_HEADERS.SIGNATURE));
    if (hasBotSignature) {
      await verifyBotHmacRequest({
        request,
        rawBody: "",
        secret: runtime.authConfig.botApiSharedSecret,
        nonceCache: runtime.nonceCache,
        nowMs: runtime.nowMs(),
      });

      const url = new URL(request.url);
      const discordUserId = url.searchParams.get("discordUserId")?.trim();
      if (!discordUserId || discordUserId.length > 64) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Valid discordUserId query parameter is required.",
          statusCode: 400,
        });
      }

      await runtime.rateLimiter.assertAllowed(
        RATE_LIMIT_RULES.WEB_READ,
        `discord:${discordUserId}`,
        runtime.nowMs(),
      );

      const intern = await runtime.users.findByDiscordUserId(discordUserId);
      if (!intern || intern.status !== "ACTIVE" || intern.role !== "INTERN") {
        throw new SheetsDataError({
          code: API_ERROR_CODES.UNREGISTERED_DISCORD_USER,
          message: "Your Discord account is not registered as an active HIRAIYA intern.",
          statusCode: 403,
        });
      }
      actorUserId = intern.internId;
    } else {
      const actor = await resolveAuthenticatedUser({
        sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
        sessionSecret: runtime.authConfig.sessionSecret,
        users: runtime.users,
        nowDate: new Date(runtime.nowMs()),
      });

      await runtime.rateLimiter.assertAllowed(
        RATE_LIMIT_RULES.WEB_READ,
        actor.internId,
        runtime.nowMs(),
      );
      actorUserId = actor.internId;
    }

    const { commandId } = await context.params;
    const config = parseGoogleSheetsConfig(process.env);

    if (
      config.coordinationMode !== "upstash_pc_writer" ||
      !config.upstashRedis ||
      !config.writeCommandSigningSecret
    ) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: "Operation not found.",
        statusCode: 404,
      });
    }

    const queue = new UpstashWriteCommandQueue({
      client: new FetchUpstashCommandClient({
        restUrl: config.upstashRedis.restUrl,
        restToken: config.upstashRedis.restToken,
      }),
      namespace: config.upstashRedis.namespace,
      signingSecret: config.writeCommandSigningSecret,
    });

    const status = await lookupOwnedOperationStatus({
      queue,
      commandId,
      actorUserId,
    });

    if (!status) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: "Operation not found.",
        statusCode: 404,
      });
    }

    return jsonSuccess(status, 200);
  } catch (err) {
    return jsonError(err);
  }
}
