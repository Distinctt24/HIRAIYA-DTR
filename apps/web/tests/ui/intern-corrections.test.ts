import { afterEach, describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  type AttendanceSession,
  type CorrectionRequest,
  type InternProfile,
} from "@hiraiya/core";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  buildInternCorrectionsViewModel,
  formatCorrectionTypeDisplayLabel,
  loadInternCorrectionsData,
  parseCorrectionStatusFilter,
} from "@/lib/dashboard/intern-corrections";
import { SheetsDataError } from "@/lib/sheets/errors";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

const SAMPLE_INTERN: InternProfile = {
  internId: "INT-DISC-001",
  discordUserId: "123456789012345678",
  fullName: "Discord Test Intern",
  email: "discord.test.intern@example.invalid",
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
  createdAt: "2026-12-18T00:00:00.000Z",
  updatedAt: "2026-12-18T00:00:00.000Z",
};

const TARGET_SESSION: AttendanceSession = {
  sessionId: "SES-9be95077-8783-4920-ab91-bb308622b935",
  internId: "INT-DISC-001",
  attendanceDate: "2026-12-18",
  startTimestamp: "2026-12-18T15:50:08.870Z",
  endTimestamp: "2026-12-18T15:53:08.263Z",
  durationMinutes: 2,
  source: "DISCORD",
  status: "ADJUSTED",
  remarks: "Approved remark",
  idempotencyKey: "k-sess",
  payloadHash: "h-sess",
  originalStartTimestamp: "2026-12-18T15:50:08.870Z",
  originalEndTimestamp: "2026-12-18T15:53:08.263Z",
  createdAt: "2026-12-18T15:50:08.870Z",
  updatedAt: "2026-12-18T16:51:17.591Z",
};

const APPROVED_REQ: CorrectionRequest = {
  requestId: "COR-44305e9b-02f2-41f9-be4b-bb42ac2878d8",
  internId: "INT-DISC-001",
  targetSessionId: TARGET_SESSION.sessionId,
  attendanceDate: "2026-12-18",
  requestType: "REMARK_UPDATE",
  proposedStartTimestamp: null,
  proposedEndTimestamp: null,
  reason: "Synthetic remark update request reason",
  status: "APPROVED",
  reviewedBy: "SUP-TEST-001",
  reviewNotes: "Approved remark review note",
  idempotencyKey: "k-1",
  payloadHash: "h-1",
  reviewIdempotencyKey: "rk-1",
  reviewPayloadHash: "rh-1",
  createdAt: "2026-12-18T16:16:44.481Z",
  reviewedAt: "2026-12-18T16:51:17.591Z",
};

const REJECTED_REQ: CorrectionRequest = {
  requestId: "COR-9ce4254e-0e99-4501-9e99-681e832463e9",
  internId: "INT-DISC-001",
  targetSessionId: TARGET_SESSION.sessionId,
  attendanceDate: "2026-12-18",
  requestType: "EDIT_TIME",
  proposedStartTimestamp: "2026-12-18T15:50:08.870Z",
  proposedEndTimestamp: "2026-12-18T15:55:08.870Z",
  reason: "Synthetic edit time rejection test reason",
  status: "REJECTED",
  reviewedBy: "SUP-OTHER-999",
  reviewNotes: "Rejected review note",
  idempotencyKey: "k-2",
  payloadHash: "h-2",
  reviewIdempotencyKey: "rk-2",
  reviewPayloadHash: "rh-2",
  createdAt: "2026-12-18T16:57:12.800Z",
  reviewedAt: "2026-12-18T16:57:15.151Z",
};

const PENDING_REQ: CorrectionRequest = {
  requestId: "COR-PENDING-001",
  internId: "INT-DISC-001",
  targetSessionId: null,
  attendanceDate: "2026-12-19",
  requestType: "ADD_MISSING_SESSION",
  proposedStartTimestamp: "2026-12-19T01:00:00.000Z",
  proposedEndTimestamp: "2026-12-19T05:00:00.000Z",
  reason: "Forgot to clock in during morning session",
  status: "PENDING",
  reviewedBy: null,
  reviewNotes: null,
  idempotencyKey: "k-3",
  payloadHash: "h-3",
  createdAt: "2026-12-19T01:10:00.000Z",
  reviewedAt: null,
};

describe("Phase 8B.3a — Read-Only Intern Correction History", () => {
  it("parses valid, invalid, and duplicate status filters safely", () => {
    expect(parseCorrectionStatusFilter(undefined)).toEqual({
      status: "ALL",
      invalidFilterNotice: null,
    });
    expect(parseCorrectionStatusFilter("pending")).toEqual({
      status: "PENDING",
      invalidFilterNotice: null,
    });
    expect(parseCorrectionStatusFilter("APPROVED")).toEqual({
      status: "APPROVED",
      invalidFilterNotice: null,
    });
    expect(parseCorrectionStatusFilter("REJECTED")).toEqual({
      status: "REJECTED",
      invalidFilterNotice: null,
    });

    const invalid = parseCorrectionStatusFilter("CANCELLED");
    expect(invalid.status).toBe("ALL");
    expect(invalid.invalidFilterNotice).not.toBeNull();

    const dup = parseCorrectionStatusFilter(["PENDING", "APPROVED"]);
    expect(dup.status).toBe("ALL");
    expect(dup.invalidFilterNotice).not.toBeNull();
  });

  it("derives accurate counts, orders newest-first, enriches sessions, and strips sensitive fields", () => {
    const otherInternReq: CorrectionRequest = {
      ...PENDING_REQ,
      requestId: "COR-OTHER-INTERN",
      internId: "INT-TEST-001",
    };

    const vm = buildInternCorrectionsViewModel({
      profile: SAMPLE_INTERN,
      allRequests: [APPROVED_REQ, otherInternReq, REJECTED_REQ, PENDING_REQ],
      allSessions: [TARGET_SESSION],
      filter: { status: "ALL", invalidFilterNotice: null },
    });

    // Unrelated intern request excluded
    expect(vm.counts).toEqual({ all: 3, pending: 1, approved: 1, rejected: 1 });
    expect(vm.requests.map((r) => r.requestId)).toEqual([
      "COR-PENDING-001",
      REJECTED_REQ.requestId,
      APPROVED_REQ.requestId,
    ]);

    // Assigned supervisor name attached ONLY when reviewedBy === profile.supervisorId
    const approvedItem = vm.requests[2]!;
    expect(approvedItem.reviewerDisplayLabel).toBe("Test Supervisor Assigned (SUP-TEST-001)");
    expect(approvedItem.referencedSession?.sessionId).toBe(TARGET_SESSION.sessionId);
    expect(approvedItem.requestTypeLabel).toBe("Update Attendance Remarks");

    // Different reviewer ID does NOT falsely substitute assigned supervisor name
    const rejectedItem = vm.requests[1]!;
    expect(rejectedItem.reviewerDisplayLabel).toBe("SUP-OTHER-999");
    expect(rejectedItem.proposedStartDisplayManila).toContain("11:50");
    expect(rejectedItem.proposedEndDisplayManila).toContain("11:55");
    expect(rejectedItem.requestTypeLabel).toBe("Edit Attendance Time");

    // Pending item has null reviewer & proposed timestamps formatted
    const pendingItem = vm.requests[0]!;
    expect(pendingItem.reviewerDisplayLabel).toBeNull();
    expect(pendingItem.reviewedAtManila).toBeNull();
    expect(pendingItem.requestTypeLabel).toBe("Add Missing Session");
    expect(formatCorrectionTypeDisplayLabel("RESOLVE_MISSING_OUT")).toBe(
      "Resolve Missing Time-Out",
    );

    // Sensitive fields stripped
    expect("idempotencyKey" in approvedItem).toBe(false);
    expect("payloadHash" in approvedItem).toBe(false);
    expect("reviewIdempotencyKey" in approvedItem).toBe(false);
    expect("discordUserId" in vm.identity).toBe(false);
  });

  it("handles empty history and empty filtered status distinctly", () => {
    const emptyAll = buildInternCorrectionsViewModel({
      profile: SAMPLE_INTERN,
      allRequests: [],
      allSessions: [],
      filter: { status: "ALL", invalidFilterNotice: null },
    });
    expect(emptyAll.counts).toEqual({ all: 0, pending: 0, approved: 0, rejected: 0 });
    expect(emptyAll.requests).toHaveLength(0);

    const emptyPending = buildInternCorrectionsViewModel({
      profile: SAMPLE_INTERN,
      allRequests: [APPROVED_REQ, REJECTED_REQ],
      allSessions: [TARGET_SESSION],
      filter: { status: "PENDING", invalidFilterNotice: null },
    });
    expect(emptyPending.counts).toEqual({ all: 2, pending: 0, approved: 1, rejected: 1 });
    expect(emptyPending.requests).toHaveLength(0);
  });

  it("enforces INTERN role and returns safe error state on storage failure", async () => {
    const h = await setupTestHarness();
    const intern = (await h.runtime.users.findByInternId("INT-001"))!;
    const okRes = await loadInternCorrectionsData({ actor: intern });
    expect(okRes.ok).toBe(true);

    const sup = (await h.runtime.users.findByInternId("SUP-001"))!;
    const deniedRes = await loadInternCorrectionsData({ actor: sup });
    expect(deniedRes.ok).toBe(false);

    h.runtime.corrections.listByIntern = async () => {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Sheets down",
        statusCode: 503,
      });
    };
    const errRes = await loadInternCorrectionsData({ actor: intern });
    expect(errRes.ok).toBe(false);
  });
});
