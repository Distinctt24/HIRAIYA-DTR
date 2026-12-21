import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addCalendarDays,
  calculateProjectedCompletionDate,
  isEligibleWorkday,
  type HolidayEntry,
} from "@hiraiya/core";
import { PUT as putHolidays } from "@/app/api/admin/holidays/route";
import { PATCH as patchAdminUsers, POST as postAdminUsers } from "@/app/api/admin/users/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import { loadAdminDashboardData } from "@/lib/dashboard/admin-dashboard";
import { loadSupervisorAuditHistoryData } from "@/lib/dashboard/supervisor-audit";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

/**
 * Isolated offline fixture matching the supplied HIRAIYA Internship Calendar
 * (14 Dec 2026 — 16 Mar 2027) and confirmed December arrangements.
 * Never seeded into live Google Sheets.
 */
const HIRAIYA_CALENDAR_FIXTURE: readonly HolidayEntry[] = [
  { holidayDate: "2026-12-24", name: "HIRAIYA Non-Working Day (Christmas Eve)", type: "OFF" },
  { holidayDate: "2026-12-25", name: "Christmas Day", type: "OFF" },
  { holidayDate: "2026-12-30", name: "Rizal Day (Request-to-Work Option)", type: "OFF" },
  { holidayDate: "2026-12-31", name: "HIRAIYA Non-Working Day (New Year's Eve)", type: "OFF" },
  { holidayDate: "2027-01-01", name: "New Year's Day", type: "OFF" },
  { holidayDate: "2027-02-25", name: "EDSA Anniversary (Working Day)", type: "WORKING" },
  { holidayDate: "2027-03-10", name: "Eid'l Fitr (Tentative)", type: "OFF" },
];

function countEligibleWorkdaysInRange(
  startDate: string,
  endDate: string,
  holidays: readonly HolidayEntry[],
): string[] {
  const days: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    if (isEligibleWorkday(cursor, holidays)) {
      days.push(cursor);
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return days;
}

describe("Phase 8D.4 — Consolidated Administrator Portal Acceptance & Calendar Compatibility (Offline)", () => {
  it("validates the 61-day / 486-hour Dec 14 2026 – Mar 16 2027 baseline calendar and Scenarios A–H", async () => {
    // 1. Verify exact monthly baseline workday counts
    const decDays = countEligibleWorkdaysInRange("2026-12-14", "2026-12-31", HIRAIYA_CALENDAR_FIXTURE);
    const janDays = countEligibleWorkdaysInRange("2027-01-01", "2027-01-31", HIRAIYA_CALENDAR_FIXTURE);
    const febDays = countEligibleWorkdaysInRange("2027-02-01", "2027-02-28", HIRAIYA_CALENDAR_FIXTURE);
    const marDays = countEligibleWorkdaysInRange("2027-03-01", "2027-03-16", HIRAIYA_CALENDAR_FIXTURE);

    expect(decDays).toEqual([
      "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18",
      "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-28", "2026-12-29",
    ]);
    expect(decDays).toHaveLength(10); // 80h / 4,800m
    expect(janDays).toHaveLength(20); // 160h / 9,600m
    expect(febDays).toHaveLength(20); // 160h / 9,600m
    expect(febDays).toContain("2027-02-25"); // EDSA working day
    expect(marDays).toHaveLength(11); // 86h / 5,160m (Mar 10 excluded, Mar 16 final 6h)
    expect(marDays).not.toContain("2027-03-10");
    expect(decDays.length + janDays.length + febDays.length + marDays.length).toBe(61);

    // 2. Verify projected completion date for 486h (29,160m) starting Dec 14, 2026 -> EXACTLY 2027-03-16
    expect(
      calculateProjectedCompletionDate({
        remainingMinutes: 29160,
        referenceDate: "2026-12-14",
        holidays: HIRAIYA_CALENDAR_FIXTURE,
      }),
    ).toBe("2027-03-16");

    // Scenario A: 0 remaining minutes -> null (completed)
    expect(
      calculateProjectedCompletionDate({
        remainingMinutes: 0,
        referenceDate: "2027-03-16",
        holidays: HIRAIYA_CALENDAR_FIXTURE,
      }),
    ).toBeNull();

    // Scenario B / C / D: Missing one 8h day (e.g., uncredited Dec 28 or Dec 29) shifts completion +1 workday -> 2027-03-17
    expect(
      calculateProjectedCompletionDate({
        remainingMinutes: 29160 - 9 * 480, // 9 of 10 Dec days completed by Dec 31
        referenceDate: "2027-01-01",
        holidays: HIRAIYA_CALENDAR_FIXTURE,
      }),
    ).toBe("2027-03-17");

    // Scenario E: Missing both Dec 28 & Dec 29 (8 of 10 Dec days completed) -> 2027-03-18
    expect(
      calculateProjectedCompletionDate({
        remainingMinutes: 29160 - 8 * 480,
        referenceDate: "2027-01-01",
        holidays: HIRAIYA_CALENDAR_FIXTURE,
      }),
    ).toBe("2027-03-18");

    // Scenario G: Final partial day (< 8h remaining, 360m on Mar 16) -> 2027-03-16
    expect(
      calculateProjectedCompletionDate({
        remainingMinutes: 360,
        referenceDate: "2027-03-16",
        holidays: HIRAIYA_CALENDAR_FIXTURE,
      }),
    ).toBe("2027-03-16");

    // Scenario H: Tentative Mar 10 changed from OFF to WORKING -> pulls baseline completion to 2027-03-15
    const mar10Working = HIRAIYA_CALENDAR_FIXTURE.map((h) =>
      h.holidayDate === "2027-03-10" ? { ...h, type: "WORKING" as const } : h,
    );
    expect(
      calculateProjectedCompletionDate({
        remainingMinutes: 29160,
        referenceDate: "2026-12-14",
        holidays: mar10Working,
      }),
    ).toBe("2027-03-15");

    // Scenario F: Recording actual attendance on Dec 30 (OFF) -> PENDING_APPROVAL (0 credit) until supervisor approves
    const h = await setupTestHarness();
    await h.runtime.holidays.saveAll([...HIRAIYA_CALENDAR_FIXTURE]);
    await h.runtime.dataService.recordTimeIn({
      internId: "INT-001",
      source: "DISCORD",
      idempotencyKey: "dec30-in",
      nowTimestamp: "2026-12-30T01:00:00.000Z", // 09:00 Manila
    });
    const outRes = await h.runtime.dataService.recordTimeOut({
      internId: "INT-001",
      idempotencyKey: "dec30-out",
      nowTimestamp: "2026-12-30T10:00:00.000Z", // 18:00 Manila (540m)
    });
    expect(outRes.session.status).toBe("PENDING_APPROVAL");
    expect(outRes.progress.totalCreditedMinutes).toBe(0);

    // After supervisor approves Dec 30 session -> 480m credited
    const approvedDec30 = await h.runtime.dataService.applySupervisorAdjustment({
      internId: "INT-001",
      targetSessionId: outRes.session.sessionId,
      actionType: "APPROVE_NON_WORKING_DAY",
      patch: { status: "ADJUSTED", remarks: "Approved Dec 30 request-to-work attendance" },
      reason: "Supervisor verified approved Dec 30 request-to-work attendance.",
      actor: { userId: "SUP-001", fullName: "John Emmanuel Cruz", role: "SUPERVISOR" },
      idempotencyKey: "dec30-approve",
      nowTimestamp: "2026-12-30T10:05:00.000Z",
    });
    expect(approvedDec30.progress.totalCreditedMinutes).toBe(480);
  });

  it("enforces queued-lock re-authorization (DEF-8D4-01) and verifies non-atomic/stale-write limitations & cross-portal consistency", async () => {
    const h = await setupTestHarness();
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");
    const adm1 = (await h.runtime.users.findByInternId("ADM-001"))!;
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;

    // 1. DEF-8D4-01: Deactivate ADM-001 while a mutation is waiting on withGlobalLock -> rejected (401) before saveAll
    let releaseLock!: () => void;
    const holdLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const saveAllSpy = vi.spyOn(h.runtime.holidays, "saveAll");

    const lockHolder = h.runtime.locks.withGlobalLock(async () => {
      await holdLock;
    });

    const queuedHolidayPut = putHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({
          holidays: [{ holidayDate: "2026-12-25", name: "Should Not Save", type: "OFF" }],
        }),
      }),
    );

    // While queuedHolidayPut waits for lock, ADM-001 is deactivated in authoritative storage
    await new Promise((r) => setTimeout(r, 20));
    await h.runtime.users.upsertUser({ ...adm1, status: "INACTIVE" });
    releaseLock();
    await lockHolder;

    const queuedRes = await queuedHolidayPut;
    expect(queuedRes.status).toBe(401);
    expect(saveAllSpy).not.toHaveBeenCalled();

    // Restore ADM-001 active
    await h.runtime.users.upsertUser({ ...adm1, status: "ACTIVE" });

    // 2. Phase 9E optimistic concurrency protection blocks stale overwrite (409 CONFLICT)
    const { createdAt: _c, updatedAt: origUpdatedAt, ...int1Body } = int1;
    void _c;
    const firstPatch = await patchAdminUsers(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({
          ...int1Body,
          supervisorId: "SUP-002",
          expectedUpdatedAt: origUpdatedAt,
        }),
      }),
    );
    expect(firstPatch.status).toBe(200);
    // Stale Admin A submits older full-account draft with obsolete expectedUpdatedAt -> rejected 409!
    const staleOverwrite = await patchAdminUsers(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({
          ...int1Body,
          supervisorId: "SUP-001",
          expectedUpdatedAt: origUpdatedAt,
        }),
      }),
    );
    expect(staleOverwrite.status).toBe(409);
    expect((await h.runtime.users.findByInternId("INT-001"))?.supervisorId).toBe("SUP-002");

    // 3. Cross-portal consistency: creating a new intern updates /admin dashboard metrics & audit access remains read-only
    const createRes = await postAdminUsers(
      new Request("http://localhost:3000/api/admin/users", {
        method: "POST",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({
          internId: "INT-CROSS-01",
          discordUserId: "756754928676110888",
          fullName: "Cross Portal Intern",
          school: "Test U",
          course: "BS CS",
          team: "Takumi",
          role: "INTERN",
          canEditAttendance: false,
          supervisorId: "SUP-001",
          requiredMinutes: 29160,
          startDate: "2026-12-14",
          status: "ACTIVE",
        }),
      }),
    );
    expect(createRes.status).toBe(201);

    const dash = await loadAdminDashboardData(adm1);
    expect(dash.ok).toBe(true);
    if (dash.ok) {
      expect(dash.data.accounts.totalInterns).toBe(4); // 3 seeded + INT-CROSS-01
    }
    const adminAudit = await loadSupervisorAuditHistoryData(adm1);
    expect(adminAudit.ok).toBe(true);

    // 4. Holiday replacement write-failure safety (DEF-8D4-02): failure during batchUpdateValues
    //    preserves existing headers & all 7 holiday records intact (no empty-tab or header-loss outage)
    await h.runtime.holidays.saveAll([...HIRAIYA_CALENDAR_FIXTURE]);
    const batchSpy = vi
      .spyOn(h.transport, "batchUpdateValues")
      .mockRejectedValueOnce(new Error("Simulated drop during batchUpdateValues"));
    await expect(h.runtime.holidays.saveAll([])).rejects.toThrow(
      "Simulated drop during batchUpdateValues",
    );
    batchSpy.mockRestore();
    expect(await h.runtime.holidays.listAll()).toHaveLength(HIRAIYA_CALENDAR_FIXTURE.length);
  });
});
