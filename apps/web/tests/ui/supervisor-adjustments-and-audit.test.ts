import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttendanceSession } from "@hiraiya/core";
import { POST as postAddSession } from "@/app/api/attendance/sessions/route";
import { PATCH as patchAdjustSession } from "@/app/api/attendance/sessions/[sessionId]/route";
import { GET as getAuditLogs } from "@/app/api/audit-logs/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  ADJUSTMENT_CSRF_HEADER_NAME,
  ADJUSTMENT_CSRF_HEADER_VALUE,
  buildManilaIsoTimestamp,
  canEditAdjustmentForm,
  createInitialAdjustmentUiState,
  extractManilaDateAndTime,
  generateAdjustmentIdempotencyKey,
  getAvailableActionsForSession,
  submitAddSession,
  submitPatchSession,
  transitionAdjustmentCancelDiscard,
  transitionAdjustmentConfirmDiscard,
  transitionAdjustmentOutcome,
  transitionAdjustmentRecordRefreshed,
  transitionAdjustmentRequestDiscard,
  transitionAdjustmentStart,
  validateAdjustmentReason,
} from "@/lib/attendance/adjustment";
import { loadSupervisorAuditHistoryData } from "@/lib/dashboard/supervisor-audit";
import {
  DEFAULT_SUPERVISOR_AUDIT_FILTERS,
  computeAuditBeforeAfterDiff,
  filterSupervisorAuditLogs,
} from "@/lib/dashboard/supervisor-audit-filter";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

async function seedTestSessions(h: Awaited<ReturnType<typeof setupTestHarness>>) {
  const s1: AttendanceSession = {
    sessionId: "SES-INT1-COMP",
    internId: "INT-001",
    attendanceDate: "2026-12-18",
    startTimestamp: "2026-12-18T01:00:00.000Z", // 09:00 Manila
    endTimestamp: "2026-12-18T04:00:00.000Z", // 12:00 Manila
    durationMinutes: 180,
    source: "DISCORD",
    status: "COMPLETED",
    remarks: "Morning shift",
    idempotencyKey: "seed-int1-comp",
    originalStartTimestamp: "2026-12-18T01:00:00.000Z",
    originalEndTimestamp: "2026-12-18T04:00:00.000Z",
    createdAt: "2026-12-18T01:00:00.000Z",
    updatedAt: "2026-12-18T04:00:00.000Z",
  };
  const sPendApprove: AttendanceSession = {
    ...s1,
    sessionId: "SES-INT1-WKND-APP",
    attendanceDate: "2026-12-19",
    startTimestamp: "2026-12-19T01:00:00.000Z",
    endTimestamp: "2026-12-19T06:00:00.000Z",
    durationMinutes: 300,
    status: "PENDING_APPROVAL",
    remarks: "Saturday work",
    idempotencyKey: "seed-int1-wknd-app",
    originalStartTimestamp: "2026-12-19T01:00:00.000Z",
    originalEndTimestamp: "2026-12-19T06:00:00.000Z",
  };
  const sPendReject: AttendanceSession = {
    ...s1,
    sessionId: "SES-INT1-WKND-REJ",
    attendanceDate: "2026-12-20",
    startTimestamp: "2026-12-20T01:00:00.000Z",
    endTimestamp: "2026-12-20T04:00:00.000Z",
    durationMinutes: 180,
    status: "PENDING_APPROVAL",
    remarks: "Sunday unapproved",
    idempotencyKey: "seed-int1-wknd-rej",
    originalStartTimestamp: "2026-12-20T01:00:00.000Z",
    originalEndTimestamp: "2026-12-20T04:00:00.000Z",
  };
  const sFlagged: AttendanceSession = {
    ...s1,
    sessionId: "SES-INT1-FLAG",
    attendanceDate: "2026-12-21",
    startTimestamp: "2026-12-21T01:00:00.000Z",
    endTimestamp: null,
    durationMinutes: null,
    status: "FLAGGED_MISSING_OUT",
    remarks: "",
    idempotencyKey: "seed-int1-flag",
    originalStartTimestamp: "2026-12-21T01:00:00.000Z",
    originalEndTimestamp: null,
  };
  const sForeign: AttendanceSession = {
    ...s1,
    sessionId: "SES-INT2-COMP",
    internId: "INT-002",
    idempotencyKey: "seed-int2-comp",
  };

  for (const s of [s1, sPendApprove, sPendReject, sFlagged, sForeign]) {
    await h.runtime.attendance.appendSession(s);
  }
}

describe("Phase 8C.3 — Audited Supervisor Attendance Adjustments & Audit History (Offline)", () => {
  it("enforces complete server-side adjustment & audit authorization with zero unauthorized mutations", async () => {
    const h = await setupTestHarness();
    await seedTestSessions(h);

    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const sup2Cookie = await h.mintSessionCookie("SUP-002", "D-SUP-2");
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    const validAddBody = {
      internId: "INT-001",
      attendanceDate: "2026-12-16",
      startTimestamp: "2026-12-16T09:00:00+08:00",
      endTimestamp: "2026-12-16T18:00:00+08:00",
      reason: "Verified offline workday attendance record.",
    };
    const validPatchBody = {
      internId: "INT-001",
      actionType: "EDIT_SESSION",
      remarks: "Updated remark",
      reason: "Verified remark adjustment by supervisor.",
    };

    const callAdd = (headers: Record<string, string>, body: unknown) =>
      postAddSession(
        new Request("http://localhost:3000/api/attendance/sessions", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
      );

    const callPatch = (sessionId: string, headers: Record<string, string>, body: unknown) =>
      patchAdjustSession(
        new Request(`http://localhost:3000/api/attendance/sessions/${sessionId}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ sessionId }) },
      );

    // 1. Unauthenticated -> 401
    const noAuthHeaders = {
      "content-type": "application/json",
      origin: "http://localhost:3000",
      [ADJUSTMENT_CSRF_HEADER_NAME]: ADJUSTMENT_CSRF_HEADER_VALUE,
    };
    expect((await callAdd(noAuthHeaders, validAddBody)).status).toBe(401);
    expect((await callPatch("SES-INT1-COMP", noAuthHeaders, validPatchBody)).status).toBe(401);

    // 2. Intern, unassigned SUP-002, Admin without canEditAttendance -> 403
    for (const cookie of [internCookie, sup2Cookie, adminCookie]) {
      expect((await callAdd(h.browserHeaders(cookie), validAddBody)).status).toBe(403);
      expect((await callPatch("SES-INT1-COMP", h.browserHeaders(cookie), validPatchBody)).status).toBe(403);
    }

    // 3. Missing CSRF header -> 403
    expect(
      (
        await callAdd(
          { "content-type": "application/json", cookie: sup1Cookie, origin: "http://localhost:3000" },
          validAddBody,
        )
      ).status,
    ).toBe(403);

    // 4. Short reason (< 10 chars) -> 400; nonexistent session -> 404
    expect(validateAdjustmentReason("too short").ok).toBe(false);
    expect(validateAdjustmentReason("Valid 10+ char reason").ok).toBe(true);
    expect(
      (await callAdd(h.browserHeaders(sup1Cookie), { ...validAddBody, reason: "short" })).status,
    ).toBe(400);
    expect(
      (await callPatch("SES-DOES-NOT-EXIST", h.browserHeaders(sup1Cookie), validPatchBody)).status,
    ).toBe(404);

    // 5. Inactive supervisor -> 401
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    await h.runtime.users.upsertUser({ ...sup1, status: "INACTIVE" });
    expect((await callAdd(h.browserHeaders(sup1Cookie), validAddBody)).status).toBe(401);
    await h.runtime.users.upsertUser({ ...sup1, status: "ACTIVE" });

    // 6. Reassign INT-001 to ADM-001 (canEditAttendance=false) -> both SUP-001 & ADM-001 denied (403)
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;
    await h.runtime.users.upsertUser({ ...int1, supervisorId: "ADM-001", supervisorName: "Admin One" });
    expect((await callPatch("SES-INT1-COMP", h.browserHeaders(sup1Cookie), validPatchBody)).status).toBe(403);
    expect((await callPatch("SES-INT1-COMP", h.browserHeaders(adminCookie), validPatchBody)).status).toBe(403);
    await h.runtime.users.upsertUser(int1);

    // Zero mutations across all unauthorized attempts
    expect(await h.runtime.auditLogs.listByIntern("INT-001")).toHaveLength(0);

    // 7. Audit history RBAC, foreign exclusion & read-only verification
    // Create one audit log for INT-001 and one for INT-002
    await h.runtime.dataService.applySupervisorAdjustment({
      internId: "INT-001",
      targetSessionId: "SES-INT1-COMP",
      actionType: "EDIT_SESSION",
      patch: { remarks: "Audit test INT-001", status: "ADJUSTED" },
      reason: "Supervisor 1 audited remark adjustment.",
      actor: { userId: "SUP-001", fullName: "Supervisor One", role: "SUPERVISOR" },
      idempotencyKey: "audit-seed-1",
      nowTimestamp: "2026-12-21T02:00:00.000Z",
    });
    await h.runtime.dataService.applySupervisorAdjustment({
      internId: "INT-002",
      targetSessionId: "SES-INT2-COMP",
      actionType: "EDIT_SESSION",
      patch: { remarks: "Audit test INT-002", status: "ADJUSTED" },
      reason: "Supervisor 2 audited remark adjustment.",
      actor: { userId: "SUP-002", fullName: "Supervisor Two", role: "SUPERVISOR" },
      idempotencyKey: "audit-seed-2",
      nowTimestamp: "2026-12-21T02:05:00.000Z",
    });

    // Intern denied on GET /api/audit-logs and loader
    expect(
      (
        await getAuditLogs(
          new Request("http://localhost:3000/api/audit-logs", { headers: { cookie: internCookie } }),
        )
      ).status,
    ).toBe(403);
    expect((await loadSupervisorAuditHistoryData(int1)).ok).toBe(false);
    expect((await loadSupervisorAuditHistoryData({ ...sup1, status: "INACTIVE" })).ok).toBe(false);

    // Spy on writes during read-only audit load
    const writeSpy = vi.spyOn(h.runtime.auditLogs, "append");
    const sup1Audit = await loadSupervisorAuditHistoryData(sup1);
    expect(sup1Audit.ok).toBe(true);
    if (sup1Audit.ok) {
      expect(sup1Audit.data.logs).toHaveLength(1);
      expect(sup1Audit.data.logs[0]!.internId).toBe("INT-001");
      expect(sup1Audit.data.logs.some((l) => l.internId === "INT-002")).toBe(false);
      expect(sup1Audit.data.logs[0]!.diffFields.some((d) => d.field === "Remarks" && d.changed)).toBe(true);
      expect(
        filterSupervisorAuditLogs(sup1Audit.data.logs, {
          ...DEFAULT_SUPERVISOR_AUDIT_FILTERS,
          actionType: "VOID_SESSION",
        }),
      ).toHaveLength(0);
    }
    expect(writeSpy).not.toHaveBeenCalled();

    // Admin sees both logs read-only
    const adminUser = (await h.runtime.users.findByInternId("ADM-001"))!;
    const adminAudit = await loadSupervisorAuditHistoryData(adminUser);
    expect(adminAudit.ok).toBe(true);
    if (adminAudit.ok) {
      expect(adminAudit.data.logs).toHaveLength(2);
    }

    // Unavailable storage state handled gracefully
    vi.spyOn(h.runtime.users, "listBySupervisorId").mockRejectedValueOnce(new Error("Sheets 503"));
    const unavailable = await loadSupervisorAuditHistoryData(sup1);
    expect(unavailable.ok).toBe(false);
    if (!unavailable.ok) expect(unavailable.reason).toBe("unavailable");
  });

  it("executes all 8 attendance adjustment actions and preserves authoritative calculations & original timestamps", async () => {
    const h = await setupTestHarness();
    await seedTestSessions(h);
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");

    const routeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const hdrs = new Headers(init?.headers);
      hdrs.set("cookie", sup1Cookie);
      hdrs.set("origin", "http://localhost:3000");
      if (url === "/api/attendance/sessions") {
        return postAddSession(
          new Request(`http://localhost:3000${url}`, {
            method: init?.method,
            headers: hdrs,
            body: init?.body,
          }),
        );
      }
      const sessionId = decodeURIComponent(url.split("/api/attendance/sessions/")[1]!);
      return patchAdjustSession(
        new Request(`http://localhost:3000${url}`, {
          method: init?.method,
          headers: hdrs,
          body: init?.body,
        }),
        { params: Promise.resolve({ sessionId }) },
      );
    };

    // Manila timezone helper verification (independent of browser local TZ)
    expect(buildManilaIsoTimestamp("2026-12-18", "09:00")).toBe("2026-12-18T09:00:00+08:00");
    expect(extractManilaDateAndTime("2026-12-18T01:00:00.000Z")).toEqual({
      dateYmd: "2026-12-18",
      timeHm: "09:00",
    });

    // Allowed action lists per status
    expect(getAvailableActionsForSession("VOIDED", true)).toEqual([]);
    expect(getAvailableActionsForSession("FLAGGED_MISSING_OUT", false)).toEqual([
      "RESOLVE_FLAGGED",
      "VOID_SESSION",
    ]);
    expect(getAvailableActionsForSession("PENDING_APPROVAL", true)).toContain("APPROVE_NON_WORKING_DAY");
    expect(getAvailableActionsForSession("PENDING_APPROVAL", true)).toContain("REJECT_NON_WORKING_DAY");

    // 1. ADD_SESSION: add second session on 2026-12-18 (13:00-19:30 Manila = 390m -> total 570m, break 60m once, cap 480m, excess 30m)
    const addRes = await submitAddSession({
      payload: {
        internId: "INT-001",
        attendanceDate: "2026-12-18",
        startTimestamp: "2026-12-18T13:00:00+08:00",
        endTimestamp: "2026-12-18T19:30:00+08:00",
        remarks: "Afternoon + evening sprint",
        reason: "Verified second session on Dec 18.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(addRes.kind).toBe("confirmed");
    const dec18Summary = (await h.runtime.attendance.listDailySummaries("INT-001")).find(
      (d) => d.attendanceDate === "2026-12-18",
    )!;
    expect(dec18Summary.completedSessionCount).toBe(2);
    expect(dec18Summary.totalRenderedMinutes).toBe(570);
    expect(dec18Summary.breakDeductionMinutes).toBe(60);
    expect(dec18Summary.creditedMinutes).toBe(480);
    expect(dec18Summary.excessMinutes).toBe(30);

    // 2. Overlap & invalid timestamp rejection (400)
    const overlapRes = await submitAddSession({
      payload: {
        internId: "INT-001",
        attendanceDate: "2026-12-18",
        startTimestamp: "2026-12-18T10:00:00+08:00",
        endTimestamp: "2026-12-18T11:00:00+08:00",
        reason: "Overlapping test session should be rejected.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(overlapRes.kind).toBe("validation_error");

    // 3. Cross-midnight ADD_SESSION attributed to starting date (2026-12-14 22:00 -> 2026-12-15 03:00 = 300m -> 240m credited)
    const overnightRes = await submitAddSession({
      payload: {
        internId: "INT-001",
        attendanceDate: "2026-12-14",
        startTimestamp: "2026-12-14T22:00:00+08:00",
        endTimestamp: "2026-12-15T03:00:00+08:00",
        remarks: "Overnight deployment",
        reason: "Verified overnight shift attributed to Dec 14.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(overnightRes.kind).toBe("confirmed");
    const dec14Summary = (await h.runtime.attendance.listDailySummaries("INT-001")).find(
      (d) => d.attendanceDate === "2026-12-14",
    )!;
    expect(dec14Summary.totalRenderedMinutes).toBe(300);
    expect(dec14Summary.creditedMinutes).toBe(240);

    // 4. EDIT_SESSION (timestamps + attendanceDate move + remarks -> original timestamps preserved)
    const editRes = await submitPatchSession({
      sessionId: "SES-INT1-COMP",
      payload: {
        internId: "INT-001",
        actionType: "EDIT_SESSION",
        attendanceDate: "2026-12-17",
        startTimestamp: "2026-12-17T09:00:00+08:00",
        endTimestamp: "2026-12-17T12:00:00+08:00",
        status: "ADJUSTED",
        remarks: "Moved to Dec 17",
        reason: "Corrected attendance date from Dec 18 to Dec 17.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(editRes.kind).toBe("confirmed");
    const edited = (await h.runtime.attendance.listSessionsByIntern("INT-001")).find(
      (s) => s.sessionId === "SES-INT1-COMP",
    )!;
    expect(edited.originalStartTimestamp).toBe("2026-12-18T01:00:00.000Z"); // preserved!
    expect(edited.attendanceDate).toBe("2026-12-17");

    // 5. RESOLVE_FLAGGED
    const flagRes = await submitPatchSession({
      sessionId: "SES-INT1-FLAG",
      payload: {
        internId: "INT-001",
        actionType: "RESOLVE_FLAGGED",
        endTimestamp: "2026-12-21T17:00:00+08:00",
        status: "ADJUSTED",
        remarks: "Resolved missing out",
        reason: "Supervisor verified 5 PM Time Out for flagged shift.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(flagRes.kind).toBe("confirmed");

    // 6. APPROVE_NON_WORKING_DAY
    const appWknd = await submitPatchSession({
      sessionId: "SES-INT1-WKND-APP",
      payload: {
        internId: "INT-001",
        actionType: "APPROVE_NON_WORKING_DAY",
        status: "ADJUSTED",
        remarks: "Approved Saturday sprint",
        reason: "Supervisor approved scheduled Saturday deployment.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(appWknd.kind).toBe("confirmed");

    // 7. REJECT_NON_WORKING_DAY (0 credited minutes, record preserved)
    const rejWknd = await submitPatchSession({
      sessionId: "SES-INT1-WKND-REJ",
      payload: {
        internId: "INT-001",
        actionType: "REJECT_NON_WORKING_DAY",
        status: "REJECTED",
        remarks: "Unapproved Sunday work",
        reason: "Sunday work was not pre-approved by supervisor.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(rejWknd.kind).toBe("confirmed");

    // 8. VOID_SESSION (historical record preserved, excluded from credited minutes)
    const voidRes = await submitPatchSession({
      sessionId: "SES-INT1-COMP",
      payload: {
        internId: "INT-001",
        actionType: "VOID_SESSION",
        status: "VOIDED",
        remarks: "Voided duplicate entry",
        reason: "Duplicate session voided by supervisor after review.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(voidRes.kind).toBe("confirmed");
    const voidedSession = (await h.runtime.attendance.listSessionsByIntern("INT-001")).find(
      (s) => s.sessionId === "SES-INT1-COMP",
    );
    expect(voidedSession?.status).toBe("VOIDED"); // preserved, never deleted!
  });

  it("enforces idempotency, conflict detection, WAL partial-failure recovery, concurrency serialization, and UI recovery state machine", async () => {
    const h = await setupTestHarness();
    await seedTestSessions(h);
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");

    const routeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const hdrs = new Headers(init?.headers);
      hdrs.set("cookie", sup1Cookie);
      hdrs.set("origin", "http://localhost:3000");
      if (url === "/api/attendance/sessions") {
        return postAddSession(
          new Request(`http://localhost:3000${url}`, {
            method: init?.method,
            headers: hdrs,
            body: init?.body,
          }),
        );
      }
      const sessionId = decodeURIComponent(url.split("/api/attendance/sessions/")[1]!);
      return patchAdjustSession(
        new Request(`http://localhost:3000${url}`, {
          method: init?.method,
          headers: hdrs,
          body: init?.body,
        }),
        { params: Promise.resolve({ sessionId }) },
      );
    };

    // 1. Same-key idempotent replay & changed-payload 409 conflict
    const key1 = generateAdjustmentIdempotencyKey();
    const payload1 = {
      internId: "INT-001",
      actionType: "EDIT_SESSION" as const,
      remarks: "Idempotent remark check",
      reason: "Testing persistent idempotency key replay.",
    };
    const first = await submitPatchSession({
      sessionId: "SES-INT1-COMP",
      payload: payload1,
      idempotencyKey: key1,
      fetchImpl: routeFetch,
    });
    expect(first.kind).toBe("confirmed");
    const replay = await submitPatchSession({
      sessionId: "SES-INT1-COMP",
      payload: payload1,
      idempotencyKey: key1,
      fetchImpl: routeFetch,
    });
    expect(replay.kind).toBe("confirmed");
    if (replay.kind === "confirmed") expect(replay.result.idempotentReplay).toBe(true);
    expect(await h.runtime.auditLogs.listByIntern("INT-001")).toHaveLength(1);

    const conflict = await submitPatchSession({
      sessionId: "SES-INT1-COMP",
      payload: { ...payload1, remarks: "Changed payload under same key" },
      idempotencyKey: key1,
      fetchImpl: routeFetch,
    });
    expect(conflict.kind).toBe("idempotency_conflict");

    // 2. WAL partial-failure recovery: simulate crash after auditLogs.append before attendance.updateSession
    const walKey = generateAdjustmentIdempotencyKey();
    const walPayload = {
      internId: "INT-001",
      actionType: "EDIT_SESSION" as const,
      remarks: "WAL recovered remark",
      reason: "Testing WAL partial-failure recovery safety.",
    };
    const updateSpy = vi
      .spyOn(h.runtime.attendance, "updateSession")
      .mockRejectedValueOnce(new Error("Simulated Sheets write drop after WAL"));

    const failedMidWrite = await submitPatchSession({
      sessionId: "SES-INT1-COMP",
      payload: walPayload,
      idempotencyKey: walKey,
      fetchImpl: routeFetch,
    });
    expect(failedMidWrite.kind).toBe("uncertain_network");
    updateSpy.mockRestore();

    // Retry with identical key recovers cleanly without duplicating audit log
    const recoveredWal = await submitPatchSession({
      sessionId: "SES-INT1-COMP",
      payload: walPayload,
      idempotencyKey: walKey,
      fetchImpl: routeFetch,
    });
    expect(recoveredWal.kind).toBe("confirmed");
    if (recoveredWal.kind === "confirmed") expect(recoveredWal.result.idempotentReplay).toBe(true);
    expect(await h.runtime.auditLogs.listByIntern("INT-001")).toHaveLength(2);
    const afterWalSession = (await h.runtime.attendance.listSessionsByIntern("INT-001")).find(
      (s) => s.sessionId === "SES-INT1-COMP",
    )!;
    expect(afterWalSession.remarks).toBe("WAL recovered remark");

    // 3. Concurrent adjustments serialized cleanly under withInternLock
    const [c1, c2] = await Promise.all([
      submitAddSession({
        payload: {
          internId: "INT-001",
          attendanceDate: "2026-12-11",
          startTimestamp: "2026-12-11T09:00:00+08:00",
          endTimestamp: "2026-12-11T12:00:00+08:00",
          reason: "Concurrent adjustment 1 on Dec 11.",
        },
        idempotencyKey: generateAdjustmentIdempotencyKey(),
        fetchImpl: routeFetch,
      }),
      submitAddSession({
        payload: {
          internId: "INT-001",
          attendanceDate: "2026-12-12",
          startTimestamp: "2026-12-12T09:00:00+08:00",
          endTimestamp: "2026-12-12T12:00:00+08:00",
          reason: "Concurrent adjustment 2 on Dec 12.",
        },
        idempotencyKey: generateAdjustmentIdempotencyKey(),
        fetchImpl: routeFetch,
      }),
    ]);
    expect(c1.kind).toBe("confirmed");
    expect(c2.kind).toBe("confirmed");

    // 4. Malformed 200 & UI recovery state machine scoped to operationKey
    const malformed = await submitPatchSession({
      sessionId: "SES-INT1-COMP",
      payload: payload1,
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: async () => new Response("not-json", { status: 200 }),
    });
    expect(malformed.kind).toBe("uncertain_malformed_success");

    const attempt = {
      operationKey: "SES-INT1-COMP",
      kind: "EDIT_SESSION" as const,
      sessionId: "SES-INT1-COMP",
      payload: payload1,
      idempotencyKey: key1,
    };
    let s = createInitialAdjustmentUiState();
    expect(canEditAdjustmentForm(s, "SES-INT1-COMP")).toBe(true);
    s = transitionAdjustmentStart(s, attempt);
    expect(canEditAdjustmentForm(s, "SES-INT1-COMP")).toBe(false);
    s = transitionAdjustmentOutcome(attempt, malformed);
    expect(s.phase).toBe("uncertain_outcome");
    expect(canEditAdjustmentForm(s, "SES-INT1-COMP")).toBe(false);
    expect(canEditAdjustmentForm(s, "SES-OTHER")).toBe(true);
    s = transitionAdjustmentRecordRefreshed(s);
    if (s.phase === "uncertain_outcome") expect(s.recordRefreshed).toBe(true);
    s = transitionAdjustmentRequestDiscard(s);
    s = transitionAdjustmentCancelDiscard(s);
    expect(s.phase).toBe("uncertain_outcome");
    s = transitionAdjustmentRequestDiscard(s);
    s = transitionAdjustmentConfirmDiscard(s);
    expect(s.phase).toBe("idle");

    // Verify human-readable before/after diff helper for ADD_SESSION (beforeJson = "null")
    const addDiff = computeAuditBeforeAfterDiff(
      "null",
      JSON.stringify({
        sessionId: "SES-NEW",
        attendanceDate: "2026-12-11",
        startTimestamp: "2026-12-11T09:00:00+08:00",
        endTimestamp: "2026-12-11T12:00:00+08:00",
        durationMinutes: 180,
        status: "ADJUSTED",
        remarks: "Added",
      }),
    );
    expect(addDiff.some((d) => d.field === "Status" && d.beforeValue === "None" && d.afterValue === "ADJUSTED")).toBe(true);
  });
});
