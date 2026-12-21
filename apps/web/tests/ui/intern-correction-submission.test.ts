import { afterEach, describe, expect, it } from "vitest";
import type { AttendanceSession } from "@hiraiya/core";
import { POST as postBotCorrections } from "@/app/api/bot/corrections/route";
import { POST as postCorrections } from "@/app/api/corrections/route";
import { BOT_SIGNATURE_HEADER, setAppRuntimeForTests } from "@/lib/auth";
import {
  CORRECTION_CSRF_HEADER_NAME,
  CORRECTION_CSRF_HEADER_VALUE,
  CORRECTION_IDEMPOTENCY_HEADER_NAME,
  buildManilaIsoTimestamp,
  canEditSubmissionForm,
  createInitialSubmissionUiState,
  filterEligibleSessionsForType,
  generateCorrectionIdempotencyKey,
  isValidCalendarDate,
  submitCorrectionPayload,
  transitionCancelDiscard,
  transitionConfirmDiscard,
  transitionHistoryRefreshed,
  transitionRequestDiscard,
  transitionSubmissionOutcome,
  transitionSubmissionStart,
  validateAndBuildCorrectionPayload,
  type CorrectionFormState,
  type SelectableCorrectionSession,
} from "@/lib/corrections/submission";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

const COMPLETED_SESSION: SelectableCorrectionSession = {
  sessionId: "SES-COMP-1",
  attendanceDate: "2026-12-18",
  startTimestamp: "2026-12-18T01:00:00.000Z", // 09:00 Manila
  endTimestamp: "2026-12-18T10:00:00.000Z", // 18:00 Manila
  startDisplayManila: "9:00 AM",
  endDisplayManila: "6:00 PM",
  originalStartDisplayManila: "9:00 AM",
  originalEndDisplayManila: "6:00 PM",
  startWasAdjusted: false,
  endWasAdjusted: false,
  status: "COMPLETED",
  sourceLabel: "Discord",
  remarks: "",
};

const FLAGGED_SESSION: SelectableCorrectionSession = {
  sessionId: "SES-FLAG-1",
  attendanceDate: "2026-12-18",
  startTimestamp: "2026-12-18T14:00:00.000Z", // 22:00 Manila
  endTimestamp: null,
  startDisplayManila: "10:00 PM",
  endDisplayManila: null,
  originalStartDisplayManila: "10:00 PM",
  originalEndDisplayManila: null,
  startWasAdjusted: false,
  endWasAdjusted: false,
  status: "FLAGGED_MISSING_OUT",
  sourceLabel: "Discord",
  remarks: "",
};

const VOIDED_SESSION: SelectableCorrectionSession = {
  ...COMPLETED_SESSION,
  sessionId: "SES-VOID-1",
  status: "VOIDED",
};

const ALL_SESSIONS = [COMPLETED_SESSION, FLAGGED_SESSION, VOIDED_SESSION];

async function seedOwnedAndForeignSessions(h: Awaited<ReturnType<typeof setupTestHarness>>) {
  const mkSession = (overrides: Partial<AttendanceSession> & { sessionId: string; internId: string }): AttendanceSession => ({
    attendanceDate: "2026-12-18",
    startTimestamp: "2026-12-18T01:00:00.000Z", // 09:00 Manila
    endTimestamp: "2026-12-18T10:00:00.000Z", // 18:00 Manila
    durationMinutes: 540,
    source: "DISCORD",
    status: "COMPLETED",
    remarks: "",
    idempotencyKey: `seed-in:${overrides.sessionId}`,
    payloadHash: `hash-in:${overrides.sessionId}`,
    timeOutIdempotencyKey: `seed-out:${overrides.sessionId}`,
    timeOutPayloadHash: `hash-out:${overrides.sessionId}`,
    originalStartTimestamp: "2026-12-18T01:00:00.000Z",
    originalEndTimestamp: "2026-12-18T10:00:00.000Z",
    createdAt: "2026-12-18T01:00:00.000Z",
    updatedAt: "2026-12-18T10:00:00.000Z",
    ...overrides,
  });

  await h.runtime.attendance.appendSession(
    mkSession({ sessionId: "SES-OWN-COMP", internId: "INT-001", status: "COMPLETED" }),
  );
  await h.runtime.attendance.appendSession(
    mkSession({
      sessionId: "SES-OWN-FLAG",
      internId: "INT-001",
      startTimestamp: "2026-12-18T14:00:00.000Z", // 22:00 Manila
      endTimestamp: null,
      durationMinutes: null,
      status: "FLAGGED_MISSING_OUT",
      originalStartTimestamp: "2026-12-18T14:00:00.000Z",
      originalEndTimestamp: null,
    }),
  );
  await h.runtime.attendance.appendSession(
    mkSession({ sessionId: "SES-OWN-VOID", internId: "INT-001", status: "VOIDED" }),
  );
  // Contradictory flagged session that actually has an endTimestamp
  await h.runtime.attendance.appendSession(
    mkSession({
      sessionId: "SES-OWN-CONTRADICT",
      internId: "INT-001",
      status: "FLAGGED_MISSING_OUT",
      endTimestamp: "2026-12-18T10:00:00.000Z",
    }),
  );
  // Foreign session owned by INT-002
  await h.runtime.attendance.appendSession(
    mkSession({ sessionId: "SES-FOREIGN-INT2", internId: "INT-002", status: "COMPLETED" }),
  );
}

describe("Phase 8B.3b & 8B.3b.1 — Correction Submission Security, Validation, Idempotency & UI Recovery", () => {
  it("converts Asia/Manila dates and clocks safely across same-day, overnight, month, and year boundaries", () => {
    expect(isValidCalendarDate("2026-12-18")).toBe(true);
    expect(isValidCalendarDate("2026-02-29")).toBe(false);
    expect(isValidCalendarDate("2026-13-01")).toBe(false);

    expect(buildManilaIsoTimestamp("2026-12-18", "09:00")).toBe("2026-12-18T09:00:00+08:00");
    expect(buildManilaIsoTimestamp("2026-12-31", "23:45")).toBe("2026-12-31T23:45:00+08:00");
    expect(buildManilaIsoTimestamp("2027-01-01", "01:15")).toBe("2027-01-01T01:15:00+08:00");
    expect(buildManilaIsoTimestamp("2026-12-18", "25:00")).toBeNull();
    expect(buildManilaIsoTimestamp("2026-02-30", "09:00")).toBeNull();
  });

  it("enforces client-side type-specific eligibility, hidden-field cleanup, overnight end-date, and reason bounds", () => {
    expect(
      filterEligibleSessionsForType(ALL_SESSIONS, "2026-12-18", "EDIT_TIME").map((s) => s.sessionId),
    ).toEqual(["SES-COMP-1", "SES-FLAG-1"]);
    expect(
      filterEligibleSessionsForType(ALL_SESSIONS, "2026-12-18", "RESOLVE_MISSING_OUT").map(
        (s) => s.sessionId,
      ),
    ).toEqual(["SES-FLAG-1"]);
    expect(
      filterEligibleSessionsForType(ALL_SESSIONS, "2026-12-18", "ADD_MISSING_SESSION"),
    ).toEqual([]);

    const editOk = validateAndBuildCorrectionPayload({
      allSessions: ALL_SESSIONS,
      state: {
        attendanceDate: "2026-12-18",
        requestType: "EDIT_TIME",
        targetSessionId: "SES-COMP-1",
        proposedStartTime: "09:00",
        proposedEndDate: "2026-12-18",
        proposedEndTime: "18:30",
        reason: "Forgot to click Time Out immediately after wrap-up.",
      },
    });
    expect(editOk.ok).toBe(true);
    if (editOk.ok) {
      expect(editOk.payload.targetSessionId).toBe("SES-COMP-1");
      expect(editOk.payload.proposedStartTimestamp).toBeNull();
      expect(editOk.payload.proposedEndTimestamp).toBe("2026-12-18T18:30:00+08:00");
    }

    const editUnchanged = validateAndBuildCorrectionPayload({
      allSessions: ALL_SESSIONS,
      state: {
        attendanceDate: "2026-12-18",
        requestType: "EDIT_TIME",
        targetSessionId: "SES-COMP-1",
        proposedStartTime: "09:00",
        proposedEndDate: "2026-12-18",
        proposedEndTime: "18:00",
        reason: "No actual timestamp change provided here.",
      },
    });
    expect(editUnchanged.ok).toBe(false);

    const addOvernight = validateAndBuildCorrectionPayload({
      allSessions: ALL_SESSIONS,
      state: {
        attendanceDate: "2026-12-31",
        requestType: "ADD_MISSING_SESSION",
        targetSessionId: "SES-COMP-1",
        proposedStartTime: "22:00",
        proposedEndDate: "2027-01-01",
        proposedEndTime: "02:00",
        reason: "Overnight deployment maintenance shift across year boundary.",
      },
    });
    expect(addOvernight.ok).toBe(true);
    if (addOvernight.ok) {
      expect(addOvernight.payload.targetSessionId).toBeNull();
      expect(addOvernight.payload.proposedStartTimestamp).toBe("2026-12-31T22:00:00+08:00");
      expect(addOvernight.payload.proposedEndTimestamp).toBe("2027-01-01T02:00:00+08:00");
    }

    const addBadRange = validateAndBuildCorrectionPayload({
      allSessions: ALL_SESSIONS,
      state: {
        attendanceDate: "2026-12-18",
        requestType: "ADD_MISSING_SESSION",
        targetSessionId: "",
        proposedStartTime: "22:00",
        proposedEndDate: "2026-12-18",
        proposedEndTime: "02:00",
        reason: "Invalid same-day end before start timestamp.",
      },
    });
    expect(addBadRange.ok).toBe(false);

    const resolveOk = validateAndBuildCorrectionPayload({
      allSessions: ALL_SESSIONS,
      state: {
        attendanceDate: "2026-12-18",
        requestType: "RESOLVE_MISSING_OUT",
        targetSessionId: "SES-FLAG-1",
        proposedStartTime: "22:00",
        proposedEndDate: "2026-12-19",
        proposedEndTime: "01:00",
        reason: "Closed laptop before clicking Time Out after overnight work.",
      },
    });
    expect(resolveOk.ok).toBe(true);
    if (resolveOk.ok) {
      expect(resolveOk.payload.targetSessionId).toBe("SES-FLAG-1");
      expect(resolveOk.payload.proposedStartTimestamp).toBeNull();
      expect(resolveOk.payload.proposedEndTimestamp).toBe("2026-12-19T01:00:00+08:00");
    }

    const remarkOk = validateAndBuildCorrectionPayload({
      allSessions: ALL_SESSIONS,
      state: {
        attendanceDate: "2026-12-18",
        requestType: "REMARK_UPDATE",
        targetSessionId: "SES-COMP-1",
        proposedStartTime: "09:00",
        proposedEndDate: "2026-12-18",
        proposedEndTime: "18:00",
        reason: "Please note that afternoon work focused on sprint documentation.",
      },
    });
    expect(remarkOk.ok).toBe(true);
    if (remarkOk.ok) {
      expect(remarkOk.payload.proposedStartTimestamp).toBeNull();
      expect(remarkOk.payload.proposedEndTimestamp).toBeNull();
    }

    const baseState: CorrectionFormState = {
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE",
      targetSessionId: "SES-COMP-1",
      proposedStartTime: "",
      proposedEndDate: "2026-12-18",
      proposedEndTime: "",
      reason: "          ",
    };
    expect(
      validateAndBuildCorrectionPayload({ allSessions: ALL_SESSIONS, state: baseState }).ok,
    ).toBe(false);
    expect(
      validateAndBuildCorrectionPayload({
        allSessions: ALL_SESSIONS,
        state: { ...baseState, reason: "a".repeat(501) },
      }).ok,
    ).toBe(false);
  });

  it("enforces server-side authorization, identical generic 403 for foreign/nonexistent sessions, and zero mutations across web & bot routes", async () => {
    const h = await setupTestHarness();
    await seedOwnedAndForeignSessions(h);

    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const supCookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    const snapshotAll = async () => ({
      corrections: JSON.stringify(await h.runtime.corrections.listByIntern("INT-001")),
      corrections2: JSON.stringify(await h.runtime.corrections.listByIntern("INT-002")),
      sessions1: JSON.stringify(await h.runtime.attendance.listSessionsByIntern("INT-001")),
      sessions2: JSON.stringify(await h.runtime.attendance.listSessionsByIntern("INT-002")),
      summaries: JSON.stringify(await h.runtime.attendance.listDailySummaries("INT-001")),
      progress: JSON.stringify(await h.runtime.attendance.getProgress("INT-001")),
      audits: JSON.stringify(await h.runtime.auditLogs.listByIntern("INT-001")),
      holidays: JSON.stringify(await h.runtime.holidays.listAll()),
    });

    const before = await snapshotAll();

    const validRemarkPayload = {
      targetSessionId: "SES-OWN-COMP",
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE" as const,
      proposedStartTimestamp: null,
      proposedEndTimestamp: null,
      reason: "Valid remark update reason for owned session.",
    };

    // 1. Unauthenticated -> 401
    const unauthRes = await postCorrections(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          [CORRECTION_CSRF_HEADER_NAME]: CORRECTION_CSRF_HEADER_VALUE,
        },
        body: JSON.stringify(validRemarkPayload),
      }),
    );
    expect(unauthRes.status).toBe(401);

    // 2. Supervisor & Admin -> 403
    for (const cookie of [supCookie, adminCookie]) {
      const roleRes = await postCorrections(
        new Request("http://localhost:3000/api/corrections", {
          method: "POST",
          headers: h.browserHeaders(cookie),
          body: JSON.stringify(validRemarkPayload),
        }),
      );
      expect(roleRes.status).toBe(403);
    }

    // 3. Missing CSRF & cross-origin -> 403
    const badCsrfRes = await postCorrections(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: internCookie,
          origin: "http://localhost:3000",
          "x-hiraiya-csrf": "1",
        },
        body: JSON.stringify(validRemarkPayload),
      }),
    );
    expect(badCsrfRes.status).toBe(403);

    const badOriginRes = await postCorrections(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: internCookie,
          origin: "https://evil.example",
          [CORRECTION_CSRF_HEADER_NAME]: CORRECTION_CSRF_HEADER_VALUE,
        },
        body: JSON.stringify(validRemarkPayload),
      }),
    );
    expect(badOriginRes.status).toBe(403);

    // 4. Invalid bot HMAC signature -> 401
    const goodBotReq = h.buildBotRequest({
      method: "POST",
      url: "http://localhost:3000/api/bot/corrections",
      body: JSON.stringify({ discordUserId: "D-INT-1", ...validRemarkPayload }),
      nonce: "nonce-bad-sig-1",
      idempotencyKey: "discord:bad-sig-1",
    });
    const tamperedHeaders = new Headers(goodBotReq.headers);
    tamperedHeaders.set(BOT_SIGNATURE_HEADER, "0".repeat(64));
    const badBotReq = new Request(goodBotReq.url, {
      method: "POST",
      headers: tamperedHeaders,
      body: JSON.stringify({ discordUserId: "D-INT-1", ...validRemarkPayload }),
    });
    expect((await postBotCorrections(badBotReq)).status).toBe(401);

    // 5. Foreign-owned targetSessionId vs Nonexistent targetSessionId -> IDENTICAL generic 403 FORBIDDEN (web)
    const foreignRes = await postCorrections(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: h.browserHeaders(internCookie),
        body: JSON.stringify({ ...validRemarkPayload, targetSessionId: "SES-FOREIGN-INT2" }),
      }),
    );
    const nonexistentRes = await postCorrections(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: h.browserHeaders(internCookie),
        body: JSON.stringify({ ...validRemarkPayload, targetSessionId: "SES-DOES-NOT-EXIST" }),
      }),
    );
    expect(foreignRes.status).toBe(403);
    expect(nonexistentRes.status).toBe(403);
    const foreignJson = await foreignRes.json();
    const nonexistentJson = await nonexistentRes.json();
    expect(foreignJson).toEqual(nonexistentJson);
    expect(foreignJson.error.code).toBe("FORBIDDEN");
    expect(JSON.stringify(foreignJson)).not.toContain("INT-002");
    expect(JSON.stringify(foreignJson)).not.toContain("SES-FOREIGN-INT2");

    // 6. Foreign-owned & nonexistent targetSessionId via Bot route -> IDENTICAL generic 403 FORBIDDEN
    const botForeignRes = await postBotCorrections(
      h.buildBotRequest({
        method: "POST",
        url: "http://localhost:3000/api/bot/corrections",
        body: JSON.stringify({
          discordUserId: "D-INT-1",
          ...validRemarkPayload,
          targetSessionId: "SES-FOREIGN-INT2",
        }),
        nonce: "nonce-foreign-1",
        idempotencyKey: "discord:foreign-1",
      }),
    );
    const botNonexistentRes = await postBotCorrections(
      h.buildBotRequest({
        method: "POST",
        url: "http://localhost:3000/api/bot/corrections",
        body: JSON.stringify({
          discordUserId: "D-INT-1",
          ...validRemarkPayload,
          targetSessionId: "SES-NOPE-999",
        }),
        nonce: "nonce-nonexistent-1",
        idempotencyKey: "discord:nonexistent-1",
      }),
    );
    expect(botForeignRes.status).toBe(403);
    expect(botNonexistentRes.status).toBe(403);
    expect(await botForeignRes.json()).toEqual(await botNonexistentRes.json());

    // 7. Strict schema injection -> 400
    const injectRes = await postCorrections(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: h.browserHeaders(internCookie),
        body: JSON.stringify({ ...validRemarkPayload, status: "APPROVED", internId: "INT-999" }),
      }),
    );
    expect(injectRes.status).toBe(400);

    // Zero mutations across ALL repositories after every unauthorized/invalid request
    expect(await snapshotAll()).toEqual(before);
  });

  it("enforces complete server-side business validation matrix across all 4 correction types with zero unauthorized mutations", async () => {
    const h = await setupTestHarness();
    await seedOwnedAndForeignSessions(h);
    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");

    const postWeb = (body: Record<string, unknown>, key?: string) =>
      postCorrections(
        new Request("http://localhost:3000/api/corrections", {
          method: "POST",
          headers: {
            ...h.browserHeaders(internCookie),
            ...(key ? { [CORRECTION_IDEMPOTENCY_HEADER_NAME]: key } : {}),
          },
          body: JSON.stringify(body),
        }),
      );

    // Invalid cases (all MUST return 400 and create 0 rows)
    const invalidPayloads: Record<string, unknown>[] = [
      // Missing targetSessionId for EDIT_TIME / RESOLVE_MISSING_OUT / REMARK_UPDATE
      { targetSessionId: null, attendanceDate: "2026-12-18", requestType: "EDIT_TIME", proposedEndTimestamp: "2026-12-18T18:30:00+08:00", reason: "Missing target session on EDIT_TIME." },
      { targetSessionId: null, attendanceDate: "2026-12-18", requestType: "RESOLVE_MISSING_OUT", proposedEndTimestamp: "2026-12-19T01:00:00+08:00", reason: "Missing target session on RESOLVE_MISSING_OUT." },
      { targetSessionId: null, attendanceDate: "2026-12-18", requestType: "REMARK_UPDATE", reason: "Missing target session on REMARK_UPDATE." },
      // Attendance date mismatch
      { targetSessionId: "SES-OWN-COMP", attendanceDate: "2026-12-19", requestType: "REMARK_UPDATE", reason: "Mismatched attendance date for owned session." },
      // VOIDED session
      { targetSessionId: "SES-OWN-VOID", attendanceDate: "2026-12-18", requestType: "REMARK_UPDATE", reason: "Targeting a voided session must be rejected." },
      { targetSessionId: "SES-OWN-VOID", attendanceDate: "2026-12-18", requestType: "EDIT_TIME", proposedEndTimestamp: "2026-12-18T18:30:00+08:00", reason: "Editing a voided session must be rejected." },
      // Ineligible closed / contradictory RESOLVE_MISSING_OUT
      { targetSessionId: "SES-OWN-COMP", attendanceDate: "2026-12-18", requestType: "RESOLVE_MISSING_OUT", proposedEndTimestamp: "2026-12-18T19:00:00+08:00", reason: "Resolving an already completed session must fail." },
      { targetSessionId: "SES-OWN-CONTRADICT", attendanceDate: "2026-12-18", requestType: "RESOLVE_MISSING_OUT", proposedEndTimestamp: "2026-12-18T19:00:00+08:00", reason: "Flagged status with existing endTimestamp must fail." },
      // RESOLVE_MISSING_OUT with proposedStartTimestamp
      { targetSessionId: "SES-OWN-FLAG", attendanceDate: "2026-12-18", requestType: "RESOLVE_MISSING_OUT", proposedStartTimestamp: "2026-12-18T22:00:00+08:00", proposedEndTimestamp: "2026-12-19T01:00:00+08:00", reason: "RESOLVE_MISSING_OUT must reject proposedStartTimestamp." },
      // EDIT_TIME with no actual instant change (same instant in +08:00 vs Z!)
      { targetSessionId: "SES-OWN-COMP", attendanceDate: "2026-12-18", requestType: "EDIT_TIME", proposedStartTimestamp: "2026-12-18T09:00:00+08:00", proposedEndTimestamp: "2026-12-18T18:00:00+08:00", reason: "Same instant in different offset must be rejected." },
      // EDIT_TIME with invalid effective ordering (end <= start)
      { targetSessionId: "SES-OWN-COMP", attendanceDate: "2026-12-18", requestType: "EDIT_TIME", proposedEndTimestamp: "2026-12-18T08:00:00+08:00", reason: "Effective end before recorded start must fail." },
      // ADD_MISSING_SESSION with targetSessionId
      { targetSessionId: "SES-OWN-COMP", attendanceDate: "2026-12-18", requestType: "ADD_MISSING_SESSION", proposedStartTimestamp: "2026-12-18T08:00:00+08:00", proposedEndTimestamp: "2026-12-18T12:00:00+08:00", reason: "ADD_MISSING_SESSION must reject targetSessionId." },
      // ADD_MISSING_SESSION with missing timestamps
      { targetSessionId: null, attendanceDate: "2026-12-18", requestType: "ADD_MISSING_SESSION", proposedStartTimestamp: "2026-12-18T08:00:00+08:00", proposedEndTimestamp: null, reason: "ADD_MISSING_SESSION requires both timestamps." },
      // REMARK_UPDATE with proposed timestamps
      { targetSessionId: "SES-OWN-COMP", attendanceDate: "2026-12-18", requestType: "REMARK_UPDATE", proposedEndTimestamp: "2026-12-18T18:30:00+08:00", reason: "REMARK_UPDATE must reject proposed timestamps." },
    ];

    for (const bad of invalidPayloads) {
      const res = await postWeb(bad);
      expect(res.status).toBe(400);
    }
    expect(await h.runtime.corrections.listByIntern("INT-001")).toHaveLength(0);

    // Valid submissions across all 4 types (including overnight)
    const beforeSessions = JSON.stringify(await h.runtime.attendance.listSessionsByIntern("INT-001"));
    const beforeAudits = JSON.stringify(await h.runtime.auditLogs.listByIntern("INT-001"));

    expect(
      (
        await postWeb({
          targetSessionId: "SES-OWN-COMP",
          attendanceDate: "2026-12-18",
          requestType: "EDIT_TIME",
          proposedStartTimestamp: null,
          proposedEndTimestamp: "2026-12-18T18:30:00+08:00",
          reason: "Valid EDIT_TIME extending end time by 30 minutes.",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await postWeb({
          targetSessionId: null,
          attendanceDate: "2026-12-31",
          requestType: "ADD_MISSING_SESSION",
          proposedStartTimestamp: "2026-12-31T22:00:00+08:00",
          proposedEndTimestamp: "2027-01-01T02:00:00+08:00",
          reason: "Valid overnight ADD_MISSING_SESSION across year boundary.",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await postWeb({
          targetSessionId: "SES-OWN-FLAG",
          attendanceDate: "2026-12-18",
          requestType: "RESOLVE_MISSING_OUT",
          proposedStartTimestamp: null,
          proposedEndTimestamp: "2026-12-19T01:00:00+08:00",
          reason: "Valid overnight RESOLVE_MISSING_OUT for flagged session.",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await postWeb({
          targetSessionId: "SES-OWN-COMP",
          attendanceDate: "2026-12-18",
          requestType: "REMARK_UPDATE",
          proposedStartTimestamp: null,
          proposedEndTimestamp: null,
          reason: "Valid REMARK_UPDATE with zero proposed timestamps.",
        })
      ).status,
    ).toBe(201);

    const saved = await h.runtime.corrections.listByIntern("INT-001");
    expect(saved).toHaveLength(4);
    expect(saved.every((r) => r.status === "PENDING")).toBe(true);
    expect(JSON.stringify(await h.runtime.attendance.listSessionsByIntern("INT-001"))).toBe(beforeSessions);
    expect(JSON.stringify(await h.runtime.auditLogs.listByIntern("INT-001"))).toBe(beforeAudits);
  });

  it("preserves persistent idempotent replay after session status changes, lost responses, and concurrent identical retries", async () => {
    const h = await setupTestHarness();
    await seedOwnedAndForeignSessions(h);
    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");

    const routeFetch: typeof fetch = async (input, init) => {
      const hdrs = new Headers(init?.headers);
      hdrs.set("cookie", internCookie);
      hdrs.set("origin", "http://localhost:3000");
      return postCorrections(
        new Request(`http://localhost:3000${String(input)}`, {
          method: init?.method,
          headers: hdrs,
          body: init?.body,
        }),
      );
    };

    const resolvePayload = {
      targetSessionId: "SES-OWN-FLAG",
      attendanceDate: "2026-12-18",
      requestType: "RESOLVE_MISSING_OUT" as const,
      proposedStartTimestamp: null,
      proposedEndTimestamp: "2026-12-19T01:00:00+08:00",
      reason: "Resolve missing out with persistent idempotency key.",
    };

    // 1. Concurrent identical submissions serialize cleanly -> exactly 1 PENDING row
    const concurrentKey = generateCorrectionIdempotencyKey();
    const [r1, r2] = await Promise.all([
      submitCorrectionPayload({ payload: resolvePayload, idempotencyKey: concurrentKey, fetchImpl: routeFetch }),
      submitCorrectionPayload({ payload: resolvePayload, idempotencyKey: concurrentKey, fetchImpl: routeFetch }),
    ]);
    expect([r1.kind, r2.kind].sort()).toEqual(["created", "replayed"]);
    expect(await h.runtime.corrections.listByIntern("INT-001")).toHaveLength(1);

    // 2. Mutate session status to VOIDED after original submission -> identical replay MUST STILL SUCCEED (200)
    const flagged = (await h.runtime.attendance.listSessionsByIntern("INT-001")).find(
      (s) => s.sessionId === "SES-OWN-FLAG",
    )!;
    await h.runtime.attendance.updateSession({ ...flagged, status: "VOIDED" });

    const replayAfterStatusChange = await submitCorrectionPayload({
      payload: resolvePayload,
      idempotencyKey: concurrentKey,
      fetchImpl: routeFetch,
    });
    expect(replayAfterStatusChange.kind).toBe("replayed");
    expect(await h.runtime.corrections.listByIntern("INT-001")).toHaveLength(1);

    // 3. Modified payload with reused key -> 409 IDEMPOTENCY_CONFLICT
    const conflict = await submitCorrectionPayload({
      payload: { ...resolvePayload, reason: "Modified payload attempting to reuse same key." },
      idempotencyKey: concurrentKey,
      fetchImpl: routeFetch,
    });
    expect(conflict.kind).toBe("idempotency_conflict");

    // 4. Simulated persisted write followed by lost response -> exact same-key retry returns replayed (0 duplicates)
    const lostKey = generateCorrectionIdempotencyKey();
    const remarkPayload = {
      targetSessionId: "SES-OWN-COMP",
      attendanceDate: "2026-12-18",
      requestType: "REMARK_UPDATE" as const,
      proposedStartTimestamp: null,
      proposedEndTimestamp: null,
      reason: "Simulated lost response after server-side persistence.",
    };
    const lostResponseFetch: typeof fetch = async (input, init) => {
      await routeFetch(input, init); // persists on server!
      throw new Error("ECONNRESET after write");
    };
    const uncertain = await submitCorrectionPayload({
      payload: remarkPayload,
      idempotencyKey: lostKey,
      fetchImpl: lostResponseFetch,
    });
    expect(uncertain.kind).toBe("uncertain_network");
    expect(await h.runtime.corrections.listByIntern("INT-001")).toHaveLength(2);

    const recovered = await submitCorrectionPayload({
      payload: remarkPayload,
      idempotencyKey: lostKey,
      fetchImpl: routeFetch,
    });
    expect(recovered.kind).toBe("replayed");
    expect(await h.runtime.corrections.listByIntern("INT-001")).toHaveLength(2);
  });

  it("enforces explicit UI recovery state transitions for network errors, malformed 200/201 responses, field locking, refresh, and deliberate discard", async () => {
    const attempt = {
      payload: {
        targetSessionId: "SES-OWN-COMP",
        attendanceDate: "2026-12-18",
        requestType: "REMARK_UPDATE" as const,
        proposedStartTimestamp: null,
        proposedEndTimestamp: null,
        reason: "UI state machine recovery verification test.",
      },
      idempotencyKey: generateCorrectionIdempotencyKey(),
    };

    // 1. Malformed HTTP 200, Malformed HTTP 201, Incomplete envelope -> ALL classify as uncertain_malformed_success
    for (const status of [200, 201]) {
      const badJson = await submitCorrectionPayload({
        payload: attempt.payload,
        idempotencyKey: attempt.idempotencyKey,
        fetchImpl: async () =>
          new Response("not-valid-json{{{", {
            status,
            headers: { "content-type": "application/json" },
          }),
      });
      expect(badJson.kind).toBe("uncertain_malformed_success");

      const incompleteEnvelope = await submitCorrectionPayload({
        payload: attempt.payload,
        idempotencyKey: attempt.idempotencyKey,
        fetchImpl: async () =>
          new Response(JSON.stringify({ ok: true, data: { unexpected: true } }), {
            status,
            headers: { "content-type": "application/json" },
          }),
      });
      expect(incompleteEnvelope.kind).toBe("uncertain_malformed_success");
    }

    // 2. State machine transitions: idle -> submitting (blocks double submit) -> uncertain_outcome (locks fields)
    let state = createInitialSubmissionUiState();
    expect(canEditSubmissionForm(state)).toBe(true);

    state = transitionSubmissionStart(state, attempt);
    expect(state.phase).toBe("submitting");
    expect(canEditSubmissionForm(state)).toBe(false);

    // Rapid second start while submitting is ignored
    const duplicateStart = transitionSubmissionStart(state, {
      ...attempt,
      idempotencyKey: "web-corr:different-key",
    });
    expect(duplicateStart).toBe(state);

    state = transitionSubmissionOutcome(attempt, {
      kind: "uncertain_malformed_success",
      message: "Incomplete 201 response",
    });
    expect(state.phase).toBe("uncertain_outcome");
    expect(canEditSubmissionForm(state)).toBe(false);
    if (state.phase === "uncertain_outcome") {
      expect(state.pendingRetry.idempotencyKey).toBe(attempt.idempotencyKey);
      expect(state.pendingRetry.payload).toEqual(attempt.payload);
      expect(state.reason).toBe("malformed_success");
      expect(state.historyRefreshed).toBe(false);
      expect(state.discardAcknowledgmentOpen).toBe(false);
    }

    // 3. Refreshing history does NOT clear uncertain_outcome or pendingRetry
    state = transitionHistoryRefreshed(state);
    expect(state.phase).toBe("uncertain_outcome");
    if (state.phase === "uncertain_outcome") {
      expect(state.historyRefreshed).toBe(true);
      expect(state.pendingRetry.idempotencyKey).toBe(attempt.idempotencyKey);
    }

    // 4. Confirming discard WITHOUT opening acknowledgment is ignored
    const prematureDiscard = transitionConfirmDiscard(state);
    expect(prematureDiscard.phase).toBe("uncertain_outcome");

    // 5. Explicit discard flow: request -> cancel keeps recovery -> request -> confirm unlocks to idle
    state = transitionRequestDiscard(state);
    if (state.phase === "uncertain_outcome") {
      expect(state.discardAcknowledgmentOpen).toBe(true);
    }
    state = transitionCancelDiscard(state);
    if (state.phase === "uncertain_outcome") {
      expect(state.discardAcknowledgmentOpen).toBe(false);
    }
    state = transitionRequestDiscard(state);
    state = transitionConfirmDiscard(state);
    expect(state.phase).toBe("idle");
    expect(canEditSubmissionForm(state)).toBe(true);
  });
});
