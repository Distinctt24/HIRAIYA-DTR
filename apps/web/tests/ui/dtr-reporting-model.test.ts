import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttendanceSession, HolidayEntry } from "@hiraiya/core";
import { GET as getDtrApi } from "@/app/api/dtr/[internId]/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import { loadAuthoritativeDtrReport } from "@/lib/dtr/load-dtr-report";
import { isValidDtrMonthKey } from "@/lib/dtr/reporting-model";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

const CALENDAR_FIXTURE: HolidayEntry[] = [
  { holidayDate: "2026-12-24", name: "HIRAIYA Non-Working Day", type: "OFF" },
  { holidayDate: "2026-12-25", name: "Christmas Day", type: "OFF" },
  { holidayDate: "2026-12-30", name: "Rizal Day", type: "OFF" },
  { holidayDate: "2026-12-31", name: "HIRAIYA Non-Working Day", type: "OFF" },
  { holidayDate: "2027-01-01", name: "New Year's Day", type: "OFF" },
  { holidayDate: "2027-02-25", name: "EDSA Anniversary", type: "WORKING" },
  { holidayDate: "2027-03-10", name: "Eid'l Fitr (Tentative)", type: "OFF" },
];

describe("Phase 8E.1 — Authoritative DTR Reporting Data Model & Authorization (Offline)", () => {
  it("enforces complete DTR authorization matrix on both GET /api/dtr/[internId] and server loader with zero repository mutations", async () => {
    const h = await setupTestHarness();
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    const sup2 = (await h.runtime.users.findByInternId("SUP-002"))!;
    const adm1 = (await h.runtime.users.findByInternId("ADM-001"))!;

    const int1Cookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const sup2Cookie = await h.mintSessionCookie("SUP-002", "D-SUP-2");
    const adm1Cookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    // 1. Unauthenticated API -> 401
    expect(
      (
        await getDtrApi(new Request("http://localhost:3000/api/dtr/INT-001?mode=consolidated"), {
          params: Promise.resolve({ internId: "INT-001" }),
        })
      ).status,
    ).toBe(401);

    // 2. INTERN own allowed (200), foreign denied (403); SUP-001 assigned allowed (200), SUP-002 unassigned denied (403); ADMIN allowed (200)
    const callApi = (internId: string, cookie: string, qs = "mode=consolidated") =>
      getDtrApi(new Request(`http://localhost:3000/api/dtr/${internId}?${qs}`, { headers: { cookie } }), {
        params: Promise.resolve({ internId }),
      });

    expect((await callApi("INT-001", int1Cookie)).status).toBe(200);
    expect((await callApi("INT-002", int1Cookie)).status).toBe(403);
    expect((await callApi("INT-001", sup1Cookie)).status).toBe(200);
    expect((await callApi("INT-001", sup2Cookie)).status).toBe(403);
    expect((await callApi("INT-001", adm1Cookie)).status).toBe(200);
    expect((await callApi("INT-NO-SUCH", adm1Cookie)).status).toBe(404);
    expect((await callApi("INT-NO-SUCH", sup1Cookie)).status).toBe(403);

    // 3. Invalid month parameter rejected
    expect(isValidDtrMonthKey("2026-13")).toBe(false);
    expect(isValidDtrMonthKey("2026-12")).toBe(true);
    expect((await callApi("INT-001", int1Cookie, "mode=monthly&month=not-a-month")).status).toBe(400);

    // 4. Server loader RBAC + zero repository writes
    const writeSpies = [
      vi.spyOn(h.runtime.attendance, "appendSession"),
      vi.spyOn(h.runtime.attendance, "updateSession"),
      vi.spyOn(h.runtime.attendance, "upsertProgress"),
      vi.spyOn(h.runtime.attendance, "replaceDailySummariesForIntern"),
    ];

    expect((await loadAuthoritativeDtrReport({ actor: { ...int1, status: "INACTIVE" }, targetInternId: "INT-001", mode: "consolidated" })).ok).toBe(false);
    expect((await loadAuthoritativeDtrReport({ actor: int1, targetInternId: "INT-002", mode: "consolidated" })).ok).toBe(false);
    expect((await loadAuthoritativeDtrReport({ actor: sup2, targetInternId: "INT-001", mode: "consolidated" })).ok).toBe(false);
    expect((await loadAuthoritativeDtrReport({ actor: int1, targetInternId: "INT-001", mode: "monthly", monthKey: "2026-13" })).ok).toBe(false);
    expect((await loadAuthoritativeDtrReport({ actor: sup1, targetInternId: "INT-001", mode: "consolidated" })).ok).toBe(true);
    expect((await loadAuthoritativeDtrReport({ actor: adm1, targetInternId: "INT-001", mode: "consolidated" })).ok).toBe(true);

    // Reassign INT-001 -> SUP-001 immediately denied on loader
    await h.runtime.users.upsertUser({ ...int1, supervisorId: "SUP-002", supervisorName: "Supervisor Two" });
    expect((await loadAuthoritativeDtrReport({ actor: sup1, targetInternId: "INT-001", mode: "consolidated" })).ok).toBe(false);

    for (const spy of writeSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it("builds accurate monthly & consolidated reports with multi-session daily subtotals, status integrity, and privacy boundaries", async () => {
    const h = await setupTestHarness();
    await h.runtime.holidays.saveAll(CALENDAR_FIXTURE);
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;

    // Seed multi-session day on 2026-12-18 (2 sessions: 180m + 390m = 570m -> 60m break once -> 480m credited, 30m excess)
    // Plus cross-month overnight session on 2026-12-31 22:00 Manila -> 2027-01-01 03:00 Manila (attributed to 2026-12-31, OFF holiday -> PENDING_APPROVAL 0 credit)
    // Plus regular Jan 2027 session on 2027-01-04 (540m -> 480m credited)
    // Plus VOIDED session on 2027-01-05 (0 credit)
    // Plus session beyond planned March 16 date on 2027-03-18 (540m -> 480m credited)
    const sessions: AttendanceSession[] = [
      {
        sessionId: "SES-DTR-1",
        internId: "INT-001",
        attendanceDate: "2026-12-18",
        startTimestamp: "2026-12-18T01:00:00.000Z", // 09:00 Manila
        endTimestamp: "2026-12-18T04:00:00.000Z", // 12:00 Manila (180m)
        durationMinutes: 180,
        source: "DISCORD",
        status: "COMPLETED",
        remarks: "Morning shift",
        idempotencyKey: "secret-idem-1",
        payloadHash: "secret-hash-1",
        originalStartTimestamp: "2026-12-18T01:00:00.000Z",
        originalEndTimestamp: "2026-12-18T04:00:00.000Z",
        createdAt: "2026-12-18T01:00:00.000Z",
        updatedAt: "2026-12-18T04:00:00.000Z",
      },
      {
        sessionId: "SES-DTR-2",
        internId: "INT-001",
        attendanceDate: "2026-12-18",
        startTimestamp: "2026-12-18T05:00:00.000Z", // 13:00 Manila
        endTimestamp: "2026-12-18T11:30:00.000Z", // 19:30 Manila (390m)
        durationMinutes: 390,
        source: "DISCORD",
        status: "COMPLETED",
        remarks: "Afternoon shift",
        idempotencyKey: "secret-idem-2",
        originalStartTimestamp: "2026-12-18T05:00:00.000Z",
        originalEndTimestamp: "2026-12-18T11:30:00.000Z",
        createdAt: "2026-12-18T05:00:00.000Z",
        updatedAt: "2026-12-18T11:30:00.000Z",
      },
      {
        sessionId: "SES-DTR-OVN",
        internId: "INT-001",
        attendanceDate: "2026-12-31",
        startTimestamp: "2026-12-31T14:00:00.000Z", // 22:00 Manila Dec 31
        endTimestamp: "2026-12-31T19:00:00.000Z", // 03:00 Manila Jan 1 (300m)
        durationMinutes: 300,
        source: "DISCORD",
        status: "PENDING_APPROVAL",
        remarks: "Overnight holiday pending",
        idempotencyKey: "secret-idem-ovn",
        originalStartTimestamp: "2026-12-31T14:00:00.000Z",
        originalEndTimestamp: "2026-12-31T19:00:00.000Z",
        createdAt: "2026-12-31T14:00:00.000Z",
        updatedAt: "2026-12-31T19:00:00.000Z",
      },
      {
        sessionId: "SES-DTR-JAN",
        internId: "INT-001",
        attendanceDate: "2027-01-04",
        startTimestamp: "2027-01-04T01:00:00.000Z",
        endTimestamp: "2027-01-04T10:00:00.000Z",
        durationMinutes: 540,
        source: "DISCORD",
        status: "COMPLETED",
        remarks: "Jan regular day",
        idempotencyKey: "secret-idem-jan",
        originalStartTimestamp: "2027-01-04T01:00:00.000Z",
        originalEndTimestamp: "2027-01-04T10:00:00.000Z",
        createdAt: "2027-01-04T01:00:00.000Z",
        updatedAt: "2027-01-04T10:00:00.000Z",
      },
      {
        sessionId: "SES-DTR-VOID",
        internId: "INT-001",
        attendanceDate: "2027-01-05",
        startTimestamp: "2027-01-05T01:00:00.000Z",
        endTimestamp: "2027-01-05T04:00:00.000Z",
        durationMinutes: 180,
        source: "DISCORD",
        status: "VOIDED",
        remarks: "Voided session",
        idempotencyKey: "secret-idem-void",
        originalStartTimestamp: "2027-01-05T01:00:00.000Z",
        originalEndTimestamp: "2027-01-05T04:00:00.000Z",
        createdAt: "2027-01-05T01:00:00.000Z",
        updatedAt: "2027-01-05T04:00:00.000Z",
      },
      {
        sessionId: "SES-DTR-POST-MAR16",
        internId: "INT-001",
        attendanceDate: "2027-03-18",
        startTimestamp: "2027-03-18T01:00:00.000Z",
        endTimestamp: "2027-03-18T10:00:00.000Z",
        durationMinutes: 540,
        source: "DISCORD",
        status: "COMPLETED",
        remarks: "Attendance beyond planned Mar 16",
        idempotencyKey: "secret-idem-mar18",
        originalStartTimestamp: "2027-03-18T01:00:00.000Z",
        originalEndTimestamp: "2027-03-18T10:00:00.000Z",
        createdAt: "2027-03-18T01:00:00.000Z",
        updatedAt: "2027-03-18T10:00:00.000Z",
      },
    ];
    for (const s of sessions) await h.runtime.attendance.appendSession(s);
    await h.runtime.dataService.recalculateInternSummaries("INT-001", "2027-03-18T11:00:00.000Z");

    // 1. Monthly report (2026-12): scoped strictly to Dec 2026 (480m credited), while overallProgress shows 1,440m
    const decReport = await loadAuthoritativeDtrReport({
      actor: int1,
      targetInternId: "INT-001",
      mode: "monthly",
      monthKey: "2026-12",
    });
    expect(decReport.ok).toBe(true);
    if (!decReport.ok) return;

    expect(decReport.data.period.mode).toBe("monthly");
    expect(decReport.data.periodTotals.scope).toBe("SELECTED_MONTH");
    expect(decReport.data.periodTotals.totalCreditedMinutes).toBe(480); // Dec only!
    expect(decReport.data.overallProgress.totalCreditedMinutes).toBe(1440); // Dec + Jan + Mar overall!
    expect(decReport.data.integrity.hasUnresolvedSessionsInPeriod).toBe(true); // Dec 31 PENDING_APPROVAL

    // Multi-session day check: 2 sessions on 2026-12-18, single day subtotal (60m break, 480m credited, 30m excess)
    const dec18 = decReport.data.days.find((d) => d.attendanceDate === "2026-12-18")!;
    expect(dec18.sessions).toHaveLength(2);
    expect(dec18.summary?.breakDeductionMinutes).toBe(60);
    expect(dec18.summary?.creditedMinutes).toBe(480);
    expect(dec18.summary?.excessMinutes).toBe(30);

    // Dec 31 overnight stays in Dec 2026, PENDING_APPROVAL countsTowardCredit = false, holidayContext = OFF
    const dec31 = decReport.data.days.find((d) => d.attendanceDate === "2026-12-31")!;
    expect(dec31.sessions[0]!.countsTowardCredit).toBe(false);
    expect(dec31.holidayContext?.type).toBe("OFF");

    // 2. Empty month (2027-02): 0 days, 0 period credits, no fabricated sessions
    const febEmpty = await loadAuthoritativeDtrReport({
      actor: int1,
      targetInternId: "INT-001",
      mode: "monthly",
      monthKey: "2027-02",
    });
    expect(febEmpty.ok).toBe(true);
    if (febEmpty.ok) {
      expect(febEmpty.data.days).toHaveLength(0);
      expect(febEmpty.data.periodTotals.totalCreditedMinutes).toBe(0);
    }

    // 3. Consolidated report: includes Dec 2026, Jan 2027, Mar 2027 (including Mar 18 beyond planned Mar 16!), VOIDED = 0 credit
    const consolidated = await loadAuthoritativeDtrReport({
      actor: int1,
      targetInternId: "INT-001",
      mode: "consolidated",
    });
    expect(consolidated.ok).toBe(true);
    if (!consolidated.ok) return;

    expect(consolidated.data.monthlySections.map((m) => m.monthKey)).toEqual([
      "2026-12",
      "2027-01",
      "2027-03",
    ]);
    expect(consolidated.data.periodTotals.totalCreditedMinutes).toBe(1440);
    expect(consolidated.data.integrity.status).toBe("VERIFIED_CONSISTENT");
    expect(consolidated.data.certification.isSigned).toBe(false);
    expect(consolidated.data.certification.supervisorSignatoryName).toBe(int1.supervisorName);

    // Privacy check: zero Discord IDs, emails, idempotency keys, or payload hashes in serialized report
    const serialized = JSON.stringify(consolidated.data);
    expect(serialized).not.toContain("D-INT-1");
    expect(serialized).not.toContain("secret-idem-");
    expect(serialized).not.toContain("secret-hash-");
    expect(serialized).not.toContain("idempotencyKey");
    expect(serialized).not.toContain("payloadHash");
  });

  it("flags missing DailySummary, missing InternshipProgress, missing supervisor, and repository failures without fabricating zero hours", async () => {
    const h = await setupTestHarness();
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;
    // Remove supervisor assignment on INT-001 to verify missing supervisor signatory handling
    await h.runtime.users.upsertUser({ ...int1, supervisorId: undefined, supervisorName: "" });

    // Append a COMPLETED session WITHOUT running recalculateInternSummaries (simulates missing DailySummary & missing InternshipProgress)
    await h.runtime.attendance.appendSession({
      sessionId: "SES-UNSYNCED",
      internId: "INT-001",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T01:00:00.000Z",
      endTimestamp: "2026-12-18T10:00:00.000Z",
      durationMinutes: 540,
      source: "DISCORD",
      status: "COMPLETED",
      remarks: "Unsynced session",
      idempotencyKey: "unsynced-1",
      originalStartTimestamp: "2026-12-18T01:00:00.000Z",
      originalEndTimestamp: "2026-12-18T10:00:00.000Z",
      createdAt: "2026-12-18T01:00:00.000Z",
      updatedAt: "2026-12-18T10:00:00.000Z",
    });

    const refreshedInt1 = (await h.runtime.users.findByInternId("INT-001"))!;
    const res = await loadAuthoritativeDtrReport({
      actor: refreshedInt1,
      targetInternId: "INT-001",
      mode: "consolidated",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data.integrity.status).toBe("RECONCILIATION_REQUIRED");
    expect(res.data.days[0]!.hasMissingSummary).toBe(true);
    expect(res.data.overallProgress.status).toBe("MISSING_PROGRESS_RECORD");
    expect(res.data.overallProgress.totalCreditedMinutes).toBeNull(); // never fabricated as 0!
    expect(res.data.certification.supervisorAssignmentMissing).toBe(true);
    expect(res.data.certification.supervisorSignatoryName).toBeNull();

    // Repository failure -> unavailable
    vi.spyOn(h.runtime.attendance, "listSessionsByIntern").mockRejectedValueOnce(new Error("Sheets 503"));
    const failed = await loadAuthoritativeDtrReport({
      actor: refreshedInt1,
      targetInternId: "INT-001",
      mode: "consolidated",
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.reason).toBe("unavailable");
  });
});
