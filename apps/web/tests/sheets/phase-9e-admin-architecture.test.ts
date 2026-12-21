import { afterEach, describe, expect, it, vi } from "vitest";
import { SHEET_TABS, type AttendanceSession, type DailySummary, type HolidayEntry } from "@hiraiya/core";
import { GET as getAdminHolidays, PUT as putAdminHolidays } from "@/app/api/admin/holidays/route";
import { GET as getAdminUsers, PATCH as patchAdminUser, POST as postAdminUser } from "@/app/api/admin/users/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  computeCalendarRevision,
  computeUserRevision,
  evaluateProposedHistoricalHolidayImpact,
} from "@/lib/sheets/admin-audit";
import { initializeTestSpreadsheet, type SpreadsheetAdminTransport } from "@/lib/sheets/init-spreadsheet";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

const CSRF = {
  "content-type": "application/json",
  "x-requested-with": "hiraiya-web",
  origin: "http://localhost:3000",
};

describe("Phase 9E — Admin Audit Logs (8th Tab), POST/PATCH Contract, Concurrency, Persistent Idempotency & Recovery", () => {
  it("enforces POST create-only (409 on duplicate internId), PATCH update-only (404), mandatory optimistic concurrency (400/409), and records PREPARED->APPLIED privacy-safe audit events", async () => {
    const h = await setupTestHarness();
    const admCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");
    const intCookie = await h.mintSessionCookie("INT-001", "D-INT-1");

    // Unauthorized intern rejected with zero audit entries
    expect(
      (
        await postAdminUser(
          new Request("http://localhost:3000/api/admin/users", {
            method: "POST",
            headers: { ...CSRF, cookie: intCookie },
            body: JSON.stringify({}),
          }),
        )
      ).status,
    ).toBe(403);
    expect((await h.runtime.adminAudit.listAll()).length).toBe(0);

    // 1. POST create-only rejects duplicate existing internId with 409
    const dupRes = await postAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "POST",
        headers: { ...CSRF, cookie: admCookie },
        body: JSON.stringify({
          internId: "INT-001",
          discordUserId: "900000000000000001",
          fullName: "Attempted Overwrite",
          school: "Test University",
          course: "BSCS",
          team: "Takumi",
          role: "INTERN",
          canEditAttendance: false,
          supervisorId: "SUP-001",
          supervisorName: "",
          requiredMinutes: 29160,
          startDate: "2026-12-14",
          status: "ACTIVE",
        }),
      }),
    );
    expect(dupRes.status).toBe(409);

    // 2. POST creates new account with formula-injection attempt neutralized & logs PREPARED -> APPLIED
    const createPayload = {
      internId: "INT-9E-001",
      discordUserId: "900000000000000099",
      fullName: "=HYPERLINK(\"http://evil\")",
      email: "private.9e@example.edu",
      school: "Takumi University",
      course: "BSCS",
      team: "Takumi",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-001",
      supervisorName: "",
      requiredMinutes: 29160,
      startDate: "2026-12-14",
      status: "ACTIVE",
    };
    const createRes = await postAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "POST",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-create-9e-1" },
        body: JSON.stringify(createPayload),
      }),
    );
    expect(createRes.status).toBe(201);
    const createJson = (await createRes.json()) as {
      data: { userRevision: string; idempotentReplay: boolean };
    };
    expect(createJson.data.idempotentReplay).toBe(false);
    expect(createJson.data.userRevision.length).toBeGreaterThanOrEqual(16);

    // 3. Same-key identical replay returns 200 idempotentReplay: true with zero duplicate audit rows
    const eventsBeforeReplay = (await h.runtime.adminAudit.listAll()).length;
    const replayRes = await postAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "POST",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-create-9e-1" },
        body: JSON.stringify(createPayload),
      }),
    );
    expect(replayRes.status).toBe(200);
    const replayJson = (await replayRes.json()) as { data: { idempotentReplay: boolean } };
    expect(replayJson.data.idempotentReplay).toBe(true);
    expect((await h.runtime.adminAudit.listAll()).length).toBe(eventsBeforeReplay);

    // 4. Same-key conflicting payload rejected with 409 IDEMPOTENCY_CONFLICT
    const conflictKeyRes = await postAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "POST",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-create-9e-1" },
        body: JSON.stringify({ ...createPayload, team: "DifferentTeam" }),
      }),
    );
    expect(conflictKeyRes.status).toBe(409);

    // 5. Audit privacy check: raw email and full Discord snowflake NEVER stored in Admin Audit Logs
    const auditEvents = await h.runtime.adminAudit.listAll();
    expect(auditEvents.some((e) => e.operationState === "PREPARED")).toBe(true);
    expect(auditEvents.some((e) => e.operationState === "APPLIED")).toBe(true);
    const serializedAudit = JSON.stringify(auditEvents);
    expect(serializedAudit).not.toContain("private.9e@example.edu");
    expect(serializedAudit).not.toContain("900000000000000099");
    expect(serializedAudit).toContain("***0099");

    // 6. PATCH without expectedRevision / expectedUpdatedAt rejected with 400
    const missingRevRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie },
        body: JSON.stringify({ ...createPayload, team: "Takumi-B" }),
      }),
    );
    expect(missingRevRes.status).toBe(400);

    // 7. PATCH with stale revision rejected with 409 CONFLICT
    const staleRevRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie },
        body: JSON.stringify({
          ...createPayload,
          team: "Takumi-B",
          expectedRevision: "stale-revision-token-0000",
        }),
      }),
    );
    expect(staleRevRes.status).toBe(409);

    // 8. PATCH with authoritative revision succeeds -> 200 and updates revision token
    const patchOkRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-patch-9e-1" },
        body: JSON.stringify({
          ...createPayload,
          supervisorId: "SUP-002",
          expectedRevision: createJson.data.userRevision,
        }),
      }),
    );
    expect(patchOkRes.status).toBe(200);
    const patchOkJson = (await patchOkRes.json()) as { data: { userRevision: string } };
    expect(patchOkJson.data.userRevision).not.toBe(createJson.data.userRevision);

    // 9. GET /api/admin/users exposes userRevisions map
    const getUsersRes = await getAdminUsers(
      new Request("http://localhost:3000/api/admin/users", { headers: { cookie: admCookie } }),
    );
    expect(getUsersRes.status).toBe(200);
    const getUsersJson = (await getUsersRes.json()) as {
      data: { userRevisions: Record<string, string> };
    };
    expect(getUsersJson.data.userRevisions["INT-9E-001"]).toBe(patchOkJson.data.userRevision);
  });

  it("enforces holiday optimistic concurrency (400/409), persistent idempotency, and fails closed if Admin Audit Logs tab is missing", async () => {
    const h = await setupTestHarness();
    const admCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    const getRes = await getAdminHolidays(
      new Request("http://localhost:3000/api/admin/holidays", { headers: { cookie: admCookie } }),
    );
    const getJson = (await getRes.json()) as { data: { calendarVersion: string } };
    const initialVersion = getJson.data.calendarVersion;
    expect(initialVersion.length).toBeGreaterThanOrEqual(16);

    const payload = {
      holidays: [{ holidayDate: "2026-12-25", name: "Christmas Day", type: "OFF" as const }],
    };

    // Missing expectedCalendarVersion -> 400
    expect(
      (
        await putAdminHolidays(
          new Request("http://localhost:3000/api/admin/holidays", {
            method: "PUT",
            headers: { ...CSRF, cookie: admCookie },
            body: JSON.stringify(payload),
          }),
        )
      ).status,
    ).toBe(400);

    // Stale expectedCalendarVersion -> 409
    expect(
      (
        await putAdminHolidays(
          new Request("http://localhost:3000/api/admin/holidays", {
            method: "PUT",
            headers: { ...CSRF, cookie: admCookie },
            body: JSON.stringify({ ...payload, expectedCalendarVersion: "stale-cal-ver-0000" }),
          }),
        )
      ).status,
    ).toBe(409);

    // Valid expectedCalendarVersion + idempotency key -> 200
    const saveRes = await putAdminHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-hol-9e-1" },
        body: JSON.stringify({ ...payload, expectedCalendarVersion: initialVersion }),
      }),
    );
    expect(saveRes.status).toBe(200);
    const saveJson = (await saveRes.json()) as {
      data: { calendarVersion: string; idempotentReplay: boolean };
    };
    expect(saveJson.data.idempotentReplay).toBe(false);
    expect(saveJson.data.calendarVersion).not.toBe(initialVersion);

    // Same-key replay succeeds without overwriting -> 200 idempotentReplay: true
    const replayRes = await putAdminHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: { ...CSRF, cookie: admCookie, "x-idempotency-key": "idem-hol-9e-1" },
        body: JSON.stringify({ ...payload, expectedCalendarVersion: initialVersion }),
      }),
    );
    expect(replayRes.status).toBe(200);
    expect(((await replayRes.json()) as { data: { idempotentReplay: boolean } }).data.idempotentReplay).toBe(
      true,
    );

    // Fail-closed test: removing Admin Audit Logs tab blocks privileged mutation with 503
    h.transport.setRawTabRows(SHEET_TABS.ADMIN_AUDIT_LOGS, []);
    const failClosedRes = await putAdminHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: { ...CSRF, cookie: admCookie },
        body: JSON.stringify({ ...payload, expectedCalendarVersion: saveJson.data.calendarVersion }),
      }),
    );
    expect(failClosedRes.status).toBe(503);
  });

  it("verifies 7-to-8-tab dry-run migration repeatability and proposed historical holiday impact detection (M-02 offline)", async () => {
    const h = await setupTestHarness();
    // Simulate existing 7-tab spreadsheet without Admin Audit Logs
    h.transport.setRawTabRows(SHEET_TABS.ADMIN_AUDIT_LOGS, []);
    const createdTabs: string[] = [];

    const adminTransport: SpreadsheetAdminTransport = {
      getValues: (r) => h.transport.getValues(r),
      appendRow: (r, row) => h.transport.appendRow(r, row),
      updateRow: (r, row) => h.transport.updateRow(r, row),
      batchUpdateValues: (d) => h.transport.batchUpdateValues(d),
      clearRange: (r) => h.transport.clearRange(r),
      getSpreadsheetTitle: async () => "HIRAIYA DTR — TEST",
      listSheetTitles: async () => [
        SHEET_TABS.INTERNS,
        SHEET_TABS.ATTENDANCE_SESSIONS,
        SHEET_TABS.DAILY_SUMMARY,
        SHEET_TABS.INTERNSHIP_PROGRESS,
        SHEET_TABS.HOLIDAYS,
        SHEET_TABS.CORRECTION_REQUESTS,
        SHEET_TABS.ADJUSTMENT_LOGS,
        ...createdTabs,
      ],
      createSheetTab: async (title: string) => {
        createdTabs.push(title);
      },
    };

    const dryRun = await initializeTestSpreadsheet({
      transport: adminTransport,
      targetSpreadsheetId: "test-sheet-id",
      approvedTestSpreadsheetId: "test-sheet-id",
      dryRun: true,
      allowTestSheetInit: false,
      nowIso: "2026-12-21T00:00:00.000Z",
    });

    expect(dryRun.dryRun).toBe(true);
    expect(createdTabs).toHaveLength(0);
    const auditAction = dryRun.actions.find((a) => a.tab === SHEET_TABS.ADMIN_AUDIT_LOGS);
    expect(auditAction?.status).toBe("CREATE_TAB_AND_HEADERS");
    expect(dryRun.destructiveOperations).toHaveLength(0);

    // Proposed M-02 historical holiday impact evaluator (covers sessions without summary & same-day)
    const existingHolidays: HolidayEntry[] = [
      { holidayDate: "2026-12-25", name: "Christmas", type: "OFF" },
    ];
    const proposedHolidays: HolidayEntry[] = [
      { holidayDate: "2026-12-18", name: "Retroactive Suspension", type: "OFF" }, // past date with session (no summary)
      { holidayDate: "2026-12-21", name: "Same-Day Suspension", type: "OFF" }, // same-day active session
      { holidayDate: "2026-12-25", name: "Christmas", type: "WORKING" }, // future change
    ];
    const sessions: AttendanceSession[] = [
      {
        sessionId: "S-1",
        internId: "INT-001",
        attendanceDate: "2026-12-18",
        startTimestamp: "2026-12-18T01:00:00.000Z",
        endTimestamp: "2026-12-18T10:00:00.000Z",
        durationMinutes: 540,
        source: "DISCORD",
        status: "COMPLETED",
        remarks: "",
        idempotencyKey: "k1",
        payloadHash: "h1",
        timeOutIdempotencyKey: null,
        timeOutPayloadHash: null,
        originalStartTimestamp: "2026-12-18T01:00:00.000Z",
        originalEndTimestamp: "2026-12-18T10:00:00.000Z",
        createdAt: "2026-12-18T01:00:00.000Z",
        updatedAt: "2026-12-18T10:00:00.000Z",
      },
      {
        sessionId: "S-2",
        internId: "INT-001",
        attendanceDate: "2026-12-21",
        startTimestamp: "2026-12-21T01:00:00.000Z",
        endTimestamp: null,
        durationMinutes: null,
        source: "DISCORD",
        status: "ACTIVE",
        remarks: "",
        idempotencyKey: "k2",
        payloadHash: "h2",
        timeOutIdempotencyKey: null,
        timeOutPayloadHash: null,
        originalStartTimestamp: "2026-12-21T01:00:00.000Z",
        originalEndTimestamp: null,
        createdAt: "2026-12-21T01:00:00.000Z",
        updatedAt: "2026-12-21T01:00:00.000Z",
      },
    ];
    const summaries: DailySummary[] = [];

    const findings = evaluateProposedHistoricalHolidayImpact({
      existingHolidays,
      proposedHolidays,
      allSessions: sessions,
      allSummaries: summaries,
      todayManilaYmd: "2026-12-21",
    });

    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({
      holidayDate: "2026-12-18",
      changeKind: "ADDED",
      affectedSessionCount: 1,
      affectedSummaryCount: 0,
      isSameDay: false,
    });
    expect(findings[1]).toMatchObject({
      holidayDate: "2026-12-21",
      changeKind: "ADDED",
      hasOpenOrPendingSessions: true,
      isSameDay: true,
    });

    // Sanity-check deterministic revision helpers
    const u = (await h.runtime.users.findByInternId("INT-001"))!;
    expect(computeUserRevision(u)).toBe(computeUserRevision(u));
    expect(computeCalendarRevision(existingHolidays)).not.toBe(
      computeCalendarRevision(proposedHolidays),
    );
    expect(vi.isMockFunction(computeUserRevision)).toBe(false);
  });
});
