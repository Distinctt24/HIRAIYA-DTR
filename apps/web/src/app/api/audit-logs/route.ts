import { API_ERROR_CODES } from "@hiraiya/core";
import {
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  assertCanViewAuditLogs,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  resolveAuthenticatedUser,
} from "@/lib/auth";
import { StrictIdSchema } from "@/lib/auth/api-schemas";
import { SheetsDataError } from "@/lib/sheets/errors";

export async function GET(request: Request) {
  try {
    const runtime = getAppRuntime();
    const actor = await resolveAuthenticatedUser({
      sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate: new Date(runtime.nowMs()),
    });
    await runtime.rateLimiter.assertAllowed(RATE_LIMIT_RULES.WEB_READ, actor.internId, runtime.nowMs());

    const url = new URL(request.url);
    const internIdParam = url.searchParams.get("internId")?.trim() || null;
    if (internIdParam && !StrictIdSchema.safeParse(internIdParam).success) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid internId parameter.",
        statusCode: 400,
      });
    }

    const scope = await assertCanViewAuditLogs(actor, internIdParam, runtime.users);

    let logs;
    if (scope === "ALL") {
      const allUsers = await runtime.users.listAll();
      logs = await runtime.auditLogs.listByInternIds(allUsers.map((u) => u.internId));
    } else {
      logs = await runtime.auditLogs.listByInternIds(scope);
    }

    return jsonSuccess({ logs });
  } catch (err) {
    return jsonError(err);
  }
}
