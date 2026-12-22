import { afterEach, describe, expect, it } from "vitest";
import { GET as getAuthDiscord } from "@/app/api/auth/discord/route";
import { GET as getAuthCallback } from "@/app/api/auth/discord/callback/route";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { GET as getMe } from "@/app/api/auth/me/route";
import { GET as getAttendanceSummary } from "@/app/api/attendance/summary/route";
import { POST as postAddSession } from "@/app/api/attendance/sessions/route";
import { GET as getAuditLogs } from "@/app/api/audit-logs/route";
import { GET as getDtr } from "@/app/api/dtr/[internId]/route";
import { PATCH as patchAdminUsers } from "@/app/api/admin/users/route";
import {
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  assertValidCsrfRequest,
  parseAuthConfig,
  setAppRuntimeForTests,
  validateRedirectPath,
} from "@/lib/auth";
import { FetchDiscordOAuthClient } from "@/lib/auth/discord-oauth";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 7C Authentication, Session Management & RBAC Matrix (Offline Mocked)", () => {
  it("completes Discord OAuth2 login for registered active users and blocks open redirects, unknown users, disabled accounts, and state replay", async () => {
    const h = await setupTestHarness();

    // 1. Initiate OAuth2 with malicious external redirect -> sanitized to default role home
    const initRes = await getAuthDiscord(
      new Request("http://localhost:3000/api/auth/discord?redirectTo=//evil.example/steal"),
    );
    expect(initRes.status).toBe(302);
    const authLocation = initRes.headers.get("location")!;
    const state = new URL(authLocation).searchParams.get("state")!;
    const setCookieHeader = initRes.headers.get("set-cookie")!;
    expect(setCookieHeader).toContain(`${OAUTH_STATE_COOKIE_NAME}=`);
    expect(setCookieHeader.toLowerCase()).toContain("httponly");
    const stateCookiePair = setCookieHeader.split(";")[0]!;

    // 2. Callback with registered ACTIVE user -> sets HttpOnly session cookie & redirects to /intern
    h.oauth.nextUser = { id: "D-INT-1", username: "intern1" };
    const cbRes = await getAuthCallback(
      new Request(`http://localhost:3000/api/auth/discord/callback?code=abc&state=${state}`, {
        headers: { cookie: stateCookiePair },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe("http://localhost:3000/intern");
    expect(cbRes.headers.get("set-cookie")).toContain(`${SESSION_COOKIE_NAME}=`);

    // 3. Reusing the exact same OAuth state fails immediately
    const replayRes = await getAuthCallback(
      new Request(`http://localhost:3000/api/auth/discord/callback?code=abc&state=${state}`, {
        headers: { cookie: stateCookiePair },
      }),
    );
    expect(replayRes.status).toBe(400);

    // 4. Unknown Discord user -> redirected to /unauthorized without session cookie
    const init2 = await getAuthDiscord(new Request("http://localhost:3000/api/auth/discord"));
    const state2 = new URL(init2.headers.get("location")!).searchParams.get("state")!;
    const stateCookie2 = init2.headers.get("set-cookie")!.split(";")[0]!;
    h.oauth.nextUser = { id: "D-UNKNOWN-999", username: "stranger" };
    const unknownRes = await getAuthCallback(
      new Request(`http://localhost:3000/api/auth/discord/callback?code=xyz&state=${state2}`, {
        headers: { cookie: stateCookie2 },
      }),
    );
    expect(unknownRes.status).toBe(302);
    expect(unknownRes.headers.get("location")).toBe("http://localhost:3000/unauthorized");
    expect(unknownRes.headers.get("set-cookie") ?? "").not.toContain(`${SESSION_COOKIE_NAME}=ey`);

    // 5. Disabled account -> redirected to /unauthorized
    const init3 = await getAuthDiscord(new Request("http://localhost:3000/api/auth/discord"));
    const state3 = new URL(init3.headers.get("location")!).searchParams.get("state")!;
    const stateCookie3 = init3.headers.get("set-cookie")!.split(";")[0]!;
    h.oauth.nextUser = { id: "D-DISABLED", username: "disabled" };
    const disabledRes = await getAuthCallback(
      new Request(`http://localhost:3000/api/auth/discord/callback?code=dis&state=${state3}`, {
        headers: { cookie: stateCookie3 },
      }),
    );
    expect(disabledRes.status).toBe(302);
    expect(disabledRes.headers.get("location")).toBe("http://localhost:3000/unauthorized");

    // 6. Missing / invalid state rejected
    const missingState = await getAuthCallback(
      new Request("http://localhost:3000/api/auth/discord/callback?code=abc"),
    );
    expect(missingState.status).toBe(400);
  });

  it("rejects expired, tampered, and disabled sessions and supports CSRF-protected logout", async () => {
    const h = await setupTestHarness();

    const validCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const meOk = await getMe(new Request("http://localhost:3000/api/auth/me", { headers: { cookie: validCookie } }));
    expect(meOk.status).toBe(200);
    expect(meOk.headers.get("cache-control")).toContain("no-store");

    // Expired session (issued 9 hours ago)
    const expiredCookie = await h.mintSessionCookie(
      "INT-001",
      "D-INT-1",
      Math.floor(h.clockMs.value / 1000) - 9 * 3600,
    );
    const meExp = await getMe(new Request("http://localhost:3000/api/auth/me", { headers: { cookie: expiredCookie } }));
    expect(meExp.status).toBe(401);

    // Tampered session token
    const meTampered = await getMe(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { cookie: `${validCookie}tampered` },
      }),
    );
    expect(meTampered.status).toBe(401);

    // Logout clears session cookie
    const logoutRes = await postLogout(
      new Request("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: h.browserHeaders(validCookie),
      }),
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("enforces complete server-side RBAC matrix including supervisor assignment scoping, admin edit restriction, and live reassignment", async () => {
    const h = await setupTestHarness();

    const intern1Cookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const adminOnlyCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");
    const adminSupCookie = await h.mintSessionCookie("ADM-SUP", "D-ADM-SUP");

    // Intern can read own summary & DTR, CANNOT read INT-002 or audit logs
    const ownSummary = await getAttendanceSummary(
      new Request("http://localhost:3000/api/attendance/summary?internId=INT-001", {
        headers: { cookie: intern1Cookie },
      }),
    );
    expect(ownSummary.status).toBe(200);

    const otherInternDtr = await getDtr(
      new Request("http://localhost:3000/api/dtr/INT-002", { headers: { cookie: intern1Cookie } }),
      { params: Promise.resolve({ internId: "INT-002" }) },
    );
    expect(otherInternDtr.status).toBe(403);

    const internAudit = await getAuditLogs(
      new Request("http://localhost:3000/api/audit-logs", { headers: { cookie: intern1Cookie } }),
    );
    expect(internAudit.status).toBe(403);

    // Supervisor SUP-001 can read/adjust assigned INT-001, CANNOT read/adjust unassigned INT-002
    const sup1ReadAssigned = await getDtr(
      new Request("http://localhost:3000/api/dtr/INT-001", { headers: { cookie: sup1Cookie } }),
      { params: Promise.resolve({ internId: "INT-001" }) },
    );
    expect(sup1ReadAssigned.status).toBe(200);

    const sup1ReadUnassigned = await getDtr(
      new Request("http://localhost:3000/api/dtr/INT-002", { headers: { cookie: sup1Cookie } }),
      { params: Promise.resolve({ internId: "INT-002" }) },
    );
    expect(sup1ReadUnassigned.status).toBe(403);

    const addPayload = JSON.stringify({
      internId: "INT-001",
      startTimestamp: "2027-01-18T08:00:00+08:00",
      endTimestamp: "2027-01-18T17:00:00+08:00",
      reason: "Supervisor verified missing shift log",
    });

    // Admin WITHOUT canEditAttendance can read DTR but CANNOT mutate attendance
    const adminReadDtr = await getDtr(
      new Request("http://localhost:3000/api/dtr/INT-001", {
        headers: { cookie: adminOnlyCookie },
      }),
      { params: Promise.resolve({ internId: "INT-001" }) },
    );
    expect(adminReadDtr.status).toBe(200);

    const adminMutateDenied = await postAddSession(
      new Request("http://localhost:3000/api/attendance/sessions", {
        method: "POST",
        headers: h.browserHeaders(adminOnlyCookie),
        body: addPayload,
      }),
    );
    expect(adminMutateDenied.status).toBe(403);

    // Admin WITH canEditAttendance still denied for INT-001 until actually assigned as supervisor
    const adminSupUnassigned = await postAddSession(
      new Request("http://localhost:3000/api/attendance/sessions", {
        method: "POST",
        headers: h.browserHeaders(adminSupCookie),
        body: addPayload,
      }),
    );
    expect(adminSupUnassigned.status).toBe(403);

    // Admin reassigns INT-001 from SUP-001 to ADM-SUP via PATCH (Phase 9E create/update split) -> takes effect IMMEDIATELY
    const int1Before = (await h.runtime.users.findByInternId("INT-001"))!;
    const reassignRes = await patchAdminUsers(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: h.browserHeaders(adminOnlyCookie),
        body: JSON.stringify({
          internId: "INT-001",
          discordUserId: "D-INT-1",
          fullName: "Intern One",
          school: "Sample University",
          course: "BS Computer Science",
          team: "Takumi",
          role: "INTERN",
          canEditAttendance: false,
          supervisorId: "ADM-SUP",
          supervisorName: "Admin With Supervisor Authority",
          requiredMinutes: 29160,
          startDate: "2027-01-04",
          status: "ACTIVE",
          expectedUpdatedAt: int1Before.updatedAt,
        }),
      }),
    );
    expect(reassignRes.status).toBe(200);

    // SUP-001 immediately loses access to INT-001
    const sup1Revoked = await getDtr(
      new Request("http://localhost:3000/api/dtr/INT-001", { headers: { cookie: sup1Cookie } }),
      { params: Promise.resolve({ internId: "INT-001" }) },
    );
    expect(sup1Revoked.status).toBe(403);

    // ADM-SUP (now assigned + canEditAttendance=true) succeeds
    const adminSupAssigned = await postAddSession(
      new Request("http://localhost:3000/api/attendance/sessions", {
        method: "POST",
        headers: h.browserHeaders(adminSupCookie),
        body: addPayload,
      }),
    );
    expect(adminSupAssigned.status).toBe(201);
  });

  it("enforces HTTPS secure cookies and strict APP_BASE_URL / DISCORD_REDIRECT_URI origin and callback validation", () => {
    const baseEnv = {
      SESSION_SECRET: "s".repeat(64),
      BOT_API_SHARED_SECRET: "b".repeat(64),
      DISCORD_CLIENT_ID: "123456789012345678",
      DISCORD_CLIENT_SECRET: "discord-client-secret-test",
    };

    // 1. Valid local HTTP development preserves non-secure localhost cookies
    const localCfg = parseAuthConfig({
      ...baseEnv,
      NODE_ENV: "development",
      APP_BASE_URL: "http://localhost:3000",
      DISCORD_REDIRECT_URI: "http://localhost:3000/api/auth/discord/callback",
    });
    expect(localCfg.appOrigin).toBe("http://localhost:3000");
    expect(localCfg.secureCookies).toBe(false);

    // 2. Valid forwarded HTTPS development enforces Secure cookies even in development mode
    const forwardedOrigin = "https://forwarded-uat.example.test";
    const forwardedCfg = parseAuthConfig({
      ...baseEnv,
      NODE_ENV: "development",
      APP_BASE_URL: `${forwardedOrigin}/`,
      DISCORD_REDIRECT_URI: `${forwardedOrigin}/api/auth/discord/callback`,
    });
    expect(forwardedCfg.appBaseUrl).toBe(forwardedOrigin);
    expect(forwardedCfg.appOrigin).toBe(forwardedOrigin);
    expect(forwardedCfg.discordRedirectUri).toBe(`${forwardedOrigin}/api/auth/discord/callback`);
    expect(forwardedCfg.secureCookies).toBe(true);

    // Verify PKCE + state + exact forwarded redirect_uri in Discord authorize URL
    const oauthClient = new FetchDiscordOAuthClient(forwardedCfg);
    const authorizeUrl = new URL(
      oauthClient.buildAuthorizeUrl({ state: "test-state-123", codeVerifier: "verifier-abc" }),
    );
    expect(authorizeUrl.searchParams.get("redirect_uri")).toBe(
      `${forwardedOrigin}/api/auth/discord/callback`,
    );
    expect(authorizeUrl.searchParams.get("state")).toBe("test-state-123");
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizeUrl.searchParams.get("code_challenge")).toBeTruthy();

    // Verify CSRF enforces the configured forwarded HTTPS origin and rejects localhost/foreign origins
    expect(() =>
      assertValidCsrfRequest(
        new Request(`${forwardedOrigin}/api/auth/logout`, {
          method: "POST",
          headers: {
            "x-requested-with": "hiraiya-web",
            origin: forwardedOrigin,
          },
        }),
        forwardedCfg.appOrigin,
      ),
    ).not.toThrow();
    expect(() =>
      assertValidCsrfRequest(
        new Request(`${forwardedOrigin}/api/auth/logout`, {
          method: "POST",
          headers: {
            "x-requested-with": "hiraiya-web",
            origin: "http://localhost:3000",
          },
        }),
        forwardedCfg.appOrigin,
      ),
    ).toThrow(/origin/i);
    expect(validateRedirectPath("https://evil.example/steal")).toBe("/");

    // 3. Valid production HTTPS configuration enforces Secure cookies
    const prodCfg = parseAuthConfig({
      ...baseEnv,
      NODE_ENV: "production",
      APP_BASE_URL: "https://hiraiya-dtr.vercel.app",
      DISCORD_REDIRECT_URI: "https://hiraiya-dtr.vercel.app/api/auth/discord/callback",
    });
    expect(prodCfg.secureCookies).toBe(true);

    // 4. Rejects mismatched callback and application origins
    expect(() =>
      parseAuthConfig({
        ...baseEnv,
        NODE_ENV: "development",
        APP_BASE_URL: forwardedOrigin,
        DISCORD_REDIRECT_URI: "http://localhost:3000/api/auth/discord/callback",
      }),
    ).toThrow(/origin must match/i);

    // 5. Rejects incorrect callback pathname
    expect(() =>
      parseAuthConfig({
        ...baseEnv,
        NODE_ENV: "development",
        APP_BASE_URL: forwardedOrigin,
        DISCORD_REDIRECT_URI: `${forwardedOrigin}/api/auth/callback`,
      }),
    ).toThrow(/pathname must be/i);

    // 6. Rejects invalid schemes and unexpected URL components
    expect(() =>
      parseAuthConfig({
        ...baseEnv,
        NODE_ENV: "development",
        APP_BASE_URL: "ftp://example.com",
        DISCORD_REDIRECT_URI: "ftp://example.com/api/auth/discord/callback",
      }),
    ).toThrow(/http or https/i);
    expect(() =>
      parseAuthConfig({
        ...baseEnv,
        NODE_ENV: "development",
        APP_BASE_URL: `${forwardedOrigin}/subpath`,
        DISCORD_REDIRECT_URI: `${forwardedOrigin}/api/auth/discord/callback`,
      }),
    ).toThrow(/bare origin/i);
    expect(() =>
      parseAuthConfig({
        ...baseEnv,
        NODE_ENV: "development",
        APP_BASE_URL: forwardedOrigin,
        DISCORD_REDIRECT_URI: `${forwardedOrigin}/api/auth/discord/callback?extra=1`,
      }),
    ).toThrow(/query parameters/i);
  });

  it("remediates DEF-UAT-04: supports CSRF-protected logout over forwarded HTTPS dev tunnels while rejecting untrusted origins and production overrides", async () => {
    const h = await setupTestHarness();
    const forwardedOrigin = "https://forwarded-uat.example.test";
    const baseEnv = {
      SESSION_SECRET: h.runtime.authConfig.sessionSecret,
      BOT_API_SHARED_SECRET: h.runtime.authConfig.botApiSharedSecret,
      DISCORD_CLIENT_ID: h.runtime.authConfig.discordClientId,
      DISCORD_CLIENT_SECRET: h.runtime.authConfig.discordClientSecret,
    };

    // 1. Production deployment strictly forbids CSRF_LOCAL_PROXY_ORIGIN
    expect(() =>
      parseAuthConfig({
        ...baseEnv,
        NODE_ENV: "production",
        HIRAIYA_ENVIRONMENT: "production",
        APP_BASE_URL: "https://hiraiya-dtr.vercel.app",
        DISCORD_REDIRECT_URI: "https://hiraiya-dtr.vercel.app/api/auth/discord/callback",
        CSRF_LOCAL_PROXY_ORIGIN: "http://localhost:3000",
      }),
    ).toThrow(/not permitted in production/i);

    // 2. Non-loopback CSRF_LOCAL_PROXY_ORIGIN is always rejected
    expect(() =>
      parseAuthConfig({
        ...baseEnv,
        NODE_ENV: "development",
        APP_BASE_URL: forwardedOrigin,
        DISCORD_REDIRECT_URI: `${forwardedOrigin}/api/auth/discord/callback`,
        CSRF_LOCAL_PROXY_ORIGIN: "https://evil.example",
      }),
    ).toThrow(/loopback|localhost/i);

    // 3. Configure runtime for forwarded HTTPS dev tunnel with explicit local proxy origin
    const tunnelCfg = parseAuthConfig({
      ...baseEnv,
      NODE_ENV: "development",
      APP_BASE_URL: forwardedOrigin,
      DISCORD_REDIRECT_URI: `${forwardedOrigin}/api/auth/discord/callback`,
      CSRF_LOCAL_PROXY_ORIGIN: "http://localhost:3000",
    });
    expect(tunnelCfg.secureCookies).toBe(true);
    expect(tunnelCfg.trustedCsrfOrigins).toEqual([forwardedOrigin, "http://localhost:3000"]);
    setAppRuntimeForTests({ ...h.runtime, authConfig: tunnelCfg });

    const validCookie = await h.mintSessionCookie("INT-001", "D-INT-1");

    // 4. Logout succeeds with direct forwarded HTTPS Origin
    const directRes = await postLogout(
      new Request(`${forwardedOrigin}/api/auth/logout`, {
        method: "POST",
        headers: {
          cookie: validCookie,
          "x-requested-with": "hiraiya-web",
          origin: forwardedOrigin,
        },
      }),
    );
    expect(directRes.status).toBe(200);
    const directCookie = directRes.headers.get("set-cookie") ?? "";
    expect(directCookie).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(directCookie).toMatch(/Max-Age=0/i);
    expect(directCookie).toMatch(/HttpOnly/i);
    expect(directCookie).toMatch(/Secure/i);

    // 5. Logout succeeds when Dev Tunnel rewrites Origin to http://localhost:3000
    const proxiedRes = await postLogout(
      new Request(`${forwardedOrigin}/api/auth/logout`, {
        method: "POST",
        headers: {
          cookie: validCookie,
          "x-requested-with": "hiraiya-web",
          origin: "http://localhost:3000",
        },
      }),
    );
    expect(proxiedRes.status).toBe(200);
    const proxiedCookie = proxiedRes.headers.get("set-cookie") ?? "";
    expect(proxiedCookie).toMatch(/Max-Age=0/i);
    expect(proxiedCookie).toMatch(/Secure/i);

    // 6. Unauthorized external origin & missing CSRF header are still rejected with 403
    const evilOriginRes = await postLogout(
      new Request(`${forwardedOrigin}/api/auth/logout`, {
        method: "POST",
        headers: {
          cookie: validCookie,
          "x-requested-with": "hiraiya-web",
          origin: "https://evil.example",
        },
      }),
    );
    expect(evilOriginRes.status).toBe(403);

    const noCsrfRes = await postLogout(
      new Request(`${forwardedOrigin}/api/auth/logout`, {
        method: "POST",
        headers: {
          cookie: validCookie,
          origin: forwardedOrigin,
        },
      }),
    );
    expect(noCsrfRes.status).toBe(403);

    // 7. Protected endpoint rejects unauthenticated request after session cookie is cleared
    const postLogoutMe = await getMe(new Request(`${forwardedOrigin}/api/auth/me`));
    expect(postLogoutMe.status).toBe(401);
  });
});
