/**
 * Documented constants from HIRAIYA Takumi DTR Project Plan & Print-Ready HTML.
 */

export const APPROVED_SUPERVISORS = [
  "John Emmanuel Cruz",
  "Jazer Salazar",
  "Kenneth Hondo",
] as const;

export type ApprovedSupervisorName = (typeof APPROVED_SUPERVISORS)[number];

export const SHEET_TABS = {
  INTERNS: "Interns",
  ATTENDANCE_SESSIONS: "Attendance Sessions",
  DAILY_SUMMARY: "Daily Summary",
  INTERNSHIP_PROGRESS: "Internship Progress",
  HOLIDAYS: "Holidays",
  CORRECTION_REQUESTS: "Correction Requests",
  ADJUSTMENT_LOGS: "Adjustment Logs",
  ADMIN_AUDIT_LOGS: "Admin Audit Logs",
  SHIFT_EVENTS: "Shift Events",
  REGISTRATION_REQUESTS: "Registration Requests",
} as const;

export const API_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  CONFLICT: "CONFLICT",
  DUPLICATE_TIME_IN: "DUPLICATE_TIME_IN",
  UNRESOLVED_FLAGGED_SESSION: "UNRESOLVED_FLAGGED_SESSION",
  NO_ACTIVE_SESSION: "NO_ACTIVE_SESSION",
  OVERLAPPING_SESSION: "OVERLAPPING_SESSION",
  INVALID_SHIFT_TRANSITION: "INVALID_SHIFT_TRANSITION",
  SHIFT_ALREADY_OPEN: "SHIFT_ALREADY_OPEN",
  NO_OPEN_SHIFT: "NO_OPEN_SHIFT",
  BREAK_NOT_ELIGIBLE: "BREAK_NOT_ELIGIBLE",
  BREAK_2_REQUIRES_BREAK_1: "BREAK_2_REQUIRES_BREAK_1",
  BREAK_EXHAUSTED: "BREAK_EXHAUSTED",
  INVALID_ROUNDED_INTERVAL: "INVALID_ROUNDED_INTERVAL",
  SELF_APPROVAL_FORBIDDEN: "SELF_APPROVAL_FORBIDDEN",
  INCOMPLETE_PROFILE: "INCOMPLETE_PROFILE",
  UNREGISTERED_DISCORD_USER: "UNREGISTERED_DISCORD_USER",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  RATE_LIMITED: "RATE_LIMITED",
  STORAGE_UNAVAILABLE: "STORAGE_UNAVAILABLE",
  SHEETS_SCHEMA_MISMATCH: "SHEETS_SCHEMA_MISMATCH",
  DUPLICATE_IDENTIFIER: "DUPLICATE_IDENTIFIER",
  MALFORMED_RECORD: "MALFORMED_RECORD",
  NOT_IMPLEMENTED_SCAFFOLD: "NOT_IMPLEMENTED_SCAFFOLD",
} as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

export interface DefaultHolidaySeed {
  readonly date: string;
  readonly name: string;
  readonly type: "OFF" | "WORKING";
}

/**
 * 2026–2027 Philippine national holiday reference seed extracted from
 * HIRAIYA_Internship_DTR_Print_Ready.html (Proclamation 1427).
 */
export const DEFAULT_HOLIDAYS_2026_2027: readonly DefaultHolidaySeed[] = [
  { date: "2026-12-24", name: "Christmas Eve", type: "OFF" },
  { date: "2026-12-25", name: "Christmas Day", type: "OFF" },
  { date: "2026-12-30", name: "Rizal Day", type: "OFF" },
  { date: "2026-12-31", name: "Year-end", type: "OFF" },
  { date: "2027-01-01", name: "New Year's Day", type: "OFF" },
  { date: "2027-02-06", name: "Chinese New Year", type: "OFF" },
  { date: "2027-02-25", name: "EDSA Anniversary", type: "WORKING" },
  { date: "2027-03-10", name: "Eid'l Fitr (tentative)", type: "OFF" },
  { date: "2027-03-25", name: "Maundy Thursday", type: "OFF" },
  { date: "2027-03-26", name: "Good Friday", type: "OFF" },
  { date: "2027-03-27", name: "Black Saturday", type: "OFF" },
  { date: "2027-04-09", name: "Araw ng Kagitingan", type: "OFF" },
  { date: "2027-05-01", name: "Labor Day", type: "OFF" },
  { date: "2027-05-16", name: "Eid'l Adha (tentative)", type: "OFF" },
  { date: "2027-06-12", name: "Independence Day", type: "OFF" },
  { date: "2027-08-21", name: "Ninoy Aquino Day", type: "OFF" },
  { date: "2027-08-30", name: "National Heroes Day", type: "OFF" },
  { date: "2027-11-01", name: "All Saints' Day", type: "OFF" },
  { date: "2027-11-02", name: "All Souls' Day", type: "OFF" },
  { date: "2027-11-30", name: "Bonifacio Day", type: "OFF" },
  { date: "2027-12-08", name: "Immaculate Conception", type: "OFF" },
  { date: "2027-12-24", name: "Christmas Eve", type: "OFF" },
  { date: "2027-12-25", name: "Christmas Day", type: "OFF" },
  { date: "2027-12-30", name: "Rizal Day", type: "OFF" },
  { date: "2027-12-31", name: "Year-end", type: "OFF" },
];
