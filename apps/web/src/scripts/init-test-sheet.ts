import { google } from "googleapis";
import { GoogleSheetsTransport, parseGoogleSheetsConfig, redactSensitiveText } from "../lib/sheets";
import {
  initializeTestSpreadsheet,
  type SpreadsheetAdminTransport,
} from "../lib/sheets/init-spreadsheet";
import { loadWebEnvLocal } from "../lib/sheets/load-env";

/**
 * Controlled CLI for initializing a dedicated TEST Google Spreadsheet with the
 * approved 7-tab schema.
 *
 * Explicitly loads `apps/web/.env.local` (never relies on Next.js env loading).
 *
 * Usage:
 *   npm run sheets:init --workspace=@hiraiya/web
 *   ALLOW_TEST_SHEET_INIT=true APPROVED_TEST_SPREADSHEET_ID=<id> npm run sheets:init --workspace=@hiraiya/web -- --apply --seed-test-data
 */
async function main() {
  loadWebEnvLocal();

  const args = new Set(process.argv.slice(2));
  const dryRun = !args.has("--apply");
  const seedSyntheticFixtures = args.has("--seed-test-data");
  const allowTestSheetInit = process.env.ALLOW_TEST_SHEET_INIT === "true";
  const approvedTestSpreadsheetId = process.env.APPROVED_TEST_SPREADSHEET_ID?.trim() || null;

  const config = parseGoogleSheetsConfig();
  const baseTransport = new GoogleSheetsTransport(config);

  const auth = new google.auth.JWT({
    email: config.serviceAccountEmail,
    key: config.privateKey,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  const sheetsApi = google.sheets({ version: "v4", auth });

  const adminTransport: SpreadsheetAdminTransport = {
    getValues: (r) => baseTransport.getValues(r),
    appendRow: (r, row) => baseTransport.appendRow(r, row),
    updateRow: (r, row) => baseTransport.updateRow(r, row),
    batchUpdateValues: (d) => baseTransport.batchUpdateValues(d),
    clearRange: (r) => baseTransport.clearRange(r),
    async getSpreadsheetTitle() {
      const meta = await sheetsApi.spreadsheets.get({
        spreadsheetId: config.spreadsheetId,
        fields: "properties.title",
      });
      return meta.data.properties?.title ?? "(Untitled Spreadsheet)";
    },
    async listSheetTitles() {
      const meta = await sheetsApi.spreadsheets.get({
        spreadsheetId: config.spreadsheetId,
        fields: "sheets.properties.title",
      });
      return (meta.data.sheets ?? [])
        .map((s) => s.properties?.title)
        .filter((t): t is string => Boolean(t));
    },
    async createSheetTab(title: string) {
      await sheetsApi.spreadsheets.batchUpdate({
        spreadsheetId: config.spreadsheetId,
        requestBody: {
          requests: [{ addSheet: { properties: { title } } }],
        },
      });
    },
  };

  const result = await initializeTestSpreadsheet({
    transport: adminTransport,
    targetSpreadsheetId: config.spreadsheetId,
    approvedTestSpreadsheetId,
    dryRun,
    allowTestSheetInit,
    seedSyntheticFixtures,
  });

  console.info(
    JSON.stringify(
      {
        mode: result.dryRun ? "DRY_RUN" : "APPLIED",
        spreadsheetTitle: result.spreadsheetTitle,
        approvedSpreadsheetIdVerified: result.approvedSpreadsheetIdVerified,
        existingTabs: result.existingTabs,
        actions: result.actions,
        proposedSyntheticUsers: result.proposedSyntheticUsers,
        proposedHolidaysCount: result.proposedHolidaysCount,
        destructiveOperations: result.destructiveOperations,
        seededUsersCount: result.seededUsersCount,
        seededHolidaysCount: result.seededHolidaysCount,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  const safe = redactSensitiveText(err instanceof Error ? err.message : String(err));
  console.error("[sheets:init] Failed:", safe);
  process.exit(1);
});
