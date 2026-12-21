import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AttendanceSession, DailySummary, InternProfile, InternshipProgress } from "@hiraiya/core";
import {
  DtrConsolidatedDocument,
  formatConsolidatedDateRange,
} from "@/components/dtr/dtr-consolidated-document";
import { setAppRuntimeForTests } from "@/lib/auth";
import { resolveDtrEnvironmentDesignation } from "@/lib/dtr/environment-designation";
import { loadAuthoritativeDtrReport } from "@/lib/dtr/load-dtr-report";
import {
  OFFICIAL_DTR_CERTIFICATION_STATEMENT,
  buildAuthoritativeDtrReportModel,
} from "@/lib/dtr/reporting-model";
import { setupTestHarness } from "../helpers/test-runtime";

(globalThis as unknown as { React: typeof React }).React = React;

const INTERN: InternProfile = {
  internId: "INT-8E3-001",
  discordUserId: "777666555444333222",
  fullName: "Juan Dela Cruz",
  email: "juan.private@example.edu",
  school: "Takumi University",
  course: "BS Information Technology",
  team: "Takumi",
  role: "INTERN",
  supervisorId: "SUP-8E3-001",
  supervisorName: "Elena Reyes",
  startDate: "2026-12-14",
  requiredMinutes: 29160,
  canEditAttendance: false,
  status: "ACTIVE",
  createdAt: "2026-12-14T00:00:00.000Z",
  updatedAt: "2026-12-14T00:00:00.000Z",
};

const MULTI_MONTH_SESSIONS: AttendanceSession[] = [
  {
    sessionId: "SES-DEC-18-A",
    internId: "INT-8E3-001",
    attendanceDate: "2026-12-18",
    startTimestamp: "2026-12-18T01:00:00.000Z",
    endTimestamp: "2026-12-18T10:00:00.000Z",
    durationMinutes: 540,
    source: "DISCORD",
    status: "COMPLETED",
    remarks: "December regular workday",
    idempotencyKey: "secret-dec-key",
    payloadHash: "secret-dec-hash",
    timeOutIdempotencyKey: null,
    timeOutPayloadHash: null,
    originalStartTimestamp: "2026-12-18T01:00:00.000Z",
    originalEndTimestamp: "2026-12-18T10:00:00.000Z",
    createdAt: "2026-12-18T01:00:00.000Z",
    updatedAt: "2026-12-18T10:00:00.000Z",
  },
  // Cross-month overnight shift starting Dec 31, ending Jan 1 — attributed to 2026-12-31
  {
    sessionId: "SES-DEC-31-OVN",
    internId: "INT-8E3-001",
    attendanceDate: "2026-12-31",
    startTimestamp: "2026-12-31T14:00:00.000Z", // 10:00 PM Dec 31 Manila
    endTimestamp: "2026-12-31T18:00:00.000Z", // 02:00 AM Jan 1 Manila
    durationMinutes: 240,
    source: "SUPERVISOR_MANUAL",
    status: "ADJUSTED",
    remarks: "Approved overnight deployment",
    idempotencyKey: "secret-ovn-key",
    payloadHash: "secret-ovn-hash",
    timeOutIdempotencyKey: null,
    timeOutPayloadHash: null,
    originalStartTimestamp: "2026-12-31T14:00:00.000Z",
    originalEndTimestamp: "2026-12-31T18:00:00.000Z",
    createdAt: "2026-12-31T14:00:00.000Z",
    updatedAt: "2026-12-31T18:00:00.000Z",
  },
  // Post-March-16-2027 attendance (must NOT be cut off by baseline calendar end!)
  {
    sessionId: "SES-MAR-20",
    internId: "INT-8E3-001",
    attendanceDate: "2027-03-20",
    startTimestamp: "2027-03-20T01:00:00.000Z",
    endTimestamp: "2027-03-20T09:00:00.000Z",
    durationMinutes: 480,
    source: "SUPERVISOR_MANUAL",
    status: "COMPLETED",
    remarks: "Post-planned-end make-up shift",
    idempotencyKey: "secret-mar-key",
    payloadHash: "secret-mar-hash",
    timeOutIdempotencyKey: null,
    timeOutPayloadHash: null,
    originalStartTimestamp: "2027-03-20T01:00:00.000Z",
    originalEndTimestamp: "2027-03-20T09:00:00.000Z",
    createdAt: "2027-03-20T01:00:00.000Z",
    updatedAt: "2027-03-20T09:00:00.000Z",
  },
];

const MULTI_MONTH_SUMMARIES: DailySummary[] = [
  {
    summaryId: "INT-8E3-001_2026-12-18",
    internId: "INT-8E3-001",
    attendanceDate: "2026-12-18",
    monthKey: "2026-12",
    completedSessionCount: 1,
    pendingSessionCount: 0,
    flaggedSessionCount: 0,
    rejectedSessionCount: 0,
    totalRenderedMinutes: 540,
    pendingRenderedMinutes: 0,
    breakDeductionMinutes: 60,
    creditedMinutes: 480,
    excessMinutes: 0,
    isWeekend: false,
    isHoliday: false,
    dailyRemarks: "December regular workday",
    recalculatedAt: "2026-12-18T10:05:00.000Z",
  },
  {
    summaryId: "INT-8E3-001_2026-12-31",
    internId: "INT-8E3-001",
    attendanceDate: "2026-12-31",
    monthKey: "2026-12",
    completedSessionCount: 1,
    pendingSessionCount: 0,
    flaggedSessionCount: 0,
    rejectedSessionCount: 0,
    totalRenderedMinutes: 240,
    pendingRenderedMinutes: 0,
    breakDeductionMinutes: 60,
    creditedMinutes: 180,
    excessMinutes: 0,
    isWeekend: false,
    isHoliday: true,
    dailyRemarks: "Approved overnight deployment",
    recalculatedAt: "2026-12-31T18:05:00.000Z",
  },
  {
    summaryId: "INT-8E3-001_2027-03-20",
    internId: "INT-8E3-001",
    attendanceDate: "2027-03-20",
    monthKey: "2027-03",
    completedSessionCount: 1,
    pendingSessionCount: 0,
    flaggedSessionCount: 0,
    rejectedSessionCount: 0,
    totalRenderedMinutes: 480,
    pendingRenderedMinutes: 0,
    breakDeductionMinutes: 60,
    creditedMinutes: 420,
    excessMinutes: 0,
    isWeekend: true,
    isHoliday: false,
    dailyRemarks: "Post-planned-end make-up shift",
    recalculatedAt: "2027-03-20T09:05:00.000Z",
  },
];

const CONSISTENT_PROGRESS: InternshipProgress = {
  internId: "INT-8E3-001",
  requiredMinutes: 29160,
  totalCreditedMinutes: 1080, // 480 + 180 + 420 = 18.00 h
  remainingMinutes: 28080,
  completionPercent: 3.7,
  completedDaysCount: 3,
  flaggedSessionsCount: 0,
  projectedCompletionDate: "2027-03-25",
  lastActivityAt: "2027-03-20T09:00:00.000Z",
  recalculatedAt: "2027-03-20T09:05:00.000Z",
};

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 8E.3 — Consolidated Internship DTR & Multi-Page Reporting", () => {
  it("renders chronological month sections with distinct monthly subtotals, single consolidated total, and post-March-16 attendance", () => {
    const report = buildAuthoritativeDtrReportModel({
      mode: "consolidated",
      monthKey: null,
      profile: INTERN,
      sessions: MULTI_MONTH_SESSIONS,
      dailySummaries: MULTI_MONTH_SUMMARIES,
      progress: CONSISTENT_PROGRESS,
      generatedAtIso: "2027-03-21T02:00:00.000Z",
    });

    expect(formatConsolidatedDateRange(report)).toBe("2026-12-18 to 2027-03-20");

    const html = renderToStaticMarkup(
      createElement(DtrConsolidatedDocument, {
        report,
        isNonProductionEnvironment: true,
      }),
    );

    // Header, branding, recorded date range including post-March-16
    expect(html).toContain("/brand/hiraiya-wordmark.svg");
    expect(html).toContain("/brand/hiraiya-emblem.svg");
    expect(html).toContain("INTERNSHIP DAILY TIME RECORD — CONSOLIDATED");
    expect(html).toContain("2026-12-18 to 2027-03-20");
    expect(html).toContain("Post-planned-end make-up shift");

    // Chronological month order (December 2026 before March 2027)
    const decIdx = html.indexOf("Monthly Subtotal — December 2026");
    const marIdx = html.indexOf("Monthly Subtotal — March 2027");
    const consIdx = html.indexOf("04 / Consolidated Attendance Totals");
    expect(decIdx).toBeGreaterThan(-1);
    expect(marIdx).toBeGreaterThan(decIdx);
    expect(consIdx).toBeGreaterThan(marIdx);

    // Distinct monthly subtotals (11.00 h for Dec, 7.00 h for Mar) vs Consolidated total (18.00 h)
    expect(html).toContain("11.00 h");
    expect(html).toContain("7.00 h");
    expect(html).toContain("18.00 h");
    expect(html).toContain("18.00 hrs");

    // Consolidated totals block appears exactly once
    expect((html.match(/04 \/ Consolidated Attendance Totals/g) ?? []).length).toBe(1);

    // Certification & privacy enforcement
    expect(html).toContain(OFFICIAL_DTR_CERTIFICATION_STATEMENT);
    expect(html).not.toContain("777666555444333222");
    expect(html).not.toContain("juan.private@example.edu");
    expect(html).not.toContain("secret-dec-key");
    expect(html).not.toContain("secret-mar-hash");
  });

  it("flags CONSISTENCY_WARNING when persisted progress differs from consolidated daily summaries and handles empty history", () => {
    const mismatched = buildAuthoritativeDtrReportModel({
      mode: "consolidated",
      monthKey: null,
      profile: INTERN,
      sessions: MULTI_MONTH_SESSIONS,
      dailySummaries: MULTI_MONTH_SUMMARIES,
      progress: {
        ...CONSISTENT_PROGRESS,
        totalCreditedMinutes: 480, // Stale progress != 1080
      },
      generatedAtIso: "2027-03-21T02:00:00.000Z",
    });

    const mismatchHtml = renderToStaticMarkup(
      createElement(DtrConsolidatedDocument, {
        report: mismatched,
        isNonProductionEnvironment: true,
      }),
    );
    expect(mismatchHtml).toContain("DRAFT — RECONCILIATION REQUIRED");
    expect(mismatchHtml).toContain("Differs from daily summaries");

    const empty = buildAuthoritativeDtrReportModel({
      mode: "consolidated",
      monthKey: null,
      profile: INTERN,
      sessions: [],
      dailySummaries: [],
      progress: null,
      generatedAtIso: "2027-03-21T02:00:00.000Z",
    });
    expect(formatConsolidatedDateRange(empty)).toBe("No recorded attendance dates");
    const emptyHtml = renderToStaticMarkup(
      createElement(DtrConsolidatedDocument, {
        report: empty,
        isNonProductionEnvironment: true,
      }),
    );
    expect(emptyHtml).toContain("No recorded attendance sessions or daily summaries exist");
    expect(emptyHtml).toContain("Unavailable");
  });

  it("preserves TEST / REVIEW COPY designation even under NODE_ENV=production when targeting APPROVED_TEST_SPREADSHEET_ID or lacking explicit production approval", () => {
    // Production build connected to HIRAIYA DTR — TEST -> MUST stay TEST / REVIEW COPY
    const prodBuildOnTestSheet = resolveDtrEnvironmentDesignation({
      NODE_ENV: "production",
      HIRAIYA_ENVIRONMENT: "production",
      HIRAIYA_OFFICIAL_PRODUCTION_REPORTING: "APPROVED",
      GOOGLE_SHEETS_SPREADSHEET_ID: "14qsFsNDDYoCIeGSjE3ri80_0ITGX1Bl_o5WdsSfUgZw",
      APPROVED_TEST_SPREADSHEET_ID: "14qsFsNDDYoCIeGSjE3ri80_0ITGX1Bl_o5WdsSfUgZw",
    });
    expect(prodBuildOnTestSheet.targetsApprovedTestSheet).toBe(true);
    expect(prodBuildOnTestSheet.isTestOrReviewCopy).toBe(true);

    // Production build without explicit official production approval -> MUST stay TEST / REVIEW COPY
    const prodBuildUnapproved = resolveDtrEnvironmentDesignation({
      NODE_ENV: "production",
      GOOGLE_SHEETS_SPREADSHEET_ID: "prod-sheet-id",
      APPROVED_TEST_SPREADSHEET_ID: "14qsFsNDDYoCIeGSjE3ri80_0ITGX1Bl_o5WdsSfUgZw",
    });
    expect(prodBuildUnapproved.isTestOrReviewCopy).toBe(true);

    // Only explicit production approval + non-test sheet + production build clears test designation
    const officialProd = resolveDtrEnvironmentDesignation({
      NODE_ENV: "production",
      HIRAIYA_ENVIRONMENT: "production",
      HIRAIYA_OFFICIAL_PRODUCTION_REPORTING: "APPROVED",
      GOOGLE_SHEETS_SPREADSHEET_ID: "prod-sheet-id",
      APPROVED_TEST_SPREADSHEET_ID: "14qsFsNDDYoCIeGSjE3ri80_0ITGX1Bl_o5WdsSfUgZw",
    });
    expect(officialProd.isTestOrReviewCopy).toBe(false);
  });

  it("enforces consolidated DTR authorization across INTERN, SUPERVISOR, and ADMIN with zero repository writes", async () => {
    const h = await setupTestHarness();
    const internA = (await h.runtime.users.findByInternId("INT-001"))!;
    const supervisor = (await h.runtime.users.findByInternId("SUP-001"))!;
    const unassignedSup = (await h.runtime.users.findByInternId("SUP-002"))!;
    const admin = (await h.runtime.users.findByInternId("ADM-001"))!;

    const batchSpy = vi.spyOn(h.transport, "batchUpdateValues");
    const appendSpy = vi.spyOn(h.transport, "appendRow");
    const updateSpy = vi.spyOn(h.transport, "updateRow");
    const clearSpy = vi.spyOn(h.transport, "clearRange");

    expect(
      (await loadAuthoritativeDtrReport({ actor: internA, targetInternId: "INT-001", mode: "consolidated" })).ok,
    ).toBe(true);
    expect(
      (await loadAuthoritativeDtrReport({ actor: internA, targetInternId: "INT-002", mode: "consolidated" })).ok,
    ).toBe(false);
    expect(
      (await loadAuthoritativeDtrReport({ actor: supervisor, targetInternId: "INT-001", mode: "consolidated" })).ok,
    ).toBe(true);
    expect(
      (await loadAuthoritativeDtrReport({ actor: unassignedSup, targetInternId: "INT-001", mode: "consolidated" })).ok,
    ).toBe(false);
    expect(
      (await loadAuthoritativeDtrReport({ actor: admin, targetInternId: "INT-001", mode: "consolidated" })).ok,
    ).toBe(true);

    expect(batchSpy).not.toHaveBeenCalled();
    expect(appendSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
  });
});
