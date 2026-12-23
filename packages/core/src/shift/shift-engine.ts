import { MANILA_OFFSET_MS } from "../attendance/timezone";

export function getManilaDateKey(isoTimestamp: string): string {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return isoTimestamp.slice(0, 10);
  const d = new Date(ms + MANILA_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
import type {
  AccountPermission,
  InternProfile,
  ShiftEvent,
  ShiftEventType,
  ShiftInterval,
  ShiftSnapshot,
  ShiftState,
} from "../types/index";

/**
 * Flexible Shift-Based Attendance Constants (HIRAIYA Team Takumi).
 * - Standard active work target: exactly 28,800 seconds (8 hours).
 * - Strict break allowance: exactly 3,600 seconds (1 hour, zero grace period).
 * - Midnight NEVER resets, closes, splits, or deducts time from an active shift.
 * - Tracked break intervals are NEVER deducted a second time.
 */
export const SHIFT_WORK_TARGET_SECONDS = 28_800; // 08:00:00
export const SHIFT_BREAK_ALLOWANCE_SECONDS = 3_600; // 01:00:00 (strict, zero grace)

export interface ShiftPolicyConfig {
  readonly workTargetSeconds: number;
  readonly breakAllowanceSeconds: number;
  readonly maxCreditedSecondsPerShift: number;
  /**
   * Configurable reporting rule pending management sign-off:
   * - "MAX_ALLOWANCE" (default): 3,600s is the maximum unpaid break allowance;
   *   active work alone determines credit up to 28,800s.
   * - "MANDATORY_BREAK": flags shifts where break < 3,600s for reporting visibility
   *   without fabricating or double-deducting break time.
   */
  readonly breakComplianceMode: "MAX_ALLOWANCE" | "MANDATORY_BREAK";
}

export const DEFAULT_SHIFT_POLICY: ShiftPolicyConfig = {
  workTargetSeconds: SHIFT_WORK_TARGET_SECONDS,
  breakAllowanceSeconds: SHIFT_BREAK_ALLOWANCE_SECONDS,
  maxCreditedSecondsPerShift: SHIFT_WORK_TARGET_SECONDS,
  breakComplianceMode: "MAX_ALLOWANCE",
};

const VALID_TRANSITIONS: Record<ShiftState, Partial<Record<ShiftEventType, ShiftState>>> = {
  OFF_DUTY: {
    TIME_IN: "WORKING",
  },
  WORKING: {
    BREAK_OUT: "ON_BREAK",
    SESSION_PAUSE: "PAUSED",
    TIME_OUT: "CLOSED",
  },
  ON_BREAK: {
    BREAK_IN: "WORKING",
    TIME_OUT: "CLOSED",
  },
  PAUSED: {
    SESSION_RESUME: "WORKING",
    TIME_OUT: "CLOSED",
  },
  CLOSED: {},
};

export function validateShiftTransition(
  currentState: ShiftState,
  eventType: ShiftEventType,
): { valid: true; nextState: ShiftState } | { valid: false; reason: string } {
  const next = VALID_TRANSITIONS[currentState]?.[eventType];
  if (next) {
    return { valid: true, nextState: next };
  }

  switch (eventType) {
    case "TIME_IN":
      return {
        valid: false,
        reason: `Cannot Time In while shift is in ${currentState} state. Close your current shift first.`,
      };
    case "BREAK_OUT":
      return {
        valid: false,
        reason:
          currentState === "ON_BREAK"
            ? "You are already on break. Click Break-In to resume working."
            : "Break-Out is only allowed while actively WORKING.",
      };
    case "BREAK_IN":
      return {
        valid: false,
        reason: "Break-In is only allowed while you are ON_BREAK.",
      };
    case "SESSION_PAUSE":
      return {
        valid: false,
        reason:
          currentState === "PAUSED"
            ? "Your shift is already paused. Click Session Resume to continue working."
            : "Session Pause is only allowed while actively WORKING.",
      };
    case "SESSION_RESUME":
      return {
        valid: false,
        reason: "Session Resume is only allowed while your shift is PAUSED.",
      };
    case "TIME_OUT":
      return {
        valid: false,
        reason: "No open shift found to Time Out.",
      };
  }
}

/**
 * Formats non-negative integer seconds as `HH:MM:SS` (e.g. `28800 -> "08:00:00"`).
 */
export function formatSecondsAsHms(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
}

/**
 * Authoritative second-level shift reconstruction from persisted append-only
 * `ShiftEvent` records. Pure & deterministic: reconstructs live timers on both
 * server and browser without writing per-second ticks to Google Sheets.
 *
 * Conversion policy (documented):
 * - All active work, break, excess break, and pause durations are accumulated
 *   at integer-second precision across all intervals before converting once to
 *   integer minutes (`Math.floor(seconds / 60)`), preventing rounding drift
 *   across multiple work/break/pause segments.
 * - Normal credited work is capped at `policy.maxCreditedSecondsPerShift` (28,800s).
 * - Early Time Out preserves actual rendered active work; never silently awards 8h.
 */
export function reconstructShiftSnapshot(
  rawEvents: readonly ShiftEvent[],
  nowIso: string,
  options?: {
    policy?: ShiftPolicyConfig;
    requiresSupervisorApproval?: boolean;
  },
): ShiftSnapshot | null {
  if (rawEvents.length === 0) return null;

  const policy = options?.policy ?? DEFAULT_SHIFT_POLICY;
  const events = [...rawEvents].sort((a, b) => {
    const diff = Date.parse(a.eventTimestamp) - Date.parse(b.eventTimestamp);
    if (diff !== 0) return diff;
    return a.createdAt.localeCompare(b.createdAt);
  });

  const first = events[0]!;
  const attributionDate = first.attributionDate || getManilaDateKey(first.eventTimestamp);
  const intervals: ShiftInterval[] = [];

  let activeWorkSeconds = 0;
  let breakSeconds = 0;
  let pausedSeconds = 0;

  let currentKind: "WORKING" | "ON_BREAK" | "PAUSED" | null = null;
  let currentStartMs = 0;
  let currentStartIso = "";
  let state: ShiftState = "OFF_DUTY";
  let timeOutTimestamp: string | null = null;

  const closeInterval = (endMs: number, endIso: string | null) => {
    if (!currentKind) return;
    const dur = Math.max(0, Math.floor((endMs - currentStartMs) / 1000));
    intervals.push({
      kind: currentKind,
      startTimestamp: currentStartIso,
      endTimestamp: endIso,
      durationSeconds: dur,
    });
    if (currentKind === "WORKING") activeWorkSeconds += dur;
    else if (currentKind === "ON_BREAK") breakSeconds += dur;
    else if (currentKind === "PAUSED") pausedSeconds += dur;
    currentKind = null;
  };

  for (const ev of events) {
    const evMs = Date.parse(ev.eventTimestamp);
    if (!Number.isFinite(evMs)) continue;

    if (currentKind !== null) {
      closeInterval(evMs, ev.eventTimestamp);
    }

    state = ev.resultingState;
    if (state === "WORKING" || state === "ON_BREAK" || state === "PAUSED") {
      currentKind = state;
      currentStartMs = evMs;
      currentStartIso = ev.eventTimestamp;
    } else if (state === "CLOSED") {
      timeOutTimestamp = ev.eventTimestamp;
      currentKind = null;
    }
  }

  // If shift is still open, project the live open interval up to `nowIso`
  const nowMs = Date.parse(nowIso);
  if (currentKind !== null && Number.isFinite(nowMs)) {
    const effectiveEndMs = Math.max(currentStartMs, nowMs);
    closeInterval(effectiveEndMs, null);
  }

  const lastEvent = events[events.length - 1]!;
  const lastDateKey = getManilaDateKey(
    timeOutTimestamp ?? (Number.isFinite(nowMs) ? nowIso : lastEvent.eventTimestamp),
  );
  const isOvernight = lastDateKey !== attributionDate;

  const remainingWorkSeconds = Math.max(0, policy.workTargetSeconds - activeWorkSeconds);
  const excessWorkSeconds = Math.max(0, activeWorkSeconds - policy.workTargetSeconds);
  const remainingBreakSeconds = Math.max(0, policy.breakAllowanceSeconds - breakSeconds);
  const excessBreakSeconds = Math.max(0, breakSeconds - policy.breakAllowanceSeconds);
  const creditedSeconds = Math.min(activeWorkSeconds, policy.maxCreditedSecondsPerShift);

  let expectedCompletionTimestamp: string | null = null;
  if (state === "WORKING" && remainingWorkSeconds > 0 && Number.isFinite(nowMs)) {
    expectedCompletionTimestamp = new Date(nowMs + remainingWorkSeconds * 1000).toISOString();
  }

  return {
    shiftId: first.shiftId,
    internId: first.internId,
    attributionDate,
    state,
    timeInTimestamp: first.eventTimestamp,
    timeOutTimestamp,
    lastEventTimestamp: lastEvent.eventTimestamp,
    isOvernight,
    requiresSupervisorApproval: options?.requiresSupervisorApproval ?? false,
    activeWorkSeconds,
    remainingWorkSeconds,
    excessWorkSeconds,
    breakSeconds,
    remainingBreakSeconds,
    excessBreakSeconds,
    pausedSeconds,
    creditedSeconds,
    renderedMinutes: Math.floor(activeWorkSeconds / 60),
    breakMinutes: Math.floor(breakSeconds / 60),
    excessBreakMinutes: Math.floor(excessBreakSeconds / 60),
    pausedMinutes: Math.floor(pausedSeconds / 60),
    creditedMinutes: Math.floor(creditedSeconds / 60),
    excessWorkMinutes: Math.floor(excessWorkSeconds / 60),
    targetMet: activeWorkSeconds >= policy.workTargetSeconds,
    expectedCompletionTimestamp,
    intervals,
    events,
  };
}

/**
 * Least-privilege authorization helper for onboarding review.
 * - Full `ADMIN` accounts always have onboarding review authority.
 * - Non-admin `ACTIVE` accounts (e.g. an `INTERN` explicitly granted `ONBOARDING_REVIEW`)
 *   gain ONLY onboarding review without being promoted to `ADMIN` and while retaining
 *   personal intern attendance access.
 * - NEVER inferred automatically from Discord roles (e.g. `HIRAIYA CORE`).
 */
export function hasAccountPermission(
  profile: Pick<InternProfile, "status" | "role" | "permissions"> | null | undefined,
  permission: AccountPermission,
): boolean {
  if (!profile || profile.status !== "ACTIVE") return false;
  if (profile.role === "ADMIN") return true;
  return Array.isArray(profile.permissions) && profile.permissions.includes(permission);
}

export function canReviewRegistrationRequest(
  reviewer: Pick<InternProfile, "status" | "role" | "permissions" | "discordUserId"> | null | undefined,
  applicantDiscordUserId: string,
): { allowed: true } | { allowed: false; reason: string; code: "FORBIDDEN" | "SELF_APPROVAL_FORBIDDEN" } {
  if (!reviewer || !hasAccountPermission(reviewer, "ONBOARDING_REVIEW")) {
    return {
      allowed: false,
      code: "FORBIDDEN",
      reason: "You do not hold the authorized ONBOARDING_REVIEW or ADMIN permission.",
    };
  }
  if (reviewer.discordUserId.trim() === applicantDiscordUserId.trim()) {
    return {
      allowed: false,
      code: "SELF_APPROVAL_FORBIDDEN",
      reason: "Self-approval or self-review of your own registration request is strictly forbidden.",
    };
  }
  return { allowed: true };
}
