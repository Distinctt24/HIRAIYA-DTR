/**
 * Centralized Attendance Business Policy Configuration.
 *
 * IMPORTANT: Values marked "PROVISIONAL" reflect Interim MVP Business Policies
 * approved for scaffolding and MVP development pending formal management sign-off.
 * Do NOT scatter these numbers or policy toggles across apps/web or apps/bot.
 *
 * All time quantities use INTEGER MINUTES internally to prevent IEEE-754
 * floating-point rounding drift across daily, monthly, and 486-hour totals.
 */

export type OvernightAttributionPolicy = "START_DATE" | "SPLIT_AT_MIDNIGHT";
export type NonWorkingDayCreditPolicy =
  | "REQUIRE_SUPERVISOR_APPROVAL"
  | "CREDIT_NORMALLY"
  | "BLOCK";

export interface AttendancePolicyConfig {
  /** Authoritative timezone for attendance dates and timestamps (Confirmed: Asia/Manila). */
  readonly timezone: "Asia/Manila";
  /** Total internship requirement in integer minutes (Confirmed: 486h = 29,160 min). */
  readonly defaultRequiredMinutes: number;
  /** Maximum credited minutes per attendance date (Confirmed: 8h = 480 min). */
  readonly maxDailyCreditedMinutes: number;
  /** Fixed break deduction applied once per attendance date (Provisional: 1h = 60 min). */
  readonly fixedDailyBreakMinutes: number;
  /** Whether excess rendered minutes carry forward to other dates (Confirmed: false). */
  readonly carryForwardExcessCredit: boolean;
  /** Cross-midnight session date attribution (Provisional: START_DATE). */
  readonly overnightAttribution: OvernightAttributionPolicy;
  /** Weekend & holiday credit policy (Provisional: REQUIRE_SUPERVISOR_APPROVAL). */
  readonly weekendAndHolidayPolicy: NonWorkingDayCreditPolicy;
  /** Open session age threshold before flagging missing time-out (Provisional: 16h = 960 min). */
  readonly staleOpenSessionThresholdMinutes: number;
  /** Block new Time In while an unresolved FLAGGED_MISSING_OUT session exists (Provisional: true). */
  readonly blockTimeInWithUnresolvedFlaggedSession: boolean;
  /** Whether incomplete/flagged sessions can ever receive credited minutes (Confirmed: false). */
  readonly creditIncompleteSessions: false;
  /** Projected completion strategy (Provisional: DYNAMIC_REMAINING_WORKDAYS). */
  readonly projectedCompletionMode: "DYNAMIC_REMAINING_WORKDAYS" | "STATIC_START_DATE";
  /** Approval status metadata for auditing and UI notices. */
  readonly status: "PROVISIONAL_MVP" | "MANAGEMENT_CONFIRMED";
}

export const DEFAULT_ATTENDANCE_POLICY: AttendancePolicyConfig = Object.freeze({
  timezone: "Asia/Manila",
  defaultRequiredMinutes: 486 * 60, // 29,160 minutes
  maxDailyCreditedMinutes: 8 * 60, // 480 minutes
  fixedDailyBreakMinutes: 60, // 60 minutes once per date
  carryForwardExcessCredit: false,
  overnightAttribution: "START_DATE",
  weekendAndHolidayPolicy: "REQUIRE_SUPERVISOR_APPROVAL",
  staleOpenSessionThresholdMinutes: 16 * 60, // 960 minutes
  blockTimeInWithUnresolvedFlaggedSession: true,
  creditIncompleteSessions: false,
  projectedCompletionMode: "DYNAMIC_REMAINING_WORKDAYS",
  status: "PROVISIONAL_MVP",
});
