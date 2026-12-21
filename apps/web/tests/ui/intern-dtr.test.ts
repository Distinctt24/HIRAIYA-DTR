import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  type AttendanceSession,
  type DailySummary,
  type InternProfile,
  type InternshipProgress,
} from "@hiraiya/core";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  buildInternDtrViewModel,
  formatSessionSourceLabel,
  getCurrentManilaMonthKey,
  loadInternDtrData,
  parseDtrPeriodFilter,
} from "@/lib/dashboard/intern-dtr";
import { SheetsDataError } from "@/lib/sheets/errors";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

const SAMPLE_INTERN: InternProfile = {
  internId: "INT-DISC-001",
  discordUserId: "123456789012345678",
  fullName: "Discord Test Intern",
  email: "discord.test.intern@example.invalid",
  school: "Test State University",
  course: "BS Computer Science",
  team: "Takumi",
  role: "INTERN",
  canEditAttendance: false,
  supervisorId: "SUP-TEST-001",
  supervisorName: "Test Supervisor Assigned",
  requiredMinutes: 29160,
  startDate: "2026-12-18",
  status: "ACTIVE",
  createdAt: "2026-12-18T00:00:00.000Z",
  updatedAt: "2026-12-18T00:00:00.000Z",
};

const DEC_18_SUMMARY: DailySummary = {
  summaryId: "INT-DISC-001_2026-12-18",
  internId: "INT-DISC-001",
  attendanceDate: "2026-12-18",
  monthKey: "2026-12",
  completedSessionCount: 2,
  pendingSessionCount: 0,
  flaggedSessionCount: 0,
  rejectedSessionCount: 0,
  totalRenderedMinutes: 542,
  pendingRenderedMinutes: 0,
  breakDeductionMinutes: 60,
  creditedMinutes: 480,
  excessMinutes: 2,
  isWeekend: false,
  isHoliday: false,
  dailyRemarks: "Supervisor remark; Extension remark",
  recalculatedAt: "2026-12-18T17:05:59.863Z",
};

const SUPERVISOR_SESSION: AttendanceSession = {
  sessionId: "SES-b35754cd-d1da-4b3b-afb3-db7533efcbea",
  internId: "INT-DISC-001",
  attendanceDate: "2026-12-18",
  startTimestamp: "2026-12-18T01:00:00.000Z",
  endTimestamp: "2026-12-18T10:00:00.000Z",
  durationMinutes: 540,
  source: "SUPERVISOR_MANUAL",
  status: "ADJUSTED",
  remarks: "Extended shift",
  idempotencyKey: "k-sup",
  payloadHash: "h-sup",
  originalStartTimestamp: "2026-12-18T01:00:00.000Z",
  originalEndTimestamp: "2026-12-18T04:00:00.000Z",
  createdAt: "2026-12-18T17:05:52.042Z",
  updatedAt: "2026-12-18T17:05:56.158Z",
};

const DISCORD_SESSION: AttendanceSession = {
  sessionId: "SES-9be95077-8783-4920-ab91-bb308622b935",
  internId: "INT-DISC-001",
  attendanceDate: "2026-12-18",
  startTimestamp: "2026-12-18T15:50:08.870Z",
  endTimestamp: "2026-12-18T15:53:08.263Z",
  durationMinutes: 2,
  source: "DISCORD",
  status: "ADJUSTED",
  remarks: "Remark-only update",
  idempotencyKey: "k-disc",
  payloadHash: "h-disc",
  originalStartTimestamp: "2026-12-18T15:50:08.870Z",
  originalEndTimestamp: "2026-12-18T15:53:08.263Z",
  createdAt: "2026-12-18T15:50:08.870Z",
  updatedAt: "2026-12-18T16:51:17.591Z",
};

describe("Phase 8B.2 — Personal DTR Filter, View-Model & Authoritative Loader", () => {
  it("parses month/view query parameters strictly and respects Asia/Manila month boundary", () => {
    // 2026-12-31 16:30 UTC is 2027-01-01 00:30 Asia/Manila
    expect(getCurrentManilaMonthKey("2026-12-31T16:30:00.000Z")).toBe("2027-01");
    expect(getCurrentManilaMonthKey("2026-12-18T17:00:00.000Z")).toBe("2026-12");

    // Default (no params) -> current month
    expect(parseDtrPeriodFilter({ currentManilaMonthKey: "2026-12" })).toEqual({
      mode: "month",
      monthKey: "2026-12",
      invalidFilterNotice: null,
    });

    // Valid explicit month
    expect(
      parseDtrPeriodFilter({ month: "2027-01", currentManilaMonthKey: "2026-12" }),
    ).toEqual({
      mode: "month",
      monthKey: "2027-01",
      invalidFilterNotice: null,
    });

    // Explicit All Records
    expect(
      parseDtrPeriodFilter({ view: "all", currentManilaMonthKey: "2026-12" }),
    ).toEqual({
      mode: "all",
      monthKey: null,
      invalidFilterNotice: null,
    });

    // Invalid month (13, 00, malformed) & duplicate arrays safely fall back with notice
    const badMonth = parseDtrPeriodFilter({ month: "2026-13", currentManilaMonthKey: "2026-12" });
    expect(badMonth.monthKey).toBe("2026-12");
    expect(badMonth.invalidFilterNotice).not.toBeNull();

    const dupParams = parseDtrPeriodFilter({
      month: ["2026-12", "2027-01"],
      currentManilaMonthKey: "2026-12",
    });
    expect(dupParams.monthKey).toBe("2026-12");
    expect(dupParams.invalidFilterNotice).not.toBeNull();
  });

  it("distinguishes timestamp-adjusted sessions from remark-only adjustments and preserves chronological order", () => {
    const progress: InternshipProgress = {
      internId: "INT-DISC-001",
      requiredMinutes: 29160,
      totalCreditedMinutes: 480,
      remainingMinutes: 28680,
      completionPercent: 1.6,
      completedDaysCount: 1,
      flaggedSessionsCount: 0,
      projectedCompletionDate: "2027-03-22",
      lastActivityAt: "2026-12-18T15:53:08.263Z",
      recalculatedAt: "2026-12-18T17:05:59.863Z",
    };

    const vm = buildInternDtrViewModel({
      profile: SAMPLE_INTERN,
      // Pass intentionally reversed to verify chronological sorting within the day
      allSessions: [DISCORD_SESSION, SUPERVISOR_SESSION],
      allDailySummaries: [DEC_18_SUMMARY],
      progress,
      filter: { mode: "month", monthKey: "2026-12", invalidFilterNotice: null },
      currentManilaMonthKey: "2026-12",
    });

    expect(vm.periodTotals.totalRenderedMinutes).toBe(542);
    expect(vm.periodTotals.totalBreakDeductionMinutes).toBe(60);
    expect(vm.periodTotals.totalCreditedMinutes).toBe(480);
    expect(vm.periodTotals.totalExcessMinutes).toBe(2);
    expect(vm.days).toHaveLength(1);

    const daySessions = vm.days[0]!.sessions;
    expect(daySessions).toHaveLength(2);

    // Session 1: Supervisor manual (9:00 AM - 6:00 PM, original end 12:00 PM)
    const s1 = daySessions[0]!;
    expect(s1.sessionId).toBe(SUPERVISOR_SESSION.sessionId);
    expect(s1.sourceLabel).toBe("Supervisor Manual");
    expect(s1.durationDisplay).toBe("9h");
    expect(s1.startWasAdjusted).toBe(false);
    expect(s1.endWasAdjusted).toBe(true);
    expect(s1.adjustedWithUnchangedTimestamps).toBe(false);
    expect(s1.originalEndDisplayManila).toContain("12:00");

    // Session 2: Discord remark-only adjustment (2m authoritative duration, timestamps unchanged)
    const s2 = daySessions[1]!;
    expect(s2.sessionId).toBe(DISCORD_SESSION.sessionId);
    expect(s2.sourceLabel).toBe("Discord");
    expect(s2.durationDisplay).toBe("2m");
    expect(s2.startWasAdjusted).toBe(false);
    expect(s2.endWasAdjusted).toBe(false);
    expect(s2.adjustedWithUnchangedTimestamps).toBe(true);

    // No idempotencyKey / payloadHash / discordUserId exposed
    expect("idempotencyKey" in s1).toBe(false);
    expect("payloadHash" in s1).toBe(false);
    expect("discordUserId" in vm.identity).toBe(false);
    expect(formatSessionSourceLabel("CORRECTION_APPROVAL")).toBe("Correction Approval");
  });

  it("handles overnight timestamps, unresolved orphan sessions, empty months, and all-records aggregation", () => {
    const overnightSession: AttendanceSession = {
      ...DISCORD_SESSION,
      sessionId: "SES-OVERNIGHT",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T14:00:00.000Z", // Dec 18 10:00 PM Manila
      endTimestamp: "2026-12-18T18:00:00.000Z", // Dec 19 2:00 AM Manila
      originalStartTimestamp: "2026-12-18T14:00:00.000Z",
      originalEndTimestamp: "2026-12-18T18:00:00.000Z",
      durationMinutes: 240,
      status: "COMPLETED",
    };

    const flaggedOrphan: AttendanceSession = {
      ...DISCORD_SESSION,
      sessionId: "SES-FLAGGED-ORPHAN",
      attendanceDate: "2026-12-19",
      startTimestamp: "2026-12-19T01:00:00.000Z",
      endTimestamp: null,
      originalStartTimestamp: "2026-12-19T01:00:00.000Z",
      originalEndTimestamp: null,
      durationMinutes: null,
      status: "FLAGGED_MISSING_OUT",
    };

    const janSummary: DailySummary = {
      ...DEC_18_SUMMARY,
      summaryId: "INT-DISC-001_2027-01-05",
      attendanceDate: "2027-01-05",
      monthKey: "2027-01",
      completedSessionCount: 1,
      totalRenderedMinutes: 300,
      breakDeductionMinutes: 60,
      creditedMinutes: 240,
      excessMinutes: 0,
    };

    // 1. Overnight & orphan check in Dec 2026
    const decVm = buildInternDtrViewModel({
      profile: SAMPLE_INTERN,
      allSessions: [overnightSession, flaggedOrphan],
      allDailySummaries: [DEC_18_SUMMARY, janSummary],
      progress: null,
      filter: { mode: "month", monthKey: "2026-12", invalidFilterNotice: null },
      currentManilaMonthKey: "2026-12",
    });
    expect(decVm.days[0]!.sessions[0]!.endDisplayManila).toContain("Dec 19");
    expect(decVm.unresolvedOrphanSessions).toHaveLength(1);
    expect(decVm.unresolvedOrphanSessions[0]!.sessionId).toBe("SES-FLAGGED-ORPHAN");

    // 2. Empty month (2026-11) does not silently show Dec 2026
    const emptyMonthVm = buildInternDtrViewModel({
      profile: SAMPLE_INTERN,
      allSessions: [overnightSession],
      allDailySummaries: [DEC_18_SUMMARY, janSummary],
      progress: null,
      filter: { mode: "month", monthKey: "2026-11", invalidFilterNotice: null },
      currentManilaMonthKey: "2026-12",
    });
    expect(emptyMonthVm.days).toHaveLength(0);
    expect(emptyMonthVm.periodTotals.totalCreditedMinutes).toBe(0);
    expect(emptyMonthVm.totalAllTimeSummariesCount).toBe(2);

    // 3. All Records sums across Dec 2026 + Jan 2027 via computeMonthlySummary
    const allVm = buildInternDtrViewModel({
      profile: SAMPLE_INTERN,
      allSessions: [overnightSession],
      allDailySummaries: [DEC_18_SUMMARY, janSummary],
      progress: null,
      filter: { mode: "all", monthKey: null, invalidFilterNotice: null },
      currentManilaMonthKey: "2026-12",
    });
    expect(allVm.periodTotals.label).toBe("All Recorded Periods Totals");
    expect(allVm.periodTotals.totalCreditedMinutes).toBe(720);
    expect(allVm.days).toHaveLength(2);
    expect(allVm.days[0]!.summary.attendanceDate).toBe("2027-01-05");
  });

  it("enforces INTERN role and returns safe error state on storage outage", async () => {
    const h = await setupTestHarness();
    const intern = (await h.runtime.users.findByInternId("INT-001"))!;
    const okRes = await loadInternDtrData({ actor: intern, view: "all" });
    expect(okRes.ok).toBe(true);

    const sup = (await h.runtime.users.findByInternId("SUP-001"))!;
    const deniedRes = await loadInternDtrData({ actor: sup });
    expect(deniedRes.ok).toBe(false);

    h.runtime.attendance.listDailySummaries = async () => {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Sheets unavailable",
        statusCode: 503,
      });
    };
    const errRes = await loadInternDtrData({ actor: intern });
    expect(errRes.ok).toBe(false);
  });

  it("remediates DEF-UAT-01, DEF-UAT-02, and DEF-UAT-03 (period filter, DTR remarks fit, and live export link)", () => {
    const filterSrc = readFileSync(
      resolve(process.cwd(), "src/components/dtr/dtr-period-filter.tsx"),
      "utf8",
    );
    expect(filterSrc).not.toContain("useTransition");
    expect(filterSrc).toContain('href={allRecordsHref}');
    expect(filterSrc).toContain('href={monthlyHref}');
    expect(filterSrc).toContain("setPendingTarget(null)");

    const sharedSrc = readFileSync(
      resolve(process.cwd(), "src/components/dtr/dtr-shared.tsx"),
      "utf8",
    );
    expect(sharedSrc).toContain("dtr-col-remarks border border-surface-border px-1.5 py-1.5 align-top break-words");

    const monthlySrc = readFileSync(
      resolve(process.cwd(), "src/components/dtr/dtr-monthly-document.tsx"),
      "utf8",
    );
    expect(monthlySrc).toContain('className="dtr-print-table w-full border-collapse text-[11px]"');

    const dtrPageSrc = readFileSync(
      resolve(process.cwd(), "src/app/(portal)/intern/dtr/page.tsx"),
      "utf8",
    );
    expect(dtrPageSrc).not.toContain("scheduled for Phase 8E");
    expect(dtrPageSrc).toContain("Print / Export DTR");
  });
});
