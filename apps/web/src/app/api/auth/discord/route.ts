import { NextResponse } from "next/server";
import {
  OAUTH_STATE_COOKIE_NAME,
  OAUTH_STATE_MAX_AGE_SECONDS,
  RATE_LIMIT_RULES,
  buildCookieOptions,
  extractClientIp,
  generateSecureRandomToken,
  getAppRuntime,
  jsonError,
  signOAuthStateToken,
  validateRedirectPath,
} from "@/lib/auth";

export async function GET(request: Request) {
  try {
    const runtime = getAppRuntime();
    const clientIp = extractClientIp(request, runtime.authConfig.trustedProxyCount);
    await runtime.rateLimiter.assertAllowed(RATE_LIMIT_RULES.OAUTH_LOGIN, clientIp, runtime.nowMs());

    const url = new URL(request.url);
    const redirectTo = validateRedirectPath(url.searchParams.get("redirectTo"));
    const state = generateSecureRandomToken(32);
    const codeVerifier = generateSecureRandomToken(32);

    const signedState = await signOAuthStateToken(
      { state, codeVerifier, redirectTo },
      runtime.authConfig.sessionSecret,
      Math.floor(runtime.nowMs() / 1000),
    );

    const authorizeUrl = runtime.discordOAuth.buildAuthorizeUrl({ state, codeVerifier });
    const response = NextResponse.redirect(authorizeUrl, { status: 302 });
    response.headers.set("Cache-Control", "no-store, private");
    response.cookies.set(
      OAUTH_STATE_COOKIE_NAME,
      signedState,
      buildCookieOptions({
        maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
        secure: runtime.authConfig.secureCookies,
      }),
    );

    return response;
  } catch (err) {
    return jsonError(err);
  }
}
