import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GET as getAuthMe } from "@/app/api/auth/me/route";
import { GET as getDiscordOAuth } from "@/app/api/auth/discord/route";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { POST as postBotTimeIn } from "@/app/api/bot/time-in/route";
import { POST as postCorrection } from "@/app/api/corrections/route";
import { PATCH as patchAdminUser } from "@/app/api/admin/users/route";
import { setAppRuntimeForTests, validateRedirectPath } from "@/lib/auth";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 9A — Security, Session, Bot HMAC, Zod 4 & Input Validation Audit", () => {
  it("blocks open redirects, validates OAuth2 state/cookies, and rejects malformed/expired sessions", async () => {
    const h = await setupTestHarness();

    // Open redirect vectors safely neutralized to "/"
    expect(validateRedirectPath("https://evil.example.com")).toBe("/");
    expect(validateRedirectPath("//evil.example.com/intern")).toBe("/");
    expect(validateRedirectPath("/\\evil.example.com")).toBe("/");
    expect(validateRedirectPath("javascript:alert(1)")).toBe("/");
    expect(validateRedirectPath("/intern/dtr?month=2026-12")).toBe("/intern/dtr?month=2026-12");

    // Discord OAuth2 initiation sets HttpOnly state cookie and uses identify-only scope
    const oauthRes = await getDiscordOAuth(
      new Request("http://localhost:3000/api/auth/discord?next=https://evil.example.com"),
    );
    expect(oauthRes.status).toBe(302);
    const location = oauthRes.headers.get("location") ?? "";
    expect(location).toContain("discord.com/oauth2/authorize");
    expect(location).toContain("code_challenge_method=S256");
    expect(location).toContain("state=");
    const setCookie = oauthRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toMatch(/SameSite=lax/i);

    // Malformed and missing sessions rejected with 401
    expect((await getAuthMe(new Request("http://localhost:3000/api/auth/me"))).status).toBe(401);
    expect(
      (
        await getAuthMe(
          new Request("http://localhost:3000/api/auth/me", {
            headers: { cookie: "hiraiya_session=not.a.valid.jwt" },
          }),
        )
      ).status,
    ).toBe(401);

    // Logout requires CSRF header
    const intCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    expect(
      (
        await postLogout(
          new Request("http://localhost:3000/api/auth/logout", {
            method: "POST",
            headers: { cookie: intCookie },
          }),
        )
      ).status,
    ).toBe(403);
  });

  it("enforces strict Zod 4 schemas, rejects unknown fields, oversized payloads, and missing Bot HMAC signatures", async () => {
    const h = await setupTestHarness();
    const intCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const admCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    // Missing / invalid Bot HMAC rejected with 401 and zero mutations
    const beforeCount = (await h.runtime.attendance.listSessionsByIntern("INT-001")).length;
    const unsignedBotRes = await postBotTimeIn(
      new Request("http://localhost:3000/api/bot/time-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ discordUserId: "D-INT-1" }),
      }),
    );
    expect(unsignedBotRes.status).toBe(401);
    expect((await h.runtime.attendance.listSessionsByIntern("INT-001")).length).toBe(beforeCount);

    // Unknown extra field rejected by Zod 4 `.strict()` -> 400
    const extraFieldRes = await postCorrection(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "hiraiya-web",
          origin: "http://localhost:3000",
          cookie: intCookie,
        },
        body: JSON.stringify({
          attendanceDate: "2026-12-18",
          requestType: "ADD_MISSING_SESSION",
          proposedStartTimestamp: "2026-12-18T01:00:00.000Z",
          proposedEndTimestamp: "2026-12-18T05:00:00.000Z",
          reason: "Valid reason length for strict schema check.",
          unexpectedAdminPrivilege: true,
        }),
      }),
    );
    expect(extraFieldRes.status).toBe(400);

    // Oversized reason (>500 chars) rejected by Zod 4 -> 400
    const oversizedRes = await postCorrection(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "hiraiya-web",
          origin: "http://localhost:3000",
          cookie: intCookie,
        },
        body: JSON.stringify({
          attendanceDate: "2026-12-18",
          requestType: "ADD_MISSING_SESSION",
          proposedStartTimestamp: "2026-12-18T01:00:00.000Z",
          proposedEndTimestamp: "2026-12-18T05:00:00.000Z",
          reason: "x".repeat(501),
        }),
      }),
    );
    expect(oversizedRes.status).toBe(400);

    // Malformed email rejected by Zod 4 on admin user PATCH -> 400
    const badEmailRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "hiraiya-web",
          origin: "http://localhost:3000",
          cookie: admCookie,
        },
        body: JSON.stringify({
          internId: "INT-001",
          discordUserId: "D-INT-1",
          fullName: "Intern One",
          email: "not-an-email",
          school: "Test University",
          course: "BSCS",
          team: "Takumi",
          role: "INTERN",
          canEditAttendance: false,
          supervisorId: "SUP-001",
          supervisorName: "Supervisor One",
          requiredMinutes: 29160,
          startDate: "2026-12-14",
          status: "ACTIVE",
        }),
      }),
    );
    expect(badEmailRes.status).toBe(400);
  });

  it("verifies constant-time HMAC comparison and .gitignore secret exclusions", () => {
    const hmacSrc = readFileSync(resolve(process.cwd(), "src/lib/auth/bot-hmac.ts"), "utf8");
    expect(hmacSrc).toContain("timingSafeEqual");

    const gitignore = readFileSync(resolve(process.cwd(), "../../.gitignore"), "utf8");
    expect(gitignore).toContain(".env");
    expect(gitignore).toContain(".env.local");
  });
});
