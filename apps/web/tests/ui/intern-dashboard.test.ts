import { afterEach, describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  type AttendanceSession,
  type CorrectionRequest,
  type DailySummary,
  type InternProfile,
  type InternshipProgress,
} from "@hiraiya/core";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  buildInternDashboardViewModel,
  deriveCurrentAttendanceStatus,
  formatHoursAndMinutes,
  loadInternDashboardData,
} from "@/lib/dashboard/intern-dashboard";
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

describe("Phase 8B.1 — Functional Intern Dashboard Data & View-Model", () => {
  it("formats authoritative integer minutes into readable hours and minutes", () => {
    expect(formatHoursAndMinutes(29160).primary).toBe("486 hours");
    expect(formatHoursAndMinutes(480).primary).toBe("8 hours");
    expect(formatHoursAndMinutes(28680).primary).toBe("478 hours");
    expect(formatHoursAndMinutes(60).primary).toBe("1 hour");
    expect(formatHoursAndMinutes(0).primary).toBe("0 hours");
    expect(formatHoursAndMinutes(122).primary).toBe("2h 2m");
  });

  it("consumes authoritative progress, caps recent lists to 5, and excludes sensitive profile fields", () => {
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

    const dailySummaries: DailySummary[] = Array.from({ length: 7 }).map((_, idx) => ({
      summaryId: `INT-DISC-001_2026-12-${String(12 + idx).padStart(2, "0")}`,
      internId: "INT-DISC-001",
      attendanceDate: `2026-12-${String(12 + idx).padStart(2, "0")}`,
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
      dailyRemarks: `Day ${idx + 1}`,
      recalculatedAt: "2026-12-18T17:05:59.863Z",
    }));

    const corrections: CorrectionRequest[] = Array.from({ length: 6 }).map((_, idx) => ({
      requestId: `COR-${idx + 1}`,
      internId: "INT-DISC-001",
      targetSessionId: "SES-1",
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE",
      proposedStartTimestamp: null,
      proposedEndTimestamp: null,
      reason: `Reason number ${idx + 1} with enough characters`,
      status: idx % 2 === 0 ? "APPROVED" : "REJECTED",
      reviewedBy: "SUP-TEST-001",
      reviewNotes: "Reviewed",
      idempotencyKey: `key-${idx + 1}`,
      payloadHash: "hash",
      createdAt: `2026-12-18T1${idx}:00:00.000Z`,
      reviewedAt: `2026-12-18T1${idx}:05:00.000Z`,
    }));

    const vm = buildInternDashboardViewModel({
      profile: SAMPLE_INTERN,
      sessions: [],
      dailySummaries,
      progress,
      corrections,
    });

    expect(vm.metrics.requiredMinutes).toBe(29160);
    expect(vm.metrics.creditedMinutes).toBe(480);
    expect(vm.metrics.remainingMinutes).toBe(28680);
    expect(vm.metrics.completionPercent).toBe(1.6);
    expect(vm.metrics.projectedCompletionDate).toBe("2027-03-22");
    expect(vm.metrics.isCompleted).toBe(false);

    // Identity contains no Discord User ID or email
    expect("discordUserId" in vm.identity).toBe(false);
    expect("email" in vm.identity).toBe(false);

    // Recent lists capped to 5 and sorted newest-first
    expect(vm.recentDailySummaries).toHaveLength(5);
    expect(vm.recentDailySummaries[0]!.attendanceDate).toBe("2026-12-18");
    expect(vm.totalDailySummariesCount).toBe(7);

    expect(vm.recentCorrections).toHaveLength(5);
    expect(vm.recentCorrections[0]!.requestId).toBe("COR-6");
    expect(vm.totalCorrectionsCount).toBe(6);
  });

  it("handles brand-new intern with zero recorded progress cleanly", () => {
    const vm = buildInternDashboardViewModel({
      profile: SAMPLE_INTERN,
      sessions: [],
      dailySummaries: [],
      progress: null,
      corrections: [],
    });

    expect(vm.currentStatus.kind).toBe("NO_ACTIVE_SESSION");
    expect(vm.metrics.requiredMinutes).toBe(29160);
    expect(vm.metrics.creditedMinutes).toBe(0);
    expect(vm.metrics.remainingMinutes).toBe(29160);
    expect(vm.metrics.completionPercent).toBe(0);
    expect(vm.metrics.projectedCompletionDate).toBeNull();
    expect(vm.metrics.hasRecordedProgress).toBe(false);
    expect(vm.recentDailySummaries).toHaveLength(0);
    expect(vm.recentCorrections).toHaveLength(0);
  });

  it("prioritizes FLAGGED_MISSING_OUT > ACTIVE > PENDING_APPROVAL > NO_ACTIVE_SESSION", () => {
    const baseSession: AttendanceSession = {
      sessionId: "SES-1",
      internId: "INT-DISC-001",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T01:00:00.000Z",
      endTimestamp: null,
      durationMinutes: null,
      source: "DISCORD",
      status: "ACTIVE",
      remarks: "",
      idempotencyKey: "k1",
      payloadHash: "h1",
      originalStartTimestamp: "2026-12-18T01:00:00.000Z",
      originalEndTimestamp: null,
      createdAt: "2026-12-18T01:00:00.000Z",
      updatedAt: "2026-12-18T01:00:00.000Z",
    };

    const activeState = deriveCurrentAttendanceStatus([baseSession]);
    expect(activeState.kind).toBe("ACTIVE");
    if (activeState.kind === "ACTIVE") {
      expect(activeState.formattedStartManila).toContain("9:00");
    }

    const flaggedState = deriveCurrentAttendanceStatus([
      baseSession,
      { ...baseSession, sessionId: "SES-FLAG", status: "FLAGGED_MISSING_OUT" },
    ]);
    expect(flaggedState.kind).toBe("FLAGGED_MISSING_OUT");

    const pendingState = deriveCurrentAttendanceStatus([
      {
        ...baseSession,
        sessionId: "SES-PEND",
        endTimestamp: "2026-12-18T05:00:00.000Z",
        durationMinutes: 240,
        status: "PENDING_APPROVAL",
      },
    ]);
    expect(pendingState.kind).toBe("PENDING_APPROVAL");
  });

  it("loads authoritative data for INTERN and returns safe error state on storage outage without fabricating zeros", async () => {
    const h = await setupTestHarness();
    const intern = (await h.runtime.users.findByInternId("INT-001"))!;
    const okRes = await loadInternDashboardData(intern);
    expect(okRes.ok).toBe(true);

    // Non-intern actor rejected
    const supervisor = (await h.runtime.users.findByInternId("SUP-001"))!;
    const deniedRes = await loadInternDashboardData(supervisor);
    expect(deniedRes.ok).toBe(false);

    // Storage outage returns { ok: false } instead of fabricated 0.00h metrics
    h.runtime.attendance.listSessionsByIntern = async () => {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Sheets down",
        statusCode: 503,
      });
    };
    const outageRes = await loadInternDashboardData(intern);
    expect(outageRes.ok).toBe(false);
  });
});
