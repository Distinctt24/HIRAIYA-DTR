import {
  DEFAULT_ATTENDANCE_POLICY,
  formatMinutesAsHours,
  type HolidayEntry,
  type InternProfile,
} from "@hiraiya/core";
import { getAppRuntime } from "@/lib/auth";
import { computeCalendarRevision } from "@/lib/sheets/admin-audit";
import type { AdminHolidayItem } from "@/lib/admin/holidays";
import { formatManilaTimestamp } from "./intern-dashboard";

export interface PolicyVisibilityRow {
  readonly id: string;
  readonly label: string;
  readonly configuredValue: string;
  readonly approvalStatus: "CONFIRMED" | "PROVISIONAL_MVP";
}

export interface AdminHolidaysPageViewModel {
  readonly holidays: readonly AdminHolidayItem[];
  readonly calendarVersion: string;
  readonly availableYears: readonly string[];
  readonly policies: readonly PolicyVisibilityRow[];
  readonly policyConfigStatus: typeof DEFAULT_ATTENDANCE_POLICY.status;
}

export type AdminHolidaysLoadResult =
  | { readonly ok: true; readonly data: AdminHolidaysPageViewModel }
  | {
      readonly ok: false;
      readonly reason: "forbidden" | "unavailable";
      readonly errorMessage: string;
    };

/**
 * Builds the read-only POL-01 through POL-11 visibility table strictly from
 * authoritative `DEFAULT_ATTENDANCE_POLICY` constants (no duplicate policy config).
 */
export function buildAuthoritativePolicyRows(): PolicyVisibilityRow[] {
  const p = DEFAULT_ATTENDANCE_POLICY;
  return [
    {
      id: "POL-01",
      label: "Attendance Timezone",
      configuredValue: `${p.timezone} (UTC+8)`,
      approvalStatus: "CONFIRMED",
    },
    {
      id: "POL-02",
      label: "Total Internship Requirement",
      configuredValue: `${formatMinutesAsHours(p.defaultRequiredMinutes)} h (${p.defaultRequiredMinutes.toLocaleString()} min)`,
      approvalStatus: "CONFIRMED",
    },
    {
      id: "POL-03",
      label: "Maximum Daily Credited Hours",
      configuredValue: `${formatMinutesAsHours(p.maxDailyCreditedMinutes)} h (${p.maxDailyCreditedMinutes} min)`,
      approvalStatus: "CONFIRMED",
    },
    {
      id: "POL-04",
      label: "Excess Rendered Hours Handling",
      configuredValue: p.carryForwardExcessCredit
        ? "Carried forward"
        : "Logged for audit; never carried forward",
      approvalStatus: "CONFIRMED",
    },
    {
      id: "POL-05",
      label: "Incomplete / Flagged Sessions",
      configuredValue: p.creditIncompleteSessions
        ? "Credited"
        : "Excluded from credited hours (0 credit)",
      approvalStatus: "CONFIRMED",
    },
    {
      id: "POL-06",
      label: "Fixed Daily Break Deduction",
      configuredValue: `${formatMinutesAsHours(p.fixedDailyBreakMinutes)} h (${p.fixedDailyBreakMinutes} min) deducted once per attendance date`,
      approvalStatus: "PROVISIONAL_MVP",
    },
    {
      id: "POL-07",
      label: "Overnight Attendance Attribution",
      configuredValue:
        p.overnightAttribution === "START_DATE"
          ? "Attributed to session starting date (Asia/Manila)"
          : "Split at midnight",
      approvalStatus: "PROVISIONAL_MVP",
    },
    {
      id: "POL-08",
      label: "Weekend & Non-Working Holiday Credit",
      configuredValue:
        p.weekendAndHolidayPolicy === "REQUIRE_SUPERVISOR_APPROVAL"
          ? "Requires supervisor approval before hours are credited"
          : p.weekendAndHolidayPolicy,
      approvalStatus: "PROVISIONAL_MVP",
    },
    {
      id: "POL-09",
      label: "Stale Open Session Flag Threshold",
      configuredValue: `Flagged after ${formatMinutesAsHours(p.staleOpenSessionThresholdMinutes)} h (${p.staleOpenSessionThresholdMinutes} min) without auto-generating Time Out`,
      approvalStatus: "PROVISIONAL_MVP",
    },
    {
      id: "POL-10",
      label: "Projected Completion Date",
      configuredValue:
        p.projectedCompletionMode === "DYNAMIC_REMAINING_WORKDAYS"
          ? "Dynamic estimate from remaining credited minutes & Mon–Fri non-holiday workdays"
          : "Static start date",
      approvalStatus: "PROVISIONAL_MVP",
    },
    {
      id: "POL-11",
      label: "Time In with Unresolved Flagged Session",
      configuredValue: p.blockTimeInWithUnresolvedFlaggedSession
        ? "Blocked until supervisor resolves or voids flagged session"
        : "Allowed",
      approvalStatus: "PROVISIONAL_MVP",
    },
  ];
}

export function buildAdminHolidaysViewModel(
  rawHolidays: readonly HolidayEntry[],
): AdminHolidaysPageViewModel {
  const yearSet = new Set<string>();
  const holidays: AdminHolidayItem[] = [...rawHolidays]
    .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate))
    .map((h) => {
      yearSet.add(h.holidayDate.slice(0, 4));
      return {
        holidayDate: h.holidayDate,
        name: h.name,
        type: h.type,
        notes: h.notes ?? "",
        updatedBy: h.updatedBy ?? null,
        updatedAt: h.updatedAt ?? null,
        updatedAtManila: h.updatedAt ? formatManilaTimestamp(h.updatedAt) : null,
      };
    });

  return {
    holidays,
    calendarVersion: computeCalendarRevision(rawHolidays),
    availableYears: Array.from(yearSet).sort((a, b) => a.localeCompare(b)),
    policies: buildAuthoritativePolicyRows(),
    policyConfigStatus: DEFAULT_ATTENDANCE_POLICY.status,
  };
}

export async function loadAdminHolidaysPageData(
  actor: InternProfile,
): Promise<AdminHolidaysLoadResult> {
  if (actor.role !== "ADMIN" || actor.status !== "ACTIVE") {
    return {
      ok: false,
      reason: "forbidden",
      errorMessage: "Active Administrator access is required to manage the holiday calendar.",
    };
  }

  try {
    const runtime = getAppRuntime();
    const rawHolidays = await runtime.holidays.listAll();
    return {
      ok: true,
      data: buildAdminHolidaysViewModel(rawHolidays),
    };
  } catch {
    return {
      ok: false,
      reason: "unavailable",
      errorMessage:
        "Unable to load the holiday calendar from the attendance store right now. Please try again in a moment.",
    };
  }
}
