import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttendanceSession, InternProfile } from "@hiraiya/core";
import { POST as postReviewCorrection } from "@/app/api/corrections/[requestId]/review/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  DEFAULT_SUPERVISOR_QUEUE_FILTERS,
  REVIEW_CSRF_HEADER_NAME,
  REVIEW_CSRF_HEADER_VALUE,
  canEditReviewForm,
  createInitialReviewUiState,
  filterSupervisorCorrectionQueue,
  generateReviewIdempotencyKey,
  submitCorrectionReview,
  transitionReviewCancelDiscard,
  transitionReviewConfirmDiscard,
  transitionReviewOutcome,
  transitionReviewQueueRefreshed,
  transitionReviewRequestDiscard,
  transitionReviewStart,
  validateReviewNotes,
} from "@/lib/corrections/review";
import { loadSupervisorCorrectionQueueData } from "@/lib/dashboard/supervisor-corrections";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

async function seedSessionsForIntern(h: Awaited<ReturnType<typeof setupTestHarness>>, internId: string) {
  const base: AttendanceSession = {
    sessionId: `SES-COMP-${internId}`,
    internId,
    attendanceDate: "2026-12-18",
    startTimestamp: "2026-12-18T01:00:00.000Z", // 09:00 Manila
    endTimestamp: "2026-12-18T04:00:00.000Z", // 12:00 Manila
    durationMinutes: 180,
    source: "DISCORD",
    status: "COMPLETED",
    remarks: "Initial remark",
    idempotencyKey: `seed-comp:${internId}`,
    originalStartTimestamp: "2026-12-18T01:00:00.000Z",
    originalEndTimestamp: "2026-12-18T04:00:00.000Z",
    createdAt: "2026-12-18T01:00:00.000Z",
    updatedAt: "2026-12-18T04:00:00.000Z",
  };
  const flagged: AttendanceSession = {
    ...base,
    sessionId: `SES-FLAG-${internId}`,
    attendanceDate: "2026-12-19",
    startTimestamp: "2026-12-19T01:00:00.000Z",
    endTimestamp: null,
    durationMinutes: null,
    status: "FLAGGED_MISSING_OUT",
    idempotencyKey: `seed-flag:${internId}`,
    originalStartTimestamp: "2026-12-19T01:00:00.000Z",
    originalEndTimestamp: null,
  };
  await h.runtime.attendance.appendSession(base);
  await h.runtime.attendance.appendSession(flagged);
  return { base, flagged };
}

describe("Phase 8C.2 — Supervisor Correction Review Queue, Authorization, Workflows, Idempotency & Recovery (Offline)", () => {
  it("enforces queue loader authorization, assigned scoping, filtering, error states, and zero repository mutations", async () => {
    const h = await setupTestHarness();
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    const sup2 = (await h.runtime.users.findByInternId("SUP-002"))!;
    const intern1 = (await h.runtime.users.findByInternId("INT-001"))!;
    const admin1 = (await h.runtime.users.findByInternId("ADM-001"))!;

    await seedSessionsForIntern(h, "INT-001");
    await seedSessionsForIntern(h, "INT-002");

    await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: "SES-COMP-INT-001",
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE",
      reason: "Assigned intern INT-001 remark request.",
      idempotencyKey: "q-cor-1",
      nowTimestamp: "2026-12-18T11:00:00.000Z",
    });
    await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-002",
      targetSessionId: "SES-COMP-INT-002",
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE",
      reason: "Foreign intern INT-002 remark request.",
      idempotencyKey: "q-cor-2",
      nowTimestamp: "2026-12-18T11:05:00.000Z",
    });

    // Non-supervisors & disabled supervisor denied
    expect((await loadSupervisorCorrectionQueueData(intern1)).ok).toBe(false);
    expect((await loadSupervisorCorrectionQueueData(admin1)).ok).toBe(false);
    expect((await loadSupervisorCorrectionQueueData({ ...sup1, status: "INACTIVE" })).ok).toBe(false);

    // Spy on ALL write methods to prove zero mutations during load & filter
    const writeSpies = [
      vi.spyOn(h.runtime.attendance, "appendSession"),
      vi.spyOn(h.runtime.attendance, "updateSession"),
      vi.spyOn(h.runtime.corrections, "create"),
      vi.spyOn(h.runtime.corrections, "update"),
      vi.spyOn(h.runtime.auditLogs, "append"),
    ];

    const q1 = await loadSupervisorCorrectionQueueData(sup1);
    expect(q1.ok).toBe(true);
    if (q1.ok) {
      expect(q1.data.counts.total).toBe(1);
      expect(q1.data.counts.pending).toBe(1);
      expect(q1.data.counts.affectedInternsCount).toBe(1);
      expect(q1.data.items.map((i) => i.internId)).toEqual(["INT-001"]);
      expect(q1.data.items[0]?.targetSession?.sessionId).toBe("SES-COMP-INT-001");
      const raw = JSON.stringify(q1.data);
      expect(raw).not.toContain("INT-002");
      expect(raw).not.toContain("D-INT-1");

      // Queue filtering
      expect(filterSupervisorCorrectionQueue(q1.data.items, DEFAULT_SUPERVISOR_QUEUE_FILTERS)).toHaveLength(1);
      expect(filterSupervisorCorrectionQueue(q1.data.items, { ...DEFAULT_SUPERVISOR_QUEUE_FILTERS, status: "REVIEWED" })).toHaveLength(0);
      expect(filterSupervisorCorrectionQueue(q1.data.items, { ...DEFAULT_SUPERVISOR_QUEUE_FILTERS, requestType: "EDIT_TIME" })).toHaveLength(0);
      expect(filterSupervisorCorrectionQueue(q1.data.items, { ...DEFAULT_SUPERVISOR_QUEUE_FILTERS, search: "remark" })).toHaveLength(1);
    }

    for (const spy of writeSpies) {
      expect(spy).not.toHaveBeenCalled();
    }

    // Unassigned supervisor -> genuine empty queue
    const emptySup: InternProfile = { ...sup2, internId: "SUP-EMPTY", discordUserId: "D-EMPTY" };
    await h.runtime.users.upsertUser(emptySup);
    const emptyQ = await loadSupervisorCorrectionQueueData(emptySup);
    expect(emptyQ.ok).toBe(true);
    if (emptyQ.ok) {
      expect(emptyQ.data.items).toEqual([]);
      expect(emptyQ.data.counts.total).toBe(0);
    }

    // Storage outage surfaces sanitized error without fabricating zero counts
    vi.spyOn(h.runtime.users, "listBySupervisorId").mockRejectedValueOnce(new Error("Sheets 503"));
    const outage = await loadSupervisorCorrectionQueueData(sup1);
    expect(outage.ok).toBe(false);
    if (!outage.ok) expect(outage.errorMessage).not.toContain("Sheets 503");
  });

  it("enforces complete server-side review authorization, CSRF, schema, edit authority, and live reassignment with zero unauthorized mutations", async () => {
    const h = await setupTestHarness();
    await seedSessionsForIntern(h, "INT-001");
    const { request: pending } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: "SES-COMP-INT-001",
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE",
      reason: "Pending remark correction for auth verification.",
      idempotencyKey: "auth-cor-1",
      nowTimestamp: "2026-12-18T11:00:00.000Z",
    });

    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const sup2Cookie = await h.mintSessionCookie("SUP-002", "D-SUP-2");
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    const callReview = (reqId: string, headers: Record<string, string>, body: unknown) =>
      postReviewCorrection(
        new Request(`http://localhost:3000/api/corrections/${reqId}/review`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ requestId: reqId }) },
      );

    const validBody = { decision: "APPROVED", reviewNotes: "Verified attendance note." };

    // 1. Unauthenticated -> 401
    expect(
      (
        await callReview(
          pending.requestId,
          {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            [REVIEW_CSRF_HEADER_NAME]: REVIEW_CSRF_HEADER_VALUE,
          },
          validBody,
        )
      ).status,
    ).toBe(401);

    // 2. Intern, unauthorized Admin, unassigned SUP-002 -> 403
    for (const cookie of [internCookie, adminCookie, sup2Cookie]) {
      expect((await callReview(pending.requestId, h.browserHeaders(cookie), validBody)).status).toBe(403);
    }

    // 3. Nonexistent requestId -> generic 403
    expect((await callReview("COR-DOES-NOT-EXIST", h.browserHeaders(sup1Cookie), validBody)).status).toBe(403);

    // 4. Missing CSRF header -> 403
    expect(
      (
        await callReview(
          pending.requestId,
          { "content-type": "application/json", cookie: sup1Cookie, origin: "http://localhost:3000" },
          validBody,
        )
      ).status,
    ).toBe(403);

    // 5. Short review notes (< 5 chars) & extra schema fields -> 400
    expect(validateReviewNotes("   ").ok).toBe(false);
    expect(validateReviewNotes("1234").ok).toBe(false);
    expect(validateReviewNotes("a".repeat(501)).ok).toBe(false);
    expect(validateReviewNotes("Valid note").ok).toBe(true);
    expect(
      (await callReview(pending.requestId, h.browserHeaders(sup1Cookie), { decision: "APPROVED", reviewNotes: "ok" }))
        .status,
    ).toBe(400);
    expect(
      (await callReview(pending.requestId, h.browserHeaders(sup1Cookie), { ...validBody, status: "APPROVED" }))
        .status,
    ).toBe(400);

    // 6. Disabled supervisor account -> immediately 401; Admin assigned WITHOUT canEditAttendance -> 403
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    await h.runtime.users.upsertUser({ ...sup1, status: "INACTIVE" });
    expect((await callReview(pending.requestId, h.browserHeaders(sup1Cookie), validBody)).status).toBe(401);
    await h.runtime.users.upsertUser({ ...sup1, status: "ACTIVE" });

    // 7. Reassign INT-001 to ADM-001 (canEditAttendance=false) -> BOTH SUP-001 and ADM-001 denied (403)
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;
    await h.runtime.users.upsertUser({ ...int1, supervisorId: "ADM-001", supervisorName: "Admin One" });
    expect((await callReview(pending.requestId, h.browserHeaders(sup1Cookie), validBody)).status).toBe(403);
    expect((await callReview(pending.requestId, h.browserHeaders(adminCookie), validBody)).status).toBe(403);

    // Zero mutations occurred across all unauthorized attempts
    expect((await h.runtime.corrections.findById(pending.requestId))?.status).toBe("PENDING");
    expect(await h.runtime.auditLogs.listByIntern("INT-001")).toHaveLength(0);
  });

  it("executes all 4 correction review types, rejection safety, persistent idempotency, lost-response retry, and UI recovery state machine", async () => {
    const h = await setupTestHarness();
    await seedSessionsForIntern(h, "INT-001");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");

    const routeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const reqId = decodeURIComponent(url.split("/api/corrections/")[1]!.split("/review")[0]!);
      const hdrs = new Headers(init?.headers);
      hdrs.set("cookie", sup1Cookie);
      hdrs.set("origin", "http://localhost:3000");
      return postReviewCorrection(
        new Request(`http://localhost:3000${url}`, {
          method: init?.method,
          headers: hdrs,
          body: init?.body,
        }),
        { params: Promise.resolve({ requestId: reqId }) },
      );
    };

    // 1. REMARK_UPDATE approval + same-key replay + conflict
    const { request: corRemark } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: "SES-COMP-INT-001",
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE",
      reason: "Please note morning session covered API testing.",
      idempotencyKey: "wf-cor-1",
      nowTimestamp: "2026-12-18T11:00:00.000Z",
    });

    const key1 = generateReviewIdempotencyKey();
    const approved1 = await submitCorrectionReview({
      requestId: corRemark.requestId,
      payload: { decision: "APPROVED", reviewNotes: "Approved: API testing session." },
      idempotencyKey: key1,
      fetchImpl: routeFetch,
    });
    expect(approved1.kind).toBe("confirmed");
    if (approved1.kind === "confirmed") {
      expect(approved1.result.status).toBe("APPROVED");
      expect(approved1.result.idempotentReplay).toBe(false);
    }

    // Same-key replay -> confirmed with idempotentReplay: true, 0 duplicate audit logs
    const replayed1 = await submitCorrectionReview({
      requestId: corRemark.requestId,
      payload: { decision: "APPROVED", reviewNotes: "Approved: API testing session." },
      idempotencyKey: key1,
      fetchImpl: routeFetch,
    });
    expect(replayed1.kind).toBe("confirmed");
    if (replayed1.kind === "confirmed") expect(replayed1.result.idempotentReplay).toBe(true);
    expect(await h.runtime.auditLogs.listByIntern("INT-001")).toHaveLength(1);

    // Conflicting reuse of same key -> idempotency_conflict (409)
    const conflict1 = await submitCorrectionReview({
      requestId: corRemark.requestId,
      payload: { decision: "REJECTED", reviewNotes: "Different decision on same key." },
      idempotencyKey: key1,
      fetchImpl: routeFetch,
    });
    expect(conflict1.kind).toBe("idempotency_conflict");

    // Second independent review on already-approved request -> conflict (409)
    const secondReview = await submitCorrectionReview({
      requestId: corRemark.requestId,
      payload: { decision: "REJECTED", reviewNotes: "Cannot reject already approved request." },
      idempotencyKey: generateReviewIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(secondReview.kind).toBe("conflict");

    // 2. EDIT_TIME approval (extends 09:00-12:00 to 09:00-18:00 -> 540m - 60m = 480m credited)
    const { request: corEdit } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: "SES-COMP-INT-001",
      attendanceDate: "2026-12-18",
      requestType: "EDIT_TIME",
      proposedEndTimestamp: "2026-12-18T18:00:00+08:00",
      reason: "Forgot to clock out at 6 PM after deployment.",
      idempotencyKey: "wf-cor-2",
      nowTimestamp: "2026-12-18T11:10:00.000Z",
    });
    const editRes = await submitCorrectionReview({
      requestId: corEdit.requestId,
      payload: { decision: "APPROVED", reviewNotes: "Verified 6 PM end time." },
      idempotencyKey: generateReviewIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(editRes.kind).toBe("confirmed");
    const editedSession = (await h.runtime.attendance.listSessionsByIntern("INT-001")).find(
      (s) => s.sessionId === "SES-COMP-INT-001",
    )!;
    expect(editedSession.originalEndTimestamp).toBe("2026-12-18T04:00:00.000Z"); // original preserved
    expect(editedSession.durationMinutes).toBe(540);

    // 3. RESOLVE_MISSING_OUT approval (closes SES-FLAG-INT-001 on 2026-12-19)
    const { request: corFlag } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: "SES-FLAG-INT-001",
      attendanceDate: "2026-12-19",
      requestType: "RESOLVE_MISSING_OUT",
      proposedEndTimestamp: "2026-12-19T18:00:00+08:00",
      reason: "Closed laptop without clicking Time Out.",
      idempotencyKey: "wf-cor-3",
      nowTimestamp: "2026-12-19T11:15:00.000Z",
    });
    const flagRes = await submitCorrectionReview({
      requestId: corFlag.requestId,
      payload: { decision: "APPROVED", reviewNotes: "Verified Dec 19 Time Out." },
      idempotencyKey: generateReviewIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(flagRes.kind).toBe("confirmed");

    // 3b. ADD_MISSING_SESSION approval (adds new session on 2026-12-15 -> 480m credited)
    const { request: corAddApprove } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: null,
      attendanceDate: "2026-12-15",
      requestType: "ADD_MISSING_SESSION",
      proposedStartTimestamp: "2026-12-15T09:00:00+08:00",
      proposedEndTimestamp: "2026-12-15T18:00:00+08:00",
      reason: "Logged shift offline during internet outage on Dec 15.",
      idempotencyKey: "wf-cor-3b",
      nowTimestamp: "2026-12-18T11:18:00.000Z",
    });
    const addApproveRes = await submitCorrectionReview({
      requestId: corAddApprove.requestId,
      payload: { decision: "APPROVED", reviewNotes: "Verified Dec 15 offline shift logs." },
      idempotencyKey: generateReviewIdempotencyKey(),
      fetchImpl: routeFetch,
    });
    expect(addApproveRes.kind).toBe("confirmed");

    // 4. ADD_MISSING_SESSION rejection -> 0 new sessions & 0 new audit logs
    const auditsBeforeRej = (await h.runtime.auditLogs.listByIntern("INT-001")).length;
    const sessionsBeforeRej = (await h.runtime.attendance.listSessionsByIntern("INT-001")).length;
    const { request: corAdd } = await h.runtime.dataService.submitCorrectionRequest({
      internId: "INT-001",
      targetSessionId: null,
      attendanceDate: "2026-12-16",
      requestType: "ADD_MISSING_SESSION",
      proposedStartTimestamp: "2026-12-16T09:00:00+08:00",
      proposedEndTimestamp: "2026-12-16T18:00:00+08:00",
      reason: "Requesting missing shift addition for Dec 16.",
      idempotencyKey: "wf-cor-4",
      nowTimestamp: "2026-12-18T11:20:00.000Z",
    });

    // Simulate lost response after persisted rejection -> retry recovers cleanly
    const rejKey = generateReviewIdempotencyKey();
    const lostRejOutcome = await submitCorrectionReview({
      requestId: corAdd.requestId,
      payload: { decision: "REJECTED", reviewNotes: "No shift scheduled on Dec 16." },
      idempotencyKey: rejKey,
      fetchImpl: async (input, init) => {
        await routeFetch(input, init);
        throw new Error("ECONNRESET after rejection write");
      },
    });
    expect(lostRejOutcome.kind).toBe("uncertain_network");

    const recoveredRej = await submitCorrectionReview({
      requestId: corAdd.requestId,
      payload: { decision: "REJECTED", reviewNotes: "No shift scheduled on Dec 16." },
      idempotencyKey: rejKey,
      fetchImpl: routeFetch,
    });
    expect(recoveredRej.kind).toBe("confirmed");
    if (recoveredRej.kind === "confirmed") {
      expect(recoveredRej.result.status).toBe("REJECTED");
      expect(recoveredRej.result.idempotentReplay).toBe(true);
    }
    expect((await h.runtime.auditLogs.listByIntern("INT-001")).length).toBe(auditsBeforeRej);
    expect((await h.runtime.attendance.listSessionsByIntern("INT-001")).length).toBe(sessionsBeforeRej);

    // 5. Malformed HTTP 200 & mismatched requestId + UI review state machine transitions
    const attempt = {
      requestId: corAdd.requestId,
      payload: { decision: "APPROVED" as const, reviewNotes: "UI state machine test note." },
      idempotencyKey: generateReviewIdempotencyKey(),
    };
    const badJson200 = await submitCorrectionReview({
      requestId: attempt.requestId,
      payload: attempt.payload,
      idempotencyKey: attempt.idempotencyKey,
      fetchImpl: async () => new Response("bad-json{{", { status: 200 }),
    });
    expect(badJson200.kind).toBe("uncertain_malformed_success");

    const mismatchedReqId = await submitCorrectionReview({
      requestId: attempt.requestId,
      payload: attempt.payload,
      idempotencyKey: attempt.idempotencyKey,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ ok: true, data: { request: { requestId: "COR-OTHER", status: "APPROVED" } } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    expect(mismatchedReqId.kind).toBe("uncertain_malformed_success");

    let uiState = createInitialReviewUiState();
    uiState = transitionReviewStart(uiState, attempt);
    expect(uiState.phase).toBe("submitting");
    expect(canEditReviewForm(uiState)).toBe(false);
    // Double submit ignored while submitting
    expect(transitionReviewStart(uiState, { ...attempt, idempotencyKey: "other-key" })).toBe(uiState);

    uiState = transitionReviewOutcome(attempt, badJson200);
    expect(uiState.phase).toBe("uncertain_outcome");
    expect(canEditReviewForm(uiState)).toBe(false);
    uiState = transitionReviewQueueRefreshed(uiState);
    expect(uiState.phase).toBe("uncertain_outcome");
    // Premature confirm discard ignored
    expect(transitionReviewConfirmDiscard(uiState).phase).toBe("uncertain_outcome");
    uiState = transitionReviewRequestDiscard(uiState);
    uiState = transitionReviewCancelDiscard(uiState);
    expect(uiState.phase).toBe("uncertain_outcome");
    uiState = transitionReviewRequestDiscard(uiState);
    uiState = transitionReviewConfirmDiscard(uiState);
    expect(uiState.phase).toBe("idle");
    expect(canEditReviewForm(uiState)).toBe(true);
  });
});
