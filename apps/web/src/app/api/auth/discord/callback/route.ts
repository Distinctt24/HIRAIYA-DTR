import { NextResponse } from "next/server";
import { API_ERROR_CODES } from "@hiraiya/core";
import {
  OAUTH_STATE_COOKIE_NAME,
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  buildCookieOptions,
  constantTimeEqual,
  evaluateInternOnboardingEligibility,
  extractClientIp,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  resolveAuthorizedRedirectPath,
  resolveDiscordDisplayName,
  signSessionToken,
  verifyOAuthStateToken,
} from "@/lib/auth";
import type { AuthErrorCode } from "@/lib/auth/auth-errors";
import { SheetsDataError } from "@/lib/sheets/errors";

function isBrowserNavigation(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/html");
}

function redirectLoginWithError(
  appBaseUrl: string,
  errorCode: AuthErrorCode,
  secureCookies: boolean,
): NextResponse {
  const res = NextResponse.redirect(`${appBaseUrl}/login?error=${errorCode}`, { status: 302 });
  res.headers.set("Cache-Control", "no-store, private");
  res.cookies.set(
    OAUTH_STATE_COOKIE_NAME,
    "",
    buildCookieOptions({ maxAge: 0, secure: secureCookies }),
  );
  return res;
}

export async function GET(request: Request) {
  const browserRequest = isBrowserNavigation(request);

  try {
    const runtime = getAppRuntime();
    const clientIp = extractClientIp(request, runtime.authConfig.trustedProxyCount);
    await runtime.rateLimiter.assertAllowed(
      RATE_LIMIT_RULES.OAUTH_CALLBACK,
      clientIp,
      runtime.nowMs(),
    );

    const url = new URL(request.url);
    const providerError = url.searchParams.get("error")?.trim();
    if (providerError) {
      if (browserRequest) {
        const mapped: AuthErrorCode =
          providerError === "access_denied" ? "oauth_cancelled" : "oauth_failed";
        return redirectLoginWithError(
          runtime.authConfig.appBaseUrl,
          mapped,
          runtime.authConfig.secureCookies,
        );
      }
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Discord OAuth2 authorization was denied or failed.",
        statusCode: 400,
      });
    }

    const code = url.searchParams.get("code")?.trim();
    const stateParam = url.searchParams.get("state")?.trim();
    const stateCookie = getCookieFromRequest(request, OAUTH_STATE_COOKIE_NAME);

    if (!code || !stateParam || !stateCookie) {
      if (browserRequest) {
        return redirectLoginWithError(
          runtime.authConfig.appBaseUrl,
          "oauth_expired",
          runtime.authConfig.secureCookies,
        );
      }
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Missing OAuth2 authorization code or state.",
        statusCode: 400,
      });
    }

    const verifiedState = await verifyOAuthStateToken(
      stateCookie,
      runtime.authConfig.sessionSecret,
      new Date(runtime.nowMs()),
    );
    if (!verifiedState || !constantTimeEqual(verifiedState.state, stateParam)) {
      if (browserRequest) {
        return redirectLoginWithError(
          runtime.authConfig.appBaseUrl,
          "oauth_expired",
          runtime.authConfig.secureCookies,
        );
      }
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Invalid or expired OAuth2 state.",
        statusCode: 400,
      });
    }

    if (!(await runtime.oauthStateStore.consumeOnce(verifiedState.state, runtime.nowMs()))) {
      if (browserRequest) {
        return redirectLoginWithError(
          runtime.authConfig.appBaseUrl,
          "oauth_expired",
          runtime.authConfig.secureCookies,
        );
      }
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "OAuth2 state has already been used.",
        statusCode: 400,
      });
    }

    let discordUser;
    try {
      discordUser = await runtime.discordOAuth.exchangeCodeForUser({
        code,
        codeVerifier: verifiedState.codeVerifier,
      });
    } catch (exchangeErr) {
      if (browserRequest) {
        return redirectLoginWithError(
          runtime.authConfig.appBaseUrl,
          "oauth_failed",
          runtime.authConfig.secureCookies,
        );
      }
      throw exchangeErr;
    }

    const profile = await runtime.users.findByDiscordUserId(discordUser.id);
    const eligibility = evaluateInternOnboardingEligibility({
      identity: discordUser,
      existingProfile: profile,
      approvedGuildId: runtime.authConfig.discordGuildId,
      approvedInternRoleIds: runtime.authConfig.discordInternRoleIds,
    });

    if (eligibility.status === "ELIGIBLE_PENDING_REGISTRATION") {
      // Eligible unregistered intern: create/retrieve deduplicated PENDING registration
      // request through the authoritative writer (never auto-activating an incomplete profile
      // and never issuing a privileged session).
      const matchedRoleIds = (discordUser.guildRoleIds ?? []).filter((r: string) =>
        runtime.authConfig.discordInternRoleIds.includes(r),
      );
      try {
        if (runtime.mutationDispatcher) {
          await runtime.mutationDispatcher.dispatchAndAwait({
            idempotencyKey: `reg-pending:${discordUser.id}`,
            operationType: "CREATE_REGISTRATION_REQUEST",
            targetScope: `registration:discord:${discordUser.id}`,
            actorUserId: "SYSTEM-ONBOARDING",
            actorDiscordUserId: discordUser.id,
            payload: {
              discordUserId: discordUser.id,
              discordUsername: discordUser.username,
              guildNickname: discordUser.guildNickname ?? discordUser.globalName ?? discordUser.username,
              guildId: runtime.authConfig.discordGuildId ?? "",
              matchedRoleIds,
            },
          });
        } else if (runtime.onboardingService) {
          await runtime.onboardingService.createOrRetrievePendingRequest({
            discordUserId: discordUser.id,
            discordUsername: discordUser.username,
            guildNickname: discordUser.guildNickname ?? discordUser.globalName ?? discordUser.username,
            guildId: runtime.authConfig.discordGuildId ?? "",
            matchedRoleIds,
          });
        }
      } catch {
        // Non-fatal: still display the branded Pending Registration page if writer is offline
        // or the target spreadsheet is still on legacy 8-tab schema.
      }

      const pending = NextResponse.redirect(
        `${runtime.authConfig.appBaseUrl}/pending-registration`,
        { status: 302 },
      );
      pending.cookies.set(
        OAUTH_STATE_COOKIE_NAME,
        "",
        buildCookieOptions({ maxAge: 0, secure: runtime.authConfig.secureCookies }),
      );
      pending.headers.set("Cache-Control", "no-store, private");
      return pending;
    }

    if (eligibility.status !== "AUTHORIZED_EXISTING" || !profile) {
      const denied = NextResponse.redirect(`${runtime.authConfig.appBaseUrl}/unauthorized`, {
        status: 302,
      });
      denied.cookies.set(
        OAUTH_STATE_COOKIE_NAME,
        "",
        buildCookieOptions({ maxAge: 0, secure: runtime.authConfig.secureCookies }),
      );
      denied.headers.set("Cache-Control", "no-store, private");
      return denied;
    }

    const sessionToken = await signSessionToken(
      {
        sub: profile.internId,
        discordUserId: profile.discordUserId,
        displayName: resolveDiscordDisplayName(discordUser, profile.fullName),
      },
      runtime.authConfig.sessionSecret,
      Math.floor(runtime.nowMs() / 1000),
    );

    const targetPath = resolveAuthorizedRedirectPath(verifiedState.redirectTo, profile.role);
    const response = NextResponse.redirect(`${runtime.authConfig.appBaseUrl}${targetPath}`, {
      status: 302,
    });
    response.headers.set("Cache-Control", "no-store, private");
    response.cookies.set(
      OAUTH_STATE_COOKIE_NAME,
      "",
      buildCookieOptions({ maxAge: 0, secure: runtime.authConfig.secureCookies }),
    );
    response.cookies.set(
      SESSION_COOKIE_NAME,
      sessionToken,
      buildCookieOptions({
        maxAge: SESSION_MAX_AGE_SECONDS,
        secure: runtime.authConfig.secureCookies,
      }),
    );

    return response;
  } catch (err) {
    if (browserRequest) {
      try {
        const runtime = getAppRuntime();
        const code: AuthErrorCode =
          err instanceof SheetsDataError && err.code === API_ERROR_CODES.STORAGE_UNAVAILABLE
            ? "service_unavailable"
            : "oauth_failed";
        return redirectLoginWithError(
          runtime.authConfig.appBaseUrl,
          code,
          runtime.authConfig.secureCookies,
        );
      } catch {
        return jsonError(err);
      }
    }
    return jsonError(err);
  }
}
