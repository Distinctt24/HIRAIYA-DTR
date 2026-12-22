import {
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  resolveAuthenticatedUser,
} from "@/lib/auth";

export async function GET(request: Request) {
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

    return jsonSuccess({
      internId: actor.internId,
      fullName: actor.fullName,
      team: actor.team,
      role: actor.role,
      canEditAttendance: actor.canEditAttendance,
      supervisorName: actor.supervisorName,
      status: actor.status,
    });
  } catch (err) {
    return jsonError(err);
  }
}
