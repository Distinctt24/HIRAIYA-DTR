import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Vitest runs without Next.js's automatic JSX runtime transform for .tsx components.
(globalThis as unknown as { React: typeof React }).React = React;
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ATTENDANCE_POLICY,
  type AttendanceSession,
  type DailySummary,
  type HolidayEntry,
  type InternProfile,
  type InternshipProgress,
} from "@hiraiya/core";
import {
  DtrMonthlyDocument,
  buildMonthlyDtrDesignation,
  formatDtrSessionStatusLabel,
} from "@/components/dtr/dtr-monthly-document";
import {
  OFFICIAL_DTR_CERTIFICATION_STATEMENT,
  buildAuthoritativeDtrReportModel,
} from "@/lib/dtr/reporting-model";
import { loadAuthoritativeDtrReport } from "@/lib/dtr/load-dtr-report";
import { setAppRuntimeForTests } from "@/lib/auth";
import { setupTestHarness } from "../helpers/test-runtime";

const BASE_INTERN: InternProfile = {
  internId: "INT-8E2-001",
  discordUserId: "999888777666555444",
  fullName: "Maria Clara Santos",
  email: "maria.private@example.edu",
  school: "Takumi Institute of Technology",
  course: "BS Computer Science",
  team: "Takumi",
  role: "INTERN",
  supervisorId: "SUP-8E2-001",
  supervisorName: "Elena Reyes",
  startDate: "2026-12-14",
  requiredMinutes: 29160,
  canEditAttendance: false,
  status: "ACTIVE",
  createdAt: "2026-12-14T00:00:00.000Z",
  updatedAt: "2026-12-14T00:00:00.000Z",
};

const MULTI_SESSIONS: AttendanceSession[] = [
  {
    sessionId: "SES-8E2-AM",
    internId: "INT-8E2-001",
    attendanceDate: "2026-12-18",
    startTimestamp: "2026-12-18T01:00:00.000Z", // 09:00 AM Manila
    endTimestamp: "2026-12-18T04:00:00.000Z", // 12:00 PM Manila
    durationMinutes: 180,
    source: "DISCORD",
    status: "COMPLETED",
    remarks: "Morning sprint work",
    idempotencyKey: "secret-idem-am",
    payloadHash: "secret-hash-am",
    timeOutIdempotencyKey: "secret-out-am",
    timeOutPayloadHash: "secret-out-hash-am",
    originalStartTimestamp: "2026-12-18T01:00:00.000Z",
    originalEndTimestamp: "2026-12-18T04:00:00.000Z",
    createdAt: "2026-12-18T01:00:00.000Z",
    updatedAt: "2026-12-18T04:00:00.000Z",
  },
  {
    sessionId: "SES-8E2-PM",
    internId: "INT-8E2-001",
    attendanceDate: "2026-12-18",
    startTimestamp: "2026-12-18T05:00:00.000Z", // 01:00 PM Manila
    endTimestamp: "2026-12-18T11:02:00.000Z", // 07:02 PM Manila
    durationMinutes: 362,
    source: "SUPERVISOR_MANUAL",
    status: "ADJUSTED",
    remarks: "Supervisor timestamp correction",
    idempotencyKey: "secret-idem-pm",
    payloadHash: "secret-hash-pm",
    timeOutIdempotencyKey: null,
    timeOutPayloadHash: null,
    originalStartTimestamp: "2026-12-18T05:00:00.000Z",
    originalEndTimestamp: "2026-12-18T10:00:00.000Z",
    createdAt: "2026-12-18T05:00:00.000Z",
    updatedAt: "2026-12-18T11:05:00.000Z",
  },
];

const MULTI_SUMMARY: DailySummary = {
  summaryId: "INT-8E2-001_2026-12-18",
  internId: "INT-8E2-001",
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
  dailyRemarks: "Morning sprint work; Supervisor timestamp correction",
  recalculatedAt: "2026-12-18T11:06:00.000Z",
};

const OVERALL_PROGRESS: InternshipProgress = {
  internId: "INT-8E2-001",
  requiredMinutes: 29160,
  totalCreditedMinutes: 960, // 16.00 h cumulative (distinct from 8.00 h in Dec)
  remainingMinutes: 28200,
  completionPercent: 3.3,
  completedDaysCount: 2,
  flaggedSessionsCount: 0,
  projectedCompletionDate: "2027-03-16",
  lastActivityAt: "2026-12-18T11:02:00.000Z",
  recalculatedAt: "2026-12-18T11:06:00.000Z",
};

const SAMPLE_HOLIDAYS: HolidayEntry[] = [
  {
    holidayDate: "2026-12-18",
    name: "Special Company Event",
    type: "WORKING",
    notes: "Informational test holiday",
  },
];

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 8E.2 — Official HIRAIYA Monthly A4 Portrait DTR", () => {
  it("renders official HIRAIYA branding, multi-session daily subtotals once per date, and excludes private identifiers", () => {
    const report = buildAuthoritativeDtrReportModel({
      mode: "monthly",
      monthKey: "2026-12",
      profile: BASE_INTERN,
      sessions: MULTI_SESSIONS,
      dailySummaries: [MULTI_SUMMARY],
      progress: OVERALL_PROGRESS,
      holidays: SAMPLE_HOLIDAYS,
      generatedAtIso: "2026-12-21T08:00:00.000Z",
    });

    const html = renderToStaticMarkup(
      createElement(DtrMonthlyDocument, {
        report,
        isNonProductionEnvironment: true,
      }),
    );

    // Official unmodified SVG assets & title
    expect(html).toContain("/brand/hiraiya-wordmark.svg");
    expect(html).toContain("/brand/hiraiya-emblem.svg");
    expect(html).toContain("INTERNSHIP DAILY TIME RECORD");
    expect(html).toContain("December 2026 (2026-12)");
    expect(html).toContain("TEST / REVIEW COPY — NON-PRODUCTION ENVIRONMENT");

    // Monthly vs. Overall separation (8.00 hrs monthly vs 16.00 hrs overall vs 470.00 hrs remaining)
    expect(html).toContain("8.00 hrs");
    expect(html).toContain("486.00 hrs");
    expect(html).toContain("16.00 hrs");
    expect(html).toContain("470.00 hrs");
    expect(html).toContain("2027-03-16 (Estimate)");

    // Multi-session day uses rowSpan="2" so break/credited/excess appear ONCE per date
    expect(html).toContain('rowSpan="2"');
    expect(html).toContain("2 sessions");
    expect(html).toContain("Morning sprint work");
    expect(html).toContain("Supervisor timestamp correction");
    expect(html).toContain("Working Special: Special Company Event");

    // Day-level break (1.00 h) appears in the day cell once + Monthly Totals row once = 2 occurrences total
    const breakMatches = html.match(/1\.00 h/g) ?? [];
    expect(breakMatches).toHaveLength(2);

    // Certification & Signatories
    expect(html).toContain(OFFICIAL_DTR_CERTIFICATION_STATEMENT);
    expect(html).toContain("Maria Clara Santos");
    expect(html).toContain("Elena Reyes");
    expect(html).toContain("Unsigned copy");

    // Sensitive identifiers strictly excluded
    expect(html).not.toContain("999888777666555444");
    expect(html).not.toContain("maria.private@example.edu");
    expect(html).not.toContain("secret-idem-am");
    expect(html).not.toContain("secret-hash-am");
  });

  it("displays explicit Unavailable / Draft Reconciliation warnings instead of fabricating 0.00 hours when summary or progress is missing", () => {
    const report = buildAuthoritativeDtrReportModel({
      mode: "monthly",
      monthKey: "2026-12",
      profile: {
        ...BASE_INTERN,
        supervisorId: undefined,
        supervisorName: "",
      },
      sessions: MULTI_SESSIONS,
      dailySummaries: [], // Missing persisted DailySummary
      progress: null, // Missing persisted InternshipProgress
      generatedAtIso: "2026-12-21T08:00:00.000Z",
    });

    const designation = buildMonthlyDtrDesignation({
      report,
      isNonProductionEnvironment: true,
    });
    expect(designation.requiresReconciliation).toBe(true);
    expect(designation.primaryLabel).toContain("DRAFT — RECONCILIATION REQUIRED");

    const html = renderToStaticMarkup(
      createElement(DtrMonthlyDocument, {
        report,
        isNonProductionEnvironment: true,
      }),
    );

    expect(html).toContain("DRAFT — RECONCILIATION REQUIRED");
    expect(html).toContain("Missing Summary");
    expect(html).toContain("Unavailable");
    expect(html).toContain("Reconciliation required");
    expect(html).toContain("Unassigned Supervisor");
    expect(html).toContain("No active supervisor is currently assigned");
  });

  it("handles empty months cleanly and formats all 7 session statuses to human-readable labels", () => {
    const report = buildAuthoritativeDtrReportModel({
      mode: "monthly",
      monthKey: "2027-01",
      profile: BASE_INTERN,
      sessions: [],
      dailySummaries: [],
      progress: OVERALL_PROGRESS,
      generatedAtIso: "2026-12-21T08:00:00.000Z",
    });

    const html = renderToStaticMarkup(
      createElement(DtrMonthlyDocument, {
        report,
        isNonProductionEnvironment: false,
      }),
    );

    expect(html).toContain("No recorded attendance sessions or daily summaries for January 2027");
    expect(html).not.toContain("TEST / REVIEW COPY");
    expect(
      buildMonthlyDtrDesignation({ report, isNonProductionEnvironment: false }).primaryLabel,
    ).toBe("OFFICIAL MONTHLY DTR — PENDING VERIFICATION");
    expect(formatDtrSessionStatusLabel("ACTIVE")).toBe("Active (Open)");
    expect(formatDtrSessionStatusLabel("COMPLETED")).toBe("Completed");
    expect(formatDtrSessionStatusLabel("ADJUSTED")).toBe("Adjusted");
    expect(formatDtrSessionStatusLabel("FLAGGED_MISSING_OUT")).toBe("Flagged — Missing Out");
    expect(formatDtrSessionStatusLabel("PENDING_APPROVAL")).toBe("Pending Approval");
    expect(formatDtrSessionStatusLabel("REJECTED")).toBe("Rejected");
    expect(formatDtrSessionStatusLabel("VOIDED")).toBe("Voided");
    expect(DEFAULT_ATTENDANCE_POLICY.maxDailyCreditedMinutes).toBe(480);
    expect(DEFAULT_ATTENDANCE_POLICY.fixedDailyBreakMinutes).toBe(60);
  });

  it("enforces server-side RBAC, rejects invalid months, and executes zero repository writes", async () => {
    const h = await setupTestHarness();

    const internA = await h.runtime.users.findByInternId("INT-001");
    const internB = await h.runtime.users.findByInternId("INT-002");
    const supervisor = await h.runtime.users.findByInternId("SUP-001");
    const admin = await h.runtime.users.findByInternId("ADM-001");
    expect(internA && internB && supervisor && admin).toBeTruthy();

    const batchSpy = vi.spyOn(h.transport, "batchUpdateValues");
    const appendSpy = vi.spyOn(h.transport, "appendRow");
    const updateSpy = vi.spyOn(h.transport, "updateRow");
    const clearSpy = vi.spyOn(h.transport, "clearRange");

    // Valid own-record monthly load
    const own = await loadAuthoritativeDtrReport({
      actor: internA!,
      targetInternId: "INT-001",
      mode: "monthly",
      monthKey: "2026-12",
    });
    expect(own.ok).toBe(true);

    // Cross-intern blocked
    const cross = await loadAuthoritativeDtrReport({
      actor: internA!,
      targetInternId: "INT-002",
      mode: "monthly",
      monthKey: "2026-12",
    });
    expect(cross.ok).toBe(false);
    if (!cross.ok) expect(cross.reason).toBe("forbidden");

    // Invalid month rejected explicitly (no silent substitution)
    const badMonth = await loadAuthoritativeDtrReport({
      actor: internA!,
      targetInternId: "INT-001",
      mode: "monthly",
      monthKey: "2026-13",
    });
    expect(badMonth.ok).toBe(false);
    if (!badMonth.ok) expect(badMonth.reason).toBe("invalid_params");

    // Assigned supervisor and admin permitted
    const supOk = await loadAuthoritativeDtrReport({
      actor: supervisor!,
      targetInternId: "INT-001",
      mode: "monthly",
      monthKey: "2026-12",
    });
    expect(supOk.ok).toBe(true);

    const admOk = await loadAuthoritativeDtrReport({
      actor: admin!,
      targetInternId: "INT-001",
      mode: "monthly",
      monthKey: "2026-12",
    });
    expect(admOk.ok).toBe(true);

    // Strictly zero writes
    expect(batchSpy).not.toHaveBeenCalled();
    expect(appendSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
  });

  it("enforces single A4 portrait @page rule in print.css, removes all mock-data imports from print route, and isolates client toolbar", () => {
    const printCss = readFileSync(
      resolve(process.cwd(), "src/styles/print.css"),
      "utf8",
    );
    const pageRules = printCss.match(/@page\s*\{[^}]*\}/g) ?? [];
    expect(pageRules).toHaveLength(1);
    expect(pageRules[0]).toContain("size: A4 portrait;");
    expect(pageRules[0]).toContain("margin: 12mm;");
    expect(printCss).toContain(".no-print");
    expect(printCss).toContain("display: table-header-group;");
    expect(printCss).toContain("break-inside: avoid;");

    const printRouteSrc = readFileSync(
      resolve(process.cwd(), "src/app/dtr/[internId]/print/page.tsx"),
      "utf8",
    );
    expect(printRouteSrc).toContain('export const dynamic = "force-dynamic"');
    expect(printRouteSrc).toContain("requirePageAccess");
    expect(printRouteSrc).toContain("loadAuthoritativeDtrReport");
    expect(printRouteSrc).toContain('rawMode === "consolidated"');
    expect(printRouteSrc).not.toContain("mock-data");
    expect(printRouteSrc).not.toContain("PLACEHOLDER_INTERN");
    expect(printRouteSrc).not.toContain("PLACEHOLDER_DAILY_ROWS");

    const toolbarSrc = readFileSync(
      resolve(process.cwd(), "src/components/dtr/dtr-print-toolbar.tsx"),
      "utf8",
    );
    expect(toolbarSrc).toContain('"use client"');
    expect(toolbarSrc).not.toContain("@/lib/auth");
    expect(toolbarSrc).not.toContain("@/lib/sheets");
    expect(toolbarSrc).not.toContain("load-dtr-report");
  });
});
