import assert from "node:assert/strict";
import { google } from "googleapis";
import { API_ERROR_CODES, SHEET_TABS, type InternProfile } from "@hiraiya/core";
import { assertCanAdjustIntern, resolveAuthenticatedUser, signSessionToken } from "../lib/auth";
import {
  AttendanceDataService,
  GoogleSheetsTransport,
  InProcessWriteLockManager,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsUserRepository,
  parseGoogleSheetsConfig,
  redactSensitiveText,
} from "../lib/sheets";
import { loadWebEnvLocal } from "../lib/sheets/load-env";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function buildServiceStack(transport: GoogleSheetsTransport) {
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

async function main() {
  const startedAt = Date.now();
  loadWebEnvLocal();

  const config = parseGoogleSheetsConfig();
  const approvedId = process.env.APPROVED_TEST_SPREADSHEET_ID?.trim();
  if (!approvedId || approvedId !== config.spreadsheetId) {
    throw new Error("Safety abort: APPROVED_TEST_SPREADSHEET_ID must match GOOGLE_SHEETS_SPREADSHEET_ID.");
  }

  const auth = new google.auth.JWT({
    email: config.serviceAccountEmail,
    key: config.privateKey,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  const sheetsApi = google.sheets({ version: "v4", auth });

  const meta = await sheetsApi.spreadsheets.get({
    spreadsheetId: config.spreadsheetId,
    fields: "properties.title,sheets.properties.title",
  });
  const title = meta.data.properties?.title ?? "";
  if (title !== "HIRAIYA DTR — TEST") {
    throw new Error(`Safety abort: unexpected spreadsheet title "${title}".`);
  }

  const transport = new GoogleSheetsTransport(config);
  const s1 = buildServiceStack(transport);
  const results: Record<string, unknown> = { spreadsheetTitle: title };

  // 1. Live Repository Verification (Users & Holidays)
  const seededUsers = await s1.users.listAll();
  const seededHolidays = await s1.holidays.listAll();
  assert.ok(seededUsers.length >= 5, "Expected >= 5 synthetic users");
  assert.equal(seededHolidays.length, 25, "Expected 25 seeded holidays");
  assert.equal(await s1.users.findByInternId("NON-EXISTENT-999"), null);

  // Add second synthetic intern INT-TEST-002 for concurrency verification
  const intern2: InternProfile = {
    internId: "INT-TEST-002",
    discordUserId: "REPLACE_WITH_TEST_INTERN2_DISCORD_ID",
    fullName: "Test Intern Two (Synthetic)",
    email: "test.intern2@example.invalid",
    school: "Test State University",
    course: "BS Information Technology",
    team: "Takumi",
    role: "INTERN",
    canEditAttendance: false,
    supervisorId: "SUP-TEST-001",
    supervisorName: "Test Supervisor Assigned",
    requiredMinutes: 29160,
    startDate: "2027-01-04",
    status: "ACTIVE",
    createdAt: "2027-01-04T08:00:00+08:00",
    updatedAt: "2027-01-04T08:00:00+08:00",
  };
  await s1.users.upsertUser(intern2);
  results.repositories = { usersCount: (await s1.users.listAll()).length, holidaysCount: seededHolidays.length };

  // Disabled account rejection check
  const disabledToken = await signSessionToken(
    { sub: "INT-TEST-DISABLED", discordUserId: "REPLACE_WITH_DISABLED_DISCORD_ID" },
    process.env.SESSION_SECRET ?? "fallback-test-secret-32-chars-minimum-000",
  );
  let disabledRejected = false;
  try {
    await resolveAuthenticatedUser({
      sessionCookie: disabledToken,
      sessionSecret: process.env.SESSION_SECRET ?? "fallback-test-secret-32-chars-minimum-000",
      users: s1.users,
    });
  } catch {
    disabledRejected = true;
  }
  assert.equal(disabledRejected, true, "Disabled account must be rejected");

  // 2. Live Attendance Lifecycle & All 6 Calculation Scenarios (INT-TEST-001)
  const scenarios: { key: string; inTs: string; outTs: string }[] = [
    { key: "d1-30m", inTs: "2027-01-04T08:00:00+08:00", outTs: "2027-01-04T08:30:00+08:00" },
    { key: "d2-60m", inTs: "2027-01-05T08:00:00+08:00", outTs: "2027-01-05T09:00:00+08:00" },
    { key: "d3-7h", inTs: "2027-01-06T08:00:00+08:00", outTs: "2027-01-06T15:00:00+08:00" },
    { key: "d4-9h", inTs: "2027-01-07T08:00:00+08:00", outTs: "2027-01-07T17:00:00+08:00" },
    { key: "d5-10h", inTs: "2027-01-08T08:00:00+08:00", outTs: "2027-01-08T18:00:00+08:00" },
    { key: "d6-s1", inTs: "2027-01-11T08:00:00+08:00", outTs: "2027-01-11T11:00:00+08:00" },
    { key: "d6-s2", inTs: "2027-01-11T13:00:00+08:00", outTs: "2027-01-11T16:00:00+08:00" },
    { key: "d6-s3", inTs: "2027-01-11T19:00:00+08:00", outTs: "2027-01-11T22:00:00+08:00" },
    { key: "d7-overnight", inTs: "2027-01-12T22:00:00+08:00", outTs: "2027-01-13T02:00:00+08:00" },
    { key: "d8-sat", inTs: "2027-01-16T08:00:00+08:00", outTs: "2027-01-16T17:00:00+08:00" },
  ];

  let satSessionId = "";
  let duplicateTimeInRejected = false;
  let unmatchedTimeOutRejected = false;

  // Unmatched time-out check
  try {
    await s1.service.recordTimeOut({
      internId: "INT-TEST-001",
      nowTimestamp: "2027-01-04T07:55:00+08:00",
      idempotencyKey: "live7e2:unmatched-out",
    });
  } catch (e: unknown) {
    unmatchedTimeOutRejected = (e as { code?: string }).code === API_ERROR_CODES.NO_ACTIVE_SESSION;
  }
  assert.equal(unmatchedTimeOutRejected, true, "Unmatched Time Out must fail");

  for (const sc of scenarios) {
    const tin = await s1.service.recordTimeIn({
      internId: "INT-TEST-001",
      nowTimestamp: sc.inTs,
      idempotencyKey: `live7e2:${sc.key}:in`,
    });

    if (sc.key === "d1-30m" && !tin.idempotentReplay) {
      try {
        await s1.service.recordTimeIn({
          internId: "INT-TEST-001",
          nowTimestamp: "2027-01-04T08:05:00+08:00",
          idempotencyKey: "live7e2:d1-dup-in",
        });
      } catch (e: unknown) {
        duplicateTimeInRejected = (e as { code?: string }).code === API_ERROR_CODES.DUPLICATE_TIME_IN;
      }
      assert.equal(duplicateTimeInRejected, true, "Duplicate Time In must fail");
    }

    const tout = await s1.service.recordTimeOut({
      internId: "INT-TEST-001",
      nowTimestamp: sc.outTs,
      idempotencyKey: `live7e2:${sc.key}:out`,
    });
    if (sc.key === "d8-sat") {
      satSessionId = tin.session.sessionId;
      assert.ok(
        tout.session.status === "PENDING_APPROVAL" || tout.session.status === "ADJUSTED",
        "Saturday session must be PENDING_APPROVAL (or ADJUSTED on replay)",
      );
    }
    await sleep(3200); // Stay comfortably under Google Sheets 60 reads/min per-user quota
  }

  // Always verify duplicate Time In on a fresh active session if d1 was replayed
  if (!duplicateTimeInRejected) {
    const dupRunTag = String(Date.now());
    await s1.service.recordTimeIn({
      internId: "INT-TEST-002",
      nowTimestamp: "2027-01-26T08:00:00+08:00",
      idempotencyKey: `live7e2:dup-${dupRunTag}:in`,
    });
    try {
      await s1.service.recordTimeIn({
        internId: "INT-TEST-002",
        nowTimestamp: "2027-01-26T08:05:00+08:00",
        idempotencyKey: `live7e2:dup-${dupRunTag}:in2`,
      });
    } catch (e: unknown) {
      duplicateTimeInRejected = (e as { code?: string }).code === API_ERROR_CODES.DUPLICATE_TIME_IN;
    }
    assert.equal(duplicateTimeInRejected, true, "Duplicate Time In must fail");
    await s1.service.recordTimeOut({
      internId: "INT-TEST-002",
      nowTimestamp: "2027-01-26T08:30:00+08:00",
      idempotencyKey: `live7e2:dup-${dupRunTag}:out`,
    });
    await sleep(1200);
  }

  const dailyBeforeAdj = await s1.attendance.listDailySummaries("INT-TEST-001");
  const byDate = new Map(dailyBeforeAdj.map((d) => [d.attendanceDate, d]));

  assert.equal(byDate.get("2027-01-04")?.creditedMinutes, 0, "30m -> 0m");
  assert.equal(byDate.get("2027-01-05")?.creditedMinutes, 0, "60m -> 0m");
  assert.equal(byDate.get("2027-01-06")?.creditedMinutes, 360, "7h -> 6h (360m)");
  assert.equal(byDate.get("2027-01-07")?.creditedMinutes, 480, "9h -> 8h (480m)");
  assert.equal(byDate.get("2027-01-08")?.creditedMinutes, 480, "10h -> 8h (480m)");
  assert.equal(byDate.get("2027-01-08")?.excessMinutes, 60, "10h -> 1h excess preserved");
  assert.equal(byDate.get("2027-01-11")?.creditedMinutes, 480, "3+3+3h -> 8h (480m)");
  assert.equal(byDate.get("2027-01-12")?.creditedMinutes, 180, "Overnight 4h -> 3h on start date");
  const satAlreadyApproved = byDate.get("2027-01-16")?.creditedMinutes === 480;
  if (!satAlreadyApproved) {
    assert.equal(byDate.get("2027-01-16")?.creditedMinutes, 0, "Saturday pending -> 0m");
  }

  // Also verify fresh unapproved Sunday session -> PENDING_APPROVAL (0m credited)
  await s1.service.recordTimeIn({
    internId: "INT-TEST-001",
    nowTimestamp: "2027-01-24T08:00:00+08:00",
    idempotencyKey: "live7e2:sun-pending:in",
  });
  const sunOut = await s1.service.recordTimeOut({
    internId: "INT-TEST-001",
    nowTimestamp: "2027-01-24T17:00:00+08:00",
    idempotencyKey: "live7e2:sun-pending:out",
  });
  assert.equal(sunOut.session.status, "PENDING_APPROVAL", "Sunday session must be PENDING_APPROVAL");
  const sunSummary = (await s1.attendance.listDailySummaries("INT-TEST-001")).find(
    (d) => d.attendanceDate === "2027-01-24",
  );
  assert.equal(sunSummary?.creditedMinutes, 0, "Sunday PENDING_APPROVAL -> 0m credited");

  const progBeforeAdj = await s1.attendance.getProgress("INT-TEST-001");
  assert.equal(progBeforeAdj?.requiredMinutes, 29160);
  assert.ok(
    (progBeforeAdj?.totalCreditedMinutes ?? 0) >= 1980,
    "Cumulative credited minutes must be >= 1980",
  );
  assert.equal(
    progBeforeAdj?.remainingMinutes,
    29160 - (progBeforeAdj?.totalCreditedMinutes ?? 0),
  );

  results.calculations = {
    "30m": byDate.get("2027-01-04")?.creditedMinutes,
    "60m": byDate.get("2027-01-05")?.creditedMinutes,
    "7h": byDate.get("2027-01-06")?.creditedMinutes,
    "9h": byDate.get("2027-01-07")?.creditedMinutes,
    "10h": {
      credited: byDate.get("2027-01-08")?.creditedMinutes,
      excess: byDate.get("2027-01-08")?.excessMinutes,
    },
    "3x3h": byDate.get("2027-01-11")?.creditedMinutes,
    overnightStartDate: byDate.get("2027-01-12")?.creditedMinutes,
    weekendPending: sunSummary?.creditedMinutes,
    duplicateTimeInRejected,
    unmatchedTimeOutRejected,
    disabledRejected,
  };

  // 3. Simulated Process Restart + Persistent Idempotency & Payload Conflict
  const s2 = buildServiceStack(new GoogleSheetsTransport(config));
  const replayIn = await s2.service.recordTimeIn({
    internId: "INT-TEST-001",
    nowTimestamp: "2027-01-04T08:00:00+08:00",
    idempotencyKey: "live7e2:d1-30m:in",
  });
  assert.equal(replayIn.idempotentReplay, true);

  const replayOut = await s2.service.recordTimeOut({
    internId: "INT-TEST-001",
    nowTimestamp: "2027-01-04T08:30:00+08:00",
    idempotencyKey: "live7e2:d1-30m:out",
  });
  assert.equal(replayOut.idempotentReplay, true);

  let conflictDetected = false;
  try {
    await s2.service.recordTimeIn({
      internId: "INT-TEST-002",
      nowTimestamp: "2027-01-04T08:00:00+08:00",
      idempotencyKey: "live7e2:d1-30m:in",
    });
  } catch (e: unknown) {
    conflictDetected = (e as { code?: string }).code === API_ERROR_CODES.IDEMPOTENCY_CONFLICT;
  }
  assert.equal(conflictDetected, true, "Conflicting payload on same key must fail with 409");
  results.idempotencyAndRestart = {
    replayIn: replayIn.idempotentReplay,
    replayOut: replayOut.idempotentReplay,
    conflictDetected,
  };

  // 4. Supervisor RBAC + Adjustment (Approve Saturday) + WAL Audit
  const supAssigned = (await s2.users.findByInternId("SUP-TEST-001"))!;
  const supUnassigned = (await s2.users.findByInternId("SUP-TEST-002"))!;
  const adminNoEdit = (await s2.users.findByInternId("ADM-TEST-001"))!;

  let unassignedBlocked = false;
  try {
    await assertCanAdjustIntern(supUnassigned, "INT-TEST-001", s2.users);
  } catch {
    unassignedBlocked = true;
  }
  let adminBlocked = false;
  try {
    await assertCanAdjustIntern(adminNoEdit, "INT-TEST-001", s2.users);
  } catch {
    adminBlocked = true;
  }
  assert.equal(unassignedBlocked, true);
  assert.equal(adminBlocked, true);
  await assertCanAdjustIntern(supAssigned, "INT-TEST-001", s2.users);

  const satApproved = await s2.service.applySupervisorAdjustment({
    internId: "INT-TEST-001",
    targetSessionId: satSessionId,
    actionType: "APPROVE_NON_WORKING_DAY",
    patch: { status: "ADJUSTED", remarks: "Approved weekend synthetic test shift" },
    reason: "Supervisor approved synthetic Saturday shift for Phase 7E.2",
    actor: { userId: supAssigned.internId, fullName: supAssigned.fullName, role: supAssigned.role },
    idempotencyKey: "live7e2:approve-sat",
    nowTimestamp: "2027-01-17T09:00:00+08:00",
  });
  assert.ok(satApproved.progress.totalCreditedMinutes >= 1980 + 480);

  // Replay supervisor adjustment -> idempotentReplay true, 1 audit log
  const satApprovedReplay = await s2.service.applySupervisorAdjustment({
    internId: "INT-TEST-001",
    targetSessionId: satSessionId,
    actionType: "APPROVE_NON_WORKING_DAY",
    patch: { status: "ADJUSTED", remarks: "Approved weekend synthetic test shift" },
    reason: "Supervisor approved synthetic Saturday shift for Phase 7E.2",
    actor: { userId: supAssigned.internId, fullName: supAssigned.fullName, role: supAssigned.role },
    idempotencyKey: "live7e2:approve-sat",
    nowTimestamp: "2027-01-17T09:01:00+08:00",
  });
  assert.equal(satApprovedReplay.idempotentReplay, true);
  await sleep(3200);

  // 5. Correction Request Lifecycle + Live Formula-Injection Protection (=1+1, +123, -123, @TEST)
  const cor1 = await s2.service.submitCorrectionRequest({
    internId: "INT-TEST-001",
    attendanceDate: "2027-01-14",
    requestType: "ADD_MISSING_SESSION",
    proposedStartTimestamp: "2027-01-14T08:00:00+08:00",
    proposedEndTimestamp: "2027-01-14T15:00:00+08:00",
    reason: "=1+1 | +123 | -123 | @TEST formula injection literal verification",
    idempotencyKey: "live7e2:cor-1",
    nowTimestamp: "2027-01-17T10:00:00+08:00",
  });
  assert.ok(cor1.request.status === "PENDING" || cor1.idempotentReplay);

  const rev1 = await s2.service.reviewCorrectionRequest({
    requestId: cor1.request.requestId,
    decision: "APPROVED",
    reviewNotes: "=1+1",
    actor: { userId: supAssigned.internId, fullName: supAssigned.fullName, role: supAssigned.role },
    idempotencyKey: "live7e2:rev-1",
    nowTimestamp: "2027-01-17T10:05:00+08:00",
  });
  assert.equal(rev1.request.status, "APPROVED");
  const progAfterCor1 = await s2.attendance.getProgress("INT-TEST-001");
  assert.equal(progAfterCor1?.totalCreditedMinutes, 1980 + 480 + 360);

  // Repeated review idempotency check
  const rev1Replay = await s2.service.reviewCorrectionRequest({
    requestId: cor1.request.requestId,
    decision: "APPROVED",
    reviewNotes: "=1+1",
    actor: { userId: supAssigned.internId, fullName: supAssigned.fullName, role: supAssigned.role },
    idempotencyKey: "live7e2:rev-1",
    nowTimestamp: "2027-01-17T10:06:00+08:00",
  });
  assert.equal(rev1Replay.idempotentReplay, true);

  // Rejected correction request -> 0 credit added
  const cor2 = await s2.service.submitCorrectionRequest({
    internId: "INT-TEST-001",
    attendanceDate: "2027-01-15",
    requestType: "ADD_MISSING_SESSION",
    proposedStartTimestamp: "2027-01-15T08:00:00+08:00",
    proposedEndTimestamp: "2027-01-15T17:00:00+08:00",
    reason: "+123 synthetic rejection test request",
    idempotencyKey: "live7e2:cor-2",
    nowTimestamp: "2027-01-17T10:10:00+08:00",
  });
  const rev2 = await s2.service.reviewCorrectionRequest({
    requestId: cor2.request.requestId,
    decision: "REJECTED",
    reviewNotes: "Rejected synthetic test request",
    actor: { userId: supAssigned.internId, fullName: supAssigned.fullName, role: supAssigned.role },
    idempotencyKey: "live7e2:rev-2",
    nowTimestamp: "2027-01-17T10:12:00+08:00",
  });
  assert.equal(rev2.request.status, "REJECTED");
  await sleep(3200);

  // Verify live Google Sheets FORMATTED_VALUE did NOT evaluate =1+1 to 2!
  const rawCorResp = await sheetsApi.spreadsheets.values.get({
    spreadsheetId: config.spreadsheetId,
    range: `'${SHEET_TABS.CORRECTION_REQUESTS}'!A2:K3`,
    valueRenderOption: "FORMATTED_VALUE",
  });
  const formattedReviewNote = rawCorResp.data.values?.[0]?.[10];
  const formattedReason = rawCorResp.data.values?.[0]?.[7];
  assert.notEqual(formattedReviewNote, "2", "Google Sheets MUST NOT evaluate =1+1 to 2!");
  const roundTripCor1 = await s2.corrections.findById(cor1.request.requestId);
  assert.equal(roundTripCor1?.reviewNotes, "=1+1");
  assert.equal(roundTripCor1?.reason, "=1+1 | +123 | -123 | @TEST formula injection literal verification");

  results.formulaInjection = {
    formattedReviewNote,
    formattedReasonPrefix: String(formattedReason ?? "").slice(0, 10),
    roundTripExactMatch: roundTripCor1?.reviewNotes === "=1+1",
  };

  // 6. Live Concurrency Check (INT-TEST-002 simultaneous Time In + cross-intern Daily Summary integrity)
  const concTag = String(Date.now());
  const [c1, c2] = await Promise.allSettled([
    s2.service.recordTimeIn({
      internId: "INT-TEST-002",
      nowTimestamp: "2027-01-25T08:00:00+08:00",
      idempotencyKey: `live7e2:conc-${concTag}-a`,
    }),
    s2.service.recordTimeIn({
      internId: "INT-TEST-002",
      nowTimestamp: "2027-01-25T08:00:01+08:00",
      idempotencyKey: `live7e2:conc-${concTag}-b`,
    }),
  ]);
  assert.equal([c1, c2].filter((r) => r.status === "fulfilled").length, 1);
  assert.equal([c1, c2].filter((r) => r.status === "rejected").length, 1);

  const int2Out = await s2.service.recordTimeOut({
    internId: "INT-TEST-002",
    nowTimestamp: "2027-01-25T17:00:00+08:00",
    idempotencyKey: `live7e2:conc-${concTag}-out`,
  });
  assert.ok(int2Out.progress.totalCreditedMinutes >= 480);

  // Confirm INT-TEST-001 summaries & progress remain completely intact!
  const finalInt1Progress = await s2.attendance.getProgress("INT-TEST-001");
  const finalInt1Sessions = await s2.attendance.listSessionsByIntern("INT-TEST-001");
  const finalInt1Summaries = await s2.attendance.listDailySummaries("INT-TEST-001");
  const finalAuditLogs = await s2.auditLogs.listByIntern("INT-TEST-001");

  assert.equal(finalInt1Progress?.totalCreditedMinutes, 2820); // 1980 + 480 (sat) + 360 (cor1) = 2820m (47.00h)
  assert.equal(finalInt1Progress?.remainingMinutes, 29160 - 2820);
  assert.equal(finalAuditLogs.length, 2);

  results.supervisorAndCorrections = {
    unassignedBlocked,
    adminBlocked,
    satApprovedReplay: satApprovedReplay.idempotentReplay,
    rev1Replay: rev1Replay.idempotentReplay,
    rejectedStatus: rev2.request.status,
    auditLogActions: finalAuditLogs.map((l) => l.actionType),
  };

  results.finalState = {
    int1SessionsCount: finalInt1Sessions.length,
    int1DailySummariesCount: finalInt1Summaries.length,
    int1TotalCreditedMinutes: finalInt1Progress?.totalCreditedMinutes,
    int1RemainingMinutes: finalInt1Progress?.remainingMinutes,
    int1CompletionPercent: finalInt1Progress?.completionPercent,
    int2TotalCreditedMinutes: int2Out.progress.totalCreditedMinutes,
    elapsedMs: Date.now() - startedAt,
  };

  console.info(JSON.stringify({ ok: true, results }, null, 2));
}

main().catch((err) => {
  console.error(
    "[verify-live-sheets] FAILED:",
    redactSensitiveText(err instanceof Error ? err.message : String(err)),
  );
  process.exit(1);
});
