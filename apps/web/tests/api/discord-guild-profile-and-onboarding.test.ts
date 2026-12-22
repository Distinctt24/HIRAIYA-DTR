import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as getAuthCallback } from "@/app/api/auth/discord/callback/route";
import { GET as getAuthDiscord } from "@/app/api/auth/discord/route";
import { GET as getAuthMe } from "@/app/api/auth/me/route";
import { POST as postBotTimeIn } from "@/app/api/bot/time-in/route";
import { GET as getDtr } from "@/app/api/dtr/[internId]/route";
import {
  FetchDiscordOAuthClient,
  SESSION_COOKIE_NAME,
  evaluateInternOnboardingEligibility,
  parseAuthConfig,
  resolveDiscordDisplayName,
  sanitizeDiscordDisplayName,
  setAppRuntimeForTests,
  verifySessionToken,
} from "@/lib/auth";
import { resolveOptionalSession } from "@/lib/auth/page-guard";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
  vi.restoreAllMocks();
});

describe("Discord Guild Profile Integration, Display Name Safety & Intern Onboarding Eligibility", () => {
  it("retrieves HIRAIYA guild nickname via guilds.members.read, falls back cleanly, handles 404/API errors, and sanitizes untrusted nicknames", async () => {
    const guildId = "123456789012345678";
    const internRoleId = "987654321098765432";
    const cfg = parseAuthConfig({
      NODE_ENV: "development",
      APP_BASE_URL: "http://localhost:3000",
      DISCORD_REDIRECT_URI: "http://localhost:3000/api/auth/discord/callback",
      SESSION_SECRET: "s".repeat(64),
      BOT_API_SHARED_SECRET: "b".repeat(64),
      DISCORD_CLIENT_ID: "111222333444555666",
      DISCORD_CLIENT_SECRET: "client-secret-test",
      DISCORD_GUILD_ID: guildId,
      DISCORD_INTERN_ROLE_IDS: internRoleId,
    });

    const client = new FetchDiscordOAuthClient(cfg);

    // 1. Scope includes guilds.members.read when DISCORD_GUILD_ID is configured
    const authUrl = new URL(client.buildAuthorizeUrl({ state: "st", codeVerifier: "ver" }));
    expect(authUrl.searchParams.get("scope")).toBe("identify guilds.members.read");

    // 2. Mock token + /users/@me + /users/@me/guilds/{id}/member (200 OK with guild nickname)
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "ephemeral-token-never-stored" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/users/@me")) {
        return new Response(
          JSON.stringify({ id: "D-INT-1", username: "jc_dev", global_name: "JC Global" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes(`/users/@me/guilds/${guildId}/member`)) {
        return new Response(
          JSON.stringify({ nick: "  [Takumi] JC \u0007\u202E  ", roles: [internRoleId] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const memberIdentity = await client.exchangeCodeForUser({ code: "c1", codeVerifier: "v1" });
    expect(memberIdentity.id).toBe("D-INT-1");
    expect(memberIdentity.inApprovedGuild).toBe(true);
    expect(memberIdentity.guildRoleIds).toEqual([internRoleId]);
    // Control chars & bidi override stripped; special brackets preserved safely as plain text
    expect(resolveDiscordDisplayName(memberIdentity, "Official Registered Name")).toBe(
      "[Takumi] JC",
    );
    expect(JSON.stringify(memberIdentity)).not.toContain("ephemeral-token-never-stored");

    // 3. Fallback priority: guildNickname -> globalName -> username -> registered fullName
    expect(
      resolveDiscordDisplayName(
        { guildNickname: null, globalName: "Global Name", username: "user_handle" },
        "Official Name",
      ),
    ).toBe("Global Name");
    expect(
      resolveDiscordDisplayName(
        { guildNickname: "   ", globalName: null, username: "user_handle" },
        "Official Name",
      ),
    ).toBe("user_handle");
    expect(
      resolveDiscordDisplayName(
        { guildNickname: "\u0000\u0007", globalName: "", username: "   " },
        "Official Name",
      ),
    ).toBe("Official Name");
    expect(sanitizeDiscordDisplayName("<script>alert(1)</script>")).toBe(
      "<script>alert(1)</script>",
    );

    // 4. Member not in approved guild (404) -> inApprovedGuild = false, falls back to globalName
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "tok-2" }), { status: 200 });
      }
      if (url.endsWith("/users/@me")) {
        return new Response(
          JSON.stringify({ id: "D-OUTSIDER", username: "outsider", global_name: "Outsider" }),
          { status: 200 },
        );
      }
      return new Response("Unknown Member", { status: 404 });
    });
    const outsider = await client.exchangeCodeForUser({ code: "c2", codeVerifier: "v2" });
    expect(outsider.inApprovedGuild).toBe(false);
    expect(resolveDiscordDisplayName(outsider, "Fallback")).toBe("Outsider");

    // 5. Guild member API transient failure (500/network) -> falls back safely without throwing
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "tok-3" }), { status: 200 });
      }
      if (url.endsWith("/users/@me")) {
        return new Response(
          JSON.stringify({ id: "D-INT-1", username: "jc_dev", global_name: "JC Global" }),
          { status: 200 },
        );
      }
      throw new Error("Discord guild member endpoint timeout");
    });
    const degraded = await client.exchangeCodeForUser({ code: "c3", codeVerifier: "v3" });
    expect(degraded.inApprovedGuild).toBeNull();
    expect(resolveDiscordDisplayName(degraded, "Fallback")).toBe("JC Global");
  });

  it("evaluates onboarding eligibility safely across intern/supervisor/admin, inactive, duplicate, non-guild, missing-role, and privilege-escalation scenarios", async () => {
    const h = await setupTestHarness();
    const intern = (await h.runtime.users.findByInternId("INT-001"))!;
    const supervisor = (await h.runtime.users.findByInternId("SUP-001"))!;
    const admin = (await h.runtime.users.findByInternId("ADM-001"))!;
    const inactive = (await h.runtime.users.findByInternId("INT-DISABLED"))!;
    const guildId = "123456789012345678";
    const internRole = "987654321098765432";
    const discordAdminRole = "555555555555555555";

    // Existing authorized INTERN, SUPERVISOR, and ADMIN retain provisioned roles
    expect(
      evaluateInternOnboardingEligibility({
        identity: { id: intern.discordUserId, username: "int1", guildRoleIds: [discordAdminRole] },
        existingProfile: intern,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRole],
      }),
    ).toEqual({ status: "AUTHORIZED_EXISTING", role: "INTERN", internId: "INT-001" });

    expect(
      evaluateInternOnboardingEligibility({
        identity: { id: supervisor.discordUserId, username: "sup1" },
        existingProfile: supervisor,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRole],
      }),
    ).toEqual({ status: "AUTHORIZED_EXISTING", role: "SUPERVISOR", internId: "SUP-001" });

    expect(
      evaluateInternOnboardingEligibility({
        identity: { id: admin.discordUserId, username: "adm1" },
        existingProfile: admin,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRole],
      }),
    ).toEqual({ status: "AUTHORIZED_EXISTING", role: "ADMIN", internId: "ADM-001" });

    // Inactive intern denied
    expect(
      evaluateInternOnboardingEligibility({
        identity: {
          id: inactive.discordUserId,
          username: "dis",
          inApprovedGuild: true,
          guildRoleIds: [internRole],
        },
        existingProfile: inactive,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRole],
      }),
    ).toEqual({ status: "DENIED", reason: "INACTIVE_ACCOUNT" });

    // Duplicate Discord ID conflict denied
    expect(
      evaluateInternOnboardingEligibility({
        identity: { id: intern.discordUserId, username: "dup" },
        existingProfile: intern,
        duplicateDiscordIdConflict: true,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRole],
      }),
    ).toEqual({ status: "DENIED", reason: "DUPLICATE_IDENTITY_CONFLICT" });

    // Unregistered user outside approved guild denied
    expect(
      evaluateInternOnboardingEligibility({
        identity: { id: "D-NEW-1", username: "new1", inApprovedGuild: false, guildRoleIds: [] },
        existingProfile: null,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRole],
      }),
    ).toEqual({ status: "DENIED", reason: "NOT_IN_APPROVED_GUILD" });

    // Unregistered guild member missing approved internship role (even with Discord Admin role) denied — no escalation!
    expect(
      evaluateInternOnboardingEligibility({
        identity: {
          id: "D-NEW-2",
          username: "emp1",
          inApprovedGuild: true,
          guildRoleIds: [discordAdminRole],
        },
        existingProfile: null,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRole],
      }),
    ).toEqual({ status: "DENIED", reason: "MISSING_INTERN_ROLE" });

    // Eligible unregistered guild intern -> pending registration ONLY (proposedRole strictly INTERN)
    expect(
      evaluateInternOnboardingEligibility({
        identity: {
          id: "D-NEW-3",
          username: "newintern",
          inApprovedGuild: true,
          guildRoleIds: [internRole, discordAdminRole],
        },
        existingProfile: null,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRole],
      }),
    ).toEqual({
      status: "ELIGIBLE_PENDING_REGISTRATION",
      proposedRole: "INTERN",
      matchedRoleIds: [internRole],
    });
  });

  it("carries guild nickname in session for dashboard display while preserving official fullName and enforcing JOEY interns-only scope", async () => {
    const h = await setupTestHarness();

    // 1. OAuth2 login stores guild nickname in session cookie without altering authoritative profile.fullName
    const initRes = await getAuthDiscord(new Request("http://localhost:3000/api/auth/discord"));
    const state = new URL(initRes.headers.get("location")!).searchParams.get("state")!;
    const stateCookie = initRes.headers.get("set-cookie")!.split(";")[0]!;

    h.oauth.nextUser = {
      id: "D-INT-1",
      username: "intern1_handle",
      globalName: "Intern One Global",
      guildNickname: "Takumi | JC",
    };
    const cbRes = await getAuthCallback(
      new Request(`http://localhost:3000/api/auth/discord/callback?code=c&state=${state}`, {
        headers: { cookie: stateCookie },
      }),
    );
    expect(cbRes.status).toBe(302);
    const setCookie = cbRes.headers.get("set-cookie") ?? "";
    const sessionMatch = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
    expect(sessionMatch).not.toBeNull();

    const rawJwt = sessionMatch![1]!;
    const decoded = await verifySessionToken(
      rawJwt,
      h.runtime.authConfig.sessionSecret,
      new Date(h.clockMs.value),
    );
    expect(decoded?.displayName).toBe("Takumi | JC");

    const optionalSession = await resolveOptionalSession({ sessionCookie: rawJwt });
    expect(optionalSession.status).toBe("authenticated");
    if (optionalSession.status === "authenticated") {
      expect(optionalSession.displayName).toBe("Takumi | JC");
      // Authoritative official fullName for DTR records remains unchanged
      expect(optionalSession.user.fullName).toBe("Intern One");
    }

    // 2. JOEY /api/bot/time-in enforces interns-only scope: SUPERVISOR & ADMIN accounts rejected with 403
    for (const nonInternDiscordId of ["D-SUP-1", "D-ADM-1"]) {
      const req = h.buildBotRequest({
        method: "POST",
        url: "http://localhost:3000/api/bot/time-in",
        body: JSON.stringify({ discordUserId: nonInternDiscordId }),
        nonce: `nonce-${nonInternDiscordId}`,
        idempotencyKey: `idem-${nonInternDiscordId}`,
      });
      const res = await postBotTimeIn(req);
      expect(res.status).toBe(403);
    }
  });

  it("handles overlapping Intern+CORE roles, Moderator-only, bot accounts, unavailable membership, and /pending-registration with zero session or Sheets writes", async () => {
    const h = await setupTestHarness();
    const guildId = "123456789012345678";
    const internRoleId = "987654321098765432";
    const coreRoleId = "222222222222222222";
    const moderatorRoleId = "333333333333333333";

    setAppRuntimeForTests({
      ...h.runtime,
      authConfig: {
        ...h.runtime.authConfig,
        discordGuildId: guildId,
        discordInternRoleIds: [internRoleId],
      },
    });

    const usersBefore = (await h.runtime.users.listAll()).length;

    // 1. Overlapping Intern + HIRAIYA CORE roles -> eligible pending registration (never promoted to ADMIN/SUPERVISOR)
    expect(
      evaluateInternOnboardingEligibility({
        identity: {
          id: "D-OVERLAP-1",
          username: "dev_intern",
          inApprovedGuild: true,
          guildRoleIds: [internRoleId, coreRoleId],
        },
        existingProfile: null,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRoleId],
      }),
    ).toEqual({
      status: "ELIGIBLE_PENDING_REGISTRATION",
      proposedRole: "INTERN",
      matchedRoleIds: [internRoleId],
    });

    // 2. HIRAIYA CORE without Intern role -> denied
    expect(
      evaluateInternOnboardingEligibility({
        identity: {
          id: "D-CORE-ONLY",
          username: "founder",
          inApprovedGuild: true,
          guildRoleIds: [coreRoleId],
        },
        existingProfile: null,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRoleId],
      }),
    ).toEqual({ status: "DENIED", reason: "MISSING_INTERN_ROLE" });

    // 3. Moderator without Intern role -> denied
    expect(
      evaluateInternOnboardingEligibility({
        identity: {
          id: "D-MOD-ONLY",
          username: "mod",
          inApprovedGuild: true,
          guildRoleIds: [moderatorRoleId],
        },
        existingProfile: null,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRoleId],
      }),
    ).toEqual({ status: "DENIED", reason: "MISSING_INTERN_ROLE" });

    // 4. Discord bot account -> denied unconditionally even with Intern role
    expect(
      evaluateInternOnboardingEligibility({
        identity: {
          id: "D-BOT-1",
          username: "joey_bot",
          isBot: true,
          inApprovedGuild: true,
          guildRoleIds: [internRoleId],
        },
        existingProfile: null,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRoleId],
      }),
    ).toEqual({ status: "DENIED", reason: "BOT_ACCOUNT_NOT_ALLOWED" });

    // 5. Membership unavailable (inApprovedGuild: null) -> fails safely (denies enrollment eligibility)
    expect(
      evaluateInternOnboardingEligibility({
        identity: {
          id: "D-DEGRADED-1",
          username: "new_intern",
          inApprovedGuild: null,
          guildRoleIds: undefined,
        },
        existingProfile: null,
        approvedGuildId: guildId,
        approvedInternRoleIds: [internRoleId],
      }),
    ).toEqual({ status: "DENIED", reason: "NOT_IN_APPROVED_GUILD" });

    // 6. Live callback for eligible unregistered Intern+CORE member -> /pending-registration, ZERO session cookie, ZERO Sheets writes
    const initPending = await getAuthDiscord(new Request("http://localhost:3000/api/auth/discord"));
    const statePending = new URL(initPending.headers.get("location")!).searchParams.get("state")!;
    const cookiePending = initPending.headers.get("set-cookie")!.split(";")[0]!;
    h.oauth.nextUser = {
      id: "D-NEW-ELIGIBLE-1",
      username: "intern_applicant",
      globalName: "Applicant",
      guildNickname: "Takumi | Applicant",
      inApprovedGuild: true,
      guildRoleIds: [internRoleId, coreRoleId],
    };
    const pendingRes = await getAuthCallback(
      new Request(
        `http://localhost:3000/api/auth/discord/callback?code=c&state=${statePending}`,
        { headers: { cookie: cookiePending } },
      ),
    );
    expect(pendingRes.status).toBe(302);
    expect(pendingRes.headers.get("location")).toBe("http://localhost:3000/pending-registration");
    expect(pendingRes.headers.get("set-cookie") ?? "").not.toContain(`${SESSION_COOKIE_NAME}=`);
    expect((await h.runtime.users.listAll()).length).toBe(usersBefore);

    // 7. Pending user cannot access protected APIs or DTR records
    expect((await getAuthMe(new Request("http://localhost:3000/api/auth/me"))).status).toBe(401);
    expect(
      (
        await getDtr(new Request("http://localhost:3000/api/dtr/INT-001"), {
          params: Promise.resolve({ internId: "INT-001" }),
        })
      ).status,
    ).toBe(401);

    // 8. Bot account callback -> /unauthorized with zero session cookie
    const initBot = await getAuthDiscord(new Request("http://localhost:3000/api/auth/discord"));
    const stateBot = new URL(initBot.headers.get("location")!).searchParams.get("state")!;
    const cookieBot = initBot.headers.get("set-cookie")!.split(";")[0]!;
    h.oauth.nextUser = {
      id: "D-BOT-999",
      username: "some_bot",
      isBot: true,
      inApprovedGuild: true,
      guildRoleIds: [internRoleId],
    };
    const botRes = await getAuthCallback(
      new Request(`http://localhost:3000/api/auth/discord/callback?code=c&state=${stateBot}`, {
        headers: { cookie: cookieBot },
      }),
    );
    expect(botRes.status).toBe(302);
    expect(botRes.headers.get("location")).toBe("http://localhost:3000/unauthorized");
    expect(botRes.headers.get("set-cookie") ?? "").not.toContain(`${SESSION_COOKIE_NAME}=`);
  });
});
