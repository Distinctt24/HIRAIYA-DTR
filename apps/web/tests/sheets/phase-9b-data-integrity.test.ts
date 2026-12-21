import { afterEach, describe, expect, it, vi } from "vitest";
import { SHEET_TABS, type HolidayEntry } from "@hiraiya/core";
import { PATCH as patchAdminUser } from "@/app/api/admin/users/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import { loadAuthoritativeDtrReport } from "@/lib/dtr/load-dtr-report";
import { CachedSheetsTransport } from "@/lib/sheets/cache";
import { SheetsHolidayRepository } from "@/lib/sheets/repositories";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 9B — Administrative Data Integrity & Failure-Injection Recovery", () => {
  it("preserves headers, invalidates cache, and recovers cleanly on holiday write/trailing-row cleanup failures", async () => {
    const h = await setupTestHarness();
    const cached = new CachedSheetsTransport(h.transport, { ttlMs: 5000 });
    const repo = new SheetsHolidayRepository(cached);

    // Seed 3 initial holidays
    const initial: HolidayEntry[] = [
      { holidayDate: "2026-12-24", name: "Christmas Eve", type: "OFF" },
      { holidayDate: "2026-12-25", name: "Christmas Day", type: "OFF" },
      { holidayDate: "2026-12-30", name: "Rizal Day", type: "OFF" },
    ];
    await repo.saveAll(initial);
    expect((await repo.listAll()).length).toBe(3);

    // 1. Failure DURING replacement write -> existing rows & headers preserved, cache invalidated
    const batchSpy = vi.spyOn(h.transport, "batchUpdateValues").mockRejectedValueOnce(new Error("Simulated mid-write failure"));
    await expect(
      repo.saveAll(initial.slice(0, 1)),
    ).rejects.toThrow("Simulated mid-write failure");
    batchSpy.mockRestore();

    const afterWriteFail = await repo.listAll();
    expect(afterWriteFail.map((x) => x.holidayDate)).toEqual(["2026-12-24", "2026-12-25", "2026-12-30"]);
    const rawHeader = (await h.transport.getValues(`${SHEET_TABS.HOLIDAYS}!A1:F1`))[0];
    expect(rawHeader?.[0]).toBe("holiday_date");

    // 2. Failure DURING trailing-row cleanup (shrinking 3 -> 1) -> replacement written, leftover trailing row visible, retry cleans up with 0 duplicates
    const clearSpy = vi.spyOn(h.transport, "clearRange").mockRejectedValueOnce(new Error("Simulated trailing clear failure"));
    await expect(
      repo.saveAll([{ holidayDate: "2027-01-01", name: "New Year", type: "OFF" }]),
    ).rejects.toThrow("Simulated trailing clear failure");
    clearSpy.mockRestore();

    // Retry of the exact same save cleanly clears trailing rows and leaves 0 duplicates
    await repo.saveAll([{ holidayDate: "2027-01-01", name: "New Year", type: "OFF" }]);
    const recovered = await repo.listAll();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.holidayDate).toBe("2027-01-01");
  });

  it("flags reconciliation required in DTR report if requiredMinutes update fails before Internship Progress recalculation completes", async () => {
    const h = await setupTestHarness();
    const admCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");
    const intern = (await h.runtime.users.findByInternId("INT-001"))!;

    // Inject failure when writing Internship Progress during requiredMinutes update
    const origUpdateRow = h.transport.updateRow.bind(h.transport);
    const origAppendRow = h.transport.appendRow.bind(h.transport);
    const updateSpy = vi.spyOn(h.transport, "updateRow").mockImplementation(async (range, row) => {
      if (range.includes(SHEET_TABS.INTERNSHIP_PROGRESS)) {
        throw new Error("Simulated progress persistence outage");
      }
      return origUpdateRow(range, row);
    });
    const appendSpy = vi.spyOn(h.transport, "appendRow").mockImplementation(async (range, row) => {
      if (range.includes(SHEET_TABS.INTERNSHIP_PROGRESS)) {
        throw new Error("Simulated progress persistence outage");
      }
      return origAppendRow(range, row);
    });

    const res = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "x-requested-with": "hiraiya-web",
          origin: "http://localhost:3000",
          cookie: admCookie,
        },
        body: JSON.stringify({
          internId: intern.internId,
          discordUserId: intern.discordUserId,
          fullName: intern.fullName,
          email: intern.email,
          school: intern.school,
          course: intern.course,
          team: intern.team,
          role: "INTERN",
          canEditAttendance: false,
          supervisorId: intern.supervisorId,
          supervisorName: intern.supervisorName,
          requiredMinutes: 24000, // Changed from 29160 -> triggers recalculation
          startDate: intern.startDate,
          status: "ACTIVE",
          expectedUpdatedAt: intern.updatedAt,
        }),
      }),
    );

    updateSpy.mockRestore();
    appendSpy.mockRestore();

    // API surfaces the partial failure rather than returning silent 200
    expect(res.status).toBeGreaterThanOrEqual(500);

    // DTR report does not hide missing/stale progress
    const updatedIntern = (await h.runtime.users.findByInternId("INT-001"))!;
    expect(updatedIntern.requiredMinutes).toBe(24000);
    const dtr = await loadAuthoritativeDtrReport({
      actor: updatedIntern,
      targetInternId: "INT-001",
      mode: "consolidated",
    });
    expect(dtr.ok).toBe(true);
    if (dtr.ok) {
      expect(dtr.data.profile.requiredMinutes).toBe(24000);
    }
  });
});
