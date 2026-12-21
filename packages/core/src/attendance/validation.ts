import {
  DEFAULT_ATTENDANCE_POLICY,
  type AttendancePolicyConfig,
} from "../config/attendance-policy";
import { API_ERROR_CODES, type ApiErrorCode } from "../constants/index";
import type { AttendanceSession, HolidayEntry, SessionStatus } from "../types/index";
import { msToWholeMinutes } from "./precision";
import {
  MS_PER_MINUTE,
  isNonWorkingHoliday,
  isValidIsoDate,
  isWeekendDate,
  parseStrictTimestamp,
} from "./timezone";

export interface ValidationFailure {
  readonly ok: false;
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export interface ValidationSuccess<T> {
  readonly ok: true;
  readonly data: T;
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

export interface TimeInValidationData {
  readonly attendanceDate: string;
  readonly startTimestamp: string;
  readonly isWeekend: boolean;
  readonly isHoliday: boolean;
  readonly requiresSupervisorApproval: boolean;
}

export interface TimeOutValidationData {
  readonly activeSession: AttendanceSession;
  readonly endTimestamp: string;
  readonly durationMinutes: number;
  readonly resultingStatus: Extract<SessionStatus, "COMPLETED" | "PENDING_APPROVAL">;
  readonly isWeekend: boolean;
  readonly isHoliday: boolean;
}

export interface SupervisorAdjustmentPatch {
  readonly attendanceDate?: string;
  readonly startTimestamp?: string;
  readonly endTimestamp?: string | null;
  readonly status?: SessionStatus;
  readonly remarks?: string;
}

export interface ValidatedAdjustmentData {
  readonly attendanceDate: string;
  readonly startTimestamp: string;
  readonly endTimestamp: string | null;
  readonly durationMinutes: number | null;
  readonly status: SessionStatus;
  readonly remarks: string;
}

const NON_OVERLAP_IGNORED_STATUSES: ReadonlySet<SessionStatus> = new Set(["VOIDED", "REJECTED"]);

/**
 * Validates that a candidate session interval [startMs, endMs) does not overlap
 * any existing non-voided/non-rejected session.
 * Adjacent sessions where endA === startB are permitted (half-open interval rule).
 */
export function validateNoSessionOverlap(
  candidateStartTimestamp: string,
  candidateEndTimestamp: string | null,
  existingSessions: readonly AttendanceSession[],
  excludeSessionId?: string,
): ValidationResult<true> {
  const start = parseStrictTimestamp(candidateStartTimestamp);
  if (!start) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid start timestamp. Use full ISO-8601 format with timezone offset.",
    };
  }

  let endMs: number | null = null;
  if (candidateEndTimestamp !== null) {
    const end = parseStrictTimestamp(candidateEndTimestamp);
    if (!end) {
      return {
        ok: false,
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid end timestamp. Use full ISO-8601 format with timezone offset.",
      };
    }
    if (end.epochMs <= start.epochMs) {
      return {
        ok: false,
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "End timestamp must be strictly after start timestamp.",
      };
    }
    endMs = end.epochMs;
  }

  for (const session of existingSessions) {
    if (excludeSessionId && session.sessionId === excludeSessionId) continue;
    if (NON_OVERLAP_IGNORED_STATUSES.has(session.status)) continue;

    const existingStart = parseStrictTimestamp(session.startTimestamp);
    if (!existingStart) continue;

    if (!session.endTimestamp) {
      // An existing open session conflicts if candidate starts at or after it without closing first
      if (endMs === null || endMs > existingStart.epochMs) {
        return {
          ok: false,
          code: API_ERROR_CODES.OVERLAPPING_SESSION,
          message: `Session conflicts with open session ${session.sessionId}.`,
          details: { conflictingSessionId: session.sessionId },
        };
      }
      continue;
    }

    const existingEnd = parseStrictTimestamp(session.endTimestamp);
    if (!existingEnd) continue;

    if (endMs === null) {
      // Candidate is an open time-in: reject if it falls strictly inside [existingStart, existingEnd)
      if (start.epochMs >= existingStart.epochMs && start.epochMs < existingEnd.epochMs) {
        return {
          ok: false,
          code: API_ERROR_CODES.OVERLAPPING_SESSION,
          message: `Time-in overlaps existing session ${session.sessionId}.`,
          details: { conflictingSessionId: session.sessionId },
        };
      }
    } else {
      // Standard half-open overlap: [start, end) intersects [existingStart, existingEnd)
      if (start.epochMs < existingEnd.epochMs && existingStart.epochMs < endMs) {
        return {
          ok: false,
          code: API_ERROR_CODES.OVERLAPPING_SESSION,
          message: `Session overlaps existing session ${session.sessionId}.`,
          details: { conflictingSessionId: session.sessionId },
        };
      }
    }
  }

  return { ok: true, data: true };
}

/**
 * Validates a Time-In operation against existing intern sessions and policy.
 * Rejects duplicate time-ins, multiple active sessions, invalid timestamps,
 * overlapping starts, and blocked non-working days (if policy === BLOCK).
 */
export function validateTimeIn(params: {
  existingSessions: readonly AttendanceSession[];
  nowTimestamp: string;
  holidays: readonly Pick<HolidayEntry, "holidayDate" | "type">[];
  policy?: AttendancePolicyConfig;
}): ValidationResult<TimeInValidationData> {
  const policy = params.policy ?? DEFAULT_ATTENDANCE_POLICY;
  const parsedNow = parseStrictTimestamp(params.nowTimestamp);
  if (!parsedNow) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid server timestamp for Time In.",
    };
  }

  const activeSessions = params.existingSessions.filter((s) => s.status === "ACTIVE");
  if (activeSessions.length > 0) {
    return {
      ok: false,
      code: API_ERROR_CODES.DUPLICATE_TIME_IN,
      message:
        "You already have an active attendance session. Please Time Out first or submit a correction request.",
      details: { activeSessionIds: activeSessions.map((s) => s.sessionId) },
    };
  }

  if (policy.blockTimeInWithUnresolvedFlaggedSession) {
    const flaggedSessions = params.existingSessions.filter(
      (s) => s.status === "FLAGGED_MISSING_OUT",
    );
    if (flaggedSessions.length > 0) {
      return {
        ok: false,
        code: API_ERROR_CODES.UNRESOLVED_FLAGGED_SESSION,
        message:
          "You have an unresolved flagged session (missing Time Out). Please submit a correction request or wait for supervisor resolution before clocking in again.",
        details: { flaggedSessionIds: flaggedSessions.map((s) => s.sessionId) },
      };
    }
  }

  const overlapCheck = validateNoSessionOverlap(
    params.nowTimestamp,
    null,
    params.existingSessions,
  );
  if (!overlapCheck.ok) {
    return overlapCheck;
  }

  const attendanceDate = parsedNow.manilaDate;
  const weekend = isWeekendDate(attendanceDate);
  const holiday = isNonWorkingHoliday(attendanceDate, params.holidays);
  const nonWorkingDay = weekend || holiday;

  if (nonWorkingDay && policy.weekendAndHolidayPolicy === "BLOCK") {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Attendance logging on weekends or non-working holidays is currently blocked.",
      details: { attendanceDate, weekend, holiday },
    };
  }

  return {
    ok: true,
    data: {
      attendanceDate,
      startTimestamp: params.nowTimestamp,
      isWeekend: weekend,
      isHoliday: holiday,
      requiresSupervisorApproval:
        nonWorkingDay && policy.weekendAndHolidayPolicy === "REQUIRE_SUPERVISOR_APPROVAL",
    },
  };
}

/**
 * Validates a Time-Out operation against existing intern sessions and policy.
 * Rejects unmatched time-outs, multiple active sessions, invalid timestamps,
 * end <= start, and overlaps. Marks weekend/holiday sessions PENDING_APPROVAL
 * when policy.weekendAndHolidayPolicy === "REQUIRE_SUPERVISOR_APPROVAL".
 */
export function validateTimeOut(params: {
  existingSessions: readonly AttendanceSession[];
  nowTimestamp: string;
  holidays: readonly Pick<HolidayEntry, "holidayDate" | "type">[];
  policy?: AttendancePolicyConfig;
}): ValidationResult<TimeOutValidationData> {
  const policy = params.policy ?? DEFAULT_ATTENDANCE_POLICY;
  const parsedNow = parseStrictTimestamp(params.nowTimestamp);
  if (!parsedNow) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid server timestamp for Time Out.",
    };
  }

  const activeSessions = params.existingSessions.filter((s) => s.status === "ACTIVE");
  if (activeSessions.length === 0) {
    return {
      ok: false,
      code: API_ERROR_CODES.NO_ACTIVE_SESSION,
      message:
        "No active attendance session found to close. Please Time In first or submit a correction request.",
    };
  }

  if (activeSessions.length > 1) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message:
        "Multiple active sessions detected for this intern. Supervisor review is required before closing.",
      details: { activeSessionIds: activeSessions.map((s) => s.sessionId) },
    };
  }

  const activeSession = activeSessions[0]!;
  const parsedStart = parseStrictTimestamp(activeSession.startTimestamp);
  if (!parsedStart) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Active session contains an invalid start timestamp.",
    };
  }

  if (parsedNow.epochMs <= parsedStart.epochMs) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Time Out timestamp must be strictly after Time In timestamp.",
    };
  }

  const overlapCheck = validateNoSessionOverlap(
    activeSession.startTimestamp,
    params.nowTimestamp,
    params.existingSessions,
    activeSession.sessionId,
  );
  if (!overlapCheck.ok) {
    return overlapCheck;
  }

  const attendanceDate = activeSession.attendanceDate || parsedStart.manilaDate;
  const weekend = isWeekendDate(attendanceDate);
  const holiday = isNonWorkingHoliday(attendanceDate, params.holidays);
  const nonWorkingDay = weekend || holiday;

  const resultingStatus =
    nonWorkingDay && policy.weekendAndHolidayPolicy === "REQUIRE_SUPERVISOR_APPROVAL"
      ? "PENDING_APPROVAL"
      : "COMPLETED";

  const durationMinutes = msToWholeMinutes(parsedNow.epochMs - parsedStart.epochMs);

  return {
    ok: true,
    data: {
      activeSession,
      endTimestamp: params.nowTimestamp,
      durationMinutes,
      resultingStatus,
      isWeekend: weekend,
      isHoliday: holiday,
    },
  };
}

/**
 * Identifies ACTIVE sessions whose open duration exceeds the configured stale
 * threshold (provisional: > 16 hours / 960 minutes).
 *
 * IMPORTANT: Never fabricates an endTimestamp. Callers flag these sessions as
 * FLAGGED_MISSING_OUT while preserving endTimestamp = null.
 */
export function detectStaleOpenSessions(
  sessions: readonly AttendanceSession[],
  nowTimestamp: string,
  policy: AttendancePolicyConfig = DEFAULT_ATTENDANCE_POLICY,
): AttendanceSession[] {
  const parsedNow = parseStrictTimestamp(nowTimestamp);
  if (!parsedNow) {
    throw new RangeError("nowTimestamp must be a valid ISO-8601 timestamp with timezone offset.");
  }

  const thresholdMs = policy.staleOpenSessionThresholdMinutes * MS_PER_MINUTE;
  const stale: AttendanceSession[] = [];

  for (const session of sessions) {
    if (session.status !== "ACTIVE" || session.endTimestamp !== null) continue;
    const parsedStart = parseStrictTimestamp(session.startTimestamp);
    if (!parsedStart) continue;
    if (parsedNow.epochMs - parsedStart.epochMs > thresholdMs) {
      stale.push(session);
    }
  }

  return stale;
}

/**
 * Validates a supervisor adjustment or missing-session addition.
 * Enforces mandatory reason, timestamp integrity, end > start, non-overlapping
 * intervals against all other sessions, and valid attendance date.
 */
export function validateSupervisorAdjustment(params: {
  targetSession?: AttendanceSession | null;
  patch: SupervisorAdjustmentPatch;
  existingSessions: readonly AttendanceSession[];
  reason: string;
  policy?: AttendancePolicyConfig;
}): ValidationResult<ValidatedAdjustmentData> {
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 10) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "A clear adjustment reason (at least 10 characters) is required.",
    };
  }

  const startTimestamp = params.patch.startTimestamp ?? params.targetSession?.startTimestamp;
  const endTimestamp =
    params.patch.endTimestamp !== undefined
      ? params.patch.endTimestamp
      : (params.targetSession?.endTimestamp ?? null);

  if (!startTimestamp) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Start timestamp is required.",
    };
  }

  const parsedStart = parseStrictTimestamp(startTimestamp);
  if (!parsedStart) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid start timestamp. Use full ISO-8601 format with timezone offset.",
    };
  }

  const attendanceDate = params.patch.attendanceDate ?? parsedStart.manilaDate;
  if (!isValidIsoDate(attendanceDate)) {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Attendance date must be a valid YYYY-MM-DD calendar date.",
    };
  }

  const status: SessionStatus =
    params.patch.status ?? (endTimestamp === null ? "FLAGGED_MISSING_OUT" : "ADJUSTED");

  let durationMinutes: number | null = null;
  if (endTimestamp !== null) {
    const parsedEnd = parseStrictTimestamp(endTimestamp);
    if (!parsedEnd) {
      return {
        ok: false,
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Invalid end timestamp. Use full ISO-8601 format with timezone offset.",
      };
    }
    if (parsedEnd.epochMs <= parsedStart.epochMs) {
      return {
        ok: false,
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "End timestamp must be strictly after start timestamp.",
      };
    }
    durationMinutes = msToWholeMinutes(parsedEnd.epochMs - parsedStart.epochMs);
  } else if (status === "COMPLETED" || status === "ADJUSTED") {
    return {
      ok: false,
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Completed or adjusted credited sessions must include an end timestamp.",
    };
  }

  // Skip overlap validation only when voiding or rejecting a session
  if (!NON_OVERLAP_IGNORED_STATUSES.has(status)) {
    const overlapCheck = validateNoSessionOverlap(
      startTimestamp,
      endTimestamp,
      params.existingSessions,
      params.targetSession?.sessionId,
    );
    if (!overlapCheck.ok) {
      return overlapCheck;
    }
  }

  return {
    ok: true,
    data: {
      attendanceDate,
      startTimestamp,
      endTimestamp,
      durationMinutes,
      status,
      remarks: params.patch.remarks ?? params.targetSession?.remarks ?? "",
    },
  };
}
