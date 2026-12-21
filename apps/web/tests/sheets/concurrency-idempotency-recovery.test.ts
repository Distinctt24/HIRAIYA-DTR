import { describe, expect, it } from "vitest";
import { API_ERROR_CODES, SHEET_TABS, type InternProfile } from "@hiraiya/core";
import {
  AttendanceDataService,
  InProcessWriteLockManager,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsUserRepository,
} from "@/lib/sheets";
import { FakeSheetsTransport } from "../helpers/fake-sheets-transport";

function buildStack(transport: FakeSheetsTransport) {
  const users = new SheetsUserRepository(transport);
  const attendance = new SheetsAttendanceRepository(transport);
  const corrections = new SheetsCorrectionRepository(transport);
  const auditLogs = new SheetsAuditLogRepository(transport);
  const holidays = new SheetsHolidayRepository(transport);
  const locks = new InProcessWriteLockManager();
  const service = new AttendanceDataService({
    users,
    attendance,
    corrections,
    auditLogs,
    holidays,
    locks,
  });
  return { users, attendance, corrections, auditLogs, holidays, locks, service };
}

async function seedInterns(users: SheetsUserRepository) {
  const base: Omit<InternProfile, "internId" | "discordUserId" | "fullName"> = {
    school: "Sample University",
    course: "BS CS",
    team: "Takumi",
    role: "INTERN",
    canEditAttendance: false,
    supervisorId: "SUP-001",
    supervisorName: "John Emmanuel Cruz",
    requiredMinutes: 29160,
    startDate: "2027-01-04",
    status: "ACTIVE",
    createdAt: "2027-01-04T08:00:00+08:00",
    updatedAt: "2027-01-04T08:00:00+08:00",
  };
  await users.upsertUser({ ...base, internId: "INT-001", discordUserId: "D-1", fullName: "Intern 1" });
  await users.upsertUser({ ...base, internId: "INT-002", discordUserId: "D-2", fullName: "Intern 2" });
}

const SUPERVISOR_ACTOR = {
  userId: "SUP-001",
  fullName: "John Emmanuel Cruz",
  role: "SUPERVISOR" as const,
};

describe("Concurrency, Persistent Idempotency, Partial Failure Recovery & Recalculation (Mocked)", () => {
  it("serializes concurrent Time In / Time Out for the same intern while allowing unrelated interns independently", async () => {
    const transport = new FakeSheetsTransport({ latencyMs: 5 });
    const { users, attendance, service } = buildStack(transport);
    await seedInterns(users);

    // Two concurrent Time In attempts with different keys for INT-001 -> exactly 1 succeeds
    const [r1, r2] = await Promise.allSettled([
      service.recordTimeIn({
        internId: "INT-001",
        nowTimestamp: "2027-01-18T08:00:00+08:00",
        idempotencyKey: "discord:1001",
      }),
      service.recordTimeIn({
        internId: "INT-001",
        nowTimestamp: "2027-01-18T08:00:01+08:00",
        idempotencyKey: "discord:1002",
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(await attendance.listSessionsByIntern("INT-001")).toHaveLength(1);

    // Concurrent identical idempotency key for INT-002 -> both succeed, only 1 session created
    const [k1, k2] = await Promise.all([
      service.recordTimeIn({
        internId: "INT-002",
        nowTimestamp: "2027-01-18T08:00:00+08:00",
        idempotencyKey: "discord:2001",
      }),
      service.recordTimeIn({
        internId: "INT-002",
        nowTimestamp: "2027-01-18T08:00:00+08:00",
        idempotencyKey: "discord:2001",
      }),
    ]);
    expect(k1.session.sessionId).toBe(k2.session.sessionId);
    expect(k1.idempotentReplay || k2.idempotentReplay).toBe(true);
    expect(await attendance.listSessionsByIntern("INT-002")).toHaveLength(1);

    // Concurrent Time Out attempts for INT-001 with different keys -> only 1 succeeds
    const [o1, o2] = await Promise.allSettled([
      service.recordTimeOut({
        internId: "INT-001",
        nowTimestamp: "2027-01-18T17:00:00+08:00",
        idempotencyKey: "discord:1003",
      }),
      service.recordTimeOut({
        internId: "INT-001",
        nowTimestamp: "2027-01-18T17:00:01+08:00",
        idempotencyKey: "discord:1004",
      }),
    ]);
    expect([o1, o2].filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect([o1, o2].filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("releases locks cleanly after exceptions so subsequent operations proceed", async () => {
    const locks = new InProcessWriteLockManager();
    await expect(
      locks.withInternLock("INT-001", async () => {
        throw new Error("Simulated crash inside lock");
      }),
    ).rejects.toThrow("Simulated crash inside lock");

    const next = await locks.withInternLock("INT-001", async () => "lock-acquired-again");
    expect(next).toBe("lock-acquired-again");
  });

  it("enforces restart-safe persistent idempotency, payload conflict detection, and independent keys per session operation", async () => {
    const transport = new FakeSheetsTransport();
    const stack1 = buildStack(transport);
    await seedInterns(stack1.users);

    // 1. Time In
    const timeIn = await stack1.service.recordTimeIn({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T08:00:00+08:00",
      idempotencyKey: "discord:op-in-1",
    });

    // 2. Time Out on same session with independent key
    const timeOut = await stack1.service.recordTimeOut({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T17:00:00+08:00",
      idempotencyKey: "discord:op-out-1",
    });
    expect(timeOut.session.sessionId).toBe(timeIn.session.sessionId);
    expect(timeOut.progress.totalCreditedMinutes).toBe(480);

    // 3. Supervisor adjustment #1 on same session
    const adj1 = await stack1.service.applySupervisorAdjustment({
      internId: "INT-001",
      targetSessionId: timeIn.session.sessionId,
      actionType: "EDIT_SESSION",
      patch: { endTimestamp: "2027-01-18T16:00:00+08:00", remarks: "Adjusted end time" },
      reason: "Verified intern logged out at 16:00",
      actor: SUPERVISOR_ACTOR,
      idempotencyKey: "web:adj-1",
      nowTimestamp: "2027-01-18T18:00:00+08:00",
    });
    expect(adj1.progress.totalCreditedMinutes).toBe(420); // 8h rendered - 1h break = 7h (420m)

    // 4. Simulate PROCESS RESTART: brand-new service & lock manager against same transport
    const stack2 = buildStack(transport);

    // Replaying Time In key returns original session without creating a duplicate
    const replayIn = await stack2.service.recordTimeIn({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T08:00:00+08:00",
      idempotencyKey: "discord:op-in-1",
    });
    expect(replayIn.idempotentReplay).toBe(true);
    expect(replayIn.session.sessionId).toBe(timeIn.session.sessionId);

    // Reusing Time In key for a DIFFERENT intern triggers IDEMPOTENCY_CONFLICT
    await expect(
      stack2.service.recordTimeIn({
        internId: "INT-002",
        nowTimestamp: "2027-01-18T08:00:00+08:00",
        idempotencyKey: "discord:op-in-1",
      }),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT });

    // Replaying Adjustment #1 after restart returns original audit log without duplicating
    const replayAdj = await stack2.service.applySupervisorAdjustment({
      internId: "INT-001",
      targetSessionId: timeIn.session.sessionId,
      actionType: "EDIT_SESSION",
      patch: { endTimestamp: "2027-01-18T16:00:00+08:00", remarks: "Adjusted end time" },
      reason: "Verified intern logged out at 16:00",
      actor: SUPERVISOR_ACTOR,
      idempotencyKey: "web:adj-1",
      nowTimestamp: "2027-01-18T18:05:00+08:00",
    });
    expect(replayAdj.idempotentReplay).toBe(true);
    expect(replayAdj.auditLog.logId).toBe(adj1.auditLog.logId);
    expect(await stack2.auditLogs.listByIntern("INT-001")).toHaveLength(1);

    // Reusing Adjustment #1 key with DIFFERENT payload triggers IDEMPOTENCY_CONFLICT
    await expect(
      stack2.service.applySupervisorAdjustment({
        internId: "INT-001",
        targetSessionId: timeIn.session.sessionId,
        actionType: "EDIT_SESSION",
        patch: { endTimestamp: "2027-01-18T15:00:00+08:00" },
        reason: "Different payload reusing same key",
        actor: SUPERVISOR_ACTOR,
        idempotencyKey: "web:adj-1",
        nowTimestamp: "2027-01-18T18:06:00+08:00",
      }),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT });
  });

  it("recovers cleanly from partial write failure (session saved, summary write fails) on retry", async () => {
    const transport = new FakeSheetsTransport();
    const { users, attendance, service } = buildStack(transport);
    await seedInterns(users);

    await service.recordTimeIn({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T08:00:00+08:00",
      idempotencyKey: "discord:in-partial",
    });

    // Inject failure ONLY when writing Daily Summary during Time Out
    let failSummaryOnce = true;
    transport.failureInjector = (op, range) => {
      if (failSummaryOnce && op === "batchUpdateValues" && range.includes(SHEET_TABS.DAILY_SUMMARY)) {
        failSummaryOnce = false;
        return new Error("Simulated Sheets failure after session write");
      }
      return null;
    };

    await expect(
      service.recordTimeOut({
        internId: "INT-001",
        nowTimestamp: "2027-01-18T17:00:00+08:00",
        idempotencyKey: "discord:out-partial",
      }),
    ).rejects.toThrow("Simulated Sheets failure after session write");

    // Authoritative session WAS saved, but summary is still empty
    const sessions = await attendance.listSessionsByIntern("INT-001");
    expect(sessions[0]?.status).toBe("COMPLETED");
    expect(await attendance.listDailySummaries("INT-001")).toHaveLength(0);

    // Retry with the exact same idempotency key heals derived summaries without duplicating anything!
    const recovered = await service.recordTimeOut({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T17:00:05+08:00",
      idempotencyKey: "discord:out-partial",
    });
    expect(recovered.idempotentReplay).toBe(true);
    expect(recovered.dailySummaries).toHaveLength(1);
    expect(recovered.progress.totalCreditedMinutes).toBe(480);
  });

  it("recalculates cleanly when a correction moves a session across dates/months and handles weekend approval/rejection", async () => {
    const transport = new FakeSheetsTransport();
    const { users, attendance, auditLogs, service } = buildStack(transport);
    await seedInterns(users);

    // Log a Saturday session (2027-01-23) -> PENDING_APPROVAL (0 credited)
    const satIn = await service.recordTimeIn({
      internId: "INT-001",
      nowTimestamp: "2027-01-23T08:00:00+08:00",
      idempotencyKey: "discord:sat-in",
    });
    const satOut = await service.recordTimeOut({
      internId: "INT-001",
      nowTimestamp: "2027-01-23T17:00:00+08:00",
      idempotencyKey: "discord:sat-out",
    });
    expect(satOut.session.status).toBe("PENDING_APPROVAL");
    expect(satOut.progress.totalCreditedMinutes).toBe(0);

    // Supervisor approves Saturday session -> ADJUSTED (480m credited) + APPROVE_NON_WORKING_DAY log
    const approved = await service.applySupervisorAdjustment({
      internId: "INT-001",
      targetSessionId: satIn.session.sessionId,
      actionType: "APPROVE_NON_WORKING_DAY",
      patch: { status: "ADJUSTED" },
      reason: "Approved weekend release support shift",
      actor: SUPERVISOR_ACTOR,
      idempotencyKey: "web:approve-sat",
      nowTimestamp: "2027-01-24T09:00:00+08:00",
    });
    expect(approved.progress.totalCreditedMinutes).toBe(480);

    // Supervisor moves session to Feb 1 (2027-02-01) -> Jan 23 stale summary must be removed!
    const moved = await service.applySupervisorAdjustment({
      internId: "INT-001",
      targetSessionId: satIn.session.sessionId,
      actionType: "EDIT_SESSION",
      patch: {
        attendanceDate: "2027-02-01",
        startTimestamp: "2027-02-01T08:00:00+08:00",
        endTimestamp: "2027-02-01T17:00:00+08:00",
        status: "ADJUSTED",
      },
      reason: "Corrected attendance date to actual Monday shift",
      actor: SUPERVISOR_ACTOR,
      idempotencyKey: "web:move-date",
      nowTimestamp: "2027-02-02T09:00:00+08:00",
    });
    expect(moved.dailySummaries).toHaveLength(1);
    expect(moved.dailySummaries[0]?.attendanceDate).toBe("2027-02-01");
    expect(moved.dailySummaries[0]?.monthKey).toBe("2027-02");
    expect(await attendance.listDailySummaries("INT-001", "2027-01")).toHaveLength(0);

    const logs = await auditLogs.listByIntern("INT-001");
    expect(logs.map((l) => l.actionType)).toEqual(["APPROVE_NON_WORKING_DAY", "EDIT_SESSION"]);
  });

  it("prevents simultaneous summary recalculations for different interns from overwriting each other", async () => {
    const transport = new FakeSheetsTransport({ latencyMs: 10 });
    const { users, attendance, service } = buildStack(transport);
    await seedInterns(users);

    await Promise.all([
      service.recordTimeIn({
        internId: "INT-001",
        nowTimestamp: "2027-01-18T08:00:00+08:00",
        idempotencyKey: "discord:c-in-1",
      }),
      service.recordTimeIn({
        internId: "INT-002",
        nowTimestamp: "2027-01-18T09:00:00+08:00",
        idempotencyKey: "discord:c-in-2",
      }),
    ]);

    // Simultaneous Time Outs trigger simultaneous Daily Summary tab replacements for INT-001 & INT-002
    await Promise.all([
      service.recordTimeOut({
        internId: "INT-001",
        nowTimestamp: "2027-01-18T17:00:00+08:00",
        idempotencyKey: "discord:c-out-1",
      }),
      service.recordTimeOut({
        internId: "INT-002",
        nowTimestamp: "2027-01-18T16:00:00+08:00",
        idempotencyKey: "discord:c-out-2",
      }),
    ]);

    const s1 = await attendance.listDailySummaries("INT-001");
    const s2 = await attendance.listDailySummaries("INT-002");
    expect(s1).toHaveLength(1);
    expect(s1[0]?.creditedMinutes).toBe(480);
    expect(s2).toHaveLength(1);
    expect(s2[0]?.creditedMinutes).toBe(360);
  });

  it("recovers WAL supervisor adjustment cleanly when session update fails after audit log write", async () => {
    const transport = new FakeSheetsTransport();
    const stack1 = buildStack(transport);
    await seedInterns(stack1.users);

    const tin = await stack1.service.recordTimeIn({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T08:00:00+08:00",
      idempotencyKey: "discord:wal-in",
    });
    await stack1.service.recordTimeOut({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T17:00:00+08:00",
      idempotencyKey: "discord:wal-out",
    });

    // Inject failure when updating Attendance Sessions AFTER Adjustment Logs append succeeds
    let failSessionUpdateOnce = true;
    transport.failureInjector = (op, range) => {
      if (failSessionUpdateOnce && op === "updateRow" && range.includes(SHEET_TABS.ATTENDANCE_SESSIONS)) {
        failSessionUpdateOnce = false;
        return new Error("Simulated crash after WAL audit append");
      }
      return null;
    };

    await expect(
      stack1.service.applySupervisorAdjustment({
        internId: "INT-001",
        targetSessionId: tin.session.sessionId,
        actionType: "EDIT_SESSION",
        patch: { endTimestamp: "2027-01-18T15:00:00+08:00" },
        reason: "Verified actual sign-off time was 15:00",
        actor: SUPERVISOR_ACTOR,
        idempotencyKey: "web:wal-adj-1",
        nowTimestamp: "2027-01-18T18:00:00+08:00",
      }),
    ).rejects.toThrow("Simulated crash after WAL audit append");

    // Simulate process restart and retry with same idempotencyKey
    const stack2 = buildStack(transport);
    const recovered = await stack2.service.applySupervisorAdjustment({
      internId: "INT-001",
      targetSessionId: tin.session.sessionId,
      actionType: "EDIT_SESSION",
      patch: { endTimestamp: "2027-01-18T15:00:00+08:00" },
      reason: "Verified actual sign-off time was 15:00",
      actor: SUPERVISOR_ACTOR,
      idempotencyKey: "web:wal-adj-1",
      nowTimestamp: "2027-01-18T18:01:00+08:00",
    });

    expect(recovered.idempotentReplay).toBe(true);
    expect(recovered.progress.totalCreditedMinutes).toBe(360); // 7h rendered - 1h break = 6h
    const logs = await stack2.auditLogs.listByIntern("INT-001");
    expect(logs).toHaveLength(1);
    const before = JSON.parse(logs[0]!.beforeJson);
    expect(before.endTimestamp).toBe("2027-01-18T17:00:00+08:00"); // Exact original preserved!
  });

  it("refuses to overwrite a newer successful Adjustment B when a crashed Adjustment A is retried", async () => {
    const transport = new FakeSheetsTransport();
    const stack1 = buildStack(transport);
    await seedInterns(stack1.users);

    const tin = await stack1.service.recordTimeIn({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T08:00:00+08:00",
      idempotencyKey: "discord:conflict-in",
    });
    await stack1.service.recordTimeOut({
      internId: "INT-001",
      nowTimestamp: "2027-01-18T17:00:00+08:00",
      idempotencyKey: "discord:conflict-out",
    });

    // 1. Adjustment A writes WAL audit log, then crashes before updating Attendance Sessions
    let failOnce = true;
    transport.failureInjector = (op, range) => {
      if (failOnce && op === "updateRow" && range.includes(SHEET_TABS.ATTENDANCE_SESSIONS)) {
        failOnce = false;
        return new Error("Crash before session update for Adjustment A");
      }
      return null;
    };

    await expect(
      stack1.service.applySupervisorAdjustment({
        internId: "INT-001",
        targetSessionId: tin.session.sessionId,
        actionType: "EDIT_SESSION",
        patch: { endTimestamp: "2027-01-18T14:00:00+08:00" },
        reason: "Adjustment A intended 14:00 end time",
        actor: SUPERVISOR_ACTOR,
        idempotencyKey: "web:adj-A",
        nowTimestamp: "2027-01-18T18:00:00+08:00",
      }),
    ).rejects.toThrow("Crash before session update for Adjustment A");

    // 2. Adjustment B succeeds at the EXACT SAME timestamp (timestamp collision test!) updating to 16:00
    const adjB = await stack1.service.applySupervisorAdjustment({
      internId: "INT-001",
      targetSessionId: tin.session.sessionId,
      actionType: "EDIT_SESSION",
      patch: { endTimestamp: "2027-01-18T16:00:00+08:00" },
      reason: "Adjustment B verified 16:00 end time",
      actor: SUPERVISOR_ACTOR,
      idempotencyKey: "web:adj-B",
      nowTimestamp: "2027-01-18T17:00:00+08:00", // Intentionally collides with original updatedAt!
    });
    expect(adjB.session.endTimestamp).toBe("2027-01-18T16:00:00+08:00");

    // 3. Retrying Adjustment A MUST fail with 409 IDEMPOTENCY_CONFLICT and NOT overwrite Adjustment B!
    await expect(
      stack1.service.applySupervisorAdjustment({
        internId: "INT-001",
        targetSessionId: tin.session.sessionId,
        actionType: "EDIT_SESSION",
        patch: { endTimestamp: "2027-01-18T14:00:00+08:00" },
        reason: "Adjustment A intended 14:00 end time",
        actor: SUPERVISOR_ACTOR,
        idempotencyKey: "web:adj-A",
        nowTimestamp: "2027-01-18T18:06:00+08:00",
      }),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT });

    // Confirm Adjustment B's 16:00 end time remains intact!
    const sessions = await stack1.attendance.listSessionsByIntern("INT-001");
    expect(sessions[0]?.endTimestamp).toBe("2027-01-18T16:00:00+08:00");
  });
});
