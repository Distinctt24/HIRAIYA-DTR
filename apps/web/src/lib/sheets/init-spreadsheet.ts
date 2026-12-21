import {
  API_ERROR_CODES,
  DEFAULT_HOLIDAYS_2026_2027,
  SHEET_TABS,
  type HolidayEntry,
  type InternProfile,
} from "@hiraiya/core";
import type { SheetsTransport } from "./client";
import { SheetsDataError } from "./errors";
import { SheetsHolidayRepository, SheetsUserRepository } from "./repositories";
import {
  SHEET_SCHEMAS,
  getTabFullRange,
  validateSheetHeaders,
  type SheetTabName,
} from "./schema";

export interface SpreadsheetAdminTransport extends SheetsTransport {
  getSpreadsheetTitle(): Promise<string>;
  listSheetTitles(): Promise<string[]>;
  createSheetTab(title: string): Promise<void>;
}

export interface TabInitAction {
  readonly tab: SheetTabName;
  readonly status: "CREATE_TAB_AND_HEADERS" | "WRITE_HEADERS_ONLY" | "VALID_EXISTING";
  readonly existingRowCount: number;
  readonly existingHeaders: readonly string[];
  readonly proposedHeaders: readonly string[];
}

export interface InitSpreadsheetResult {
  readonly dryRun: boolean;
  readonly targetSpreadsheetId: string;
  readonly spreadsheetTitle: string;
  readonly approvedSpreadsheetIdVerified: boolean;
  readonly existingTabs: readonly string[];
  readonly actions: TabInitAction[];
  readonly proposedSyntheticUsers: readonly {
    internId: string;
    fullName: string;
    role: string;
    status: string;
  }[];
  readonly proposedHolidaysCount: number;
  readonly destructiveOperations: readonly string[];
  readonly seededUsersCount: number;
  readonly seededHolidaysCount: number;
}

/**
 * Synthetic test fixtures for Phase 7E dedicated test spreadsheet ONLY.
 * Contains zero real intern personal information.
 */
export function buildSyntheticTestUsers(nowIso: string): InternProfile[] {
  return [
    {
      internId: "INT-TEST-001",
      discordUserId: "REPLACE_WITH_TEST_INTERN_DISCORD_ID",
      fullName: "Test Intern One (Synthetic)",
      email: "test.intern1@example.invalid",
      school: "Test State University",
      course: "BS Computer Science",
      team: "Takumi",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-TEST-001",
      supervisorName: "Test Supervisor Assigned",
      requiredMinutes: 29160,
      startDate: "2027-01-04",
      status: "ACTIVE",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      internId: "SUP-TEST-001",
      discordUserId: "REPLACE_WITH_ASSIGNED_SUPERVISOR_DISCORD_ID",
      fullName: "Test Supervisor Assigned",
      school: "HIRAIYA",
      course: "Supervisor",
      team: "Takumi",
      role: "SUPERVISOR",
      canEditAttendance: true,
      supervisorName: "",
      requiredMinutes: 0,
      startDate: "2027-01-04",
      status: "ACTIVE",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      internId: "SUP-TEST-002",
      discordUserId: "REPLACE_WITH_UNASSIGNED_SUPERVISOR_DISCORD_ID",
      fullName: "Test Supervisor Unassigned",
      school: "HIRAIYA",
      course: "Supervisor",
      team: "Takumi",
      role: "SUPERVISOR",
      canEditAttendance: true,
      supervisorName: "",
      requiredMinutes: 0,
      startDate: "2027-01-04",
      status: "ACTIVE",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      internId: "ADM-TEST-001",
      discordUserId: "REPLACE_WITH_ADMIN_DISCORD_ID",
      fullName: "Test Administrator (No Edit Authority)",
      school: "HIRAIYA",
      course: "Administration",
      team: "Operations",
      role: "ADMIN",
      canEditAttendance: false,
      supervisorName: "",
      requiredMinutes: 0,
      startDate: "2027-01-04",
      status: "ACTIVE",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      internId: "INT-TEST-DISABLED",
      discordUserId: "REPLACE_WITH_DISABLED_DISCORD_ID",
      fullName: "Test Disabled Account",
      school: "Test State University",
      course: "BS Information Technology",
      team: "Takumi",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-TEST-001",
      supervisorName: "Test Supervisor Assigned",
      requiredMinutes: 29160,
      startDate: "2027-01-04",
      status: "INACTIVE",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

export function buildSyntheticTestHolidays(nowIso: string): HolidayEntry[] {
  return DEFAULT_HOLIDAYS_2026_2027.map((h) => ({
    holidayDate: h.date,
    name: h.name,
    type: h.type,
    updatedBy: "ADM-TEST-001",
    updatedAt: nowIso,
  }));
}

/**
 * Controlled, non-destructive 7-tab spreadsheet initializer.
 *
 * Safety Guarantees:
 * - Defaults to `dryRun: true` (preview only).
 * - Requires explicit `allowTestSheetInit: true` before mutating any spreadsheet,
 *   preventing accidental execution against a production HIRAIYA workbook.
 * - Uses centralized `SHEET_SCHEMAS` (zero duplicated column definitions).
 * - Detects existing tabs & validates headers; refuses to overwrite incompatible
 *   headers or existing attendance records.
 */
export async function initializeTestSpreadsheet(params: {
  transport: SpreadsheetAdminTransport;
  targetSpreadsheetId: string;
  approvedTestSpreadsheetId?: string | null;
  dryRun: boolean;
  allowTestSheetInit: boolean;
  seedSyntheticFixtures?: boolean;
  nowIso?: string;
}): Promise<InitSpreadsheetResult> {
  const approvedId = params.approvedTestSpreadsheetId?.trim() || null;
  const approvedSpreadsheetIdVerified =
    approvedId !== null && approvedId === params.targetSpreadsheetId;

  if (!params.dryRun) {
    if (!params.allowTestSheetInit) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message:
          "Refusing to mutate spreadsheet without explicit ALLOW_TEST_SHEET_INIT=true authorization.",
        statusCode: 403,
      });
    }
    if (!approvedSpreadsheetIdVerified) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.FORBIDDEN,
        message:
          "Refusing to mutate spreadsheet: APPROVED_TEST_SPREADSHEET_ID must explicitly match GOOGLE_SHEETS_SPREADSHEET_ID.",
        statusCode: 403,
      });
    }
  } else if (approvedId !== null && !approvedSpreadsheetIdVerified) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.FORBIDDEN,
      message:
        "Target safety mismatch: APPROVED_TEST_SPREADSHEET_ID does not match GOOGLE_SHEETS_SPREADSHEET_ID.",
      statusCode: 403,
    });
  }

  const [spreadsheetTitle, existingTabList] = await Promise.all([
    params.transport.getSpreadsheetTitle(),
    params.transport.listSheetTitles(),
  ]);
  const existingTitles = new Set(existingTabList);
  const actions: TabInitAction[] = [];

  for (const tab of Object.values(SHEET_TABS)) {
    const expectedHeaders = [...SHEET_SCHEMAS[tab]];

    if (!existingTitles.has(tab)) {
      actions.push({
        tab,
        status: "CREATE_TAB_AND_HEADERS",
        existingRowCount: 0,
        existingHeaders: [],
        proposedHeaders: expectedHeaders,
      });
      if (!params.dryRun) {
        await params.transport.createSheetTab(tab);
        await params.transport.batchUpdateValues([
          { range: `'${tab}'!A1`, values: [expectedHeaders] },
        ]);
      }
      continue;
    }

    const rows = await params.transport.getValues(getTabFullRange(tab));
    if (rows.length === 0 || (rows.length === 1 && rows[0]!.every((c) => c.trim() === ""))) {
      actions.push({
        tab,
        status: "WRITE_HEADERS_ONLY",
        existingRowCount: 0,
        existingHeaders: rows[0] ?? [],
        proposedHeaders: expectedHeaders,
      });
      if (!params.dryRun) {
        await params.transport.batchUpdateValues([
          { range: `'${tab}'!A1`, values: [expectedHeaders] },
        ]);
      }
      continue;
    }

    // Existing non-empty tab: strictly validate headers and NEVER overwrite existing data!
    validateSheetHeaders(tab, rows[0]);
    actions.push({
      tab,
      status: "VALID_EXISTING",
      existingRowCount: Math.max(0, rows.length - 1),
      existingHeaders: rows[0] ?? [],
      proposedHeaders: expectedHeaders,
    });
  }

  let seededUsersCount = 0;
  let seededHolidaysCount = 0;
  const now = params.nowIso ?? new Date().toISOString();
  const syntheticUsers = buildSyntheticTestUsers(now);
  const syntheticHolidays = buildSyntheticTestHolidays(now);

  if (params.seedSyntheticFixtures && !params.dryRun) {
    const usersRepo = new SheetsUserRepository(params.transport);
    const holidaysRepo = new SheetsHolidayRepository(params.transport);

    const existingUsers = await usersRepo.listAll();
    if (existingUsers.length === 0) {
      for (const u of syntheticUsers) {
        await usersRepo.upsertUser(u);
      }
      seededUsersCount = syntheticUsers.length;
    }

    const existingHolidays = await holidaysRepo.listAll();
    if (existingHolidays.length === 0) {
      await holidaysRepo.saveAll(syntheticHolidays);
      seededHolidaysCount = syntheticHolidays.length;
    }
  }

  return {
    dryRun: params.dryRun,
    targetSpreadsheetId: params.targetSpreadsheetId,
    spreadsheetTitle,
    approvedSpreadsheetIdVerified,
    existingTabs: existingTabList,
    actions,
    proposedSyntheticUsers: syntheticUsers.map((u) => ({
      internId: u.internId,
      fullName: u.fullName,
      role: u.role,
      status: u.status,
    })),
    proposedHolidaysCount: syntheticHolidays.length,
    destructiveOperations: [],
    seededUsersCount,
    seededHolidaysCount,
  };
}
