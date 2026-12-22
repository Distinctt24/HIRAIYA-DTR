import {
  SESSION_COOKIE_NAME,
  assertValidCsrfRequest,
  buildCookieOptions,
  getAppRuntime,
  jsonError,
  jsonSuccess,
} from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const runtime = getAppRuntime();
    assertValidCsrfRequest(request, runtime.authConfig.trustedCsrfOrigins);

    const response = jsonSuccess({ loggedOut: true });
    response.cookies.set(
      SESSION_COOKIE_NAME,
      "",
      buildCookieOptions({ maxAge: 0, secure: runtime.authConfig.secureCookies }),
    );
    return response;
  } catch (err) {
    return jsonError(err);
  }
}
