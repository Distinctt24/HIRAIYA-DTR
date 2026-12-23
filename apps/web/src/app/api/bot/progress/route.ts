import { API_ERROR_CODES } from "@hiraiya/core";
import {
  RATE_LIMIT_RULES,
  getAppRuntime,
  jsonError,
  jsonSuccess,
  verifyBotHmacRequest,
} from "@/lib/auth";
import { SheetsDataError } from "@/lib/sheets/errors";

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
      RATE_LIMIT_RULES.BOT_MUTATION,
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

    const [activeSession, progress] = await Promise.all([
      runtime.attendance.findActiveSession(intern.internId),
      runtime.attendance.getProgress(intern.internId),
    ]);

    let openShift = null;
    if (runtime.shiftService) {
      try {
        openShift = await runtime.shiftService.getOpenShiftSnapshot(
          intern.internId,
          runtime.nowIso(),
        );
      } catch {
        // Legacy 8-tab sheets without Shift Events tab remain unaffected
      }
    }

    return jsonSuccess({
      internId: intern.internId,
      fullName: intern.fullName,
      activeSession,
      progress,
      ...(openShift ? { openShift } : {}),
    });
  } catch (err) {
    return jsonError(err);
  }
}
