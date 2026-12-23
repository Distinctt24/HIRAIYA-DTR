import { describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  SHEET_TABS,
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
  type SheetsTransport,
} from "@/lib/sheets";
import { createPcWriterCommandExecutor } from "@/lib/writer/pc-writer-executor";
import { createSignedWriteCommand } from "@/lib/writer/command-signing";

class InMemoryTransport implements SheetsTransport {
  private readonly tabs = new Map<string, string[][]>();
  public readCount = 0;
  public writeCount = 0;

  constructor() {
    for (const [tab, headers] of Object.entries(SHEET_SCHEMAS)) {
      if (tab === SHEET_TABS.INTERNS) {
        this.tabs.set(tab, [[...headers, "permissions"]]);
      } else if (tab === SHEET_TABS.SHIFT_EVENTS) {
        this.tabs.set(tab, [[...headers, "official_timestamp", "break_type", "policy_version"]]);
      } else {
        this.tabs.set(tab, [[...headers]]);
      }
    }
  }

  private parseTab(range: string): string {
    const bang = range.indexOf("!");
    return range.slice(0, bang).replace(/^'|'$/g, "");
  }

  async getValues(range: string): Promise<string[][]> {
    this.readCount++;
    const tab = this.parseTab(range);
    return (this.tabs.get(tab) ?? []).map((r) => [...r]);
  }

  async appendRow(range: string, values: readonly string[]): Promise<void> {
    this.writeCount++;
    const tab = this.parseTab(range);
    const rows = this.tabs.get(tab) ?? [];
    rows.push([...values]);
    this.tabs.set(tab, rows);
  }

  async updateRow(range: string, values: readonly string[]): Promise<void> {
    this.writeCount++;
    const tab = this.parseTab(range);
    const match = /!A(\d+):/.exec(range);
    const rowNum = match ? Number(match[1]) : 1;
    const rows = this.tabs.get(tab) ?? [];
    rows[rowNum - 1] = [...values];
    this.tabs.set(tab, rows);
  }

  async clearAndWriteValues(range: string, values: readonly (readonly string[])[]): Promise<void> {
    this.writeCount++;
    const tab = this.parseTab(range);
    this.tabs.set(tab, values.map((r) => [...r]));
  }

  async batchUpdateValues(updates: ReadonlyArray<{ range: string; values: readonly (readonly string[])[] }>): Promise<void> {
    for (const u of updates) {
      if (u.values.length === 1) await this.updateRow(u.range, u.values[0]!);
      else await this.clearAndWriteValues(u.range, u.values);
    }
  }

  async clearRange(range: string): Promise<void> {
    const tab = this.parseTab(range);
    const rows = this.tabs.get(tab) ?? [];
    this.tabs.set(tab, rows.slice(0, 1));
  }

  async getSpreadsheetMetadata() {
    return {
      spreadsheetId: "mem-tokimori-v2",
      title: "HIRAIYA DTR — WRITER TEST",
      timeZone: "Asia/Manila",
      sheetNames: [...this.tabs.keys()],
    };
  }
}

function makeIntern(index: number): InternProfile {
  return {
    internId: `INT-CAP-${String(index).padStart(3, "0")}`,
    discordUserId: `90000000000000${String(index).padStart(3, "0")}`,
    fullName: `Capacity Intern ${index}`,
    school: "Test University",
    course: "BS Computer Science",
    team: "Takumi",
    role: "INTERN",
    canEditAttendance: false,
    supervisorId: "SUP-001",
    supervisorName: "Test Supervisor",
    requiredMinutes: 29_160,
    startDate: "2026-12-18",
    status: "ACTIVE",
    createdAt: "2026-12-18T00:00:00Z",
    updatedAt: "2026-12-18T00:00:00Z",
  };
}

describe("Tokimori Policy v2 — Authoritative PC Writer Enforcement & 20–30 Intern Capacity", () => {
  it("enforces TP-01–TP-07 break eligibility, rounded boundaries, and complete-profile activation through PC writer executor", async () => {
    const transport = new InMemoryTransport();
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
      shiftEvents,
    });
    const shiftService = new ShiftAttendanceService({ shiftEvents, users, holidays, locks });
    const adminServices = { users, holidays, adminAudit, dataService, locks };
    const onboardingService = new RegistrationOnboardingService({
      registrations,
      users,
      adminAudit,
      adminServices,
      locks,
    });
    const execute = createPcWriterCommandExecutor({
      ...adminServices,
      shiftService,
      onboardingService,
    });

    const intern = makeIntern(1);
    const admin: InternProfile = {
      ...makeIntern(99),
      internId: "ADM-001",
      discordUserId: "999000111222",
      role: "ADMIN",
      fullName: "Test Admin",
    };
    const sup: InternProfile = {
      ...makeIntern(98),
      internId: "SUP-001",
      discordUserId: "888000111222",
      role: "SUPERVISOR",
      canEditAttendance: true,
      fullName: "Test Supervisor",
    };
    await users.upsertUser(admin);
    await users.upsertUser(sup);
    await users.upsertUser(intern);

    const secret = "test-signing-secret-32-chars-minimum";
    const sign = (
      op: Parameters<typeof createSignedWriteCommand>[0]["operationType"],
      actor: InternProfile,
      issuedAt: string,
      payload: Record<string, unknown>,
      idem: string,
    ) =>
      createSignedWriteCommand({
        commandId: `CMD-${idem}`,
        idempotencyKey: idem,
        namespace: "staging-writer",
        operationType: op,
        targetScope: `intern:${actor.internId}`,
        actorUserId: actor.internId,
        actorDiscordUserId: actor.discordUserId,
        nowMs: Date.parse(issuedAt),
        ttlMs: 365 * 24 * 60 * 60 * 1000,
        payload,
        signingSecret: secret,
      });

    // 1. TIME_IN at 08:50 -> official 09:00
    const tin = await execute(
      sign("TIME_IN", intern, "2026-12-23T08:50:00+08:00", { discordUserId: intern.discordUserId }, "tin-1"),
      intern,
    );
    expect(tin.statusCode).toBe(201);

    // 2. B1 at 09:30 (only 30m active work) -> rejected BREAK_NOT_ELIGIBLE
    await expect(
      execute(
        sign("SHIFT_BREAK_1_OUT", intern, "2026-12-23T09:30:00+08:00", { eventType: "BREAK_1_OUT" }, "b1-early"),
        intern,
      ),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.BREAK_NOT_ELIGIBLE, statusCode: 409 });

    // 3. B2 at 10:05 while B1 still has 15m -> rejected BREAK_2_REQUIRES_BREAK_1
    await expect(
      execute(
        sign("SHIFT_BREAK_2_OUT", intern, "2026-12-23T10:05:00+08:00", { eventType: "BREAK_2_OUT" }, "b2-locked"),
        intern,
      ),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.BREAK_2_REQUIRES_BREAK_1, statusCode: 409 });

    // 4. B1 at 10:05 -> allowed; BREAK_IN at 10:20 (exhausts B1); B2 at 11:00 -> allowed
    const b1 = await execute(
      sign("SHIFT_BREAK_1_OUT", intern, "2026-12-23T10:05:00+08:00", { eventType: "BREAK_1_OUT" }, "b1-ok"),
      intern,
    );
    expect(b1.statusCode).toBe(201);
    await execute(
      sign("SHIFT_BREAK_IN", intern, "2026-12-23T10:20:00+08:00", { eventType: "BREAK_IN" }, "bi-1"),
      intern,
    );
    const b2 = await execute(
      sign("SHIFT_BREAK_2_OUT", intern, "2026-12-23T11:00:00+08:00", { eventType: "BREAK_2_OUT" }, "b2-ok"),
      intern,
    );
    expect(b2.statusCode).toBe(201);
    await execute(
      sign("SHIFT_BREAK_IN", intern, "2026-12-23T11:15:00+08:00", { eventType: "BREAK_IN" }, "bi-2"),
      intern,
    );

    // 5. Complete-profile ACTIVATE_APPROVED_INTERN (verifies strict schema destructuring fix!)
    const createdReq = await onboardingService.createOrRetrievePendingRequest({
      discordUserId: "777666555444",
      discordUsername: "new_intern",
      guildNickname: "New Intern",
      guildId: "guild-1",
      matchedRoleIds: ["role-intern"],
    });
    await onboardingService.reviewRegistrationRequest({
      requestId: createdReq.request.requestId,
      reviewerUserId: admin.internId,
      decision: "APPROVED",
    });
    const act = await execute(
      sign(
        "ACTIVATE_APPROVED_INTERN",
        admin,
        "2026-12-23T12:00:00+08:00",
        {
          requestId: createdReq.request.requestId,
          internId: "INT-NEW-001",
          fullName: "Verified New Intern",
          school: "HIRAIYA Partner University",
          course: "BS IT",
          team: "Takumi",
          supervisorId: sup.internId,
          requiredMinutes: 29_160,
          startDate: "2026-12-23",
        },
        "act-1",
      ),
      admin,
    );
    expect(act.statusCode).toBe(201);
  });

  it("handles 20, 25, and 30 simultaneous interns performing mixed v2 shift transitions with 100% completion", async () => {
    for (const cohortSize of [20, 25, 30]) {
      const transport = new InMemoryTransport();
      const users = new SheetsUserRepository(transport);
      const holidays = new SheetsHolidayRepository(transport);
      const shiftEvents = new SheetsShiftEventRepository(transport);
      const locks = new InProcessWriteLockManager();
      const shiftService = new ShiftAttendanceService({ shiftEvents, users, holidays, locks });

      const interns = Array.from({ length: cohortSize }, (_, i) => makeIntern(i + 1));
      for (const intern of interns) {
        await users.upsertUser(intern);
      }

      // Simultaneous TIME_IN burst
      const timeIns = await Promise.all(
        interns.map((intern) =>
          shiftService.recordShiftEvent({
            internId: intern.internId,
            eventType: "TIME_IN",
            nowTimestamp: "2026-12-23T08:50:00+08:00", // official 09:00
            idempotencyKey: `burst-${cohortSize}-in-${intern.internId}`,
          }),
        ),
      );
      expect(timeIns).toHaveLength(cohortSize);

      // Simultaneous mixed break / pause burst after 3h active work (12:00)
      const mixed = await Promise.all(
        interns.map((intern, idx) =>
          shiftService.recordShiftEvent({
            internId: intern.internId,
            eventType: idx % 3 === 0 ? "LUNCH_BREAK_OUT" : idx % 3 === 1 ? "BREAK_1_OUT" : "SESSION_PAUSE",
            nowTimestamp: "2026-12-23T12:00:00+08:00",
            idempotencyKey: `burst-${cohortSize}-mid-${intern.internId}`,
          }),
        ),
      );
      expect(mixed).toHaveLength(cohortSize);

      // Simultaneous return / resume burst at 12:30
      const returns = await Promise.all(
        interns.map((intern, idx) =>
          shiftService.recordShiftEvent({
            internId: intern.internId,
            eventType: idx % 3 === 2 ? "SESSION_RESUME" : "BREAK_IN",
            nowTimestamp: "2026-12-23T12:30:00+08:00",
            idempotencyKey: `burst-${cohortSize}-ret-${intern.internId}`,
          }),
        ),
      );
      expect(returns).toHaveLength(cohortSize);
      expect(returns.every((r) => r.snapshot.state === "WORKING")).toBe(true);
    }
  });
});
