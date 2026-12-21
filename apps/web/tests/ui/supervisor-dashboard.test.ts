import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttendanceSession, DailySummary, InternProfile, InternshipProgress } from "@hiraiya/core";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
  filterSupervisorDirectory,
  loadSupervisorDashboardData,
  loadSupervisorInternDetailData,
} from "@/lib/dashboard/supervisor-dashboard";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 8C.1 — Read-Only Supervisor Dashboard, Directory, Filtering, Details & Mutation Safety (Offline)", () => {
  it("enforces strict supervisor role, active status, assignment scoping, live reassignment, and zero cross-supervisor leakage", async () => {
    const h = await setupTestHarness();
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    const sup2 = (await h.runtime.users.findByInternId("SUP-002"))!;
    const intern1 = (await h.runtime.users.findByInternId("INT-001"))!;
    const admin1 = (await h.runtime.users.findByInternId("ADM-001"))!;

    // 1. Intern & Admin denied by supervisor loaders
    expect((await loadSupervisorDashboardData(intern1)).ok).toBe(false);
    expect((await loadSupervisorDashboardData(admin1)).ok).toBe(false);
    expect((await loadSupervisorInternDetailData(intern1, "INT-001")).ok).toBe(false);
    expect((await loadSupervisorInternDetailData(admin1, "INT-001")).ok).toBe(false);

    // 2. Disabled supervisor denied
    const disabledSup: InternProfile = { ...sup1, status: "INACTIVE" };
    expect((await loadSupervisorDashboardData(disabledSup)).ok).toBe(false);
    expect((await loadSupervisorInternDetailData(disabledSup, "INT-001")).ok).toBe(false);

    // 3. SUP-001 sees ONLY assigned interns (INT-001 & INT-DISABLED, never INT-002 assigned to SUP-002)
    const dash1 = await loadSupervisorDashboardData(sup1);
    expect(dash1.ok).toBe(true);
    if (dash1.ok) {
      expect(dash1.data.interns.map((i) => i.internId).sort()).toEqual(["INT-001", "INT-DISABLED"]);
      // Never leaks emails or raw Discord IDs into view model
      const serialized = JSON.stringify(dash1.data);
      expect(serialized).not.toContain("D-INT-1");
      expect(serialized).not.toContain("INT-002");
    }

    // 4. Foreign intern & nonexistent intern denied BEFORE loading attendance/corrections
    const listSessionsSpy = vi.spyOn(h.runtime.attendance, "listSessionsByIntern");
    const foreignRes = await loadSupervisorInternDetailData(sup1, "INT-002");
    expect(foreignRes.ok).toBe(false);
    if (!foreignRes.ok) expect(foreignRes.reason).toBe("forbidden");

    const unknownRes = await loadSupervisorInternDetailData(sup1, "INT-UNKNOWN-999");
    expect(unknownRes.ok).toBe(false);
    if (!unknownRes.ok) expect(unknownRes.reason).toBe("forbidden");
    expect(listSessionsSpy).not.toHaveBeenCalled();

    // 5. Unassigned supervisor gets genuine empty roster
    const emptySup: InternProfile = {
      ...sup2,
      internId: "SUP-EMPTY",
      discordUserId: "D-SUP-EMPTY",
      fullName: "Unassigned Supervisor",
    };
    await h.runtime.users.upsertUser(emptySup);
    const emptyDash = await loadSupervisorDashboardData(emptySup);
    expect(emptyDash.ok).toBe(true);
    if (emptyDash.ok) {
      expect(emptyDash.data.metrics.totalAssignedInterns).toBe(0);
      expect(emptyDash.data.interns).toEqual([]);
    }

    // 6. Live assignment change immediately revokes SUP-001 access to INT-001 and grants SUP-002
    await h.runtime.users.upsertUser({ ...intern1, supervisorId: "SUP-002", supervisorName: sup2.fullName });
    expect((await loadSupervisorInternDetailData(sup1, "INT-001")).ok).toBe(false);
    expect((await loadSupervisorInternDetailData(sup2, "INT-001")).ok).toBe(true);
  });

  it("computes accurate cohort metrics, distinguishes active accounts vs timed-in interns, handles 0-hour & completed interns, and surfaces storage errors without fabricated metrics", async () => {
    const h = await setupTestHarness();
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    const now = "2026-12-21T02:00:00.000Z";

    // Add 2 more interns under SUP-001: one completed (100%), one inactive zero-hour
    await h.runtime.users.upsertUser({
      internId: "INT-COMP",
      discordUserId: "D-INT-COMP",
      fullName: "Completed Intern",
      school: "State U",
      course: "BS IT",
      team: "Takumi",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-001",
      supervisorName: sup1.fullName,
      requiredMinutes: 29160,
      startDate: "2026-09-01",
      status: "ACTIVE",
      createdAt: now,
      updatedAt: now,
    });
    await h.runtime.users.upsertUser({
      internId: "INT-INACT",
      discordUserId: "D-INT-INACT",
      fullName: "Inactive Zero Intern",
      school: "Metro College",
      course: "BS CS",
      team: "Design",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-001",
      supervisorName: sup1.fullName,
      requiredMinutes: 29160,
      startDate: "2026-12-01",
      status: "INACTIVE",
      createdAt: now,
      updatedAt: now,
    });

    // INT-001: 1 ACTIVE session + 1 FLAGGED_MISSING_OUT + 1 PENDING_APPROVAL + 1 PENDING correction
    const mkSes = (overrides: Partial<AttendanceSession> & { sessionId: string }): AttendanceSession => ({
      internId: "INT-001",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T01:00:00.000Z",
      endTimestamp: null,
      durationMinutes: null,
      source: "DISCORD",
      status: "ACTIVE",
      remarks: "",
      idempotencyKey: `k:${overrides.sessionId}`,
      originalStartTimestamp: "2026-12-18T01:00:00.000Z",
      originalEndTimestamp: null,
      createdAt: "2026-12-18T01:00:00.000Z",
      updatedAt: "2026-12-18T01:00:00.000Z",
      ...overrides,
    });
    await h.runtime.attendance.appendSession(mkSes({ sessionId: "SES-ACT", status: "ACTIVE" }));
    await h.runtime.attendance.appendSession(
      mkSes({ sessionId: "SES-FLG", attendanceDate: "2026-12-17", status: "FLAGGED_MISSING_OUT" }),
    );
    await h.runtime.attendance.appendSession(
      mkSes({
        sessionId: "SES-SUN",
        attendanceDate: "2026-12-20",
        status: "PENDING_APPROVAL",
        endTimestamp: "2026-12-20T05:00:00.000Z",
        durationMinutes: 240,
      }),
    );
    await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: null,
      attendanceDate: "2026-12-16",
      requestType: "ADD_MISSING_SESSION",
      proposedStartTimestamp: "2026-12-16T09:00:00+08:00",
      proposedEndTimestamp: "2026-12-16T18:00:00+08:00",
      reason: "Missed clocking in on Tuesday morning shift.",
      idempotencyKey: "sup-dash-cor-1",
      nowTimestamp: now,
    });

    // INT-COMP: 100% progress (29,160 / 29,160 min)
    const compProgress: InternshipProgress = {
      internId: "INT-COMP",
      requiredMinutes: 29160,
      totalCreditedMinutes: 29160,
      remainingMinutes: 0,
      completionPercent: 100,
      completedDaysCount: 61,
      flaggedSessionsCount: 0,
      projectedCompletionDate: null,
      lastActivityAt: now,
      recalculatedAt: now,
    };
    await h.runtime.attendance.upsertProgress(compProgress);

    const dash = await loadSupervisorDashboardData(sup1);
    expect(dash.ok).toBe(true);
    if (dash.ok) {
      expect(dash.data.metrics.totalAssignedInterns).toBe(4); // INT-001, INT-DISABLED, INT-COMP, INT-INACT
      expect(dash.data.metrics.activeAssignedInterns).toBe(2); // INT-001 & INT-COMP (NOT INT-INACT or INT-DISABLED)
      expect(dash.data.metrics.currentlyTimedInInterns).toBe(1); // Only INT-001 is timed in!
      expect(dash.data.metrics.completedRequirementInterns).toBe(1); // INT-COMP
      expect(dash.data.metrics.internsWithFlaggedSessions).toBe(1);
      expect(dash.data.metrics.flaggedSessionsCount).toBe(1);
      expect(dash.data.metrics.pendingNonWorkingSessionsCount).toBe(1);
      expect(dash.data.metrics.pendingCorrectionRequestsCount).toBe(1);

      // Legitimate 0-hour intern renders 0 credited / 29,160 remaining
      const zeroIntern = dash.data.interns.find((i) => i.internId === "INT-INACT")!;
      expect(zeroIntern.creditedMinutes).toBe(0);
      expect(zeroIntern.remainingMinutes).toBe(29160);
      expect(zeroIntern.completionPercent).toBe(0);

      // Directory filtering tests
      expect(
        filterSupervisorDirectory(dash.data.interns, {
          ...DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
          search: "completed",
        }).map((i) => i.internId),
      ).toEqual(["INT-COMP"]);

      expect(
        filterSupervisorDirectory(dash.data.interns, {
          ...DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
          team: "Design",
        }).map((i) => i.internId),
      ).toEqual(["INT-INACT"]);

      expect(
        filterSupervisorDirectory(dash.data.interns, {
          ...DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
          accountStatus: "INACTIVE",
        })
          .map((i) => i.internId)
          .sort(),
      ).toEqual(["INT-DISABLED", "INT-INACT"]);

      expect(
        filterSupervisorDirectory(dash.data.interns, {
          ...DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
          attention: "TIMED_IN",
        }).map((i) => i.internId),
      ).toEqual(["INT-001"]);

      expect(
        filterSupervisorDirectory(dash.data.interns, {
          ...DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
          attention: "COMPLETED_REQ",
        }).map((i) => i.internId),
      ).toEqual(["INT-COMP"]);

      expect(
        filterSupervisorDirectory(dash.data.interns, {
          ...DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
          search: "nonexistent-name-xyz",
        }),
      ).toEqual([]);
    }

    // Storage failure returns ok: false without fabricating zero metrics
    vi.spyOn(h.runtime.users, "listBySupervisorId").mockRejectedValueOnce(new Error("Sheets 503"));
    const failed = await loadSupervisorDashboardData(sup1);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.errorMessage).not.toContain("Sheets 503");
    }
  });

  it("loads assigned intern multi-session chronological details with neutral adjustment labels and performs ZERO repository mutations", async () => {
    const h = await setupTestHarness();
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;

    const s1: AttendanceSession = {
      sessionId: "SES-MORNING",
      internId: "INT-001",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T01:00:00.000Z", // 09:00 Manila
      endTimestamp: "2026-12-18T10:00:00.000Z", // 18:00 Manila (adjusted from 12:00)
      durationMinutes: 540,
      source: "SUPERVISOR_MANUAL",
      status: "ADJUSTED",
      remarks: "Extended afternoon hours",
      idempotencyKey: "k-morn",
      originalStartTimestamp: "2026-12-18T01:00:00.000Z",
      originalEndTimestamp: "2026-12-18T04:00:00.000Z",
      createdAt: "2026-12-18T01:00:00.000Z",
      updatedAt: "2026-12-18T10:00:00.000Z",
    };
    const s2: AttendanceSession = {
      sessionId: "SES-EVENING",
      internId: "INT-001",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T15:50:08.870Z",
      endTimestamp: "2026-12-18T15:53:08.263Z",
      durationMinutes: 2,
      source: "DISCORD",
      status: "ADJUSTED",
      remarks: "Unchanged timestamps adjustment",
      idempotencyKey: "k-eve",
      originalStartTimestamp: "2026-12-18T15:50:08.870Z",
      originalEndTimestamp: "2026-12-18T15:53:08.263Z",
      createdAt: "2026-12-18T15:50:08.870Z",
      updatedAt: "2026-12-18T15:53:08.263Z",
    };
    await h.runtime.attendance.appendSession(s2); // insert out of order to verify chronological sort
    await h.runtime.attendance.appendSession(s1);

    const summary: DailySummary = {
      summaryId: "INT-001_2026-12-18",
      internId: "INT-001",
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
      dailyRemarks: "Extended afternoon hours; Unchanged timestamps adjustment",
      recalculatedAt: "2026-12-18T17:05:59.863Z",
    };
    await h.runtime.attendance.replaceDailySummariesForIntern("INT-001", [summary]);

    // Spy on ALL write methods to prove strictly read-only execution
    const appendSesSpy = vi.spyOn(h.runtime.attendance, "appendSession");
    const updateSesSpy = vi.spyOn(h.runtime.attendance, "updateSession");
    const replaceSumSpy = vi.spyOn(h.runtime.attendance, "replaceDailySummariesForIntern");
    const upsertProgSpy = vi.spyOn(h.runtime.attendance, "upsertProgress");
    const createCorSpy = vi.spyOn(h.runtime.corrections, "create");
    const updateCorSpy = vi.spyOn(h.runtime.corrections, "update");
    const appendAudSpy = vi.spyOn(h.runtime.auditLogs, "append");

    const dashRes = await loadSupervisorDashboardData(sup1);
    const detailRes = await loadSupervisorInternDetailData(sup1, "INT-001");

    expect(dashRes.ok).toBe(true);
    expect(detailRes.ok).toBe(true);
    if (detailRes.ok) {
      expect(detailRes.data.days).toHaveLength(1);
      const day = detailRes.data.days[0]!;
      expect(day.sessions.map((s) => s.sessionId)).toEqual(["SES-MORNING", "SES-EVENING"]);
      expect(day.sessions[0]!.endWasAdjusted).toBe(true);
      expect(day.sessions[0]!.adjustedWithUnchangedTimestamps).toBe(false);
      expect(day.sessions[1]!.endWasAdjusted).toBe(false);
      expect(day.sessions[1]!.adjustedWithUnchangedTimestamps).toBe(true);
      expect(day.sessions[0]!.durationDisplay).toBe("9h");
      expect(day.sessions[1]!.durationDisplay).toBe("2m");
    }

    // Assert ZERO repository mutations
    expect(appendSesSpy).not.toHaveBeenCalled();
    expect(updateSesSpy).not.toHaveBeenCalled();
    expect(replaceSumSpy).not.toHaveBeenCalled();
    expect(upsertProgSpy).not.toHaveBeenCalled();
    expect(createCorSpy).not.toHaveBeenCalled();
    expect(updateCorSpy).not.toHaveBeenCalled();
    expect(appendAudSpy).not.toHaveBeenCalled();
  });
});
