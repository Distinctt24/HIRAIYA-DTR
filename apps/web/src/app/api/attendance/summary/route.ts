import { API_ERROR_CODES, computeMonthlySummary } from "@hiraiya/core";
import {
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  assertCanReadIntern,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  resolveAuthenticatedUser,
} from "@/lib/auth";
import { StrictIdSchema, StrictMonthSchema } from "@/lib/auth/api-schemas";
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
    const targetInternId = url.searchParams.get("internId")?.trim() || actor.internId;
    const monthParam = url.searchParams.get("month")?.trim() || undefined;

    if (!StrictIdSchema.safeParse(targetInternId).success) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid internId parameter.",
        statusCode: 400,
      });
    }
    if (monthParam && !StrictMonthSchema.safeParse(monthParam).success) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid month parameter. Expected YYYY-MM.",
        statusCode: 400,
      });
    }

    const target = await assertCanReadIntern(actor, targetInternId, runtime.users);

    const [sessions, dailySummaries, progress] = await Promise.all([
      runtime.attendance.listSessionsByIntern(target.internId, monthParam),
      runtime.attendance.listDailySummaries(target.internId, monthParam),
      runtime.attendance.getProgress(target.internId),
    ]);

    const monthlySummary = monthParam
      ? computeMonthlySummary({
          internId: target.internId,
          monthKey: monthParam,
          dailySummaries,
        })
      : null;

    return jsonSuccess({
      intern: {
        internId: target.internId,
        fullName: target.fullName,
        school: target.school,
        course: target.course,
        team: target.team,
        supervisorName: target.supervisorName,
        startDate: target.startDate,
        requiredMinutes: target.requiredMinutes,
      },
      sessions,
      dailySummaries,
      monthlySummary,
      progress,
    });
  } catch (err) {
    return jsonError(err);
  }
}
