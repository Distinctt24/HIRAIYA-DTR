import { afterEach, describe, expect, it } from "vitest";
import type { AttendanceSession } from "@hiraiya/core";
import { PATCH as patchAdjustSession } from "@/app/api/attendance/sessions/[sessionId]/route";
import { POST as postReviewCorrection } from "@/app/api/corrections/[requestId]/review/route";
import { GET as getAuditLogs } from "@/app/api/audit-logs/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  generateAdjustmentIdempotencyKey,
  getAvailableActionsForSession,
  submitPatchSession,
} from "@/lib/attendance/adjustment";
import {
  generateReviewIdempotencyKey,
  submitCorrectionReview,
} from "@/lib/corrections/review";
import { loadSupervisorAuditHistoryData } from "@/lib/dashboard/supervisor-audit";
import { loadSupervisorCorrectionQueueData } from "@/lib/dashboard/supervisor-corrections";
import {
  loadSupervisorDashboardData,
  loadSupervisorInternDetailData,
} from "@/lib/dashboard/supervisor-dashboard";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

async function seedPortalFixtures(h: Awaited<ReturnType<typeof setupTestHarness>>) {
  const sessions: AttendanceSession[] = [
    {
      sessionId: "SES-P8C4-COMP",
      internId: "INT-001",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T01:00:00.000Z", // 09:00 Manila
      endTimestamp: "2026-12-18T05:00:00.000Z", // 13:00 Manila (240m -> 180m credited)
      durationMinutes: 240,
      source: "DISCORD",
      status: "COMPLETED",
      remarks: "Regular weekday shift",
      idempotencyKey: "seed-p8c4-comp",
      originalStartTimestamp: "2026-12-18T01:00:00.000Z",
      originalEndTimestamp: "2026-12-18T05:00:00.000Z",
      createdAt: "2026-12-18T01:00:00.000Z",
      updatedAt: "2026-12-18T05:00:00.000Z",
    },
    {
      sessionId: "SES-P8C4-PEND",
      internId: "INT-001",
      attendanceDate: "2026-12-19",
      startTimestamp: "2026-12-19T01:00:00.000Z",
      endTimestamp: "2026-12-19T05:00:00.000Z",
      durationMinutes: 240,
      source: "DISCORD",
      status: "PENDING_APPROVAL",
      remarks: "Saturday pending shift",
      idempotencyKey: "seed-p8c4-pend",
      originalStartTimestamp: "2026-12-19T01:00:00.000Z",
      originalEndTimestamp: "2026-12-19T05:00:00.000Z",
      createdAt: "2026-12-19T01:00:00.000Z",
      updatedAt: "2026-12-19T05:00:00.000Z",
    },
    {
      sessionId: "SES-P8C4-REJ",
      internId: "INT-001",
      attendanceDate: "2026-12-20",
      startTimestamp: "2026-12-20T01:00:00.000Z",
      endTimestamp: "2026-12-20T04:00:00.000Z",
      durationMinutes: 180,
      source: "DISCORD",
      status: "REJECTED",
      remarks: "Rejected Sunday shift",
      idempotencyKey: "seed-p8c4-rej",
      originalStartTimestamp: "2026-12-20T01:00:00.000Z",
      originalEndTimestamp: "2026-12-20T04:00:00.000Z",
      createdAt: "2026-12-20T01:00:00.000Z",
      updatedAt: "2026-12-20T04:00:00.000Z",
    },
    {
      sessionId: "SES-P8C4-VOID",
      internId: "INT-001",
      attendanceDate: "2026-12-17",
      startTimestamp: "2026-12-17T01:00:00.000Z",
      endTimestamp: "2026-12-17T04:00:00.000Z",
      durationMinutes: 180,
      source: "DISCORD",
      status: "VOIDED",
      remarks: "Voided shift",
      idempotencyKey: "seed-p8c4-void",
      originalStartTimestamp: "2026-12-17T01:00:00.000Z",
      originalEndTimestamp: "2026-12-17T04:00:00.000Z",
      createdAt: "2026-12-17T01:00:00.000Z",
      updatedAt: "2026-12-17T04:00:00.000Z",
    },
    {
      sessionId: "SES-P8C4-FOREIGN",
      internId: "INT-002",
      attendanceDate: "2026-12-18",
      startTimestamp: "2026-12-18T01:00:00.000Z",
      endTimestamp: "2026-12-18T05:00:00.000Z",
      durationMinutes: 240,
      source: "DISCORD",
      status: "COMPLETED",
      remarks: "Foreign intern shift",
      idempotencyKey: "seed-p8c4-foreign",
      originalStartTimestamp: "2026-12-18T01:00:00.000Z",
      originalEndTimestamp: "2026-12-18T05:00:00.000Z",
      createdAt: "2026-12-18T01:00:00.000Z",
      updatedAt: "2026-12-18T05:00:00.000Z",
    },
  ];
  for (const s of sessions) {
    await h.runtime.attendance.appendSession(s);
  }
}

describe("Phase 8C.4 — Consolidated Supervisor Portal Acceptance (Offline)", () => {
  it("enforces status transition safety (DEF-8C4-01) and prevents cross-intern record existence disclosure", async () => {
    const h = await setupTestHarness();
    await seedPortalFixtures(h);

    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const sup2Cookie = await h.mintSessionCookie("SUP-002", "D-SUP-2");

    // 1. Client action eligibility matrix matches server rules
    expect(getAvailableActionsForSession("VOIDED", true)).toEqual([]);
    expect(getAvailableActionsForSession("REJECTED", true)).toEqual(["VOID_SESSION"]);
    expect(getAvailableActionsForSession("PENDING_APPROVAL", true)).toEqual([
      "APPROVE_NON_WORKING_DAY",
      "REJECT_NON_WORKING_DAY",
      "VOID_SESSION",
    ]);
    expect(getAvailableActionsForSession("FLAGGED_MISSING_OUT", false)).toEqual([
      "RESOLVE_FLAGGED",
      "VOID_SESSION",
    ]);
    expect(getAvailableActionsForSession("COMPLETED", true)).toEqual([
      "EDIT_SESSION",
      "VOID_SESSION",
    ]);

    const callPatch = (sessionId: string, cookie: string, body: unknown) =>
      patchAdjustSession(
        new Request(`http://localhost:3000/api/attendance/sessions/${sessionId}`, {
          method: "PATCH",
          headers: h.browserHeaders(cookie),
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ sessionId }) },
      );

    // 2. Prohibited server-side status transitions -> 400 VALIDATION_ERROR
    // Cannot edit or restore VOIDED session
    expect(
      (
        await callPatch("SES-P8C4-VOID", sup1Cookie, {
          internId: "INT-001",
          actionType: "EDIT_SESSION",
          status: "ADJUSTED",
          reason: "Attempting prohibited restoration of voided session.",
        })
      ).status,
    ).toBe(400);

    // Cannot bypass approval by editing PENDING_APPROVAL via EDIT_SESSION
    expect(
      (
        await callPatch("SES-P8C4-PEND", sup1Cookie, {
          internId: "INT-001",
          actionType: "EDIT_SESSION",
          status: "ADJUSTED",
          reason: "Attempting EDIT_SESSION bypass on pending non-working day.",
        })
      ).status,
    ).toBe(400);

    // Cannot edit REJECTED session into credited session
    expect(
      (
        await callPatch("SES-P8C4-REJ", sup1Cookie, {
          internId: "INT-001",
          actionType: "EDIT_SESSION",
          status: "ADJUSTED",
          reason: "Attempting EDIT_SESSION on rejected non-working day.",
        })
      ).status,
    ).toBe(400);

    // Cannot call APPROVE_NON_WORKING_DAY or RESOLVE_FLAGGED on COMPLETED session
    expect(
      (
        await callPatch("SES-P8C4-COMP", sup1Cookie, {
          internId: "INT-001",
          actionType: "APPROVE_NON_WORKING_DAY",
          reason: "Wrong action for regular completed session.",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await callPatch("SES-P8C4-COMP", sup1Cookie, {
          internId: "INT-001",
          actionType: "RESOLVE_FLAGGED",
          endTimestamp: "2026-12-18T14:00:00+08:00",
          reason: "Wrong action for already closed completed session.",
        })
      ).status,
    ).toBe(400);

    // 3. Record existence disclosure checks (Section 7)
    // Unassigned SUP-002 gets identical 403 for existing vs. nonexistent session on INT-001
    const unauthExisting = await callPatch("SES-P8C4-COMP", sup2Cookie, {
      internId: "INT-001",
      actionType: "EDIT_SESSION",
      reason: "Unauthorized probe against existing session.",
    });
    const unauthMissing = await callPatch("SES-DOES-NOT-EXIST", sup2Cookie, {
      internId: "INT-001",
      actionType: "EDIT_SESSION",
      reason: "Unauthorized probe against nonexistent session.",
    });
    expect(unauthExisting.status).toBe(403);
    expect(unauthMissing.status).toBe(403);

    // Assigned SUP-001 probing foreign SES-P8C4-FOREIGN under INT-001 gets identical 404 as nonexistent session
    const probeForeign = await callPatch("SES-P8C4-FOREIGN", sup1Cookie, {
      internId: "INT-001",
      actionType: "EDIT_SESSION",
      reason: "Probing foreign intern session under assigned intern.",
    });
    const probeMissing = await callPatch("SES-NO-SUCH-SESSION", sup1Cookie, {
      internId: "INT-001",
      actionType: "EDIT_SESSION",
      reason: "Probing nonexistent session under assigned intern.",
    });
    expect(probeForeign.status).toBe(404);
    expect(probeMissing.status).toBe(404);

    // Nonexistent vs. foreign internId on detail loader & GET /api/audit-logs -> identical forbidden
    expect((await loadSupervisorInternDetailData(sup1, "INT-002")).ok).toBe(false);
    expect((await loadSupervisorInternDetailData(sup1, "INT-999")).ok).toBe(false);
    expect(
      (
        await getAuditLogs(
          new Request("http://localhost:3000/api/audit-logs?internId=INT-002", {
            headers: { cookie: sup1Cookie },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await getAuditLogs(
          new Request("http://localhost:3000/api/audit-logs?internId=INT-999", {
            headers: { cookie: sup1Cookie },
          }),
        )
      ).status,
    ).toBe(403);

    // Zero mutations occurred
    expect(await h.runtime.auditLogs.listByIntern("INT-001")).toHaveLength(0);
  });

  it("verifies cross-workflow consistency (Scenarios A-F) and audit privacy across all 4 supervisor pages", async () => {
    const h = await setupTestHarness();
    await seedPortalFixtures(h);

    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");

    const routeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const hdrs = new Headers(init?.headers);
      hdrs.set("cookie", sup1Cookie);
      hdrs.set("origin", "http://localhost:3000");
      if (url.includes("/api/corrections/")) {
        const reqId = decodeURIComponent(url.split("/api/corrections/")[1]!.split("/review")[0]!);
        return postReviewCorrection(
          new Request(`http://localhost:3000${url}`, {
            method: init?.method,
            headers: hdrs,
            body: init?.body,
          }),
          { params: Promise.resolve({ requestId: reqId }) },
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

    // Scenario A: Direct adjustment extending SES-P8C4-COMP to 09:00-18:00 (540m - 60m = 480m credited)
    const adjKey = generateAdjustmentIdempotencyKey();
    const adjRes = await submitPatchSession({
      sessionId: "SES-P8C4-COMP",
      payload: {
        internId: "INT-001",
        actionType: "EDIT_SESSION",
        startTimestamp: "2026-12-18T09:00:00+08:00",
        endTimestamp: "2026-12-18T18:00:00+08:00",
        status: "ADJUSTED",
        remarks: "Verified full 9h shift",
        reason: "Scenario A direct timestamp extension verified.",
      },
      idempotencyKey: adjKey,
      fetchImpl: routeFetch,
    });
    expect(adjRes.kind).toBe("confirmed");

    // Cross-page consistency check: Dashboard, Detail, and Audit all agree on 480 credited minutes & 1 audit log
    const dashAfterA = await loadSupervisorDashboardData(sup1);
    const detailAfterA = await loadSupervisorInternDetailData(sup1, "INT-001");
    const auditAfterA = await loadSupervisorAuditHistoryData(sup1);
    expect(dashAfterA.ok && detailAfterA.ok && auditAfterA.ok).toBe(true);
    if (dashAfterA.ok && detailAfterA.ok && auditAfterA.ok) {
      expect(dashAfterA.data.interns[0]!.creditedMinutes).toBe(480);
      expect(detailAfterA.data.progress.creditedMinutes).toBe(480);
      expect(auditAfterA.data.logs).toHaveLength(1);

      // Section 9 Audit Privacy verification: no Discord snowflake, no email, no idempotencyKey/payloadHash/raw JSON
      const serializedAudit = JSON.stringify(auditAfterA.data.logs[0]!);
      expect(auditAfterA.data.logs[0]!.actorUserId).toBe("SUP-001");
      expect(serializedAudit).not.toContain("D-SUP-1");
      expect(serializedAudit).not.toContain("idempotencyKey");
      expect(serializedAudit).not.toContain("payloadHash");
      expect(serializedAudit).not.toContain("beforeJson");
      expect(serializedAudit).not.toContain("afterJson");
    }

    // Scenario B & C: Correction Approval (REMARK_UPDATE) & Correction Rejection
    const { request: corApp } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: "SES-P8C4-COMP",
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE",
      reason: "Please add QA sign-off note to Dec 18 shift.",
      idempotencyKey: "sc-b-cor",
      nowTimestamp: "2026-12-18T11:00:00.000Z",
    });
    const { request: corRej } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: null,
      attendanceDate: "2026-12-15",
      requestType: "ADD_MISSING_SESSION",
      proposedStartTimestamp: "2026-12-15T09:00:00+08:00",
      proposedEndTimestamp: "2026-12-15T18:00:00+08:00",
      reason: "Unverified Dec 15 shift request for rejection test.",
      idempotencyKey: "sc-c-cor",
      nowTimestamp: "2026-12-18T11:05:00.000Z",
    });

    const queueBefore = await loadSupervisorCorrectionQueueData(sup1);
    expect(queueBefore.ok && queueBefore.data.counts.pending === 2).toBe(true);

    // Scenario F (Uncertain outcome + exact same-key retry) exercised on Scenario B approval
    const appKey = generateReviewIdempotencyKey();
    const lostApp = await submitCorrectionReview({
      requestId: corApp.requestId,
      payload: { decision: "APPROVED", reviewNotes: "Approved QA sign-off remark." },
      idempotencyKey: appKey,
      fetchImpl: async (input, init) => {
        await routeFetch(input, init);
        throw new Error("Simulated network drop after approval persistence");
      },
    });
    expect(lostApp.kind).toBe("uncertain_network");

    const retryApp = await submitCorrectionReview({
      requestId: corApp.requestId,
      payload: { decision: "APPROVED", reviewNotes: "Approved QA sign-off remark." },
      idempotencyKey: appKey,
      fetchImpl: routeFetch,
    });
    expect(retryApp.kind).toBe("confirmed");
    if (retryApp.kind === "confirmed") expect(retryApp.result.idempotentReplay).toBe(true);

    // Scenario C: Reject second request -> 0 new audit logs, credited still 480m
    const auditsBeforeRej = (await h.runtime.auditLogs.listByIntern("INT-001")).length;
    const rejRes = await submitCorrectionReview({
      requestId: corRej.requestId,
      payload: { decision: "REJECTED", reviewNotes: "No attendance evidence for Dec 15." },
      idempotencyKey: generateReviewIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(rejRes.kind).toBe("confirmed");
    expect((await h.runtime.auditLogs.listByIntern("INT-001")).length).toBe(auditsBeforeRej);

    // Scenario D: Void SES-P8C4-COMP -> preserved as VOIDED, credited drops 480 -> 0, restoration blocked
    const voidRes = await submitPatchSession({
      sessionId: "SES-P8C4-COMP",
      payload: {
        internId: "INT-001",
        actionType: "VOID_SESSION",
        status: "VOIDED",
        reason: "Scenario D voiding session after audit review.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(voidRes.kind).toBe("confirmed");
    const detailAfterVoid = await loadSupervisorInternDetailData(sup1, "INT-001");
    expect(detailAfterVoid.ok && detailAfterVoid.data.progress.creditedMinutes === 0).toBe(true);

    // Scenario E: Reassign INT-001 mid-session -> subsequent mutation denied (403)
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;
    await h.runtime.users.upsertUser({ ...int1, supervisorId: "SUP-002", supervisorName: "Supervisor Two" });
    const deniedAfterReassign = await submitPatchSession({
      sessionId: "SES-P8C4-PEND",
      payload: {
        internId: "INT-001",
        actionType: "APPROVE_NON_WORKING_DAY",
        status: "ADJUSTED",
        reason: "Attempting approval after intern reassignment.",
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(deniedAfterReassign.kind).toBe("forbidden");
  });
});
