import { afterEach, describe, expect, it } from "vitest";
import { API_ERROR_CODES } from "@hiraiya/core";
import { GET as getAuthDiscord } from "@/app/api/auth/discord/route";
import { GET as getAuthCallback } from "@/app/api/auth/discord/callback/route";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { buildDiscordLoginUrl } from "@/components/auth/discord-sign-in-button";
import {
  WEB_CSRF_HEADER_NAME,
  WEB_CSRF_HEADER_VALUE,
  performWebLogout,
} from "@/components/layout/portal-shell-client";
import {
  AUTH_ERROR_CODES,
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  OAUTH_STATE_COOKIE_NAME,
  getAuthErrorPresentation,
  parseAuthErrorCode,
  resolveAuthorizedRedirectPath,
  resolveOptionalSession,
  setAppRuntimeForTests,
  validateRedirectPath,
} from "@/lib/auth";
import { SheetsDataError } from "@/lib/sheets/errors";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 8A.3 — Functional Authentication, Error Allowlisting, Redirects & Logout", () => {
  it("validates redirectTo paths strictly and enforces role-authorized destinations", () => {
    expect(validateRedirectPath("https://evil.example/phish")).toBe("/");
    expect(validateRedirectPath("//evil.example/steal")).toBe("/");
    expect(validateRedirectPath("/\\evil.example")).toBe("/");
    expect(validateRedirectPath("javascript:alert(1)")).toBe("/");
    expect(validateRedirectPath("/intern-evil")).toBe("/");
    expect(validateRedirectPath("/intern\nSet-Cookie: a=b")).toBe("/");
    expect(validateRedirectPath("/intern/dtr")).toBe("/intern/dtr");
    expect(validateRedirectPath("/dtr/INT-001/print?mode=monthly")).toBe(
      "/dtr/INT-001/print?mode=monthly",
    );

    // Role-authorized redirect resolution prevents cross-role redirects
    expect(resolveAuthorizedRedirectPath("/supervisor", "INTERN")).toBe("/intern");
    expect(resolveAuthorizedRedirectPath("/admin/users", "INTERN")).toBe("/intern");
    expect(resolveAuthorizedRedirectPath("/intern/corrections", "INTERN")).toBe(
      "/intern/corrections",
    );
    expect(resolveAuthorizedRedirectPath("/supervisor/corrections", "SUPERVISOR")).toBe(
      "/supervisor/corrections",
    );
    expect(resolveAuthorizedRedirectPath("/admin/holidays", "ADMIN")).toBe("/admin/holidays");
    expect(resolveAuthorizedRedirectPath("/", "SUPERVISOR")).toBe("/supervisor");
    expect(resolveAuthorizedRedirectPath("/", "ADMIN")).toBe("/admin");
  });

  it("strictly allowlists authentication error codes and rejects arbitrary or raw strings", () => {
    for (const code of AUTH_ERROR_CODES) {
      expect(parseAuthErrorCode(code)).toBe(code);
      const ui = getAuthErrorPresentation(code);
      expect(ui).not.toBeNull();
      expect(ui!.message.length).toBeGreaterThan(10);
    }

    expect(parseAuthErrorCode("access_denied")).toBeNull();
    expect(parseAuthErrorCode("<script>alert(1)</script>")).toBeNull();
    expect(getAuthErrorPresentation("raw_discord_token_error")).toBeNull();
    expect(getAuthErrorPresentation(null)).toBeNull();
  });

  it("resolves optional sessions cleanly and distinguishes backend outages from unauthenticated state", async () => {
    const h = await setupTestHarness();

    // Missing cookie -> unauthenticated (missing)
    expect(await resolveOptionalSession({ sessionCookie: undefined })).toEqual({
      status: "unauthenticated",
      reason: "missing",
    });

    // Valid active intern -> authenticated
    const validCookieHeader = await h.mintSessionCookie("INT-001", "D-INT-1");
    const validToken = validCookieHeader.split("=")[1]!;
    const okRes = await resolveOptionalSession({ sessionCookie: validToken });
    expect(okRes.status).toBe("authenticated");
    if (okRes.status === "authenticated") {
      expect(okRes.user.internId).toBe("INT-001");
      expect(okRes.user.role).toBe("INTERN");
    }

    // Expired session -> unauthenticated (invalid_or_expired)
    const expCookieHeader = await h.mintSessionCookie(
      "INT-001",
      "D-INT-1",
      Math.floor(h.clockMs.value / 1000) - 9 * 3600,
    );
    const expRes = await resolveOptionalSession({
      sessionCookie: expCookieHeader.split("=")[1]!,
    });
    expect(expRes).toEqual({
      status: "unauthenticated",
      reason: "invalid_or_expired",
    });

    // Google Sheets outage -> service_unavailable (NEVER misclassified as unauthorized)
    const originalFind = h.runtime.users.findByInternId.bind(h.runtime.users);
    h.runtime.users.findByInternId = async () => {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Google Sheets unavailable",
        statusCode: 503,
      });
    };
    const outageRes = await resolveOptionalSession({ sessionCookie: validToken });
    expect(outageRes).toEqual({ status: "service_unavailable" });
    h.runtime.users.findByInternId = originalFind;
  });

  it("redirects browser OAuth2 callback failures to /login with allowlisted codes while preserving PKCE/state checks", async () => {
    const h = await setupTestHarness();
    const browserAccept = { accept: "text/html,application/xhtml+xml" };

    // 1. User cancelled at Discord -> /login?error=oauth_cancelled
    const cancelledRes = await getAuthCallback(
      new Request("http://localhost:3000/api/auth/discord/callback?error=access_denied", {
        headers: browserAccept,
      }),
    );
    expect(cancelledRes.status).toBe(302);
    expect(cancelledRes.headers.get("location")).toBe(
      "http://localhost:3000/login?error=oauth_cancelled",
    );

    // 2. Missing state in browser -> /login?error=oauth_expired
    const expiredRes = await getAuthCallback(
      new Request("http://localhost:3000/api/auth/discord/callback?code=abc", {
        headers: browserAccept,
      }),
    );
    expect(expiredRes.status).toBe(302);
    expect(expiredRes.headers.get("location")).toBe(
      "http://localhost:3000/login?error=oauth_expired",
    );

    // 3. Cross-role redirectTo (/admin) for INTERN falls back to /intern after valid OAuth2
    const initRes = await getAuthDiscord(
      new Request("http://localhost:3000/api/auth/discord?redirectTo=/admin"),
    );
    const state = new URL(initRes.headers.get("location")!).searchParams.get("state")!;
    const stateCookie = initRes.headers.get("set-cookie")!.split(";")[0]!;
    expect(stateCookie).toContain(`${OAUTH_STATE_COOKIE_NAME}=`);

    h.oauth.nextUser = { id: "D-INT-1", username: "intern1" };
    const cbRes = await getAuthCallback(
      new Request(`http://localhost:3000/api/auth/discord/callback?code=ok&state=${state}`, {
        headers: { ...browserAccept, cookie: stateCookie },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe("http://localhost:3000/intern");
  });

  it("builds safe Discord login URLs and sends required CSRF header on logout", async () => {
    const h = await setupTestHarness();

    expect(buildDiscordLoginUrl()).toBe("/api/auth/discord");
    expect(buildDiscordLoginUrl("/intern/dtr")).toBe(
      "/api/auth/discord?redirectTo=%2Fintern%2Fdtr",
    );
    expect(WEB_CSRF_HEADER_NAME).toBe(CSRF_HEADER_NAME);
    expect(WEB_CSRF_HEADER_VALUE).toBe(CSRF_HEADER_VALUE);

    // Verify performWebLogout sends POST + same-origin + X-Requested-With: hiraiya-web
    let capturedMethod = "";
    let capturedHeader = "";
    const fakeFetch: typeof fetch = async (input, init) => {
      capturedMethod = init?.method ?? "";
      const hdrs = new Headers(init?.headers);
      capturedHeader = hdrs.get(CSRF_HEADER_NAME) ?? "";
      return postLogout(
        new Request(`http://localhost:3000${String(input)}`, {
          method: capturedMethod,
          headers: {
            origin: "http://localhost:3000",
            [CSRF_HEADER_NAME]: capturedHeader,
          },
        }),
      );
    };

    const logoutResult = await performWebLogout(fakeFetch);
    expect(logoutResult.ok).toBe(true);
    expect(capturedMethod).toBe("POST");
    expect(capturedHeader).toBe("hiraiya-web");

    // Missing CSRF header is still rejected with 403
    const badLogout = await postLogout(
      new Request("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    );
    expect(badLogout.status).toBe(403);
    void h;
  });
});
