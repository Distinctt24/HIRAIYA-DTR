/**
 * Idempotent Additive Schema v2.1 Migration Script (Tokimori Policy v2).
 *
 * Adds three backward-compatible columns to Tab 9 (`Shift Events`):
 *   - Column L: `official_timestamp`
 *   - Column M: `break_type`
 *   - Column N: `policy_version`
 *
 * Safety Guarantees:
 * - Defaults to non-mutating `--dry-run` mode.
 * - Requires `--apply --target-writer-test` to perform any write.
 * - Hard-refuses to mutate `HIRAIYA DTR — TEST` or any spreadsheet whose title
 *   does not explicitly include `WRITER TEST`.
 * - Saves a full pre-migration JSON backup into `.hiraiya-writer-state/`.
 * - Validates all existing headers before and after migration (readback verification).
 * - Never deletes, overwrites, or recalculates existing attendance rows.
 */
import fs from "node:fs";
import path from "node:path";
import { google } from "googleapis";
import { SHEET_TABS } from "@hiraiya/core";
import { loadWebEnvLocal } from "../lib/sheets/load-env";
import { parseGoogleSheetsConfig } from "../lib/sheets/config";
import { GoogleSheetsTransport } from "../lib/sheets/client";
import { SHEET_SCHEMAS, validateSheetHeaders } from "../lib/sheets/schema";

const EXPECTED_V21_EXTRA_HEADERS = [
  "official_timestamp",
  "break_type",
  "policy_version",
] as const;

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has("--apply");
  const targetWriterTest = args.has("--target-writer-test");

  if (!process.env.GOOGLE_SHEETS_SPREADSHEET_ID) {
    loadWebEnvLocal();
  }

  const config = parseGoogleSheetsConfig(process.env);
  const auth = new google.auth.JWT({
    email: config.serviceAccountEmail,
    key: config.privateKey,
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const sheetsApi = google.sheets({ version: "v4", auth });
  const metaRes = await sheetsApi.spreadsheets.get({
    spreadsheetId: config.spreadsheetId,
    fields: "properties.title",
  });
  const title = metaRes.data.properties?.title ?? "";
  console.log(`[migrate-schema-v2-1] Connected to spreadsheet: "${title}"`);

  if (title.trim().toUpperCase() === "HIRAIYA DTR — TEST") {
    throw new Error("SAFETY BLOCK: Refusing to run Schema v2.1 migration against HIRAIYA DTR — TEST.");
  }

  const transport = new GoogleSheetsTransport({
    ...config,
    coordinationMode: "single_instance",
    singleInstanceWriterMode: true,
    distributedWritesEnabled: apply,
    cacheTtlMs: 0,
  });

  const rows = await transport.getValues(`'${SHEET_TABS.SHIFT_EVENTS}'!A:N`);
  const headerRow = rows[0] ?? [];
  validateSheetHeaders(SHEET_TABS.SHIFT_EVENTS, headerRow);

  const currentExtra = [headerRow[11] ?? "", headerRow[12] ?? "", headerRow[13] ?? ""].map((s) =>
    s.trim(),
  );
  const alreadyMigrated =
    currentExtra[0] === EXPECTED_V21_EXTRA_HEADERS[0] &&
    currentExtra[1] === EXPECTED_V21_EXTRA_HEADERS[1] &&
    currentExtra[2] === EXPECTED_V21_EXTRA_HEADERS[2];

  console.log(
    JSON.stringify(
      {
        mode: apply ? "APPLY" : "DRY_RUN",
        spreadsheetTitle: title,
        shiftEventsRowCount: Math.max(0, rows.length - 1),
        currentColumnsLtoN: currentExtra,
        alreadyMigrated,
      },
      null,
      2,
    ),
  );

  if (alreadyMigrated) {
    console.log("[migrate-schema-v2-1] Already at Schema v2.1. Zero mutations needed.");
    return;
  }

  if (!apply) {
    console.log(
      "[migrate-schema-v2-1] Dry run complete. Pass --apply --target-writer-test when authorized.",
    );
    return;
  }

  if (!targetWriterTest || !title.toUpperCase().includes("WRITER TEST")) {
    throw new Error(
      "SAFETY BLOCK: --apply requires --target-writer-test and a disposable WRITER TEST spreadsheet.",
    );
  }

  const backupDir = path.resolve(process.cwd(), ".hiraiya-writer-state");
  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, `pre-schema-v2-1-backup-${Date.now()}.json`);
  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        backedUpAt: new Date().toISOString(),
        spreadsheetTitle: title,
        shiftEventsRows: rows,
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`[migrate-schema-v2-1] Saved pre-migration backup: ${backupPath}`);

  const nextHeaderRow = [
    ...SHEET_SCHEMAS[SHEET_TABS.SHIFT_EVENTS],
    ...EXPECTED_V21_EXTRA_HEADERS,
  ];
  await transport.updateRow(`'${SHEET_TABS.SHIFT_EVENTS}'!A1:N1`, nextHeaderRow);

  // Readback verification
  const verifiedRows = await transport.getValues(`'${SHEET_TABS.SHIFT_EVENTS}'!A1:N1`);
  const verified = (verifiedRows[0] ?? []).map((s) => s.trim());
  for (let i = 0; i < nextHeaderRow.length; i++) {
    if (verified[i] !== nextHeaderRow[i]) {
      throw new Error(
        `Readback verification failed at column ${i + 1}: expected "${nextHeaderRow[i]}", found "${verified[i] ?? ""}".`,
      );
    }
  }
  console.log("[migrate-schema-v2-1] Schema v2.1 migration applied and verified via readback.");
}

main().catch((err) => {
  console.error("[migrate-schema-v2-1] FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
