import { API_ERROR_CODES } from "@hiraiya/core";
import {
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  resolveAuthenticatedUser,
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
      actorUserId: actor.internId,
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
