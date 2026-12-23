import { API_ERROR_CODES, SHEET_TABS } from "@hiraiya/core";
import { SheetsDataError } from "./errors";

/**
 * Authoritative 7-tab Google Sheets schema definitions.
 *
 * Every repository validates the sheet's header row against these exact ordered
 * column names before performing writes, preventing silent column drift or
 * corruption if a sheet is manually altered.
 */
export const SHEET_SCHEMAS = {
  [SHEET_TABS.INTERNS]: [
    "intern_id",
    "discord_user_id",
    "full_name",
    "email",
    "school",
    "course",
    "team",
    "role",
    "can_edit_attendance",
    "supervisor_id",
    "supervisor_name",
    "required_minutes",
    "start_date",
    "status",
    "created_at",
    "updated_at",
  ],
  [SHEET_TABS.ATTENDANCE_SESSIONS]: [
    "session_id",
    "intern_id",
    "attendance_date",
    "start_timestamp",
    "end_timestamp",
    "duration_minutes",
    "source",
    "status",
    "remarks",
    "idempotency_key",
    "payload_hash",
    "time_out_idempotency_key",
    "time_out_payload_hash",
    "original_start_timestamp",
    "original_end_timestamp",
    "created_at",
    "updated_at",
  ],
  [SHEET_TABS.DAILY_SUMMARY]: [
    "summary_id",
    "intern_id",
    "attendance_date",
    "month_key",
    "completed_session_count",
    "pending_session_count",
    "flagged_session_count",
    "rejected_session_count",
    "total_rendered_minutes",
    "pending_rendered_minutes",
    "break_deduction_minutes",
    "credited_minutes",
    "excess_minutes",
    "is_weekend",
    "is_holiday",
    "daily_remarks",
    "recalculated_at",
  ],
  [SHEET_TABS.INTERNSHIP_PROGRESS]: [
    "intern_id",
    "required_minutes",
    "total_credited_minutes",
    "remaining_minutes",
    "completion_percent",
    "completed_days_count",
    "flagged_sessions_count",
    "projected_completion_date",
    "last_activity_at",
    "recalculated_at",
  ],
  [SHEET_TABS.HOLIDAYS]: [
    "holiday_date",
    "name",
    "type",
    "notes",
    "updated_by",
    "updated_at",
  ],
  [SHEET_TABS.CORRECTION_REQUESTS]: [
    "request_id",
    "intern_id",
    "target_session_id",
    "attendance_date",
    "request_type",
    "proposed_start_timestamp",
    "proposed_end_timestamp",
    "reason",
    "status",
    "reviewed_by",
    "review_notes",
    "idempotency_key",
    "payload_hash",
    "review_idempotency_key",
    "review_payload_hash",
    "created_at",
    "reviewed_at",
  ],
  [SHEET_TABS.ADJUSTMENT_LOGS]: [
    "log_id",
    "session_id",
    "intern_id",
    "related_request_id",
    "action_type",
    "before_json",
    "after_json",
    "reason",
    "actor_user_id",
    "actor_name",
    "actor_role",
    "idempotency_key",
    "payload_hash",
    "created_at",
  ],
  [SHEET_TABS.ADMIN_AUDIT_LOGS]: [
    "event_id",
    "operation_id",
    "operation_state",
    "actor_user_id",
    "entity_type",
    "entity_id",
    "action",
    "before_json",
    "after_json",
    "reason",
    "idempotency_key",
    "payload_hash",
    "created_at",
  ],
  [SHEET_TABS.SHIFT_EVENTS]: [
    "event_id",
    "shift_id",
    "intern_id",
    "attribution_date",
    "event_type",
    "event_timestamp",
    "resulting_state",
    "source",
    "idempotency_key",
    "notes",
    "created_at",
  ],
  [SHEET_TABS.REGISTRATION_REQUESTS]: [
    "request_id",
    "discord_user_id",
    "discord_username",
    "guild_nickname",
    "guild_id",
    "matched_role_ids",
    "status",
    "notification_state",
    "discord_message_id",
    "discord_channel_id",
    "proposed_full_name",
    "proposed_team",
    "proposed_school",
    "proposed_course",
    "proposed_start_date",
    "proposed_required_minutes",
    "proposed_supervisor_id",
    "reviewed_by",
    "reviewed_at",
    "review_notes",
    "created_at",
    "updated_at",
  ],
} as const;

export type SheetTabName = keyof typeof SHEET_SCHEMAS;

/** Converts 1-based column count into Excel/Sheets A1 column letter (e.g., 1 -> A, 17 -> Q). */
export function columnIndexToA1(oneBasedIndex: number): string {
  let n = oneBasedIndex;
  let col = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

/** Returns quoted A1 sheet range covering all columns of a tab (e.g., `'Attendance Sessions'!A:Q`). */
export function getTabFullRange(tab: SheetTabName): string {
  const lastCol = columnIndexToA1(SHEET_SCHEMAS[tab].length);
  return `'${tab}'!A:${lastCol}`;
}

/** Returns quoted A1 range for a specific 1-based row number. */
export function getTabRowRange(tab: SheetTabName, rowNumber: number): string {
  const lastCol = columnIndexToA1(SHEET_SCHEMAS[tab].length);
  return `'${tab}'!A${rowNumber}:${lastCol}${rowNumber}`;
}

/**
 * Validates that a sheet's header row matches the expected schema exactly.
 * Rejects missing, reordered, or unknown headers before writes occur.
 */
export function validateSheetHeaders(
  tab: SheetTabName,
  headerRow: readonly string[] | undefined,
): void {
  const expected = SHEET_SCHEMAS[tab];
  if (!headerRow || headerRow.length < expected.length) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.SHEETS_SCHEMA_MISMATCH,
      message: `Sheet "${tab}" is missing required header columns.`,
      statusCode: 500,
      details: { tab, expectedCount: expected.length, actualCount: headerRow?.length ?? 0 },
    });
  }

  for (let i = 0; i < expected.length; i++) {
    const actual = (headerRow[i] ?? "").trim();
    if (actual !== expected[i]) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.SHEETS_SCHEMA_MISMATCH,
        message: `Sheet "${tab}" header mismatch at column ${i + 1}: expected "${expected[i]}", found "${actual}".`,
        statusCode: 500,
        details: { tab, columnIndex: i + 1, expected: expected[i], actual },
      });
    }
  }
}
