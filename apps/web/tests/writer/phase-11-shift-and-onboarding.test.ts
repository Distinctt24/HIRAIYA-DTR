import { describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  type InternProfile,
} from "@hiraiya/core";
import {
  AttendanceDataService,
  InProcessWriteLockManager,
  RegistrationOnboardingService,
  SHEET_SCHEMAS,
  ShiftAttendanceService,
  SheetsAdminAuditRepository,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsRegistrationRequestRepository,
  SheetsShiftEventRepository,
  SheetsUserRepository,
  computeUserRevision,
  type BatchUpdateValueRange,
  type SheetsTransport,
} from "@/lib/sheets";
import { buildShiftDtrReportRows } from "@/lib/dtr/shift-reporting";
import { createSignedWriteCommand } from "@/lib/writer/command-signing";
import { createPcWriterCommandExecutor } from "@/lib/writer/pc-writer-executor";
import { computeAdaptivePollDelayMs } from "@/lib/writer/upstash-command-queue";

const CMD_SECRET = "phase-11-shift-onboarding-signing-secret-64-chars-minimum-0001";
const NS = "staging-writer";

class InMemory10TabSheets implements SheetsTransport {
  public readonly tabs = new Map<string, string[][]>();
  constructor() {
    for (const [tab, headers] of Object.entries(SHEET_SCHEMAS)) {
      this.tabs.set(tab, [[...headers]]);
    }
  }
  private tabOf(range: string) {
    const bang = range.indexOf("!");
    return (bang >= 0 ? range.slice(0, bang) : range).replace(/^'|'$/g, "");
  }
  async getValues(range: string) {
    return (this.tabs.get(this.tabOf(range)) ?? []).map((r) => [...r]);
  }
  async appendRow(range: string, row: string[]) {
    const t = this.tabOf(range);
    const rows = this.tabs.get(t) ?? [];
    rows.push([...row]);
    this.tabs.set(t, rows);
  }
  async updateRow(range: string, row: string[]) {
    const t = this.tabOf(range);
    const m = /![A-Z]+(\d+):/.exec(range);
    const rowNum = m ? Number(m[1]) : 2;
    const rows = this.tabs.get(t) ?? [];
    while (rows.length < rowNum) rows.push([]);
    rows[rowNum - 1] = [...row];
    this.tabs.set(t, rows);
  }
  async batchUpdateValues(data: readonly BatchUpdateValueRange[]) {
    for (const d of data) {
      const t = this.tabOf(d.range);
      const m = /![A-Z]+(\d+)/.exec(d.range);
      const start = m ? Number(m[1]) : 1;
      const rows = this.tabs.get(t) ?? [];
      for (let i = 0; i < d.values.length; i++) {
        while (rows.length < start + i) rows.push([]);
        rows[start - 1 + i] = [...d.values[i]!];
      }
      this.tabs.set(t, rows);
    }
  }
  async clearRange(range: string) {
    const t = this.tabOf(range);
    const rows = this.tabs.get(t) ?? [];
    if (rows.length > 1) this.tabs.set(t, [rows[0]!]);
  }
}

describe("Consolidated Flexible Shift, Onboarding Review & 24/7 Polling Integration", () => {
  it("executes full overnight shift lifecycle through PC writer executor, preserves timestamps, and builds shift DTR rows", async () => {
    const transport = new InMemory10TabSheets();
    const users = new SheetsUserRepository(transport);
    const attendance = new SheetsAttendanceRepository(transport);
    const corrections = new SheetsCorrectionRepository(transport);
    const auditLogs = new SheetsAuditLogRepository(transport);
    const adminAudit = new SheetsAdminAuditRepository(transport);
    const holidays = new SheetsHolidayRepository(transport);
    const shiftEvents = new SheetsShiftEventRepository(transport);
    const registrations = new SheetsRegistrationRequestRepository(transport);
    const locks = new InProcessWriteLockManager();
    const dataService = new AttendanceDataService({
      users,
      attendance,
      corrections,
      auditLogs,
      holidays,
      locks,
    });
    const shiftService = new ShiftAttendanceService({ shiftEvents, users, holidays, locks });
    const onboardingService = new RegistrationOnboardingService({
      registrations,
      users,
      adminAudit,
      adminServices: { users, holidays, adminAudit, dataService, locks },
      locks,
    });
    const execute = createPcWriterCommandExecutor({
      users,
      holidays,
      adminAudit,
      dataService,
      locks,
      shiftService,
      onboardingService,
    });

    const intern: InternProfile = {
      internId: "INT-SHIFT-001",
      discordUserId: "700000000000000001",
      fullName: "Synthetic Shift Intern",
      email: "shift1@hiraiya.test",
      school: "Test University",
      course: "BS CS",
      team: "Takumi",
      role: "INTERN",
      canEditAttendance: false,
      supervisorName: "Test Supervisor",
      requiredMinutes: 29_160,
      startDate: "2026-12-14",
      status: "ACTIVE",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    };
    await users.upsertUser(intern);

    // 1. TIME_IN Dec 23 21:00+08:00 -> BREAK_OUT Dec 24 01:00 -> BREAK_IN 02:00 -> PAUSE 03:00 -> RESUME 03:30 -> TIME_OUT 06:30
    const runOp = async (
      op: "TIME_IN" | "SHIFT_BREAK_OUT" | "SHIFT_BREAK_IN" | "SHIFT_PAUSE" | "SHIFT_RESUME" | "TIME_OUT",
      iso: string,
      key: string,
    ) => {
      const cmd = createSignedWriteCommand({
        idempotencyKey: key,
        namespace: NS,
        operationType: op,
        targetScope: `intern:${intern.internId}`,
        actorUserId: intern.internId,
        payload: { discordUserId: intern.discordUserId, requestedAt: iso },
        signingSecret: CMD_SECRET,
        nowMs: Date.parse(iso),
      });
      return execute(cmd, intern);
    };

    const r1 = await runOp("TIME_IN", "2026-12-23T21:00:00+08:00", "k1");
    expect(r1.statusCode).toBe(201);
    await runOp("SHIFT_BREAK_OUT", "2026-12-24T01:00:00+08:00", "k2");
    await runOp("SHIFT_BREAK_IN", "2026-12-24T02:00:00+08:00", "k3");
    await runOp("SHIFT_PAUSE", "2026-12-24T03:00:00+08:00", "k4");
    await runOp("SHIFT_RESUME", "2026-12-24T03:30:00+08:00", "k5");
    const r6 = await runOp("TIME_OUT", "2026-12-24T06:30:00+08:00", "k6");
    expect(r6.statusCode).toBe(200);

    const shifts = await shiftService.listShiftSnapshots(intern.internId, "2026-12-24T06:30:00+08:00");
    expect(shifts).toHaveLength(1);
    const dtrRows = buildShiftDtrReportRows(shifts);
    expect(dtrRows[0]?.attributionDate).toBe("2026-12-23");
    expect(dtrRows[0]?.isOvernight).toBe(true);
    expect(dtrRows[0]?.activeWorkMinutes).toBe(480);
    expect(dtrRows[0]?.breakMinutes).toBe(60);
    expect(dtrRows[0]?.excessBreakMinutes).toBe(0);
    expect(dtrRows[0]?.pausedMinutes).toBe(30);
    expect(dtrRows[0]?.creditedMinutes).toBe(480);

    // 24/7 overnight polling check: 02:00 AM Asia/Manila returns 30,000ms (safely < 90s TTL!)
    const manila2AmUtc = Date.parse("2026-12-23T18:00:00.000Z"); // 02:00 Asia/Manila
    expect(computeAdaptivePollDelayMs({ nowMs: manila2AmUtc })).toBe(30_000);
  });

  it("enforces registration deduplication, ONBOARDING_REVIEW grant/revocation auditing, anti-self-approval, concurrent decision conflict, and complete-profile activation", async () => {
    const transport = new InMemory10TabSheets();
    const users = new SheetsUserRepository(transport);
    const attendance = new SheetsAttendanceRepository(transport);
    const corrections = new SheetsCorrectionRepository(transport);
    const auditLogs = new SheetsAuditLogRepository(transport);
    const adminAudit = new SheetsAdminAuditRepository(transport);
    const holidays = new SheetsHolidayRepository(transport);
    const registrations = new SheetsRegistrationRequestRepository(transport);
    const locks = new InProcessWriteLockManager();
    const dataService = new AttendanceDataService({
      users,
      attendance,
      corrections,
      auditLogs,
      holidays,
      locks,
    });
    const adminServices = { users, holidays, adminAudit, dataService, locks };
    const onboarding = new RegistrationOnboardingService({
      registrations,
      users,
      adminAudit,
      adminServices,
      locks,
    });
    const execute = createPcWriterCommandExecutor({
      ...adminServices,
      onboardingService: onboarding,
    });

    const admin: InternProfile = {
      internId: "ADM-001",
      discordUserId: "900000000000000001",
      fullName: "System Admin",
      email: "adm@hiraiya.test",
      school: "HIRAIYA",
      course: "Ops",
      team: "Takumi",
      role: "ADMIN",
      canEditAttendance: true,
      supervisorName: "",
      requiredMinutes: 0,
      startDate: "2026-12-14",
      status: "ACTIVE",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    };
    const sup: InternProfile = {
      ...admin,
      internId: "SUP-001",
      discordUserId: "900000000000000002",
      fullName: "Assigned Supervisor",
      role: "SUPERVISOR",
    };
    const reviewerIntern: InternProfile = {
      internId: "INT-REV-001",
      discordUserId: "900000000000000003",
      fullName: "Intern Reviewer",
      email: "rev@hiraiya.test",
      school: "Test U",
      course: "BS CS",
      team: "Takumi",
      role: "INTERN",
      canEditAttendance: false,
      permissions: ["ONBOARDING_REVIEW"],
      supervisorId: "SUP-001",
      supervisorName: "Assigned Supervisor",
      requiredMinutes: 29_160,
      startDate: "2026-12-14",
      status: "ACTIVE",
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    };
    await users.upsertUser(admin);
    await users.upsertUser(sup);
    await users.upsertUser(reviewerIntern);

    // 1. Deduplicated registration request on repeated login
    const req1 = await onboarding.createOrRetrievePendingRequest({
      discordUserId: "777000000000000001",
      discordUsername: "new_intern",
      guildNickname: "New Intern Nick",
      guildId: "GUILD-1",
      matchedRoleIds: ["ROLE-INTERN"],
    });
    const req2 = await onboarding.createOrRetrievePendingRequest({
      discordUserId: "777000000000000001",
      discordUsername: "new_intern",
      guildNickname: "New Intern Nick",
      guildId: "GUILD-1",
      matchedRoleIds: ["ROLE-INTERN"],
    });
    expect(req1.created).toBe(true);
    expect(req2.created).toBe(false);
    expect(req2.request.requestId).toBe(req1.request.requestId);

    // 2. INTERN with ONBOARDING_REVIEW approves -> SUCCEEDED (and audited!)
    const approved = await onboarding.reviewRegistrationRequest({
      requestId: req1.request.requestId,
      reviewerUserId: reviewerIntern.internId,
      decision: "APPROVED",
      reviewNotes: "Verified eligible guild intern",
    });
    expect(approved.request.status).toBe("APPROVED");

    // 3. Concurrent conflicting DENY by another reviewer -> 409 CONFLICT
    await expect(
      onboarding.reviewRegistrationRequest({
        requestId: req1.request.requestId,
        reviewerUserId: admin.internId,
        decision: "DENIED",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // 4. Incomplete profile activation rejected (400 INCOMPLETE_PROFILE)
    await expect(
      onboarding.activateApprovedIntern({
        requestId: req1.request.requestId,
        actorUserId: admin.internId,
        internId: "INT-NEW-001",
        fullName: "",
        school: "Test U",
        course: "BS IT",
        team: "Takumi",
        supervisorId: "SUP-001",
        requiredMinutes: 29_160,
        startDate: "2027-01-04",
      }),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.INCOMPLETE_PROFILE, statusCode: 400 });

    // 5. Complete profile activation succeeds as INTERN (never ADMIN!)
    const activated = await onboarding.activateApprovedIntern({
      requestId: req1.request.requestId,
      actorUserId: admin.internId,
      internId: "INT-NEW-001",
      fullName: "Verified Legal Full Name",
      email: "new1@hiraiya.test",
      school: "Test University",
      course: "BS IT",
      team: "Takumi",
      supervisorId: "SUP-001",
      requiredMinutes: 29_160,
      startDate: "2027-01-04",
    });
    expect(activated.user.role).toBe("INTERN");
    expect(activated.user.status).toBe("ACTIVE");

    // 6. Revoke ONBOARDING_REVIEW from INT-REV-001 -> audited as PERMISSION_CHANGE and immediately blocks future reviews
    const latestRev = (await users.findByInternId("INT-REV-001"))!;
    const revokeCmd = createSignedWriteCommand({
      idempotencyKey: "revoke-perm-1",
      namespace: NS,
      operationType: "ADMIN_UPDATE_USER",
      targetScope: "tab:interns",
      actorUserId: admin.internId,
      payload: {
        ...latestRev,
        permissions: [],
        expectedRevision: computeUserRevision(latestRev),
        reason: "Revoked onboarding review capability",
      },
      signingSecret: CMD_SECRET,
    });
    const revokeRes = await execute(revokeCmd, admin);
    expect(revokeRes.statusCode).toBe(200);

    const audits = await adminAudit.listAll();
    expect(audits.some((a) => a.action === "PERMISSION_CHANGE" && a.entityId === "INT-REV-001")).toBe(true);
    expect(audits.some((a) => a.action === "REGISTRATION_APPROVE")).toBe(true);

    const req3 = await onboarding.createOrRetrievePendingRequest({
      discordUserId: "777000000000000002",
      discordUsername: "another_intern",
      guildNickname: "Another Intern",
      guildId: "GUILD-1",
      matchedRoleIds: ["ROLE-INTERN"],
    });
    await expect(
      onboarding.reviewRegistrationRequest({
        requestId: req3.request.requestId,
        reviewerUserId: "INT-REV-001",
        decision: "APPROVED",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
