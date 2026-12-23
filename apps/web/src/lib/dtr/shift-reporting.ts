import {
  formatSecondsAsHms,
  type ShiftSnapshot,
} from "@hiraiya/core";

export interface ShiftDtrReportRow {
  readonly shiftId: string;
  readonly attributionDate: string;
  readonly timeInTimestamp: string;
  readonly timeOutTimestamp: string | null;
  readonly timeInDisplayManila: string;
  readonly timeOutDisplayManila: string | null;
  readonly isOvernight: boolean;
  readonly state: ShiftSnapshot["state"];
  readonly activeWorkHms: string;
  readonly activeWorkMinutes: number;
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
 * reporting rows preserving attribution date, actual overnight date-times,
 * active work, break, excess break overage, paused duration, credited minutes,
 * and excess work without reinterpreting legacy `Attendance Sessions` rows.
 */
export function buildShiftDtrReportRows(
  shifts: readonly ShiftSnapshot[],
): ShiftDtrReportRow[] {
  return shifts.map((s) => {
    const notes: string[] = [];
    if (s.isOvernight) notes.push("Overnight shift (attributed to original Time In date)");
    if (s.excessBreakSeconds > 0) {
      notes.push(`Break overage: +${formatSecondsAsHms(s.excessBreakSeconds)}`);
    }
    if (s.pausedSeconds > 0) {
      notes.push(`Paused: ${formatSecondsAsHms(s.pausedSeconds)}`);
    }
    if (s.requiresSupervisorApproval) {
      notes.push("Non-working day shift — pending supervisor approval");
    }

    return {
      shiftId: s.shiftId,
      attributionDate: s.attributionDate,
      timeInTimestamp: s.timeInTimestamp,
      timeOutTimestamp: s.timeOutTimestamp,
      timeInDisplayManila: formatManilaDateTime(s.timeInTimestamp),
      timeOutDisplayManila: s.timeOutTimestamp ? formatManilaDateTime(s.timeOutTimestamp) : null,
      isOvernight: s.isOvernight,
      state: s.state,
      activeWorkHms: formatSecondsAsHms(s.activeWorkSeconds),
      activeWorkMinutes: s.renderedMinutes,
      breakHms: formatSecondsAsHms(s.breakSeconds),
      breakMinutes: s.breakMinutes,
      excessBreakHms: formatSecondsAsHms(s.excessBreakSeconds),
      excessBreakMinutes: s.excessBreakMinutes,
      pausedHms: formatSecondsAsHms(s.pausedSeconds),
      pausedMinutes: s.pausedMinutes,
      creditedMinutes: s.creditedMinutes,
      excessWorkMinutes: s.excessWorkMinutes,
      remarks: notes.join(" · "),
    };
  });
}
