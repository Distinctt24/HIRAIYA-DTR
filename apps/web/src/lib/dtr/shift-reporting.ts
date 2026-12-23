import {
  formatSecondsAsHms,
  formatSecondsAsMmSs,
  type AttendancePolicyVersion,
  type ShiftSnapshot,
} from "@hiraiya/core";

export interface ShiftDtrReportRow {
  readonly shiftId: string;
  readonly policyVersion: AttendancePolicyVersion;
  readonly attributionDate: string;
  readonly timeInTimestamp: string;
  readonly officialTimeInTimestamp: string;
  readonly timeOutTimestamp: string | null;
  readonly officialTimeOutTimestamp: string | null;
  readonly timeInDisplayManila: string;
  readonly officialTimeInDisplayManila: string;
  readonly timeOutDisplayManila: string | null;
  readonly officialTimeOutDisplayManila: string | null;
  readonly isOvernight: boolean;
  readonly state: ShiftSnapshot["state"];
  readonly activeWorkHms: string;
  readonly activeWorkMinutes: number;
  readonly lbConsumedMmSs: string;
  readonly b1ConsumedMmSs: string;
  readonly b2ConsumedMmSs: string;
  readonly breakHms: string;
  readonly breakMinutes: number;
  readonly excessBreakHms: string;
  readonly excessBreakMinutes: number;
  readonly pausedHms: string;
  readonly pausedMinutes: number;
  readonly creditedMinutes: number;
  readonly excessWorkMinutes: number;
  readonly remarks: string;
}

function formatManilaDateTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(ms));
}

/**
 * Projects flexible `ShiftSnapshot` records into structured A4-portrait DTR
 * reporting rows preserving attribution date, actual AND official rounded
 * Time In/Out, overnight next-day notation, active work, LB/B1/B2 breakdown,
 * total break, excess break exception, paused duration, credited minutes,
 * excess work, and policy version without reinterpreting legacy records.
 */
export function buildShiftDtrReportRows(
  shifts: readonly ShiftSnapshot[],
): ShiftDtrReportRow[] {
  return shifts.map((s) => {
    const notes: string[] = [];
    if (s.isOvernight) notes.push("Overnight Shift");
    if (s.excessBreakMinutes > 0) {
      notes.push(`Excess Break — ${s.excessBreakMinutes} minutes`);
    } else if (s.excessBreakSeconds > 0) {
      notes.push(`Excess Break — ${formatSecondsAsHms(s.excessBreakSeconds)}`);
    }
    if (s.pausedSeconds > 0) {
      notes.push(`Paused: ${formatSecondsAsHms(s.pausedSeconds)}`);
    }
    if (s.requiresSupervisorApproval) {
      notes.push("Non-working day — pending supervisor approval");
    }

    return {
      shiftId: s.shiftId,
      policyVersion: s.policyVersion,
      attributionDate: s.attributionDate,
      timeInTimestamp: s.timeInTimestamp,
      officialTimeInTimestamp: s.officialTimeInTimestamp,
      timeOutTimestamp: s.timeOutTimestamp,
      officialTimeOutTimestamp: s.officialTimeOutTimestamp,
      timeInDisplayManila: formatManilaDateTime(s.timeInTimestamp),
      officialTimeInDisplayManila: formatManilaDateTime(s.officialTimeInTimestamp),
      timeOutDisplayManila: s.timeOutTimestamp ? formatManilaDateTime(s.timeOutTimestamp) : null,
      officialTimeOutDisplayManila: s.officialTimeOutTimestamp
        ? formatManilaDateTime(s.officialTimeOutTimestamp)
        : null,
      isOvernight: s.isOvernight,
      state: s.state,
      activeWorkHms: formatSecondsAsHms(s.activeWorkSeconds),
      activeWorkMinutes: s.renderedMinutes,
      lbConsumedMmSs: formatSecondsAsMmSs(s.breaks.lbConsumedSeconds),
      b1ConsumedMmSs: formatSecondsAsMmSs(s.breaks.b1ConsumedSeconds),
      b2ConsumedMmSs: formatSecondsAsMmSs(s.breaks.b2ConsumedSeconds),
      breakHms: formatSecondsAsHms(s.breakSeconds),
      breakMinutes: s.breakMinutes,
      excessBreakHms: formatSecondsAsHms(s.excessBreakSeconds),
      excessBreakMinutes: s.excessBreakMinutes,
      pausedHms: formatSecondsAsHms(s.pausedSeconds),
      pausedMinutes: s.pausedMinutes,
      creditedMinutes: s.creditedMinutes,
      excessWorkMinutes: s.excessWorkMinutes,
      remarks: notes.join("; "),
    };
  });
}
