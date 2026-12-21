import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttendanceSession, InternProfile, InternshipProgress } from "@hiraiya/core";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  buildAdminDashboardViewModel,
  loadAdminDashboardData,
} from "@/lib/dashboard/admin-dashboard";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 8D.1 — Functional Administrator Overview Dashboard (Offline)", () => {
  it("enforces strict ADMIN authorization, separates roles/statuses, and executes zero repository mutations", async () => {
    const h = await setupTestHarness();
    const intern = (await h.runtime.users.findByInternId("INT-001"))!;
    const supervisor = (await h.runtime.users.findByInternId("SUP-001"))!;
    const adminNoEdit = (await h.runtime.users.findByInternId("ADM-001"))!;
    const adminWithEdit = (await h.runtime.users.findByInternId("ADM-SUP"))!;

    // Category A: Role & status enforcement
    expect((await loadAdminDashboardData(intern)).ok).toBe(false);
    expect((await loadAdminDashboardData(supervisor)).ok).toBe(false);
    expect((await loadAdminDashboardData({ ...adminNoEdit, status: "INACTIVE" })).ok).toBe(false);

    // Spy on ALL write methods to prove strictly read-only execution
    const writeSpies = [
      vi.spyOn(h.runtime.users, "upsertUser"),
      vi.spyOn(h.runtime.attendance, "appendSession"),
      vi.spyOn(h.runtime.attendance, "updateSession"),
      vi.spyOn(h.runtime.attendance, "upsertProgress"),
      vi.spyOn(h.runtime.corrections, "create"),
      vi.spyOn(h.runtime.corrections, "update"),
      vi.spyOn(h.runtime.auditLogs, "append"),
    ];

    const resNoEdit = await loadAdminDashboardData(adminNoEdit);
    expect(resNoEdit.ok).toBe(true);
    if (resNoEdit.ok) {
      expect(resNoEdit.data.admin.canEditAttendance).toBe(false);
      // Seed harness has 3 interns (INT-001, INT-002, INT-DISABLED), 2 supervisors, 2 admins = 7 total
      expect(resNoEdit.data.accounts.totalAccounts).toBe(7);
      expect(resNoEdit.data.accounts.totalInterns).toBe(3);
      expect(resNoEdit.data.accounts.activeInterns).toBe(2);
      expect(resNoEdit.data.accounts.inactiveInterns).toBe(1);
      expect(resNoEdit.data.accounts.totalSupervisors).toBe(2);
      expect(resNoEdit.data.accounts.totalAdmins).toBe(2);
      expect(resNoEdit.data.accounts.internsWithSupervisor).toBe(3);
      expect(resNoEdit.data.accounts.internsWithoutSupervisor).toBe(0);
    }

    const resWithEdit = await loadAdminDashboardData(adminWithEdit);
    expect(resWithEdit.ok).toBe(true);
    if (resWithEdit.ok) {
      expect(resWithEdit.data.admin.canEditAttendance).toBe(true);
    }

    for (const spy of writeSpies) {
      expect(spy).not.toHaveBeenCalled();
    }

    // Category E: Repository failure returns unavailable without fabricating zero metrics
    vi.spyOn(h.runtime.users, "listAll").mockRejectedValueOnce(new Error("Sheets 503"));
    const failed = await loadAdminDashboardData(adminNoEdit);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.reason).toBe("unavailable");
    }
  });

  it("computes accurate account metrics, weighted cohort progress, distinct operational counts, and privacy-safe audit preview", async () => {
    const h = await setupTestHarness();
    const admin = (await h.runtime.users.findByInternId("ADM-001"))!;
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;

    // Add an inactive unassigned intern in a second team
    const unassignedInactive: InternProfile = {
      ...int1,
      internId: "INT-003",
      discordUserId: "D-INT-3",
      fullName: "Unassigned Inactive Intern",
      email: "unassigned@example.invalid",
      team: "Takumi-QA",
      supervisorId: undefined,
      supervisorName: "",
      status: "INACTIVE",
    };
    await h.runtime.users.upsertUser(unassignedInactive);

    // Seed sessions: INT-001 has 1 ACTIVE + 2 FLAGGED_MISSING_OUT; INT-002 has 1 PENDING_APPROVAL
    const baseSession: AttendanceSession = {
      sessionId: "SES-ADM-1",
      internId: "INT-001",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T01:00:00.000Z",
      endTimestamp: null,
      durationMinutes: null,
      source: "DISCORD",
      status: "ACTIVE",
      remarks: "",
      idempotencyKey: "adm-s1",
      originalStartTimestamp: "2026-12-18T01:00:00.000Z",
      originalEndTimestamp: null,
      createdAt: "2026-12-18T01:00:00.000Z",
      updatedAt: "2026-12-18T01:00:00.000Z",
    };
    await h.runtime.attendance.appendSession(baseSession);
    await h.runtime.attendance.appendSession({
      ...baseSession,
      sessionId: "SES-ADM-2",
      attendanceDate: "2026-12-16",
      startTimestamp: "2026-12-16T01:00:00.000Z",
      status: "FLAGGED_MISSING_OUT",
      idempotencyKey: "adm-s2",
    });
    await h.runtime.attendance.appendSession({
      ...baseSession,
      sessionId: "SES-ADM-3",
      attendanceDate: "2026-12-15",
      startTimestamp: "2026-12-15T01:00:00.000Z",
      status: "FLAGGED_MISSING_OUT",
      idempotencyKey: "adm-s3",
    });
    await h.runtime.attendance.appendSession({
      ...baseSession,
      sessionId: "SES-ADM-4",
      internId: "INT-002",
      attendanceDate: "2026-12-19",
      startTimestamp: "2026-12-19T01:00:00.000Z",
      endTimestamp: "2026-12-19T05:00:00.000Z",
      durationMinutes: 240,
      status: "PENDING_APPROVAL",
      idempotencyKey: "adm-s4",
    });

    // Seed authoritative progress: INT-001 completed (1000/1000), INT-002 partial (500/1000), INT-003 missing
    const prog1: InternshipProgress = {
      internId: "INT-001",
      requiredMinutes: 1000,
      totalCreditedMinutes: 1000,
      remainingMinutes: 0,
      completionPercent: 100,
      completedDaysCount: 3,
      flaggedSessionsCount: 2,
      projectedCompletionDate: null,
      lastActivityAt: "2026-12-18T01:00:00.000Z",
      recalculatedAt: "2026-12-18T01:00:00.000Z",
    };
    const prog2: InternshipProgress = {
      ...prog1,
      internId: "INT-002",
      totalCreditedMinutes: 500,
      remainingMinutes: 500,
      completionPercent: 50,
    };
    await h.runtime.attendance.upsertProgress(prog1);
    await h.runtime.attendance.upsertProgress(prog2);

    // Seed 2 pending corrections for INT-001 (unique intern = 1, requests = 2)
    await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: null,
      attendanceDate: "2026-12-12",
      requestType: "ADD_MISSING_SESSION",
      proposedStartTimestamp: "2026-12-12T09:00:00+08:00",
      proposedEndTimestamp: "2026-12-12T18:00:00+08:00",
      reason: "Pending correction 1 for admin dashboard count test.",
      idempotencyKey: "adm-cor-1",
      nowTimestamp: "2026-12-18T11:00:00.000Z",
    });
    await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: null,
      attendanceDate: "2026-12-13",
      requestType: "ADD_MISSING_SESSION",
      proposedStartTimestamp: "2026-12-13T09:00:00+08:00",
      proposedEndTimestamp: "2026-12-13T18:00:00+08:00",
      reason: "Pending correction 2 for admin dashboard count test.",
      idempotencyKey: "adm-cor-2",
      nowTimestamp: "2026-12-18T11:05:00.000Z",
    });

    // Seed 1 audit log via supervisor adjustment
    await h.runtime.dataService.applySupervisorAdjustment({
      internId: "INT-002",
      targetSessionId: "SES-ADM-4",
      actionType: "APPROVE_NON_WORKING_DAY",
      patch: { status: "ADJUSTED", remarks: "Approved weekend shift" },
      reason: "Approved scheduled Saturday sprint.",
      actor: { userId: "SUP-002", fullName: "Supervisor Two", role: "SUPERVISOR" },
      idempotencyKey: "adm-audit-1",
      nowTimestamp: "2026-12-19T06:00:00.000Z",
    });

    const loaded = await loadAdminDashboardData(admin);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    // Account metrics (Category B): 3 seeded interns + INT-003 = 4 interns (2 active, 2 inactive)
    expect(loaded.data.accounts.totalInterns).toBe(4);
    expect(loaded.data.accounts.activeInterns).toBe(2);
    expect(loaded.data.accounts.inactiveInterns).toBe(2);
    expect(loaded.data.accounts.internsWithSupervisor).toBe(3);
    expect(loaded.data.accounts.internsWithoutSupervisor).toBe(1);

    // Cohort progress (Category C): INT-001 & INT-002 have progress rows; INT-DISABLED & INT-003 missing
    expect(loaded.data.progress.internsWithProgressRecord).toBe(2);
    expect(loaded.data.progress.internsMissingProgressRecord).toBe(2);
    expect(loaded.data.progress.internsCompletedRequirement).toBe(1);
    expect(loaded.data.progress.internsWithRemainingHours).toBe(1);
    expect(loaded.data.progress.weightedCompletionPercent).not.toBeNull();

    // Operational attention (Category D): unique intern vs. session/request counts
    expect(loaded.data.attention.internsWithActiveSessions).toBe(1);
    expect(loaded.data.attention.activeSessionsCount).toBe(1);
    expect(loaded.data.attention.internsWithFlaggedSessions).toBe(1);
    expect(loaded.data.attention.flaggedSessionsCount).toBe(2);
    expect(loaded.data.attention.internsWithPendingCorrections).toBe(1);
    expect(loaded.data.attention.pendingCorrectionRequestsCount).toBe(2);

    // Team grouping includes Takumi-QA cleanly
    expect(loaded.data.teams.some((t) => t.teamName === "Takumi-QA" && t.totalInterns === 1)).toBe(true);

    // Audit privacy (Category F): no Discord snowflakes, emails, idempotencyKey, payloadHash, or raw beforeJson/afterJson
    expect(loaded.data.recentActivity).toHaveLength(1);
    const serialized = JSON.stringify(loaded.data);
    expect(serialized).not.toContain("D-SUP-2");
    expect(serialized).not.toContain("D-INT-1");
    expect(serialized).not.toContain("unassigned@example.invalid");
    expect(serialized).not.toContain("idempotencyKey");
    expect(serialized).not.toContain("payloadHash");
    expect(serialized).not.toContain("beforeJson");
    expect(serialized).not.toContain("afterJson");
  });

  it("handles completely empty cohorts cleanly without fabricating completion percentages", () => {
    const emptyAdmin: InternProfile = {
      internId: "ADM-EMPTY",
      discordUserId: "D-ADM-EMPTY",
      fullName: "Admin Empty",
      email: "admin@example.invalid",
      school: "HIRAIYA",
      course: "Operations",
      team: "Takumi",
      role: "ADMIN",
      canEditAttendance: false,
      supervisorName: "",
      requiredMinutes: 0,
      startDate: "2026-01-01",
      status: "ACTIVE",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    const vm = buildAdminDashboardViewModel({
      admin: emptyAdmin,
      allUsers: [emptyAdmin],
      sessionsByInternId: new Map(),
      progressByInternId: new Map(),
      corrections: [],
      auditLogs: [],
    });

    expect(vm.accounts.totalInterns).toBe(0);
    expect(vm.progress.weightedCompletionPercent).toBeNull();
    expect(vm.teams).toHaveLength(0);
    expect(vm.supervisors).toHaveLength(0);
    expect(vm.recentActivity).toHaveLength(0);

    // Also verify explicit missing-team bucket in pure view-model builder
    const vmMissingTeam = buildAdminDashboardViewModel({
      admin: emptyAdmin,
      allUsers: [
        emptyAdmin,
        { ...emptyAdmin, internId: "INT-NT", role: "INTERN", team: "", supervisorId: undefined },
      ],
      sessionsByInternId: new Map(),
      progressByInternId: new Map(),
      corrections: [],
      auditLogs: [],
    });
    expect(vmMissingTeam.teams[0]?.isUnassignedTeam).toBe(true);
    expect(vmMissingTeam.teams[0]?.teamName).toBe("No Team Recorded");
  });
});
