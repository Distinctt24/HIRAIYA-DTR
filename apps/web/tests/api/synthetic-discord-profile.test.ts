import { afterEach, describe, expect, it } from "vitest";
import type { InternProfile } from "@hiraiya/core";
import { GET as getAuthDiscord } from "@/app/api/auth/discord/route";
import { GET as getAuthCallback } from "@/app/api/auth/discord/callback/route";
import { GET as getMe } from "@/app/api/auth/me/route";
import { GET as getAttendanceSummary } from "@/app/api/attendance/summary/route";
import { GET as getAuditLogs } from "@/app/api/audit-logs/route";
import { GET as getDtr } from "@/app/api/dtr/[internId]/route";
import { POST as postBotTimeIn } from "@/app/api/bot/time-in/route";
import { POST as postBotTimeOut } from "@/app/api/bot/time-out/route";
import { GET as getBotProgress } from "@/app/api/bot/progress/route";
import { POST as postBotCorrections } from "@/app/api/bot/corrections/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

const SYNTHETIC_SNOWFLAKE_ID = "1234567890123456789"; // 19-digit string (> Number.MAX_SAFE_INTEGER)

function buildProposedIntDisc001(nowIso: string): InternProfile {
  return {
    internId: "INT-DISC-001",
    discordUserId: SYNTHETIC_SNOWFLAKE_ID,
    fullName: "Discord Test Intern",
    email: "discord.test.intern@example.invalid",
    school: "Test State University",
    course: "BS Computer Science",
    team: "Takumi",
    role: "INTERN",
    canEditAttendance: false,
    supervisorId: "SUP-001",
    supervisorName: "Supervisor Assigned",
    requiredMinutes: 29160,
    startDate: "2027-01-04",
    status: "ACTIVE",
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

describe("Phase 7E.3c.1 Synthetic Discord Profile (INT-DISC-001) Offline Compatibility", () => {
  it("persists and deserializes INT-DISC-001 with exact string snowflake precision and zero privilege escalation", async () => {
    const h = await setupTestHarness();
    const proposed = buildProposedIntDisc001("2027-01-18T08:00:00+08:00");

    const beforeCount = (await h.runtime.users.listAll()).length;
    await h.runtime.users.upsertUser(proposed);

    const afterUsers = await h.runtime.users.listAll();
    expect(afterUsers.length).toBe(beforeCount + 1);

    const byId = await h.runtime.users.findByInternId("INT-DISC-001");
    const byDiscord = await h.runtime.users.findByDiscordUserId(SYNTHETIC_SNOWFLAKE_ID);

    expect(byId).not.toBeNull();
    expect(byDiscord).not.toBeNull();
    // Exact string equality proves no JS IEEE-754 integer precision truncation
    expect(byDiscord?.discordUserId).toBe(SYNTHETIC_SNOWFLAKE_ID);
    expect(byDiscord?.internId).toBe("INT-DISC-001");
    expect(byDiscord?.role).toBe("INTERN");
    expect(byDiscord?.canEditAttendance).toBe(false);
    expect(byDiscord?.requiredMinutes).toBe(29160);
    expect(byDiscord?.status).toBe("ACTIVE");
  });

  it("supports Discord OAuth2 login, server-side RBAC, My DTR, and full signed Bot API lifecycle for INT-DISC-001", async () => {
    const h = await setupTestHarness();
    await h.runtime.users.upsertUser(buildProposedIntDisc001("2027-01-18T08:00:00+08:00"));

    // 1. Discord OAuth2 login -> resolves INT-DISC-001 and redirects to /intern
    const initRes = await getAuthDiscord(new Request("http://localhost:3000/api/auth/discord"));
    const state = new URL(initRes.headers.get("location")!).searchParams.get("state")!;
    const stateCookie = initRes.headers.get("set-cookie")!.split(";")[0]!;

    h.oauth.nextUser = { id: SYNTHETIC_SNOWFLAKE_ID, username: "discord_test_intern" };
    const cbRes = await getAuthCallback(
      new Request(`http://localhost:3000/api/auth/discord/callback?code=ok&state=${state}`, {
        headers: { cookie: stateCookie },
      }),
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe("http://localhost:3000/intern");
    const sessionMatch = /hiraiya_session=[^;]+/.exec(cbRes.headers.get("set-cookie") ?? "");
    expect(sessionMatch).not.toBeNull();
    const sessionCookie = sessionMatch![0];

    // 2. Active intern account validation via /api/auth/me
    const meRes = await getMe(
      new Request("http://localhost:3000/api/auth/me", { headers: { cookie: sessionCookie } }),
    );
    expect(meRes.status).toBe(200);
    const meJson = await meRes.json();
    expect(meJson.data.internId).toBe("INT-DISC-001");
    expect(meJson.data.role).toBe("INTERN");
    expect(meJson.data.canEditAttendance).toBe(false);

    // 3. Server-side RBAC: own summary & own DTR allowed; other intern DTR & audit logs denied
    const ownSummary = await getAttendanceSummary(
      new Request("http://localhost:3000/api/attendance/summary?internId=INT-DISC-001", {
        headers: { cookie: sessionCookie },
      }),
    );
    expect(ownSummary.status).toBe(200);

    const ownDtr = await getDtr(
      new Request("http://localhost:3000/api/dtr/INT-DISC-001", {
        headers: { cookie: sessionCookie },
      }),
      { params: Promise.resolve({ internId: "INT-DISC-001" }) },
    );
    expect(ownDtr.status).toBe(200);

    const otherDtr = await getDtr(
      new Request("http://localhost:3000/api/dtr/INT-001", {
        headers: { cookie: sessionCookie },
      }),
      { params: Promise.resolve({ internId: "INT-001" }) },
    );
    expect(otherDtr.status).toBe(403);

    const auditDenied = await getAuditLogs(
      new Request("http://localhost:3000/api/audit-logs", {
        headers: { cookie: sessionCookie },
      }),
    );
    expect(auditDenied.status).toBe(403);

    // 4. Signed Bot API lifecycle: Time In -> My Progress -> Time Out -> Request Correction
    const timeInRes = await postBotTimeIn(
      h.buildBotRequest({
        method: "POST",
        url: "http://localhost:3000/api/bot/time-in",
        body: JSON.stringify({ discordUserId: SYNTHETIC_SNOWFLAKE_ID }),
        nonce: "disc-001-nonce-1",
        idempotencyKey: "discord:disc-001-in",
      }),
    );
    expect(timeInRes.status).toBe(201);

    const progressRes = await getBotProgress(
      h.buildBotRequest({
        method: "GET",
        url: `http://localhost:3000/api/bot/progress?discordUserId=${SYNTHETIC_SNOWFLAKE_ID}`,
        body: "",
        nonce: "disc-001-nonce-2",
      }),
    );
    expect(progressRes.status).toBe(200);
    const progressJson = await progressRes.json();
    expect(progressJson.data.internId).toBe("INT-DISC-001");
    expect(progressJson.data.activeSession).not.toBeNull();

    // Advance 9 hours for full 8-hour credit (9h - 1h break = 8h = 480m)
    h.clockMs.value += 9 * 60 * 60 * 1000;
    const timeOutRes = await postBotTimeOut(
      h.buildBotRequest({
        method: "POST",
        url: "http://localhost:3000/api/bot/time-out",
        body: JSON.stringify({ discordUserId: SYNTHETIC_SNOWFLAKE_ID }),
        nonce: "disc-001-nonce-3",
        idempotencyKey: "discord:disc-001-out",
      }),
    );
    expect(timeOutRes.status).toBe(200);
    const timeOutJson = await timeOutRes.json();
    expect(timeOutJson.data.progress.totalCreditedMinutes).toBe(480);
    expect(timeOutJson.data.progress.remainingMinutes).toBe(28680);

    const corRes = await postBotCorrections(
      h.buildBotRequest({
        method: "POST",
        url: "http://localhost:3000/api/bot/corrections",
        body: JSON.stringify({
          discordUserId: SYNTHETIC_SNOWFLAKE_ID,
          targetSessionId: timeOutJson.data.session.sessionId,
          attendanceDate: "2027-01-18",
          requestType: "REMARK_UPDATE",
          reason: "Synthetic Discord intern testing correction submission",
        }),
        nonce: "disc-001-nonce-4",
        idempotencyKey: "discord:disc-001-cor",
      }),
    );
    expect(corRes.status).toBe(201);
  });
});
