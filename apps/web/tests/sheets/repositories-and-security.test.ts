import { describe, expect, it } from "vitest";
import { API_ERROR_CODES, SHEET_TABS, type InternProfile } from "@hiraiya/core";
import {
  SHEET_SCHEMAS,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsDataError,
  SheetsHolidayRepository,
  SheetsUserRepository,
  escapeSpreadsheetCell,
  executeWithRetry,
  parseGoogleSheetsConfig,
  redactSensitiveText,
  unescapeSpreadsheetCell,
} from "@/lib/sheets";
import { FakeSheetsTransport } from "../helpers/fake-sheets-transport";

function makeIntern(overrides: Partial<InternProfile> = {}): InternProfile {
  return {
    internId: overrides.internId ?? "INT-001",
    discordUserId: overrides.discordUserId ?? "111222333444",
    fullName: overrides.fullName ?? "Juan Dela Cruz",
    email: overrides.email ?? "juan@hiraiya.com",
    school: overrides.school ?? "University of the Philippines",
    course: overrides.course ?? "BS Computer Science",
    team: overrides.team ?? "Takumi",
    role: overrides.role ?? "INTERN",
    canEditAttendance: overrides.canEditAttendance ?? false,
    supervisorId: overrides.supervisorId ?? "SUP-001",
    supervisorName: overrides.supervisorName ?? "John Emmanuel Cruz",
    requiredMinutes: overrides.requiredMinutes ?? 29160,
    startDate: overrides.startDate ?? "2027-01-04",
    status: overrides.status ?? "ACTIVE",
    createdAt: overrides.createdAt ?? "2027-01-04T08:00:00+08:00",
    updatedAt: overrides.updatedAt ?? "2027-01-04T08:00:00+08:00",
  };
}

describe("Google Sheets Repositories, Schema Validation & Security (Mocked)", () => {
  it("protects against spreadsheet formula injection while preserving legitimate values losslessly", () => {
    const cases: [string, boolean][] = [
      ["=CMD|' /C calc'!A0", true],
      ["+SUM(A1:A10)", true],
      ["-2+3+cmd|' /C calc'!A0", true],
      ["@SUM(1+1)*cmd|' /C calc'!A0", true],
      ["  =IMPORTXML('http://evil','//a')", true],
      ["\t=1+1", true],
      ["\r\n=HYPERLINK('http://evil')", true],
      ["'already-quoted-note", true],
      ["Regular remark with Unicode: 日本語 · Ñoño · 8h", false],
      ["Line 1\nLine 2\nLine 3", false],
      ["", false],
    ];

    for (const [input, shouldEscape] of cases) {
      const escaped = escapeSpreadsheetCell(input);
      if (shouldEscape) {
        expect(escaped.startsWith("'")).toBe(true);
      } else {
        expect(escaped).toBe(input);
      }
      expect(unescapeSpreadsheetCell(escaped)).toBe(input);
    }
  });

  it("validates headers and rejects missing or reordered sheet headers before writes", async () => {
    const transport = new FakeSheetsTransport();
    const users = new SheetsUserRepository(transport);

    // Corrupt Interns header
    transport.setRawTabRows(SHEET_TABS.INTERNS, [["wrong_col_1", "wrong_col_2"]]);

    await expect(users.listAll()).rejects.toMatchObject({
      code: API_ERROR_CODES.SHEETS_SCHEMA_MISMATCH,
    });
    await expect(users.upsertUser(makeIntern())).rejects.toMatchObject({
      code: API_ERROR_CODES.SHEETS_SCHEMA_MISMATCH,
    });
  });

  it("handles CRUD, missing records, reordered spreadsheet rows, duplicate IDs, and malformed rows", async () => {
    const transport = new FakeSheetsTransport();
    const users = new SheetsUserRepository(transport);

    const u1 = makeIntern({ internId: "INT-001", discordUserId: "D-1", fullName: "Intern One" });
    const u2 = makeIntern({
      internId: "INT-002",
      discordUserId: "D-2",
      fullName: "=Malicious Name",
    });

    await users.upsertUser(u1);
    await users.upsertUser(u2);

    // Verify raw sheet cell escaped the malicious name
    const rawRows = transport.getRawTabRows(SHEET_TABS.INTERNS);
    expect(rawRows[2]?.[2]).toBe("'=Malicious Name");

    // Verify retrieval unescapes losslessly
    expect((await users.findByInternId("INT-002"))?.fullName).toBe("=Malicious Name");
    expect(await users.findByInternId("INT-999")).toBeNull();

    // Manually reorder data rows in the sheet — stable ID lookup must still update INT-001 accurately
    transport.setRawTabRows(SHEET_TABS.INTERNS, [rawRows[0]!, rawRows[2]!, rawRows[1]!]);
    await users.upsertUser({ ...u1, team: "Takumi-Core" });
    expect((await users.findByInternId("INT-001"))?.team).toBe("Takumi-Core");
    expect((await users.findByInternId("INT-002"))?.fullName).toBe("=Malicious Name");

    // Duplicate identifier detection
    const dupRows = transport.getRawTabRows(SHEET_TABS.INTERNS);
    transport.setRawTabRows(SHEET_TABS.INTERNS, [...dupRows, dupRows[1]!]);
    await expect(users.listAll()).rejects.toMatchObject({
      code: API_ERROR_CODES.DUPLICATE_IDENTIFIER,
    });

    // Malformed row detection
    transport.setRawTabRows(SHEET_TABS.INTERNS, [
      [...SHEET_SCHEMAS[SHEET_TABS.INTERNS]],
      ["INT-BAD", "D-BAD", "Name", "", "School", "Course", "Team", "INVALID_ROLE", "FALSE", "", "", "29160", "2027-01-04", "ACTIVE", "2027-01-04T08:00:00+08:00", "2027-01-04T08:00:00+08:00"],
    ]);
    await expect(users.listAll()).rejects.toMatchObject({
      code: API_ERROR_CODES.MALFORMED_RECORD,
    });
  });

  it("enforces append-only audit log interface and prevents duplicate log IDs", async () => {
    const transport = new FakeSheetsTransport();
    const audit = new SheetsAuditLogRepository(transport);

    // Verify no update or delete methods exist on repository
    expect("update" in audit).toBe(false);
    expect("delete" in audit).toBe(false);

    const log = {
      logId: "AUD-1",
      sessionId: "SES-1",
      internId: "INT-001",
      relatedRequestId: null,
      actionType: "APPROVE_NON_WORKING_DAY" as const,
      beforeJson: "{}",
      afterJson: "{}",
      reason: "Approved Saturday sprint work",
      actorUserId: "SUP-001",
      actorName: "John Emmanuel Cruz",
      actorRole: "SUPERVISOR" as const,
      idempotencyKey: "sup:1",
      payloadHash: "abc",
      createdAt: "2027-01-24T10:00:00+08:00",
    };

    await audit.append(log);
    expect(await audit.findByIdempotencyKey("sup:1")).toEqual(log);
    await expect(audit.append(log)).rejects.toMatchObject({
      code: API_ERROR_CODES.DUPLICATE_IDENTIFIER,
    });
  });

  it("redacts credentials from error messages and rejects multi-instance misconfiguration", () => {
    const leaked =
      "Auth failed for -----BEGIN PRIVATE KEY-----\nSECRET_KEY_BODY\n-----END PRIVATE KEY----- with Bearer ya29.secretToken123";
    const redacted = redactSensitiveText(leaked);
    expect(redacted).not.toContain("SECRET_KEY_BODY");
    expect(redacted).not.toContain("ya29.secretToken123");
    expect(redacted).toContain("[REDACTED]");

    expect(() =>
      parseGoogleSheetsConfig({
        GOOGLE_SHEETS_SPREADSHEET_ID: "1234567890abcdef",
        GOOGLE_SERVICE_ACCOUNT_EMAIL: "bot@hiraiya.iam.gserviceaccount.com",
        GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nFAKE_TEST_KEY\\n-----END PRIVATE KEY-----",
        SINGLE_INSTANCE_WRITER_MODE: "false",
      }),
    ).toThrow(SheetsDataError);
  });

  it("handles rate limits (429), timeouts, retry exhaustion, and holiday persistence", async () => {
    let attempts = 0;
    const result = await executeWithRetry(
      "test-rate-limit",
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw { response: { status: 429 }, message: "Quota exceeded" };
        }
        return "recovered";
      },
      { maxRetries: 3, timeoutMs: 2000, baseDelayMs: 1, sleep: async () => {} },
    );
    expect(result).toBe("recovered");
    expect(attempts).toBe(3);

    // Retry exhaustion throws RATE_LIMITED
    await expect(
      executeWithRetry(
        "test-exhaust",
        async () => {
          throw { response: { status: 429 }, message: "Quota exceeded" };
        },
        { maxRetries: 1, timeoutMs: 2000, baseDelayMs: 1, sleep: async () => {} },
      ),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.RATE_LIMITED });

    // Timeout classification
    await expect(
      executeWithRetry(
        "test-timeout",
        () => new Promise(() => {}),
        { maxRetries: 0, timeoutMs: 15, sleep: async () => {} },
      ),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.STORAGE_UNAVAILABLE });

    // Holiday save & read
    const transport = new FakeSheetsTransport();
    const holidays = new SheetsHolidayRepository(transport);
    await holidays.saveAll([
      { holidayDate: "2027-01-01", name: "New Year's Day", type: "OFF" },
      { holidayDate: "2027-02-25", name: "EDSA Anniversary", type: "WORKING" },
    ]);
    expect(await holidays.listAll()).toHaveLength(2);

    // Attendance repository missing update throws NOT_FOUND
    const attendance = new SheetsAttendanceRepository(transport);
    await expect(
      attendance.updateSession({
        sessionId: "MISSING",
        internId: "INT-001",
        attendanceDate: "2027-01-18",
        startTimestamp: "2027-01-18T08:00:00+08:00",
        endTimestamp: null,
        durationMinutes: null,
        source: "DISCORD",
        status: "ACTIVE",
        remarks: "",
        idempotencyKey: "k-missing",
        originalStartTimestamp: "2027-01-18T08:00:00+08:00",
        originalEndTimestamp: null,
        createdAt: "2027-01-18T08:00:00+08:00",
        updatedAt: "2027-01-18T08:00:00+08:00",
      }),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.NOT_FOUND });
  });
});
