import { afterEach, describe, expect, it, vi } from "vitest";
import { SHEET_TABS } from "@hiraiya/core";
import { PUT as putAdminHolidays } from "@/app/api/admin/holidays/route";
import { PATCH as patchAdminUser } from "@/app/api/admin/users/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import { computeCalendarRevision, computeUserRevision } from "@/lib/sheets/admin-audit";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

const CSRF = {
  "content-type": "application/json",
  "x-requested-with": "hiraiya-web",
  origin: "http://localhost:3000",
};

describe("Phase 10A — Administrative Operation Recovery & Same-Millisecond Concurrency Edge Cases", () => {
  it("reconciles an interrupted PATCH after entity persistence before APPLIED even when original expectedRevision is now stale", async () => {
    const h = await setupTestHarness();
    const admCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;
    const origRevision = computeUserRevision(int1);

    // Simulate process crash right after Interns write, before APPLIED audit append
    const origAppend = h.runtime.adminAudit.append.bind(h.runtime.adminAudit);
    let appendCount = 0;
    const appendSpy = vi.spyOn(h.runtime.adminAudit, "append").mockImplementation(async (evt) => {
      appendCount++;
      if (appendCount === 2 && evt.operationState === "APPLIED") {
        throw new Error("Simulated crash before APPLIED audit event");
      }
      return origAppend(evt);
    });

    const body = {
      internId: int1.internId,
      discordUserId: int1.discordUserId,
      fullName: int1.fullName,
      email: int1.email,
      school: int1.school,
      course: int1.course,
      team: "Takumi-Recovered",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: int1.supervisorId,
      supervisorName: int1.supervisorName,
      requiredMinutes: int1.requiredMinutes,
      startDate: int1.startDate,
      status: "ACTIVE",
      expectedRevision: origRevision,
    };

    const crashedRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-crash-patch-1" },
        body: JSON.stringify(body),
      }),
    );
    expect(crashedRes.status).toBeGreaterThanOrEqual(500);
    appendSpy.mockRestore();

    // Entity was persisted (so origRevision is now stale!), but only PREPARED exists in audit log
    const persisted = (await h.runtime.users.findByInternId("INT-001"))!;
    expect(persisted.team).toBe("Takumi-Recovered");
    expect(computeUserRevision(persisted)).not.toBe(origRevision);

    // Client replays the exact same request with the original (now-stale) expectedRevision & same idempotencyKey -> 200 RECONCILED!
    const replayRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-crash-patch-1" },
        body: JSON.stringify(body),
      }),
    );
    expect(replayRes.status).toBe(200);
    const replayJson = (await replayRes.json()) as { data: { idempotentReplay: boolean } };
    expect(replayJson.data.idempotentReplay).toBe(true);

    const events = await h.runtime.adminAudit.findByIdempotencyKey("idem-crash-patch-1");
    expect(events.map((e) => e.operationState)).toEqual(["PREPARED", "RECONCILED"]);
  });

  it("reconciles an interrupted requiredMinutes PATCH where progress recalculation failed and completes recalculation on replay", async () => {
    const h = await setupTestHarness();
    const admCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;
    const origRevision = computeUserRevision(int1);

    const origUpdateRow = h.transport.updateRow.bind(h.transport);
    const origAppendRow = h.transport.appendRow.bind(h.transport);
    const uSpy = vi.spyOn(h.transport, "updateRow").mockImplementation(async (range, row) => {
      if (range.includes(SHEET_TABS.INTERNSHIP_PROGRESS)) {
        throw new Error("Simulated progress write failure");
      }
      return origUpdateRow(range, row);
    });
    const aSpy = vi.spyOn(h.transport, "appendRow").mockImplementation(async (range, row) => {
      if (range.includes(SHEET_TABS.INTERNSHIP_PROGRESS)) {
        throw new Error("Simulated progress write failure");
      }
      return origAppendRow(range, row);
    });

    const body = {
      internId: int1.internId,
      discordUserId: int1.discordUserId,
      fullName: int1.fullName,
      email: int1.email,
      school: int1.school,
      course: int1.course,
      team: int1.team,
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: int1.supervisorId,
      supervisorName: int1.supervisorName,
      requiredMinutes: 21600, // 360h
      startDate: int1.startDate,
      status: "ACTIVE",
      expectedRevision: origRevision,
    };

    const failRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-recalc-fail-1" },
        body: JSON.stringify(body),
      }),
    );
    expect(failRes.status).toBeGreaterThanOrEqual(500);
    uSpy.mockRestore();
    aSpy.mockRestore();

    // Replay with same idempotencyKey after outage resolves -> completes recalculation and logs RECONCILED!
    const recoveryRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-recalc-fail-1" },
        body: JSON.stringify(body),
      }),
    );
    expect(recoveryRes.status).toBe(200);
    const progress = await h.runtime.attendance.getProgress("INT-001");
    expect(progress?.requiredMinutes).toBe(21600);
    const events = await h.runtime.adminAudit.findByIdempotencyKey("idem-recalc-fail-1");
    expect(events.some((e) => e.operationState === "RECONCILED")).toBe(true);
  });

  it("enforces strictly monotonic updatedAt across same-millisecond updates and reconciles interrupted holiday PUTs", async () => {
    const h = await setupTestHarness();
    const admCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;
    const rev1 = computeUserRevision(int1);
    const ts1 = int1.updatedAt;

    // Two consecutive PATCHes at the EXACT same frozen clock millisecond
    const p1 = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie },
        body: JSON.stringify({
          internId: int1.internId,
          discordUserId: int1.discordUserId,
          fullName: int1.fullName,
          email: int1.email,
          school: int1.school,
          course: int1.course,
          team: "Takumi-MS-1",
          role: "INTERN",
          canEditAttendance: false,
          supervisorId: int1.supervisorId,
          supervisorName: int1.supervisorName,
          requiredMinutes: int1.requiredMinutes,
          startDate: int1.startDate,
          status: "ACTIVE",
          expectedRevision: rev1,
        }),
      }),
    );
    expect(p1.status).toBe(200);
    const after1 = (await h.runtime.users.findByInternId("INT-001"))!;
    expect(after1.updatedAt).not.toBe(ts1);

    // Second PATCH with original expectedUpdatedAt (even at same frozen clock!) MUST fail 409!
    const staleTsRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie },
        body: JSON.stringify({
          internId: int1.internId,
          discordUserId: int1.discordUserId,
          fullName: int1.fullName,
          email: int1.email,
          school: int1.school,
          course: int1.course,
          team: "Takumi-MS-STALE",
          role: "INTERN",
          canEditAttendance: false,
          supervisorId: int1.supervisorId,
          supervisorName: int1.supervisorName,
          requiredMinutes: int1.requiredMinutes,
          startDate: int1.startDate,
          status: "ACTIVE",
          expectedUpdatedAt: ts1,
        }),
      }),
    );
    expect(staleTsRes.status).toBe(409);

    // Interrupted holiday PUT after saveAll before APPLIED -> same-key replay reconciles
    const startCalVer = computeCalendarRevision(await h.runtime.holidays.listAll());
    const origAuditAppend = h.runtime.adminAudit.append.bind(h.runtime.adminAudit);
    const holSpy = vi.spyOn(h.runtime.adminAudit, "append").mockImplementation(async (evt) => {
      if (evt.entityType === "HOLIDAY_CALENDAR" && evt.operationState === "APPLIED") {
        throw new Error("Simulated crash before holiday APPLIED");
      }
      return origAuditAppend(evt);
    });

    const holBody = {
      holidays: [{ holidayDate: "2026-12-25", name: "Christmas Day", type: "OFF" as const }],
      expectedCalendarVersion: startCalVer,
    };
    const holFail = await putAdminHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-hol-crash-1" },
        body: JSON.stringify(holBody),
      }),
    );
    expect(holFail.status).toBeGreaterThanOrEqual(500);
    holSpy.mockRestore();

    const holReplay = await putAdminHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-hol-crash-1" },
        body: JSON.stringify(holBody),
      }),
    );
    expect(holReplay.status).toBe(200);
    const holEvents = await h.runtime.adminAudit.findByIdempotencyKey("idem-hol-crash-1");
    expect(holEvents.map((e) => e.operationState)).toEqual(["PREPARED", "RECONCILED"]);
  });
});
