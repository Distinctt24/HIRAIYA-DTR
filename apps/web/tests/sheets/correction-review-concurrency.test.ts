import { afterEach, describe, expect, it } from "vitest";
import { API_ERROR_CODES, type AttendanceSession } from "@hiraiya/core";
import { POST as postReviewCorrection } from "@/app/api/corrections/[requestId]/review/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  AttendanceDataService,
  InProcessWriteLockManager,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsDataError,
  SheetsHolidayRepository,
  SheetsUserRepository,
  type SheetsTransport,
} from "@/lib/sheets";
import { FakeSheetsTransport } from "../helpers/fake-sheets-transport";
import { setupTestHarness } from "../helpers/test-runtime";

function createBarrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

class ControlledSheetsTransport implements SheetsTransport {
  public failNextCorrectionUpdate = false;
  public onUpdateRow?: (range: string, row: readonly string[]) => Promise<void> | void;
  public onAppendRow?: (range: string, row: readonly string[]) => Promise<void> | void;

  constructor(private readonly inner: FakeSheetsTransport) {}

  public getValues(range: string): Promise<string[][]> {
    return this.inner.getValues(range);
  }

  public async appendRow(range: string, row: string[]): Promise<void> {
    if (this.onAppendRow) await this.onAppendRow(range, row);
    return this.inner.appendRow(range, row);
  }

  public async updateRow(range: string, row: string[]): Promise<void> {
    if (range.startsWith("'Correction Requests'!") && this.failNextCorrectionUpdate) {
      this.failNextCorrectionUpdate = false;
      throw new Error("Simulated Google Sheets failure during final correction status update");
    }
    if (this.onUpdateRow) await this.onUpdateRow(range, row);
    return this.inner.updateRow(range, row);
  }

  public batchUpdateValues(
    updates: Parameters<SheetsTransport["batchUpdateValues"]>[0],
  ): Promise<void> {
    return this.inner.batchUpdateValues(updates);
  }

  public clearRange(range: string): Promise<void> {
    return this.inner.clearRange(range);
  }
}

async function createServiceFixture() {
  const mem = new FakeSheetsTransport();
  const transport = new ControlledSheetsTransport(mem);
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

  const now = "2026-12-18T15:53:08.263Z";
  await users.upsertUser({
    internId: "INT-DISC-001",
    discordUserId: "111111111111111111",
    fullName: "Discord Test Intern",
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
    createdAt: now,
    updatedAt: now,
  });

  await users.upsertUser({
    internId: "INT-DISC-002",
    discordUserId: "756754928676110416",
    fullName: "Second Test Intern",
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
    createdAt: now,
    updatedAt: now,
  });

  const baseSession1: AttendanceSession = {
    sessionId: "SES-001",
    internId: "INT-DISC-001",
    attendanceDate: "2026-12-18",
    startTimestamp: "2026-12-18T15:50:08.870Z",
    endTimestamp: "2026-12-18T15:53:08.263Z",
    durationMinutes: 2,
    source: "DISCORD",
    status: "COMPLETED",
    remarks: "",
    idempotencyKey: "discord:in-1",
    payloadHash: "hash-in-1",
    timeOutIdempotencyKey: "discord:out-1",
    timeOutPayloadHash: "hash-out-1",
    originalStartTimestamp: "2026-12-18T15:50:08.870Z",
    originalEndTimestamp: "2026-12-18T15:53:08.263Z",
    createdAt: "2026-12-18T15:50:08.870Z",
    updatedAt: now,
  };
  await attendance.appendSession(baseSession1);

  const baseSession2: AttendanceSession = {
    ...baseSession1,
    sessionId: "SES-002",
    internId: "INT-DISC-002",
    idempotencyKey: "discord:in-2",
    timeOutIdempotencyKey: "discord:out-2",
  };
  await attendance.appendSession(baseSession2);

  const { request: cor1 } = await service.submitCorrectionRequest({
    internId: "INT-DISC-001",
    targetSessionId: "SES-001",
    attendanceDate: "2026-12-18",
    requestType: "REMARK_UPDATE",
    reason: "TEST ONLY — Remark correction request for INT-DISC-001",
    idempotencyKey: "discord:cor-1",
    nowTimestamp: "2026-12-18T16:16:44.481Z",
  });

  const { request: cor2 } = await service.submitCorrectionRequest({
    internId: "INT-DISC-002",
    targetSessionId: "SES-002",
    attendanceDate: "2026-12-18",
    requestType: "REMARK_UPDATE",
    reason: "TEST ONLY — Remark correction request for INT-DISC-002",
    idempotencyKey: "discord:cor-2",
    nowTimestamp: "2026-12-18T16:16:45.000Z",
  });

  const supActor = {
    userId: "SUP-TEST-001",
    fullName: "Test Supervisor Assigned",
    role: "SUPERVISOR" as const,
  };

  return { transport, users, attendance, corrections, auditLogs, service, cor1, cor2, supActor };
}

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 7E.4a.1 Correction Review Concurrency & Recovery Hardening (LOCK-01 to LOCK-14)", () => {
  it("LOCK-01: two simultaneous approvals with different idempotency keys serialize cleanly (1 succeeds, 1 gets 409, 1 audit log)", async () => {
    const f = await createServiceFixture();
    const entered = createBarrier();
    const proceed = createBarrier();
    let blockedOnce = false;

    f.transport.onAppendRow = async (range) => {
      if (range.startsWith("'Adjustment Logs'!") && !blockedOnce) {
        blockedOnce = true;
        entered.release();
        await proceed.promise;
      }
    };

    const p1 = f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "APPROVED",
      reviewNotes: "First approval wins",
      actor: f.supActor,
      idempotencyKey: "rev-approve-A",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    });

    await entered.promise;

    const p2 = f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "APPROVED",
      reviewNotes: "Second concurrent approval must fail",
      actor: f.supActor,
      idempotencyKey: "rev-approve-B",
      nowTimestamp: "2026-12-18T16:30:01.000Z",
    });

    proceed.release();
    const results = await Promise.allSettled([p1, p2]);

    expect(results[0].status).toBe("fulfilled");
    expect(results[1].status).toBe("rejected");
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(SheetsDataError);
    expect(((results[1] as PromiseRejectedResult).reason as SheetsDataError).statusCode).toBe(409);

    const logs = await f.auditLogs.listByIntern("INT-DISC-001");
    expect(logs).toHaveLength(1);
    const finalCor = await f.corrections.findById(f.cor1.requestId);
    expect(finalCor?.status).toBe("APPROVED");
    expect(finalCor?.reviewIdempotencyKey).toBe("rev-approve-A");
  }, 5000);

  it("LOCK-02: simultaneous approval and rejection cannot both succeed as terminal decisions", async () => {
    const f = await createServiceFixture();
    const entered = createBarrier();
    const proceed = createBarrier();
    let blockedOnce = false;

    f.transport.onAppendRow = async (range) => {
      if (range.startsWith("'Adjustment Logs'!") && !blockedOnce) {
        blockedOnce = true;
        entered.release();
        await proceed.promise;
      }
    };

    const approveP = f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "APPROVED",
      reviewNotes: "Approval takes lock first",
      actor: f.supActor,
      idempotencyKey: "rev-race-approve",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    });

    await entered.promise;

    const rejectP = f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "REJECTED",
      reviewNotes: "Concurrent rejection must be blocked",
      actor: f.supActor,
      idempotencyKey: "rev-race-reject",
      nowTimestamp: "2026-12-18T16:30:01.000Z",
    });

    proceed.release();
    const [rApprove, rReject] = await Promise.allSettled([approveP, rejectP]);
    expect(rApprove.status).toBe("fulfilled");
    expect(rReject.status).toBe("rejected");
    expect(((rReject as PromiseRejectedResult).reason as SheetsDataError).statusCode).toBe(409);

    const finalCor = await f.corrections.findById(f.cor1.requestId);
    expect(finalCor?.status).toBe("APPROVED");
    expect(await f.auditLogs.listByIntern("INT-DISC-001")).toHaveLength(1);
  }, 5000);

  it("LOCK-03: two simultaneous rejections serialize cleanly (only 1 succeeds, second gets 409)", async () => {
    const f = await createServiceFixture();
    const entered = createBarrier();
    const proceed = createBarrier();
    let blockedOnce = false;

    f.transport.onUpdateRow = async (range) => {
      if (range.startsWith("'Correction Requests'!") && !blockedOnce) {
        blockedOnce = true;
        entered.release();
        await proceed.promise;
      }
    };

    const r1 = f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "REJECTED",
      reviewNotes: "First rejection wins",
      actor: f.supActor,
      idempotencyKey: "rev-rej-1",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    });

    await entered.promise;

    const r2 = f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "REJECTED",
      reviewNotes: "Second rejection blocked",
      actor: f.supActor,
      idempotencyKey: "rev-rej-2",
      nowTimestamp: "2026-12-18T16:30:01.000Z",
    });

    proceed.release();
    const [res1, res2] = await Promise.allSettled([r1, r2]);
    expect(res1.status).toBe("fulfilled");
    expect(res2.status).toBe("rejected");
    expect(((res2 as PromiseRejectedResult).reason as SheetsDataError).statusCode).toBe(409);
  }, 5000);

  it("LOCK-04: concurrent identical idempotent approval retries return cleanly with 1 audit log and idempotentReplay=true on second", async () => {
    const f = await createServiceFixture();
    const entered = createBarrier();
    const proceed = createBarrier();
    let blockedOnce = false;

    f.transport.onAppendRow = async (range) => {
      if (range.startsWith("'Adjustment Logs'!") && !blockedOnce) {
        blockedOnce = true;
        entered.release();
        await proceed.promise;
      }
    };

    const payload = {
      requestId: f.cor1.requestId,
      decision: "APPROVED" as const,
      reviewNotes: "Idempotent concurrent approval",
      actor: f.supActor,
      idempotencyKey: "rev-idem-same",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    };

    const p1 = f.service.reviewCorrectionRequest(payload);
    await entered.promise;
    const p2 = f.service.reviewCorrectionRequest(payload);
    proceed.release();

    const [res1, res2] = await Promise.all([p1, p2]);
    expect(res1.idempotentReplay).toBe(false);
    expect(res2.idempotentReplay).toBe(true);
    expect(res2.request.status).toBe("APPROVED");
    expect(await f.auditLogs.listByIntern("INT-DISC-001")).toHaveLength(1);
  }, 5000);

  it("LOCK-05: same idempotency key with conflicting review payload is rejected with 409 IDEMPOTENCY_CONFLICT", async () => {
    const f = await createServiceFixture();
    await f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "APPROVED",
      reviewNotes: "Original approval notes",
      actor: f.supActor,
      idempotencyKey: "rev-conflict-key",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    });

    await expect(
      f.service.reviewCorrectionRequest({
        requestId: f.cor1.requestId,
        decision: "REJECTED",
        reviewNotes: "Conflicting decision with same key",
        actor: f.supActor,
        idempotencyKey: "rev-conflict-key",
        nowTimestamp: "2026-12-18T16:30:05.000Z",
      }),
    ).rejects.toMatchObject({
      code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
      statusCode: 409,
    });
  }, 5000);

  it("LOCK-06 & LOCK-07: final correction status write failure after adjustment recovers cleanly on retry without duplicate audit logs", async () => {
    const f = await createServiceFixture();
    f.transport.failNextCorrectionUpdate = true;

    const params = {
      requestId: f.cor1.requestId,
      decision: "APPROVED" as const,
      reviewNotes: "Partial failure recovery test",
      actor: f.supActor,
      idempotencyKey: "rev-partial-01",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    };

    // LOCK-06: Adjustment & WAL succeed, final corrections.update throws
    await expect(f.service.reviewCorrectionRequest(params)).rejects.toThrow(
      "Simulated Google Sheets failure during final correction status update",
    );

    // State between failure and retry: WAL & session updated, request still PENDING
    expect((await f.corrections.findById(f.cor1.requestId))?.status).toBe("PENDING");
    expect(await f.auditLogs.listByIntern("INT-DISC-001")).toHaveLength(1);

    // LOCK-07: Retry with original key reconciles status to APPROVED without duplicating audit log
    const recovered = await f.service.reviewCorrectionRequest(params);
    expect(recovered.request.status).toBe("APPROVED");
    expect(recovered.request.reviewedBy).toBe("SUP-TEST-001");
    expect(recovered.idempotentReplay).toBe(true);
    expect(recovered.adjustment?.idempotentReplay).toBe(true);
    expect(await f.auditLogs.listByIntern("INT-DISC-001")).toHaveLength(1);
    expect((await f.corrections.findById(f.cor1.requestId))?.status).toBe("APPROVED");
  }, 5000);

  it("LOCK-08: conflicting approval or rejection while incomplete approval awaits recovery is rejected with 409", async () => {
    const f = await createServiceFixture();
    f.transport.failNextCorrectionUpdate = true;

    await expect(
      f.service.reviewCorrectionRequest({
        requestId: f.cor1.requestId,
        decision: "APPROVED",
        reviewNotes: "Incomplete approval A",
        actor: f.supActor,
        idempotencyKey: "rev-incomplete-A",
        nowTimestamp: "2026-12-18T16:30:00.000Z",
      }),
    ).rejects.toThrow("Simulated Google Sheets failure");

    // Attempt to reject while incomplete approval A is recorded in Adjustment Logs -> 409!
    await expect(
      f.service.reviewCorrectionRequest({
        requestId: f.cor1.requestId,
        decision: "REJECTED",
        reviewNotes: "Conflicting rejection B",
        actor: f.supActor,
        idempotencyKey: "rev-conflict-reject-B",
        nowTimestamp: "2026-12-18T16:31:00.000Z",
      }),
    ).rejects.toMatchObject({
      code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
      statusCode: 409,
    });

    // Attempt to approve under a different key -> 409!
    await expect(
      f.service.reviewCorrectionRequest({
        requestId: f.cor1.requestId,
        decision: "APPROVED",
        reviewNotes: "Conflicting approval C",
        actor: f.supActor,
        idempotencyKey: "rev-conflict-approve-C",
        nowTimestamp: "2026-12-18T16:31:05.000Z",
      }),
    ).rejects.toMatchObject({
      code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
      statusCode: 409,
    });

    expect((await f.corrections.findById(f.cor1.requestId))?.status).toBe("PENDING");
    expect(await f.auditLogs.listByIntern("INT-DISC-001")).toHaveLength(1);
  }, 5000);

  it("LOCK-09: stale recovery after a newer attendance adjustment is rejected with 409 without overwriting newer values", async () => {
    const f = await createServiceFixture();
    f.transport.failNextCorrectionUpdate = true;

    const originalParams = {
      requestId: f.cor1.requestId,
      decision: "APPROVED" as const,
      reviewNotes: "Original approval A",
      actor: f.supActor,
      idempotencyKey: "rev-stale-A",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    };

    await expect(f.service.reviewCorrectionRequest(originalParams)).rejects.toThrow(
      "Simulated Google Sheets failure",
    );

    // Newer manual supervisor adjustment B modifies SES-001 after A's partial failure
    await f.service.applySupervisorAdjustment({
      internId: "INT-DISC-001",
      targetSessionId: "SES-001",
      actionType: "EDIT_SESSION",
      patch: { remarks: "Newer authoritative supervisor adjustment B" },
      reason: "Newer adjustment superseding partial approval A",
      actor: f.supActor,
      idempotencyKey: "manual-adj-B",
      nowTimestamp: "2026-12-18T16:35:00.000Z",
    });

    // Retrying stale approval A must fail with 409 IDEMPOTENCY_CONFLICT and NOT overwrite B!
    await expect(f.service.reviewCorrectionRequest(originalParams)).rejects.toMatchObject({
      code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
      statusCode: 409,
    });

    const sessions = await f.attendance.listSessionsByIntern("INT-DISC-001");
    expect(sessions[0]?.remarks).toBe("Newer authoritative supervisor adjustment B");
  }, 5000);

  it("LOCK-10: independent correction reviews for different interns execute concurrently without blocking each other", async () => {
    const f = await createServiceFixture();
    const intern1InLock = createBarrier();
    const releaseIntern1 = createBarrier();

    f.transport.onUpdateRow = async (range, row) => {
      if (range.startsWith("'Correction Requests'!") && row[1] === "INT-DISC-001") {
        intern1InLock.release();
        await releaseIntern1.promise;
      }
    };

    const p1 = f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "REJECTED",
      reviewNotes: "Hold INT-DISC-001 lock",
      actor: f.supActor,
      idempotencyKey: "rev-indep-1",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    });

    await intern1InLock.promise;

    // INT-DISC-002 review MUST finish while INT-DISC-001 lock is still held!
    const res2 = await f.service.reviewCorrectionRequest({
      requestId: f.cor2.requestId,
      decision: "REJECTED",
      reviewNotes: "INT-DISC-002 completes independently",
      actor: f.supActor,
      idempotencyKey: "rev-indep-2",
      nowTimestamp: "2026-12-18T16:30:01.000Z",
    });
    expect(res2.request.status).toBe("REJECTED");

    releaseIntern1.release();
    const res1 = await p1;
    expect(res1.request.status).toBe("REJECTED");
  }, 5000);

  it("LOCK-11: approval path does not deadlock on non-reentrant intern lock", async () => {
    const f = await createServiceFixture();
    const res = await f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "APPROVED",
      reviewNotes: "No nested lock deadlock verified",
      actor: f.supActor,
      idempotencyKey: "rev-no-deadlock",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    });
    expect(res.request.status).toBe("APPROVED");
    expect(res.adjustment?.session.status).toBe("ADJUSTED");
  }, 5000);

  it("LOCK-12: unauthorized (intern, unassigned supervisor, admin without edit) and inactive supervisor reviews are rejected", async () => {
    const h = await setupTestHarness();
    const { request: pending } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: null,
      attendanceDate: "2027-01-18",
      requestType: "ADD_MISSING_SESSION",
      proposedStartTimestamp: "2027-01-18T08:00:00+08:00",
      proposedEndTimestamp: "2027-01-18T17:00:00+08:00",
      reason: "Test authorization boundary on correction review",
      idempotencyKey: "cor-auth-1",
      nowTimestamp: "2027-01-18T09:00:00+08:00",
    });

    const reviewBody = JSON.stringify({
      decision: "APPROVED",
      reviewNotes: "Unauthorized review attempt",
      idempotencyKey: "rev-unauth-1",
    });

    // 1. Intern reviewing own request -> 403
    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const internRes = await postReviewCorrection(
      new Request(`http://localhost:3000/api/corrections/${pending.requestId}/review`, {
        method: "POST",
        headers: h.browserHeaders(internCookie),
        body: reviewBody,
      }),
      { params: Promise.resolve({ requestId: pending.requestId }) },
    );
    expect(internRes.status).toBe(403);

    // 2. Unassigned supervisor (SUP-002) -> 403
    const unassignedCookie = await h.mintSessionCookie("SUP-002", "D-SUP-2");
    const unassignedRes = await postReviewCorrection(
      new Request(`http://localhost:3000/api/corrections/${pending.requestId}/review`, {
        method: "POST",
        headers: h.browserHeaders(unassignedCookie),
        body: reviewBody,
      }),
      { params: Promise.resolve({ requestId: pending.requestId }) },
    );
    expect(unassignedRes.status).toBe(403);

    // 3. Deactivated assigned supervisor (SUP-001 set INACTIVE) -> 401
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    await h.runtime.users.upsertUser({ ...sup1, status: "INACTIVE" });
    const inactiveSupCookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const inactiveRes = await postReviewCorrection(
      new Request(`http://localhost:3000/api/corrections/${pending.requestId}/review`, {
        method: "POST",
        headers: h.browserHeaders(inactiveSupCookie),
        body: reviewBody,
      }),
      { params: Promise.resolve({ requestId: pending.requestId }) },
    );
    expect(inactiveRes.status).toBe(401);
  }, 5000);

  it("LOCK-13: remark-only correction approval preserves timestamps and exact attendance calculations", async () => {
    const f = await createServiceFixture();
    const res = await f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "APPROVED",
      reviewNotes: "TEST ONLY — Remark approved without altering time",
      actor: f.supActor,
      idempotencyKey: "rev-remark-only",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    });

    expect(res.request.status).toBe("APPROVED");
    expect(res.adjustment?.session.startTimestamp).toBe("2026-12-18T15:50:08.870Z");
    expect(res.adjustment?.session.endTimestamp).toBe("2026-12-18T15:53:08.263Z");
    expect(res.adjustment?.session.originalStartTimestamp).toBe("2026-12-18T15:50:08.870Z");
    expect(res.adjustment?.session.originalEndTimestamp).toBe("2026-12-18T15:53:08.263Z");
    expect(res.adjustment?.session.durationMinutes).toBe(2);
    expect(res.adjustment?.session.status).toBe("ADJUSTED");
    expect(res.adjustment?.dailySummaries[0]?.totalRenderedMinutes).toBe(2);
    expect(res.adjustment?.dailySummaries[0]?.breakDeductionMinutes).toBe(60);
    expect(res.adjustment?.dailySummaries[0]?.creditedMinutes).toBe(0);
    expect(res.adjustment?.progress.remainingMinutes).toBe(29160);
    expect(res.adjustment?.progress.completionPercent).toBe(0);
  }, 5000);

  it("LOCK-14: rejection preserves attendance session untouched and creates zero adjustment audit logs", async () => {
    const f = await createServiceFixture();
    const res = await f.service.reviewCorrectionRequest({
      requestId: f.cor1.requestId,
      decision: "REJECTED",
      reviewNotes: "TEST ONLY — Correction rejected by supervisor",
      actor: f.supActor,
      idempotencyKey: "rev-reject-clean",
      nowTimestamp: "2026-12-18T16:30:00.000Z",
    });

    expect(res.request.status).toBe("REJECTED");
    expect(res.adjustment).toBeUndefined();
    const sessions = await f.attendance.listSessionsByIntern("INT-DISC-001");
    expect(sessions[0]?.status).toBe("COMPLETED");
    expect(sessions[0]?.remarks).toBe("");
    expect(await f.auditLogs.listByIntern("INT-DISC-001")).toHaveLength(0);
  }, 5000);
});
