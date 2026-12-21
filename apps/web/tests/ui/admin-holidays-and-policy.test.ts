import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ATTENDANCE_POLICY, type AttendanceSession, type HolidayEntry } from "@hiraiya/core";
import { GET as getHolidays, PUT as putHolidays } from "@/app/api/admin/holidays/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  ADMIN_HOLIDAYS_CSRF_HEADER_NAME,
  ADMIN_HOLIDAYS_CSRF_HEADER_VALUE,
  DEFAULT_ADMIN_HOLIDAY_FILTERS,
  canEditHolidayDraft,
  computeHolidayChangeSummary,
  createInitialHolidayUiState,
  doesCalendarMatchSubmitted,
  filterAdminHolidays,
  submitSaveHolidays,
  toHolidaySavePayload,
  transitionHolidayCalendarRefreshed,
  transitionHolidayCancelDiscard,
  transitionHolidayConfirmDiscard,
  transitionHolidayOutcome,
  transitionHolidayRequestDiscard,
  transitionHolidayStart,
  validateHolidayDraftEntry,
} from "@/lib/admin/holidays";
import {
  buildAuthoritativePolicyRows,
  loadAdminHolidaysPageData,
} from "@/lib/dashboard/admin-holidays";
import { computeCalendarRevision } from "@/lib/sheets/admin-audit";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 8D.3 — Functional Holiday Management & Attendance Policy Visibility (Offline)", () => {
  it("enforces ADMIN authorization, CSRF, leap-year/calendar date & duplicate validation, and preserves unchanged metadata", async () => {
    const h = await setupTestHarness();
    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    const seedHolidays: HolidayEntry[] = [
      {
        holidayDate: "2026-12-25",
        name: "Christmas Day",
        type: "OFF",
        notes: "Regular Holiday",
        updatedBy: "SEED-ADMIN",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        holidayDate: "2027-01-01",
        name: "New Year's Day",
        type: "OFF",
        updatedBy: "SEED-ADMIN",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    await h.runtime.holidays.saveAll(seedHolidays);

    const callPut = (headers: Record<string, string>, body: unknown) =>
      putHolidays(
        new Request("http://localhost:3000/api/admin/holidays", {
          method: "PUT",
          headers,
          body: JSON.stringify(body),
        }),
      );

    // Category A: Unauthenticated -> 401; INTERN -> 403; SUPERVISOR GET allowed (200) but PUT denied (403); missing CSRF -> 403
    expect((await getHolidays(new Request("http://localhost:3000/api/admin/holidays"))).status).toBe(401);
    expect(
      (
        await callPut(
          {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            [ADMIN_HOLIDAYS_CSRF_HEADER_NAME]: ADMIN_HOLIDAYS_CSRF_HEADER_VALUE,
          },
          { holidays: [] },
        )
      ).status,
    ).toBe(401);
    expect(
      (await getHolidays(new Request("http://localhost:3000/api/admin/holidays", { headers: { cookie: internCookie } }))).status,
    ).toBe(403);
    expect((await callPut(h.browserHeaders(internCookie), { holidays: [] })).status).toBe(403);
    expect(
      (await getHolidays(new Request("http://localhost:3000/api/admin/holidays", { headers: { cookie: sup1Cookie } }))).status,
    ).toBe(200);
    expect((await callPut(h.browserHeaders(sup1Cookie), { holidays: [] })).status).toBe(403);
    expect(
      (
        await callPut(
          { "content-type": "application/json", cookie: adminCookie, origin: "http://localhost:3000" },
          { holidays: [] },
        )
      ).status,
    ).toBe(403);

    // Category C: Invalid calendar date (non-leap Feb 29, Feb 30), duplicate dates, unexpected fields -> 400
    expect(
      (
        await callPut(h.browserHeaders(adminCookie), {
          holidays: [{ holidayDate: "2026-02-29", name: "Invalid Non-Leap", type: "OFF" }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await callPut(h.browserHeaders(adminCookie), {
          holidays: [
            { holidayDate: "2026-12-25", name: "Dup 1", type: "OFF" },
            { holidayDate: "2026-12-25", name: "Dup 2", type: "WORKING" },
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await callPut(h.browserHeaders(adminCookie), {
          holidays: [{ holidayDate: "2028-02-29", name: "Leap Day", type: "OFF", updatedBy: "SPOOF" }],
        })
      ).status,
    ).toBe(400);

    // Valid PUT: leap day 2028-02-29 added with formula-like name, 2026-12-25 unchanged, 2027-01-01 preserved
    const initialCalVersion = computeCalendarRevision(await h.runtime.holidays.listAll());
    const saveRes = await callPut(h.browserHeaders(adminCookie), {
      holidays: [
        { holidayDate: "2026-12-25", name: "Christmas Day", type: "OFF", notes: "Regular Holiday" },
        { holidayDate: "2027-01-01", name: "New Year's Day", type: "OFF" },
        { holidayDate: "2028-02-29", name: "=HYPERLINK(\"x\") Leap Day", type: "WORKING", notes: "Leap year test" },
      ],
      expectedCalendarVersion: initialCalVersion,
    });
    expect(saveRes.status).toBe(200);

    const stored = await h.runtime.holidays.listAll();
    expect(stored).toHaveLength(3);
    // Unchanged record preserved original updatedBy / updatedAt
    const xmas = stored.find((x) => x.holidayDate === "2026-12-25")!;
    expect(xmas.updatedBy).toBe("SEED-ADMIN");
    expect(xmas.updatedAt).toBe("2026-01-01T00:00:00.000Z");
    // Newly added record stamped with authoritative server actor ADM-001 & formula escaped/unescaped cleanly
    const leap = stored.find((x) => x.holidayDate === "2028-02-29")!;
    expect(leap.updatedBy).toBe("ADM-001");
    expect(leap.name).toBe('=HYPERLINK("x") Leap Day');

    // Category B & G: Loader RBAC, zero-write read, unavailable handling, and POL-01..POL-11 read-only visibility
    const adminProfile = (await h.runtime.users.findByInternId("ADM-001"))!;
    expect((await loadAdminHolidaysPageData({ ...adminProfile, status: "INACTIVE" })).ok).toBe(false);
    const saveSpy = vi.spyOn(h.runtime.holidays, "saveAll");
    const loaded = await loadAdminHolidaysPageData(adminProfile);
    expect(loaded.ok).toBe(true);
    expect(saveSpy).not.toHaveBeenCalled();
    if (loaded.ok) {
      expect(loaded.data.holidays).toHaveLength(3);
      expect(filterAdminHolidays(loaded.data.holidays, { ...DEFAULT_ADMIN_HOLIDAY_FILTERS, year: "2028" })).toHaveLength(1);
      expect(filterAdminHolidays(loaded.data.holidays, { ...DEFAULT_ADMIN_HOLIDAY_FILTERS, type: "WORKING" })).toHaveLength(1);
      expect(loaded.data.policies).toHaveLength(11);
      expect(loaded.data.policies[0]!.id).toBe("POL-01");
      expect(loaded.data.policies[10]!.id).toBe("POL-11");
      expect(loaded.data.policyConfigStatus).toBe(DEFAULT_ATTENDANCE_POLICY.status);
    }
    vi.spyOn(h.runtime.holidays, "listAll").mockRejectedValueOnce(new Error("Sheets 503"));
    const unavailable = await loadAdminHolidaysPageData(adminProfile);
    expect(unavailable.ok).toBe(false);
    if (!unavailable.ok) expect(unavailable.reason).toBe("unavailable");
  });

  it("verifies actual historical attendance behavior on holiday changes and documents recalculation semantics", async () => {
    const h = await setupTestHarness();
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    // Seed an existing COMPLETED weekday session on 2026-12-18 (Friday, 540m -> 480m credited)
    const weekdaySession: AttendanceSession = {
      sessionId: "SES-HIST-1",
      internId: "INT-001",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T01:00:00.000Z",
      endTimestamp: "2026-12-18T10:00:00.000Z",
      durationMinutes: 540,
      source: "DISCORD",
      status: "COMPLETED",
      remarks: "Existing completed weekday shift",
      idempotencyKey: "hist-1",
      originalStartTimestamp: "2026-12-18T01:00:00.000Z",
      originalEndTimestamp: "2026-12-18T10:00:00.000Z",
      createdAt: "2026-12-18T01:00:00.000Z",
      updatedAt: "2026-12-18T10:00:00.000Z",
    };
    await h.runtime.attendance.appendSession(weekdaySession);
    await h.runtime.dataService.recalculateInternSummaries("INT-001", "2026-12-18T11:00:00.000Z");

    const beforeSummary = (await h.runtime.attendance.listDailySummaries("INT-001")).find(
      (d) => d.attendanceDate === "2026-12-18",
    )!;
    expect(beforeSummary.isHoliday).toBe(false);
    expect(beforeSummary.creditedMinutes).toBe(480);

    // 1. Add past-date OFF holiday on 2026-12-18 via PUT /api/admin/holidays
    const histCalVersion = computeCalendarRevision(await h.runtime.holidays.listAll());
    const putPastOff = await putHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({
          holidays: [{ holidayDate: "2026-12-18", name: "Retroactive Holiday Test", type: "OFF" }],
          expectedCalendarVersion: histCalVersion,
        }),
      }),
    );
    expect(putPastOff.status).toBe(200);

    // Immediately after PUT, existing Daily Summary and session status are NOT retroactively mutated
    const immediateAfterPut = (await h.runtime.attendance.listDailySummaries("INT-001")).find(
      (d) => d.attendanceDate === "2026-12-18",
    )!;
    expect(immediateAfterPut.isHoliday).toBe(false);
    expect(immediateAfterPut.creditedMinutes).toBe(480);

    // 2. Observed actual backend behavior: if a subsequent recalculation runs for INT-001,
    //    `computeAllDailySummaries` re-evaluates 2026-12-18 against the new OFF holiday list under POL-08,
    //    setting `isHoliday: true` and dropping unapproved COMPLETED session credit from 480 -> 0.
    //    (Tracked as a pre-production / management policy governance item — business policy untouched.)
    await h.runtime.dataService.recalculateInternSummaries("INT-001", "2026-12-18T12:00:00.000Z");
    const afterRecalc = (await h.runtime.attendance.listDailySummaries("INT-001")).find(
      (d) => d.attendanceDate === "2026-12-18",
    )!;
    expect(afterRecalc.isHoliday).toBe(true);
    expect(afterRecalc.creditedMinutes).toBe(0);

    // 3. Switching OFF -> WORKING restores isHoliday: false & creditedMinutes: 480 on subsequent recalculation
    const workingCalVer = computeCalendarRevision(await h.runtime.holidays.listAll());
    await putHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({
          holidays: [{ holidayDate: "2026-12-18", name: "Retroactive Holiday Test", type: "WORKING" }],
          expectedCalendarVersion: workingCalVer,
        }),
      }),
    );
    await h.runtime.dataService.recalculateInternSummaries("INT-001", "2026-12-18T12:05:00.000Z");
    const afterWorking = (await h.runtime.attendance.listDailySummaries("INT-001")).find(
      (d) => d.attendanceDate === "2026-12-18",
    )!;
    expect(afterWorking.isHoliday).toBe(false);
    expect(afterWorking.creditedMinutes).toBe(480);
  });

  it("verifies full-calendar preservation outside filters, change summary, concurrent saves, and uncertain-outcome reconciliation", async () => {
    const h = await setupTestHarness();
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    const saved = [
      { holidayDate: "2026-06-12", name: "Independence Day", type: "OFF" as const, notes: "", updatedBy: "ADM-001", updatedAt: "2026-01-01T00:00:00.000Z", updatedAtManila: "Jan 1, 2026" },
      { holidayDate: "2027-01-01", name: "New Year's Day", type: "OFF" as const, notes: "", updatedBy: "ADM-001", updatedAt: "2026-01-01T00:00:00.000Z", updatedAtManila: "Jan 1, 2026" },
    ];
    const draft = [
      ...saved,
      { holidayDate: "2026-11-30", name: "Bonifacio Day", type: "OFF" as const, notes: "Added", updatedBy: null, updatedAt: null, updatedAtManila: null },
    ];

    // Filtering by 2026 only displays 2026 rows, while toHolidaySavePayload preserves 2027-01-01
    expect(filterAdminHolidays(draft, { ...DEFAULT_ADMIN_HOLIDAY_FILTERS, year: "2026" })).toHaveLength(2);
    const fullPayload = toHolidaySavePayload(draft);
    expect(fullPayload).toHaveLength(3);
    expect(fullPayload.some((e) => e.holidayDate === "2027-01-01")).toBe(true);

    const summary = computeHolidayChangeSummary(saved, draft);
    expect(summary.added).toHaveLength(1);
    expect(summary.modified).toHaveLength(0);
    expect(summary.removed).toHaveLength(0);
    expect(summary.unchangedCount).toBe(2);
    expect(summary.hasChanges).toBe(true);

    // Duplicate date validation in draft helper
    expect(
      validateHolidayDraftEntry(
        { holidayDate: "2026-06-12", name: "Duplicate", type: "OFF", notes: "" },
        saved,
        null,
      ).ok,
    ).toBe(false);

    // Concurrent PUT calls with same expectedCalendarVersion serialized under withGlobalLock:
    // first succeeds (200), second stale writer cleanly rejected (409 CONFLICT) without corruption
    const startCalVer = computeCalendarRevision(await h.runtime.holidays.listAll());
    const [p1, p2] = await Promise.all([
      putHolidays(
        new Request("http://localhost:3000/api/admin/holidays", {
          method: "PUT",
          headers: h.browserHeaders(adminCookie),
          body: JSON.stringify({ holidays: fullPayload, expectedCalendarVersion: startCalVer }),
        }),
      ),
      putHolidays(
        new Request("http://localhost:3000/api/admin/holidays", {
          method: "PUT",
          headers: h.browserHeaders(adminCookie),
          body: JSON.stringify({ holidays: fullPayload, expectedCalendarVersion: startCalVer }),
        }),
      ),
    ]);
    expect([p1.status, p2.status].sort()).toEqual([200, 409]);
    expect(await h.runtime.holidays.listAll()).toHaveLength(3);

    // Uncertain-outcome recovery state machine & reconciliation match check
    const netErr = await submitSaveHolidays({
      holidays: fullPayload,
      fetchImpl: async () => {
        throw new Error("Network reset");
      },
    });
    expect(netErr.kind).toBe("uncertain_network");

    const malformed = await submitSaveHolidays({
      holidays: fullPayload,
      fetchImpl: async () => new Response("bad-json", { status: 200 }),
    });
    expect(malformed.kind).toBe("uncertain_malformed_success");

    let state = createInitialHolidayUiState();
    expect(canEditHolidayDraft(state)).toBe(true);
    state = transitionHolidayStart(state, fullPayload);
    expect(canEditHolidayDraft(state)).toBe(false);
    state = transitionHolidayOutcome(fullPayload, malformed);
    expect(state.phase).toBe("uncertain_outcome");
    expect(canEditHolidayDraft(state)).toBe(false);
    state = transitionHolidayCalendarRefreshed(state);
    if (state.phase === "uncertain_outcome") {
      expect(state.calendarRefreshed).toBe(true);
      expect(doesCalendarMatchSubmitted(draft, state.submittedEntries)).toBe(true);
    }
    state = transitionHolidayRequestDiscard(state);
    state = transitionHolidayCancelDiscard(state);
    expect(state.phase).toBe("uncertain_outcome");
    state = transitionHolidayRequestDiscard(state);
    state = transitionHolidayConfirmDiscard(state);
    expect(state.phase).toBe("idle");

    // Policy rows integrity check (POL-01..POL-05 Confirmed, POL-06..POL-11 Provisional)
    const policies = buildAuthoritativePolicyRows();
    expect(policies.filter((p) => p.approvalStatus === "CONFIRMED")).toHaveLength(5);
    expect(policies.filter((p) => p.approvalStatus === "PROVISIONAL_MVP")).toHaveLength(6);
  });
});
