import { MANILA_OFFSET_MS } from "../attendance/timezone";
import type {
  AccountPermission,
  AttendancePolicyVersion,
  BreakAllowanceBreakdown,
  BreakEligibilityStatus,
  BreakOverflowBucket,
  BreakType,
  InternProfile,
  ShiftEvent,
  ShiftEventType,
  ShiftInterval,
  ShiftSnapshot,
  ShiftState,
} from "../types/index";

/**
 * Explicit attendance policy version identifiers.
 * Persisted on new shifts so future management-approved changes never
 * silently recalculate historical attendance records.
 */
export const ATTENDANCE_POLICY_VERSIONS = {
  LEGACY_FIXED_BREAK_V1: "LEGACY_FIXED_BREAK_V1",
  FLEXIBLE_SHIFT_V1: "FLEXIBLE_SHIFT_V1",
  TOKIMORI_FLEXIBLE_V2: "TOKIMORI_FLEXIBLE_V2",
} as const satisfies Record<string, AttendancePolicyVersion>;

export const CURRENT_SHIFT_POLICY_VERSION: AttendancePolicyVersion =
  ATTENDANCE_POLICY_VERSIONS.TOKIMORI_FLEXIBLE_V2;

/**
 * Flexible Shift-Based Attendance Constants (HIRAIYA Team Takumi — Tokimori v2).
 * - TP-01 / TP-07: Time In & Time Out rounded in Asia/Manila (15th minute inclusive).
 * - Standard active work target: exactly 28,800 seconds (8 hours).
 * - Three-component break allowance per shift (3,600s / 60m total, zero grace):
 *     LB = 1,800s (30m) — unlocks after 3h (10,800s) cumulative active work
 *     B1 =   900s (15m) — unlocks after 1h (3,600s) cumulative active work
 *     B2 =   900s (15m) — unlocks after 1h active work AND full B1 exhaustion (TP-03)
 * - TP-02: Unused break allowance remains available within the same shift.
 * - TP-04: Asymmetric overflow:
 *     LB -> B1 -> B2 -> EXCESS
 *     B1 -> B2 -> EXCESS (NEVER consumes LB)
 *     B2 -> EXCESS (NEVER consumes LB)
 * - TP-05: Strict zero-grace excess break recorded separately without punitive double-deduction.
 * - TP-06: Unlimited non-creditable Session Pause duration within an authorized shift.
 * - Midnight NEVER resets, closes, splits, or deducts time from an active shift.
 */
export const SHIFT_WORK_TARGET_SECONDS = 28_800; // 08:00:00
export const SHIFT_BREAK_ALLOWANCE_SECONDS = 3_600; // 01:00:00 total (strict, zero grace)

export const BREAK_ALLOWANCES_SECONDS: Readonly<Record<BreakType, number>> = Object.freeze({
  LB: 1_800, // 30 minutes
  B1: 900, // 15 minutes
  B2: 900, // 15 minutes
});

export const BREAK_UNLOCK_ACTIVE_WORK_SECONDS: Readonly<Record<BreakType, number>> = Object.freeze({
  B1: 3_600, // 1 hour active work
  B2: 3_600, // 1 hour active work (+ B1 fully consumed)
  LB: 10_800, // 3 hours active work
});

export const BREAK_OVERFLOW_CHAINS: Readonly<Record<BreakType, readonly BreakType[]>> = Object.freeze({
  LB: ["LB", "B1", "B2"],
  B1: ["B1", "B2"], // Critical asymmetric rule (TP-04): NEVER consumes LB
  B2: ["B2"], // Critical asymmetric rule (TP-04): NEVER consumes LB
});

export interface ShiftPolicyConfig {
  readonly policyVersion: AttendancePolicyVersion;
  readonly workTargetSeconds: number;
  readonly breakAllowanceSeconds: number;
  readonly breakAllowances: Readonly<Record<BreakType, number>>;
  readonly breakUnlockActiveWorkSeconds: Readonly<Record<BreakType, number>>;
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

export const DEFAULT_SHIFT_POLICY: ShiftPolicyConfig = Object.freeze({
  policyVersion: CURRENT_SHIFT_POLICY_VERSION,
  workTargetSeconds: SHIFT_WORK_TARGET_SECONDS,
  breakAllowanceSeconds: SHIFT_BREAK_ALLOWANCE_SECONDS,
  breakAllowances: BREAK_ALLOWANCES_SECONDS,
  breakUnlockActiveWorkSeconds: BREAK_UNLOCK_ACTIVE_WORK_SECONDS,
  maxCreditedSecondsPerShift: SHIFT_WORK_TARGET_SECONDS,
  breakComplianceMode: "MAX_ALLOWANCE",
});

export function getManilaDateKey(isoTimestamp: string): string {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return isoTimestamp.slice(0, 10);
  const d = new Date(ms + MANILA_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface RoundedAttendanceTimestamp {
  readonly actualTimestamp: string;
  readonly officialTimestamp: string;
  readonly officialEpochMs: number;
  readonly officialDateKey: string;
}

/**
 * Authoritative Asia/Manila (UTC+8) rounding function for TIME_IN and TIME_OUT
 * (TP-01, TP-07 — entire 15th minute is inclusive):
 * - H:00:00.000 through H:15:59.999 -> H:00:00+08:00
 * - H:16:00.000 through H:44:59.999 -> H:30:00+08:00
 * - H:45:00.000 through H:59:59.999 -> (H + 1):00:00+08:00 (handles midnight, month, year, leap-year rollovers)
 *
 * NEVER apply this function to BREAK_OUT, BREAK_IN, SESSION_PAUSE, or SESSION_RESUME.
 */
export function roundAttendanceTimestampManila(isoTimestamp: string): RoundedAttendanceTimestamp {
  const actualMs = Date.parse(isoTimestamp);
  if (!Number.isFinite(actualMs)) {
    throw new RangeError(`Invalid ISO-8601 timestamp for rounding: "${isoTimestamp}"`);
  }

  const manila = new Date(actualMs + MANILA_OFFSET_MS);
  const year = manila.getUTCFullYear();
  const month = manila.getUTCMonth();
  const day = manila.getUTCDate();
  const hour = manila.getUTCHours();
  const minute = manila.getUTCMinutes();

  let roundedManilaUtcMs: number;
  if (minute <= 15) {
    roundedManilaUtcMs = Date.UTC(year, month, day, hour, 0, 0, 0);
  } else if (minute <= 44) {
    roundedManilaUtcMs = Date.UTC(year, month, day, hour, 30, 0, 0);
  } else {
    roundedManilaUtcMs = Date.UTC(year, month, day, hour + 1, 0, 0, 0);
  }

  const officialEpochMs = roundedManilaUtcMs - MANILA_OFFSET_MS;
  const r = new Date(roundedManilaUtcMs);
  const ry = String(r.getUTCFullYear()).padStart(4, "0");
  const rm = String(r.getUTCMonth() + 1).padStart(2, "0");
  const rd = String(r.getUTCDate()).padStart(2, "0");
  const rh = String(r.getUTCHours()).padStart(2, "0");
  const rmin = String(r.getUTCMinutes()).padStart(2, "0");

  return {
    actualTimestamp: isoTimestamp,
    officialTimestamp: `${ry}-${rm}-${rd}T${rh}:${rmin}:00+08:00`,
    officialEpochMs,
    officialDateKey: `${ry}-${rm}-${rd}`,
  };
}

export function isBreakOutEventType(eventType: ShiftEventType): boolean {
  return (
    eventType === "BREAK_OUT" ||
    eventType === "LUNCH_BREAK_OUT" ||
    eventType === "BREAK_1_OUT" ||
    eventType === "BREAK_2_OUT"
  );
}

export function resolveBreakTypeFromEvent(
  eventType: ShiftEventType,
  explicitBreakType?: BreakType | null,
): BreakType | null {
  if (explicitBreakType === "LB" || explicitBreakType === "B1" || explicitBreakType === "B2") {
    return explicitBreakType;
  }
  switch (eventType) {
    case "LUNCH_BREAK_OUT":
      return "LB";
    case "BREAK_1_OUT":
      return "B1";
    case "BREAK_2_OUT":
      return "B2";
    default:
      return null;
  }
}

export function breakTypeToEventType(breakType: BreakType): ShiftEventType {
  switch (breakType) {
    case "LB":
      return "LUNCH_BREAK_OUT";
    case "B1":
      return "BREAK_1_OUT";
    case "B2":
      return "BREAK_2_OUT";
  }
}

const VALID_TRANSITIONS: Record<ShiftState, Partial<Record<ShiftEventType, ShiftState>>> = {
  OFF_DUTY: {
    TIME_IN: "WORKING",
  },
  WORKING: {
    BREAK_OUT: "ON_BREAK",
    LUNCH_BREAK_OUT: "ON_BREAK",
    BREAK_1_OUT: "ON_BREAK",
    BREAK_2_OUT: "ON_BREAK",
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
    case "LUNCH_BREAK_OUT":
    case "BREAK_1_OUT":
    case "BREAK_2_OUT":
      return {
        valid: false,
        reason:
          currentState === "ON_BREAK"
            ? "You are already on break. Click Break In to return to work first."
            : currentState === "PAUSED"
              ? "Cannot start a break while your shift is paused. Click Session Resume first."
              : "Breaks can only be started while actively WORKING.",
      };
    case "BREAK_IN":
      return {
        valid: false,
        reason: "Break In is only allowed while you are ON_BREAK.",
      };
    case "SESSION_PAUSE":
      return {
        valid: false,
        reason:
          currentState === "PAUSED"
            ? "Your shift is already paused. Click Session Resume to continue working."
            : currentState === "ON_BREAK"
              ? "Cannot pause while on break. Click Break In before using Session Pause."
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
 * Formats non-negative integer seconds as `MM:SS` (e.g. `900 -> "15:00"`, `505 -> "08:25"`).
 */
export function formatSecondsAsMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface MutableBreakBalances {
  lbRemaining: number;
  b1Remaining: number;
  b2Remaining: number;
  lbConsumed: number;
  b1Consumed: number;
  b2Consumed: number;
  excessBreak: number;
}

/**
 * Deterministic allocation of a break segment against remaining allowances
 * following TP-02, TP-03, TP-04, and TP-05:
 * - LB -> B1 -> B2 -> EXCESS
 * - B1 -> B2 -> EXCESS (NEVER consumes LB)
 * - B2 -> EXCESS (NEVER consumes LB)
 * - Exact second-level arithmetic with zero grace period.
 */
export function allocateBreakSegment(
  breakType: BreakType,
  durationSeconds: number,
  balances: MutableBreakBalances,
): {
  lbUsed: number;
  b1Used: number;
  b2Used: number;
  excessUsed: number;
  activeOverflowBucket: BreakOverflowBucket;
} {
  let rem = Math.max(0, Math.floor(durationSeconds));
  let lbUsed = 0;
  let b1Used = 0;
  let b2Used = 0;
  let activeOverflowBucket: BreakOverflowBucket = breakType;

  const chain = BREAK_OVERFLOW_CHAINS[breakType];
  for (const bucket of chain) {
    if (rem <= 0) break;
    const avail =
      bucket === "LB"
        ? balances.lbRemaining
        : bucket === "B1"
          ? balances.b1Remaining
          : balances.b2Remaining;
    if (avail <= 0) continue;

    const take = Math.min(rem, avail);
    rem -= take;
    activeOverflowBucket = bucket;

    if (bucket === "LB") {
      balances.lbRemaining -= take;
      balances.lbConsumed += take;
      lbUsed += take;
    } else if (bucket === "B1") {
      balances.b1Remaining -= take;
      balances.b1Consumed += take;
      b1Used += take;
    } else {
      balances.b2Remaining -= take;
      balances.b2Consumed += take;
      b2Used += take;
    }
  }

  let excessUsed = 0;
  if (rem > 0) {
    balances.excessBreak += rem;
    excessUsed = rem;
    activeOverflowBucket = "EXCESS";
  }

  return { lbUsed, b1Used, b2Used, excessUsed, activeOverflowBucket };
}

export function computeBreakEligibility(params: {
  state: ShiftState;
  awaitingOfficialStart: boolean;
  activeWorkSeconds: number;
  breaks: BreakAllowanceBreakdown;
  policy?: ShiftPolicyConfig;
}): BreakEligibilityStatus {
  const policy = params.policy ?? DEFAULT_SHIFT_POLICY;
  const b1Unlock = policy.breakUnlockActiveWorkSeconds.B1;
  const lbUnlock = policy.breakUnlockActiveWorkSeconds.LB;

  const secondsUntilB1Unlock = Math.max(0, b1Unlock - params.activeWorkSeconds);
  const secondsUntilLbUnlock = Math.max(0, lbUnlock - params.activeWorkSeconds);

  const notWorkingReason =
    params.state === "ON_BREAK"
      ? "Already on break. Click Break In first."
      : params.state === "PAUSED"
        ? "Shift is paused. Click Session Resume first."
        : params.state !== "WORKING"
          ? "No active working shift."
          : params.awaitingOfficialStart
            ? "Cannot start a break before the official rounded shift start time."
            : null;

  let b1Available = false;
  let b1Reason: string | null = notWorkingReason;
  if (!b1Reason) {
    if (secondsUntilB1Unlock > 0) {
      b1Reason = `Available after 1 hour of active work (${formatSecondsAsHms(secondsUntilB1Unlock)} remaining).`;
    } else if (params.breaks.b1RemainingSeconds <= 0) {
      b1Reason = "Break 1 allowance (15:00) is fully consumed.";
    } else {
      b1Available = true;
    }
  }

  let b2Available = false;
  let b2Reason: string | null = notWorkingReason;
  if (!b2Reason) {
    if (secondsUntilB1Unlock > 0) {
      b2Reason = `Available after 1 hour of active work and full Break 1 consumption.`;
    } else if (params.breaks.b1RemainingSeconds > 0) {
      b2Reason = `Break 2 Currently Unavailable — You must fully consume your Break 1 allowance (${formatSecondsAsMmSs(params.breaks.b1RemainingSeconds)} remaining) before starting Break 2.`;
    } else if (params.breaks.b2RemainingSeconds <= 0) {
      b2Reason = "Break 2 allowance (15:00) is fully consumed.";
    } else {
      b2Available = true;
    }
  }

  let lbAvailable = false;
  let lbReason: string | null = notWorkingReason;
  if (!lbReason) {
    if (secondsUntilLbUnlock > 0) {
      lbReason = `Available after 3 hours of active work (${formatSecondsAsHms(secondsUntilLbUnlock)} remaining).`;
    } else if (params.breaks.lbRemainingSeconds <= 0) {
      lbReason = "Lunch Break allowance (30:00) is fully consumed.";
    } else {
      lbAvailable = true;
    }
  }

  return {
    b1Available,
    b1Reason,
    b2Available,
    b2Reason,
    lbAvailable,
    lbReason,
    secondsUntilB1Unlock,
    secondsUntilLbUnlock,
  };
}

export function validateBreakEligibility(
  snapshot: ShiftSnapshot,
  breakType: BreakType,
  policy: ShiftPolicyConfig = DEFAULT_SHIFT_POLICY,
): { allowed: true } | { allowed: false; code: "BREAK_NOT_ELIGIBLE" | "BREAK_2_REQUIRES_BREAK_1" | "BREAK_EXHAUSTED"; reason: string } {
  const elig = computeBreakEligibility({
    state: snapshot.state,
    awaitingOfficialStart: snapshot.awaitingOfficialStart,
    activeWorkSeconds: snapshot.activeWorkSeconds,
    breaks: snapshot.breaks,
    policy,
  });

  if (breakType === "B1") {
    if (elig.b1Available) return { allowed: true };
    const code =
      snapshot.breaks.b1RemainingSeconds <= 0 &&
      snapshot.activeWorkSeconds >= policy.breakUnlockActiveWorkSeconds.B1 &&
      !snapshot.awaitingOfficialStart
        ? "BREAK_EXHAUSTED"
        : "BREAK_NOT_ELIGIBLE";
    return { allowed: false, code, reason: elig.b1Reason ?? "Break 1 is currently unavailable." };
  }

  if (breakType === "B2") {
    if (elig.b2Available) return { allowed: true };
    if (
      !snapshot.awaitingOfficialStart &&
      snapshot.activeWorkSeconds >= policy.breakUnlockActiveWorkSeconds.B2 &&
      snapshot.breaks.b1RemainingSeconds > 0
    ) {
      return {
        allowed: false,
        code: "BREAK_2_REQUIRES_BREAK_1",
        reason:
          elig.b2Reason ??
          "Break 2 Currently Unavailable — You must fully consume your Break 1 allowance before starting Break 2.",
      };
    }
    const code =
      snapshot.breaks.b2RemainingSeconds <= 0 &&
      snapshot.breaks.b1RemainingSeconds === 0 &&
      snapshot.activeWorkSeconds >= policy.breakUnlockActiveWorkSeconds.B2 &&
      !snapshot.awaitingOfficialStart
        ? "BREAK_EXHAUSTED"
        : "BREAK_NOT_ELIGIBLE";
    return { allowed: false, code, reason: elig.b2Reason ?? "Break 2 is currently unavailable." };
  }

  if (elig.lbAvailable) return { allowed: true };
  const code =
    snapshot.breaks.lbRemainingSeconds <= 0 &&
    snapshot.activeWorkSeconds >= policy.breakUnlockActiveWorkSeconds.LB &&
    !snapshot.awaitingOfficialStart
      ? "BREAK_EXHAUSTED"
      : "BREAK_NOT_ELIGIBLE";
  return { allowed: false, code, reason: elig.lbReason ?? "Lunch Break is currently unavailable." };
}

function overlapSeconds(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number,
): number {
  const start = Math.max(aStartMs, bStartMs);
  const end = Math.min(aEndMs, bEndMs);
  if (end <= start) return 0;
  return Math.floor((end - start) / 1000);
}

/**
 * Authoritative second-level shift reconstruction from persisted append-only
 * `ShiftEvent` records. Pure & deterministic: reconstructs live timers,
 * rounded boundaries, three-component break consumption, asymmetric overflow,
 * and strict zero-grace excess breaks on both server and browser without
 * writing per-second ticks to Google Sheets.
 *
 * Policy versioning:
 * - Events stamped with `TOKIMORI_FLEXIBLE_V2` (or default when requested) use
 *   TP-01–TP-07 rounded boundaries and 3-component break overflow.
 * - Historical `FLEXIBLE_SHIFT_V1` events (no `policyVersion` column) retain
 *   their original unrounded v1 reconstruction without silent recalculation.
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
  const detectedPolicyVersion: AttendancePolicyVersion =
    first.policyVersion ??
    (events.some(
      (e) =>
        e.policyVersion === ATTENDANCE_POLICY_VERSIONS.TOKIMORI_FLEXIBLE_V2 ||
        e.eventType === "LUNCH_BREAK_OUT" ||
        e.eventType === "BREAK_1_OUT" ||
        e.eventType === "BREAK_2_OUT" ||
        Boolean(e.breakType) ||
        Boolean(e.officialTimestamp),
    )
      ? ATTENDANCE_POLICY_VERSIONS.TOKIMORI_FLEXIBLE_V2
      : ATTENDANCE_POLICY_VERSIONS.FLEXIBLE_SHIFT_V1);

  const isV2 = detectedPolicyVersion === ATTENDANCE_POLICY_VERSIONS.TOKIMORI_FLEXIBLE_V2;

  const roundedIn = isV2 ? roundAttendanceTimestampManila(first.eventTimestamp) : null;
  const officialTimeInTimestamp = isV2
    ? (first.officialTimestamp || roundedIn!.officialTimestamp)
    : first.eventTimestamp;
  const officialTimeInMs = Date.parse(officialTimeInTimestamp);
  const attributionDate =
    first.attributionDate ||
    (isV2 ? roundedIn!.officialDateKey : getManilaDateKey(first.eventTimestamp));

  const intervals: ShiftInterval[] = [];

  const balances: MutableBreakBalances = {
    lbRemaining: policy.breakAllowances.LB,
    b1Remaining: policy.breakAllowances.B1,
    b2Remaining: policy.breakAllowances.B2,
    lbConsumed: 0,
    b1Consumed: 0,
    b2Consumed: 0,
    excessBreak: 0,
  };

  let rawActiveWorkSeconds = 0;
  let totalBreakSeconds = 0;
  let pausedSeconds = 0;

  let currentKind: "WORKING" | "ON_BREAK" | "PAUSED" | null = null;
  let currentBreakType: BreakType | null = null;
  let currentStartMs = 0;
  let currentStartIso = "";
  let state: ShiftState = "OFF_DUTY";
  let timeOutTimestamp: string | null = null;
  let officialTimeOutTimestamp: string | null = null;

  let activeBreakType = null as BreakType | null;
  let activeOverflowBucket = null as BreakOverflowBucket | null;
  let activeBreakElapsedSeconds = 0;

  const closeInterval = (endMs: number, endIso: string | null, isLiveOpen: boolean) => {
    if (!currentKind) return;
    const dur = Math.max(0, Math.floor((endMs - currentStartMs) / 1000));
    intervals.push({
      kind: currentKind,
      breakType: currentKind === "ON_BREAK" ? currentBreakType : null,
      startTimestamp: currentStartIso,
      endTimestamp: endIso,
      durationSeconds: dur,
    });

    if (currentKind === "WORKING") {
      rawActiveWorkSeconds += dur;
    } else if (currentKind === "ON_BREAK") {
      totalBreakSeconds += dur;
      if (isV2 && currentBreakType) {
        const alloc = allocateBreakSegment(currentBreakType, dur, balances);
        if (isLiveOpen) {
          activeBreakType = currentBreakType;
          activeOverflowBucket = alloc.activeOverflowBucket;
          activeBreakElapsedSeconds = dur;
        }
      } else if (isLiveOpen) {
        activeBreakElapsedSeconds = dur;
      }
    } else if (currentKind === "PAUSED") {
      pausedSeconds += dur;
    }
    currentKind = null;
    currentBreakType = null;
  };

  for (const ev of events) {
    const evMs = Date.parse(ev.eventTimestamp);
    if (!Number.isFinite(evMs)) continue;

    if (currentKind !== null) {
      closeInterval(evMs, ev.eventTimestamp, false);
    }

    state = ev.resultingState;
    if (state === "WORKING" || state === "ON_BREAK" || state === "PAUSED") {
      currentKind = state;
      currentBreakType =
        state === "ON_BREAK" ? resolveBreakTypeFromEvent(ev.eventType, ev.breakType) : null;
      currentStartMs = evMs;
      currentStartIso = ev.eventTimestamp;
    } else if (state === "CLOSED") {
      timeOutTimestamp = ev.eventTimestamp;
      officialTimeOutTimestamp = isV2
        ? (ev.officialTimestamp || roundAttendanceTimestampManila(ev.eventTimestamp).officialTimestamp)
        : ev.eventTimestamp;
      currentKind = null;
      currentBreakType = null;
    }
  }

  // Project live open interval up to `nowIso`
  const nowMs = Date.parse(nowIso);
  if (currentKind !== null && Number.isFinite(nowMs)) {
    const effectiveEndMs = Math.max(currentStartMs, nowMs);
    closeInterval(effectiveEndMs, null, true);
  }

  // Compute authoritative active work seconds:
  // - Under v2: bounded by [officialTimeInMs, effectiveEndMs] minus non-work
  //   (actual break + pause) intervals overlapping that effective window.
  //   Guarantees future official start -> 0 active work (never negative),
  //   earlier official start -> credited from official start, and rounded
  //   Time Out -> exact reconciliation with zero double-deduction!
  // - Under v1: preserves legacy unrounded working sum.
  let activeWorkSeconds = rawActiveWorkSeconds;
  let awaitingOfficialStart = false;
  let secondsUntilOfficialStart = 0;

  if (isV2 && Number.isFinite(officialTimeInMs)) {
    if (state !== "CLOSED" && Number.isFinite(nowMs) && nowMs < officialTimeInMs) {
      awaitingOfficialStart = true;
      secondsUntilOfficialStart = Math.ceil((officialTimeInMs - nowMs) / 1000);
      activeWorkSeconds = 0;
    } else {
      const effectiveEndMs =
        state === "CLOSED" && officialTimeOutTimestamp
          ? Date.parse(officialTimeOutTimestamp)
          : Number.isFinite(nowMs)
            ? Math.max(officialTimeInMs, nowMs)
            : officialTimeInMs;

      if (Number.isFinite(effectiveEndMs) && effectiveEndMs > officialTimeInMs) {
        const effectiveSpanSeconds = Math.floor((effectiveEndMs - officialTimeInMs) / 1000);
        let nonWorkInWindowSeconds = 0;
        for (const iv of intervals) {
          if (iv.kind === "ON_BREAK" || iv.kind === "PAUSED") {
            const ivStart = Date.parse(iv.startTimestamp);
            const ivEnd = iv.endTimestamp
              ? Date.parse(iv.endTimestamp)
              : Number.isFinite(nowMs)
                ? Math.max(ivStart, nowMs)
                : ivStart;
            if (Number.isFinite(ivStart) && Number.isFinite(ivEnd)) {
              nonWorkInWindowSeconds += overlapSeconds(
                ivStart,
                ivEnd,
                officialTimeInMs,
                effectiveEndMs,
              );
            }
          }
        }
        activeWorkSeconds = Math.max(0, effectiveSpanSeconds - nonWorkInWindowSeconds);
      } else {
        activeWorkSeconds = 0;
      }
    }
  }

  const lastEvent = events[events.length - 1]!;
  const endRefIso =
    officialTimeOutTimestamp ??
    timeOutTimestamp ??
    (Number.isFinite(nowMs) ? nowIso : lastEvent.eventTimestamp);
  const lastDateKey = getManilaDateKey(endRefIso);
  const isOvernight = lastDateKey !== attributionDate;

  const remainingWorkSeconds = Math.max(0, policy.workTargetSeconds - activeWorkSeconds);
  const excessWorkSeconds = Math.max(0, activeWorkSeconds - policy.workTargetSeconds);

  const excessBreakSeconds = isV2
    ? balances.excessBreak
    : Math.max(0, totalBreakSeconds - policy.breakAllowanceSeconds);
  const totalRemainingBreakSeconds = isV2
    ? balances.lbRemaining + balances.b1Remaining + balances.b2Remaining
    : Math.max(0, policy.breakAllowanceSeconds - totalBreakSeconds);

  const breaks: BreakAllowanceBreakdown = {
    lbAllowanceSeconds: policy.breakAllowances.LB,
    lbConsumedSeconds: isV2 ? balances.lbConsumed : 0,
    lbRemainingSeconds: isV2 ? balances.lbRemaining : policy.breakAllowances.LB,
    b1AllowanceSeconds: policy.breakAllowances.B1,
    b1ConsumedSeconds: isV2 ? balances.b1Consumed : 0,
    b1RemainingSeconds: isV2 ? balances.b1Remaining : policy.breakAllowances.B1,
    b2AllowanceSeconds: policy.breakAllowances.B2,
    b2ConsumedSeconds: isV2 ? balances.b2Consumed : 0,
    b2RemainingSeconds: isV2 ? balances.b2Remaining : policy.breakAllowances.B2,
    totalAllowanceSeconds: policy.breakAllowanceSeconds,
    totalConsumedSeconds: totalBreakSeconds,
    totalRemainingSeconds: totalRemainingBreakSeconds,
    excessBreakSeconds,
  };

  // Remaining eligible allowance before current open break enters EXCESS_BREAK
  let activeBreakRemainingBeforeExcessSeconds = 0;
  if (state === "ON_BREAK") {
    if (isV2 && activeBreakType) {
      const chain = BREAK_OVERFLOW_CHAINS[activeBreakType];
      for (const bucket of chain) {
        activeBreakRemainingBeforeExcessSeconds +=
          bucket === "LB"
            ? balances.lbRemaining
            : bucket === "B1"
              ? balances.b1Remaining
              : balances.b2Remaining;
      }
    } else {
      activeBreakRemainingBeforeExcessSeconds = totalRemainingBreakSeconds;
    }
  }

  const breakEligibility = computeBreakEligibility({
    state,
    awaitingOfficialStart,
    activeWorkSeconds,
    breaks,
    policy,
  });

  const creditedSeconds = Math.min(activeWorkSeconds, policy.maxCreditedSecondsPerShift);

  let expectedCompletionTimestamp: string | null = null;
  if (state === "WORKING" && remainingWorkSeconds > 0 && Number.isFinite(nowMs)) {
    const baseMs = isV2 && Number.isFinite(officialTimeInMs) ? Math.max(nowMs, officialTimeInMs) : nowMs;
    expectedCompletionTimestamp = new Date(baseMs + remainingWorkSeconds * 1000).toISOString();
  }

  return {
    shiftId: first.shiftId,
    internId: first.internId,
    attributionDate,
    policyVersion: detectedPolicyVersion,
    state,
    timeInTimestamp: first.eventTimestamp,
    officialTimeInTimestamp,
    timeOutTimestamp,
    officialTimeOutTimestamp,
    lastEventTimestamp: lastEvent.eventTimestamp,
    isOvernight,
    awaitingOfficialStart,
    secondsUntilOfficialStart,
    requiresSupervisorApproval: options?.requiresSupervisorApproval ?? false,
    activeWorkSeconds,
    remainingWorkSeconds,
    excessWorkSeconds,
    breakSeconds: totalBreakSeconds,
    remainingBreakSeconds: totalRemainingBreakSeconds,
    excessBreakSeconds,
    breaks,
    breakEligibility,
    activeBreakType,
    activeOverflowBucket,
    activeBreakElapsedSeconds,
    activeBreakRemainingBeforeExcessSeconds,
    pausedSeconds,
    creditedSeconds,
    renderedMinutes: Math.floor(activeWorkSeconds / 60),
    breakMinutes: Math.floor(totalBreakSeconds / 60),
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
