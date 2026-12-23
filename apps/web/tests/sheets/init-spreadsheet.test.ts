import { describe, expect, it } from "vitest";
import { API_ERROR_CODES, SHEET_TABS } from "@hiraiya/core";
import {
  initializeTestSpreadsheet,
  type SpreadsheetAdminTransport,
} from "@/lib/sheets/init-spreadsheet";
import { SHEET_SCHEMAS } from "@/lib/sheets/schema";
import { FakeSheetsTransport } from "../helpers/fake-sheets-transport";

function makeAdminTransport(initialTabs: string[] = []): {
  base: FakeSheetsTransport;
  admin: SpreadsheetAdminTransport;
  createdTabs: string[];
} {
  const base = new FakeSheetsTransport({ seedHeaders: false });
  const titles = new Set(initialTabs);
  const createdTabs: string[] = [];

  for (const t of initialTabs) {
    base.setRawTabRows(t, []);
  }

  const admin: SpreadsheetAdminTransport = {
    getValues: (r) => base.getValues(r),
    appendRow: (r, row) => base.appendRow(r, row),
    updateRow: (r, row) => base.updateRow(r, row),
    batchUpdateValues: (d) => base.batchUpdateValues(d),
    clearRange: (r) => base.clearRange(r),
    async getSpreadsheetTitle() {
      return "HIRAIYA DTR — TEST";
    },
    async listSheetTitles() {
      return [...titles];
    },
    async createSheetTab(title: string) {
      titles.add(title);
      createdTabs.push(title);
      base.setRawTabRows(title, []);
    },
  };

  return { base, admin, createdTabs };
}

describe("Spreadsheet Initialization Utility (Offline Mocked)", () => {
  it("supports safe dry-run preview without creating tabs or mutating data", async () => {
    const { admin, createdTabs } = makeAdminTransport();
    const res = await initializeTestSpreadsheet({
      transport: admin,
      targetSpreadsheetId: "TEST-SHEET-1",
      dryRun: true,
      allowTestSheetInit: false,
    });

    expect(res.dryRun).toBe(true);
    expect(res.spreadsheetTitle).toBe("HIRAIYA DTR — TEST");
    expect(res.actions).toHaveLength(10);
    expect(res.actions.every((a) => a.status === "CREATE_TAB_AND_HEADERS")).toBe(true);
    expect(createdTabs).toHaveLength(0);
  });

  it("rejects --apply without explicit ALLOW_TEST_SHEET_INIT=true or matching APPROVED_TEST_SPREADSHEET_ID", async () => {
    const { admin } = makeAdminTransport();
    await expect(
      initializeTestSpreadsheet({
        transport: admin,
        targetSpreadsheetId: "PROD-SHEET-ACCIDENT",
        approvedTestSpreadsheetId: "PROD-SHEET-ACCIDENT",
        dryRun: false,
        allowTestSheetInit: false,
      }),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.FORBIDDEN });

    await expect(
      initializeTestSpreadsheet({
        transport: admin,
        targetSpreadsheetId: "PROD-SHEET-ACCIDENT",
        approvedTestSpreadsheetId: "TEST-SHEET-ONLY",
        dryRun: false,
        allowTestSheetInit: true,
      }),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.FORBIDDEN });
  });

  it("creates missing tabs, validates existing headers, preserves existing records, and seeds synthetic fixtures once", async () => {
    const { base, admin, createdTabs } = makeAdminTransport([SHEET_TABS.INTERNS]);

    // First apply creates 6 missing tabs, writes Interns headers, and seeds synthetic fixtures
    const res1 = await initializeTestSpreadsheet({
      transport: admin,
      targetSpreadsheetId: "TEST-SHEET-1",
      approvedTestSpreadsheetId: "TEST-SHEET-1",
      dryRun: false,
      allowTestSheetInit: true,
      seedSyntheticFixtures: true,
      nowIso: "2027-01-04T08:00:00+08:00",
    });

    expect(createdTabs).toHaveLength(9);
    expect(res1.seededUsersCount).toBe(5);
    expect(res1.seededHolidaysCount).toBeGreaterThanOrEqual(25);

    // Re-running is idempotent: creates 0 duplicate tabs & does not overwrite existing rows
    const res2 = await initializeTestSpreadsheet({
      transport: admin,
      targetSpreadsheetId: "TEST-SHEET-1",
      approvedTestSpreadsheetId: "TEST-SHEET-1",
      dryRun: false,
      allowTestSheetInit: true,
      seedSyntheticFixtures: true,
    });
    expect(res2.actions.every((a) => a.status === "VALID_EXISTING")).toBe(true);
    expect(res2.seededUsersCount).toBe(0);
    expect(res2.seededHolidaysCount).toBe(0);

    // Incompatible header on existing tab is rejected before any destructive write
    base.setRawTabRows(SHEET_TABS.ATTENDANCE_SESSIONS, [["bad_header"]]);
    await expect(
      initializeTestSpreadsheet({
        transport: admin,
        targetSpreadsheetId: "TEST-SHEET-1",
        approvedTestSpreadsheetId: "TEST-SHEET-1",
        dryRun: false,
        allowTestSheetInit: true,
      }),
    ).rejects.toMatchObject({ code: API_ERROR_CODES.SHEETS_SCHEMA_MISMATCH });
    expect(SHEET_SCHEMAS[SHEET_TABS.ATTENDANCE_SESSIONS].length).toBe(17);
  });
});
