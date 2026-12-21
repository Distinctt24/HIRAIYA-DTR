import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ATTENDANCE_POLICY, calculateProjectedCompletionDate, type HolidayEntry } from "@hiraiya/core";
import { PATCH as patchAdminUser } from "@/app/api/admin/users/route";
import { PUT as putAdminHolidays } from "@/app/api/admin/holidays/route";
import { POST as postSession } from "@/app/api/attendance/sessions/route";
import { GET as getAuditLogs } from "@/app/api/audit-logs/route";
import { POST as postCorrection } from "@/app/api/corrections/route";
import { POST as postReviewCorrection } from "@/app/api/corrections/[requestId]/review/route";
import { GET as getDtrApi } from "@/app/api/dtr/[internId]/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import { loadAuthoritativeDtrReport } from "@/lib/dtr/load-dtr-report";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

const CSRF_HEADERS = {
  "content-type": "application/json",
  "x-requested-with": "hiraiya-web",
  origin: "http://localhost:3000",
};

describe("Phase 8F — Integrated Cross-Portal Acceptance (INTERN, SUPERVISOR, ADMIN)", () => {
  it("verifies cross-role workflow, reassignment access revocation, admin authority separation, and zero unauthorized mutations", async () => {
    const h = await setupTestHarness();
    const int1Cookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const sup2Cookie = await h.mintSessionCookie("SUP-002", "D-SUP-2");
    const adm1Cookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    // 1. INTERN own vs foreign DTR (monthly & consolidated)
    expect(
      (
        await getDtrApi(
          new Request("http://localhost:3000/api/dtr/INT-001?mode=consolidated", {
            headers: { cookie: int1Cookie },
          }),
          { params: Promise.resolve({ internId: "INT-001" }) },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await getDtrApi(
          new Request("http://localhost:3000/api/dtr/INT-002?mode=consolidated", {
            headers: { cookie: int1Cookie },
          }),
          { params: Promise.resolve({ internId: "INT-002" }) },
        )
      ).status,
    ).toBe(403);

    // 2. ADMIN cannot add attendance sessions (authority separation) -> 403 & zero sessions created
    const sessionsBeforeAdminAttempt = (await h.runtime.attendance.listSessionsByIntern("INT-001")).length;
    const adminAddRes = await postSession(
      new Request("http://localhost:3000/api/attendance/sessions", {
        method: "POST",
        headers: { ...CSRF_HEADERS, cookie: adm1Cookie },
        body: JSON.stringify({
          internId: "INT-001",
          attendanceDate: "2026-12-18",
          startTimestamp: "2026-12-18T01:00:00.000Z",
          endTimestamp: "2026-12-18T05:00:00.000Z",
          reason: "Unauthorized admin attendance edit attempt",
        }),
      }),
    );
    expect(adminAddRes.status).toBe(403);
    expect((await h.runtime.attendance.listSessionsByIntern("INT-001")).length).toBe(
      sessionsBeforeAdminAttempt,
    );

    // 3. Assigned SUPERVISOR (SUP-001) adds a valid audited session -> 201
    const supAddRes = await postSession(
      new Request("http://localhost:3000/api/attendance/sessions", {
        method: "POST",
        headers: {
          ...CSRF_HEADERS,
          cookie: sup1Cookie,
          "x-idempotency-key": "phase8f-sup-add-1",
        },
        body: JSON.stringify({
          internId: "INT-001",
          attendanceDate: "2026-12-18",
          startTimestamp: "2026-12-18T01:00:00.000Z",
          endTimestamp: "2026-12-18T05:00:00.000Z",
          remarks: "Phase 8F offline integrated test session",
          reason: "Phase 8F offline supervisor session creation verification",
        }),
      }),
    );
    expect(supAddRes.status).toBe(201);
    const supAddJson = (await supAddRes.json()) as { data: { session: { sessionId: string } } };
    const createdSessionId = supAddJson.data.session.sessionId;

    // 4. INTERN submits a remark correction request -> 201
    const corrRes = await postCorrection(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: {
          ...CSRF_HEADERS,
          cookie: int1Cookie,
          "x-idempotency-key": "phase8f-corr-1",
        },
        body: JSON.stringify({
          attendanceDate: "2026-12-18",
          requestType: "REMARK_UPDATE",
          targetSessionId: createdSessionId,
          reason: "Phase 8F offline intern correction submission test.",
        }),
      }),
    );
    expect(corrRes.status).toBe(201);
    const corrJson = (await corrRes.json()) as { data: { request: { requestId: string } } };
    const requestId = corrJson.data.request.requestId;

    // 5. ADMIN reassigns INT-001 from SUP-001 to SUP-002 -> 200
    const int1Profile = (await h.runtime.users.findByInternId("INT-001"))!;
    const reassignRes = await patchAdminUser(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { ...CSRF_HEADERS, cookie: adm1Cookie },
        body: JSON.stringify({
          internId: int1Profile.internId,
          discordUserId: int1Profile.discordUserId,
          fullName: int1Profile.fullName,
          email: int1Profile.email,
          school: int1Profile.school,
          course: int1Profile.course,
          team: int1Profile.team,
          role: "INTERN",
          canEditAttendance: false,
          supervisorId: "SUP-002",
          supervisorName: "Supervisor Two",
          requiredMinutes: int1Profile.requiredMinutes,
          startDate: int1Profile.startDate,
          status: "ACTIVE",
          expectedUpdatedAt: int1Profile.updatedAt,
        }),
      }),
    );
    expect(reassignRes.status).toBe(200);

    // 6. Former supervisor SUP-001 IMMEDIATELY loses access to DTR, correction review, and audit logs -> 403
    const sup1After = (await h.runtime.users.findByInternId("SUP-001"))!;
    const sup1DtrAfter = await loadAuthoritativeDtrReport({
      actor: sup1After,
      targetInternId: "INT-001",
      mode: "consolidated",
    });
    expect(sup1DtrAfter.ok).toBe(false);

    const sup1ReviewAfter = await postReviewCorrection(
      new Request(`http://localhost:3000/api/corrections/${requestId}/review`, {
        method: "POST",
        headers: { ...CSRF_HEADERS, cookie: sup1Cookie },
        body: JSON.stringify({
          decision: "APPROVED",
          reviewNotes: "Stale supervisor attempt after reassignment",
        }),
      }),
      { params: Promise.resolve({ requestId }) },
    );
    expect(sup1ReviewAfter.status).toBe(403);

    const sup1AuditAfter = await getAuditLogs(
      new Request("http://localhost:3000/api/audit-logs?internId=INT-001", {
        headers: { cookie: sup1Cookie },
      }),
    );
    expect(sup1AuditAfter.status).toBe(403);

    // 7. New supervisor SUP-002 gains authorized access to DTR and can approve the correction -> 200
    const sup2After = (await h.runtime.users.findByInternId("SUP-002"))!;
    const sup2Dtr = await loadAuthoritativeDtrReport({
      actor: sup2After,
      targetInternId: "INT-001",
      mode: "consolidated",
    });
    expect(sup2Dtr.ok).toBe(true);

    const sup2Review = await postReviewCorrection(
      new Request(`http://localhost:3000/api/corrections/${requestId}/review`, {
        method: "POST",
        headers: {
          ...CSRF_HEADERS,
          cookie: sup2Cookie,
          "x-idempotency-key": "phase8f-review-1",
        },
        body: JSON.stringify({
          decision: "APPROVED",
          reviewNotes: "Approved by newly assigned supervisor SUP-002",
        }),
      }),
      { params: Promise.resolve({ requestId }) },
    );
    expect(sup2Review.status).toBe(200);

    // 8. ADMIN retains read-only audit & DTR visibility and holiday management authorization
    const admAudit = await getAuditLogs(
      new Request("http://localhost:3000/api/audit-logs?internId=INT-001", {
        headers: { cookie: adm1Cookie },
      }),
    );
    expect(admAudit.status).toBe(200);

    const supHolidayAttempt = await putAdminHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: { ...CSRF_HEADERS, cookie: sup2Cookie },
        body: JSON.stringify({ holidays: [] }),
      }),
    );
    expect(supHolidayAttempt.status).toBe(403);
  });

  it("preserves baseline internship calendar schedule (61 days / 486 hours -> 2027-03-16) and print toolbar accessibility semantics", () => {
    const baselineHolidays: HolidayEntry[] = [
      { holidayDate: "2026-12-24", name: "Christmas Eve", type: "OFF" },
      { holidayDate: "2026-12-25", name: "Christmas Day", type: "OFF" },
      { holidayDate: "2026-12-30", name: "Rizal Day", type: "OFF" },
      { holidayDate: "2026-12-31", name: "Year-End", type: "OFF" },
      { holidayDate: "2027-01-01", name: "New Year's Day", type: "OFF" },
      { holidayDate: "2027-02-25", name: "EDSA Anniversary", type: "WORKING" },
      { holidayDate: "2027-03-10", name: "Eid'l Fitr (Tentative)", type: "OFF" },
    ];

    expect(DEFAULT_ATTENDANCE_POLICY.maxDailyCreditedMinutes).toBe(480);
    expect(DEFAULT_ATTENDANCE_POLICY.fixedDailyBreakMinutes).toBe(60);

    const projected = calculateProjectedCompletionDate({
      remainingMinutes: 29160,
      referenceDate: "2026-12-13",
      startDate: "2026-12-14",
      requiredMinutes: 29160,
      holidays: baselineHolidays,
      policy: DEFAULT_ATTENDANCE_POLICY,
    });
    expect(projected).toBe("2027-03-16");

    // Accessibility landmarks & label associations on DTR print toolbar & layout
    const toolbarSrc = readFileSync(
      resolve(process.cwd(), "src/components/dtr/dtr-print-toolbar.tsx"),
      "utf8",
    );
    expect(toolbarSrc).toContain('role="region"');
    expect(toolbarSrc).toContain('aria-label="DTR print controls"');
    expect(toolbarSrc).toContain('htmlFor="dtr-month-picker"');
    expect(toolbarSrc).toContain('id="dtr-month-picker"');

    const rootLayoutSrc = readFileSync(resolve(process.cwd(), "src/app/layout.tsx"), "utf8");
    expect(rootLayoutSrc).toContain('href="#main-content"');
    expect(rootLayoutSrc).toContain("Skip to main content");
  });
});
