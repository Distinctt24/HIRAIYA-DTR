import type { CorrectionRequestStatus, CorrectionRequestType, SessionStatus } from "@hiraiya/core";

export const CORRECTION_CSRF_HEADER_NAME = "x-requested-with";
export const CORRECTION_CSRF_HEADER_VALUE = "hiraiya-web";
export const CORRECTION_IDEMPOTENCY_HEADER_NAME = "x-idempotency-key";

export const REASON_MIN_LENGTH = 10;
export const REASON_MAX_LENGTH = 500;

export interface SelectableCorrectionSession {
  readonly sessionId: string;
  readonly attendanceDate: string; // YYYY-MM-DD (Asia/Manila)
  readonly startTimestamp: string;
  readonly endTimestamp: string | null;
  readonly startDisplayManila: string;
  readonly endDisplayManila: string | null;
  readonly originalStartDisplayManila: string;
  readonly originalEndDisplayManila: string | null;
  readonly startWasAdjusted: boolean;
  readonly endWasAdjusted: boolean;
  readonly status: SessionStatus;
  readonly sourceLabel: string;
  readonly remarks: string;
}

export interface CorrectionFormState {
  readonly attendanceDate: string; // YYYY-MM-DD
  readonly requestType: CorrectionRequestType;
  readonly targetSessionId: string;
  readonly proposedStartTime: string; // HH:MM (Asia/Manila)
  readonly proposedEndDate: string; // YYYY-MM-DD (defaults to attendanceDate; supports overnight)
  readonly proposedEndTime: string; // HH:MM (Asia/Manila)
  readonly reason: string;
}

export interface WebCreateCorrectionPayload {
  readonly targetSessionId: string | null;
  readonly attendanceDate: string;
  readonly requestType: CorrectionRequestType;
  readonly proposedStartTimestamp: string | null;
  readonly proposedEndTimestamp: string | null;
  readonly reason: string;
}

export interface CorrectionFormFieldErrors {
  readonly attendanceDate?: string;
  readonly requestType?: string;
  readonly targetSessionId?: string;
  readonly proposedStartTime?: string;
  readonly proposedEndDate?: string;
  readonly proposedEndTime?: string;
  readonly reason?: string;
  readonly form?: string;
}

export type CorrectionValidationResult =
  | {
      readonly ok: true;
      readonly payload: WebCreateCorrectionPayload;
      readonly advisoryWarning: string | null;
    }
  | {
      readonly ok: false;
      readonly errors: CorrectionFormFieldErrors;
    };

export interface ConfirmedCorrectionSummary {
  readonly requestId: string;
  readonly status: CorrectionRequestStatus;
  readonly attendanceDate: string;
  readonly requestType: CorrectionRequestType;
  readonly idempotentReplay: boolean;
}

export type CorrectionSubmissionOutcome =
  | { readonly kind: "created"; readonly request: ConfirmedCorrectionSummary }
  | { readonly kind: "replayed"; readonly request: ConfirmedCorrectionSummary }
  | { readonly kind: "validation_error"; readonly message: string }
  | { readonly kind: "unauthorized"; readonly message: string }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "idempotency_conflict"; readonly message: string }
  | { readonly kind: "rate_limited"; readonly message: string }
  | { readonly kind: "uncertain_network"; readonly message: string }
  | { readonly kind: "uncertain_malformed_success"; readonly message: string }
  | { readonly kind: "definitive_error"; readonly message: string };

export interface PendingCorrectionRetry {
  readonly payload: WebCreateCorrectionPayload;
  readonly idempotencyKey: string;
}

export type CorrectionSubmissionUiState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "submitting";
      readonly activeAttempt: PendingCorrectionRetry;
    }
  | {
      readonly phase: "confirmed_success";
      readonly request: ConfirmedCorrectionSummary;
    }
  | {
      readonly phase: "definitive_rejection";
      readonly message: string;
    }
  | {
      readonly phase: "idempotency_conflict";
      readonly message: string;
    }
  | {
      readonly phase: "uncertain_outcome";
      readonly reason: "network" | "malformed_success";
      readonly message: string;
      readonly pendingRetry: PendingCorrectionRetry;
      readonly historyRefreshed: boolean;
      readonly discardAcknowledgmentOpen: boolean;
    };

export function createInitialSubmissionUiState(): CorrectionSubmissionUiState {
  return { phase: "idle" };
}

export function canEditSubmissionForm(state: CorrectionSubmissionUiState): boolean {
  return state.phase !== "submitting" && state.phase !== "uncertain_outcome";
}

export function transitionSubmissionStart(
  state: CorrectionSubmissionUiState,
  attempt: PendingCorrectionRetry,
): CorrectionSubmissionUiState {
  if (state.phase === "submitting") return state;
  return {
    phase: "submitting",
    activeAttempt: attempt,
  };
}

export function transitionSubmissionOutcome(
  attempt: PendingCorrectionRetry,
  outcome: CorrectionSubmissionOutcome,
): CorrectionSubmissionUiState {
  if (outcome.kind === "created" || outcome.kind === "replayed") {
    return {
      phase: "confirmed_success",
      request: outcome.request,
    };
  }
  if (outcome.kind === "uncertain_network") {
    return {
      phase: "uncertain_outcome",
      reason: "network",
      message: outcome.message,
      pendingRetry: attempt,
      historyRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  if (outcome.kind === "uncertain_malformed_success") {
    return {
      phase: "uncertain_outcome",
      reason: "malformed_success",
      message: outcome.message,
      pendingRetry: attempt,
      historyRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  if (outcome.kind === "idempotency_conflict") {
    return {
      phase: "idempotency_conflict",
      message: outcome.message,
    };
  }
  return {
    phase: "definitive_rejection",
    message: outcome.message,
  };
}

export function transitionHistoryRefreshed(
  state: CorrectionSubmissionUiState,
): CorrectionSubmissionUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return {
    ...state,
    historyRefreshed: true,
  };
}

export function transitionRequestDiscard(
  state: CorrectionSubmissionUiState,
): CorrectionSubmissionUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return {
    ...state,
    discardAcknowledgmentOpen: true,
  };
}

export function transitionCancelDiscard(
  state: CorrectionSubmissionUiState,
): CorrectionSubmissionUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return {
    ...state,
    discardAcknowledgmentOpen: false,
  };
}

export function transitionConfirmDiscard(
  state: CorrectionSubmissionUiState,
): CorrectionSubmissionUiState {
  if (state.phase !== "uncertain_outcome" || !state.discardAcknowledgmentOpen) {
    return state;
  }
  return { phase: "idle" };
}

export interface CorrectionTypeMeta {
  readonly value: CorrectionRequestType;
  readonly label: string;
  readonly description: string;
}

export const CORRECTION_TYPE_OPTIONS: readonly CorrectionTypeMeta[] = [
  {
    value: "EDIT_TIME",
    label: "Edit Attendance Time",
    description:
      "Request a supervisor adjustment to the Time In and/or Time Out of an existing session.",
  },
  {
    value: "ADD_MISSING_SESSION",
    label: "Add Missing Session",
    description:
      "Request adding a missed attendance session. Sessions are not credited until supervisor approval.",
  },
  {
    value: "RESOLVE_MISSING_OUT",
    label: "Resolve Missing Time-Out",
    description:
      "Propose a Time Out for an open or flagged session. Does not automatically close your session.",
  },
  {
    value: "REMARK_UPDATE",
    label: "Update Attendance Remarks",
    description:
      "Request a supervisor remark update on an existing session without altering timestamps.",
  },
];

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Validates a real calendar date (YYYY-MM-DD) without relying on browser-local timezone.
 */
export function isValidCalendarDate(dateStr: string): boolean {
  const m = ISO_DATE_RE.exec(dateStr.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Converts an explicit Asia/Manila calendar date (`YYYY-MM-DD`) and 24-hour clock (`HH:MM`)
 * into an ISO-8601 timestamp with `+08:00` offset, independent of the browser's timezone.
 */
export function buildManilaIsoTimestamp(dateStr: string, timeHHMM: string): string | null {
  const cleanDate = dateStr.trim();
  const cleanTime = timeHHMM.trim();
  if (!isValidCalendarDate(cleanDate) || !CLOCK_HHMM_RE.test(cleanTime)) {
    return null;
  }
  return `${cleanDate}T${cleanTime}:00+08:00`;
}

/**
 * Parses an ISO-8601 timestamp with offset into epoch milliseconds.
 */
function toEpochMs(isoTimestamp: string): number {
  return Date.parse(isoTimestamp);
}

/**
 * Extracts `HH:MM` (24-hour) in Asia/Manila from an ISO-8601 timestamp.
 */
export function extractManilaClockHHMM(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(parsed);
  const hour = parts.find((p) => p.type === "hour")?.value ?? "";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "";
  if (hour === "24") return `00:${minute}`;
  return hour && minute ? `${hour}:${minute}` : "";
}

/**
 * Filters authorized intern sessions eligible for the selected attendance date and correction type.
 */
export function filterEligibleSessionsForType(
  sessions: readonly SelectableCorrectionSession[],
  attendanceDate: string,
  requestType: CorrectionRequestType,
): readonly SelectableCorrectionSession[] {
  if (requestType === "ADD_MISSING_SESSION" || !isValidCalendarDate(attendanceDate)) {
    return [];
  }

  return sessions.filter((s) => {
    if (s.attendanceDate !== attendanceDate) return false;
    if (requestType === "RESOLVE_MISSING_OUT") {
      return s.status === "FLAGGED_MISSING_OUT" || s.status === "ACTIVE" || s.endTimestamp === null;
    }
    // EDIT_TIME and REMARK_UPDATE target non-voided sessions
    return s.status !== "VOIDED";
  });
}

/**
 * Generates a unique logical submission idempotency key within the verified 4–128 char limit.
 */
export function generateCorrectionIdempotencyKey(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return `web-corr:${globalThis.crypto.randomUUID()}`;
  }
  const fallback = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `web-corr:${fallback}`;
}

/**
 * Advisory overlap check against already-authorized intern sessions (non-authoritative UX hint only).
 */
function detectAdvisoryOverlap(params: {
  startMs: number;
  endMs: number;
  sessions: readonly SelectableCorrectionSession[];
  excludeSessionId?: string | null;
}): string | null {
  for (const s of params.sessions) {
    if (params.excludeSessionId && s.sessionId === params.excludeSessionId) continue;
    if (s.status === "VOIDED" || s.status === "REJECTED" || !s.endTimestamp) continue;
    const sStart = toEpochMs(s.startTimestamp);
    const sEnd = toEpochMs(s.endTimestamp);
    if (Number.isNaN(sStart) || Number.isNaN(sEnd)) continue;
    if (params.startMs < sEnd && sStart < params.endMs) {
      return `Heads up: the proposed range appears to overlap an existing session (${s.startDisplayManila} – ${s.endDisplayManila ?? "Open"}). Supervisor approval may reject overlapping intervals.`;
    }
  }
  return null;
}

/**
 * Validates form fields according to the source-verified Correction Type Field Matrix
 * and produces a clean payload with zero stale hidden fields.
 */
export function validateAndBuildCorrectionPayload(params: {
  state: CorrectionFormState;
  allSessions: readonly SelectableCorrectionSession[];
}): CorrectionValidationResult {
  const { state, allSessions } = params;
  const errors: Record<string, string> = {};

  const attendanceDate = state.attendanceDate.trim();
  if (!isValidCalendarDate(attendanceDate)) {
    errors.attendanceDate = "Enter a valid attendance date (YYYY-MM-DD).";
  }

  const trimmedReason = state.reason.trim();
  if (trimmedReason.length < REASON_MIN_LENGTH) {
    errors.reason = `Please provide a clear reason (at least ${REASON_MIN_LENGTH} non-whitespace characters).`;
  } else if (trimmedReason.length > REASON_MAX_LENGTH) {
    errors.reason = `Reason must not exceed ${REASON_MAX_LENGTH} characters.`;
  }

  const eligibleSessions = filterEligibleSessionsForType(
    allSessions,
    attendanceDate,
    state.requestType,
  );
  const selectedSession =
    eligibleSessions.find((s) => s.sessionId === state.targetSessionId) ?? null;

  let targetSessionId: string | null = null;
  let proposedStartTimestamp: string | null = null;
  let proposedEndTimestamp: string | null = null;
  let advisoryWarning: string | null = null;

  if (state.requestType === "REMARK_UPDATE") {
    if (!selectedSession) {
      errors.targetSessionId = "Select an eligible attendance session for this date.";
    } else {
      targetSessionId = selectedSession.sessionId;
    }
    // Strictly omit proposed timestamps for REMARK_UPDATE
    proposedStartTimestamp = null;
    proposedEndTimestamp = null;
  } else if (state.requestType === "ADD_MISSING_SESSION") {
    targetSessionId = null;

    const startIso = buildManilaIsoTimestamp(attendanceDate, state.proposedStartTime);
    if (!startIso) {
      errors.proposedStartTime = "Enter a valid proposed Time In (HH:MM, Asia/Manila).";
    }

    const endDate = state.proposedEndDate.trim() || attendanceDate;
    if (!isValidCalendarDate(endDate)) {
      errors.proposedEndDate = "Enter a valid proposed end date (YYYY-MM-DD).";
    }

    const endIso = buildManilaIsoTimestamp(endDate, state.proposedEndTime);
    if (!endIso) {
      errors.proposedEndTime = "Enter a valid proposed Time Out (HH:MM, Asia/Manila).";
    }

    if (startIso && endIso) {
      const startMs = toEpochMs(startIso);
      const endMs = toEpochMs(endIso);
      if (endMs <= startMs) {
        errors.proposedEndTime =
          "Proposed Time Out must be later than proposed Time In. For overnight shifts, select the next calendar date in End Date.";
      } else {
        proposedStartTimestamp = startIso;
        proposedEndTimestamp = endIso;
        advisoryWarning = detectAdvisoryOverlap({
          startMs,
          endMs,
          sessions: allSessions,
        });
      }
    }
  } else if (state.requestType === "RESOLVE_MISSING_OUT") {
    if (!selectedSession) {
      errors.targetSessionId = "Select an open or flagged session to resolve.";
    } else {
      targetSessionId = selectedSession.sessionId;
    }

    const endDate = state.proposedEndDate.trim() || attendanceDate;
    if (!isValidCalendarDate(endDate)) {
      errors.proposedEndDate = "Enter a valid proposed end date (YYYY-MM-DD).";
    }

    const endIso = buildManilaIsoTimestamp(endDate, state.proposedEndTime);
    if (!endIso) {
      errors.proposedEndTime = "Enter a valid proposed Time Out (HH:MM, Asia/Manila).";
    }

    // Do not send unnecessary proposedStartTimestamp for RESOLVE_MISSING_OUT
    proposedStartTimestamp = null;

    if (selectedSession && endIso) {
      const startMs = toEpochMs(selectedSession.startTimestamp);
      const endMs = toEpochMs(endIso);
      if (endMs <= startMs) {
        errors.proposedEndTime =
          "Proposed Time Out must be strictly later than the recorded Time In. For overnight shifts, select the next calendar date in End Date.";
      } else {
        proposedEndTimestamp = endIso;
        advisoryWarning = detectAdvisoryOverlap({
          startMs,
          endMs,
          sessions: allSessions,
          excludeSessionId: selectedSession.sessionId,
        });
      }
    }
  } else if (state.requestType === "EDIT_TIME") {
    if (!selectedSession) {
      errors.targetSessionId = "Select an eligible attendance session to adjust.";
    } else {
      targetSessionId = selectedSession.sessionId;
    }

    const hasStartInput = state.proposedStartTime.trim().length > 0;
    const hasEndInput = state.proposedEndTime.trim().length > 0;

    if (!hasStartInput && !hasEndInput) {
      errors.form = "Provide at least one proposed Time In or Time Out to change.";
    }

    let startIso: string | null = null;
    if (hasStartInput) {
      startIso = buildManilaIsoTimestamp(attendanceDate, state.proposedStartTime);
      if (!startIso) {
        errors.proposedStartTime = "Enter a valid proposed Time In (HH:MM, Asia/Manila).";
      }
    }

    let endIso: string | null = null;
    if (hasEndInput) {
      const endDate = state.proposedEndDate.trim() || attendanceDate;
      if (!isValidCalendarDate(endDate)) {
        errors.proposedEndDate = "Enter a valid proposed end date (YYYY-MM-DD).";
      } else {
        endIso = buildManilaIsoTimestamp(endDate, state.proposedEndTime);
        if (!endIso) {
          errors.proposedEndTime = "Enter a valid proposed Time Out (HH:MM, Asia/Manila).";
        }
      }
    }

    if (selectedSession && (startIso || endIso) && !errors.proposedStartTime && !errors.proposedEndTime && !errors.proposedEndDate) {
      // Prevent meaningless submission where proposed timestamps equal current recorded timestamps
      const startUnchanged =
        !startIso || toEpochMs(startIso) === toEpochMs(selectedSession.startTimestamp);
      const endUnchanged =
        !endIso ||
        (selectedSession.endTimestamp !== null &&
          toEpochMs(endIso) === toEpochMs(selectedSession.endTimestamp));

      if (startUnchanged && endUnchanged) {
        errors.form =
          "Proposed timestamps match the session's current recorded timestamps. Adjust at least one time or choose Update Attendance Remarks.";
      } else {
        const effectiveStartMs = startIso
          ? toEpochMs(startIso)
          : toEpochMs(selectedSession.startTimestamp);
        const effectiveEndMs = endIso
          ? toEpochMs(endIso)
          : selectedSession.endTimestamp
            ? toEpochMs(selectedSession.endTimestamp)
            : Number.NaN;

        if (!Number.isNaN(effectiveEndMs) && effectiveEndMs <= effectiveStartMs) {
          errors.proposedEndTime =
            "Effective Time Out must be strictly later than Time In. For overnight shifts, select the next calendar date in End Date.";
        } else {
          // Only send timestamps that actually differ from current values
          proposedStartTimestamp = startUnchanged ? null : startIso;
          proposedEndTimestamp = endUnchanged ? null : endIso;
          if (!Number.isNaN(effectiveEndMs)) {
            advisoryWarning = detectAdvisoryOverlap({
              startMs: effectiveStartMs,
              endMs: effectiveEndMs,
              sessions: allSessions,
              excludeSessionId: selectedSession.sessionId,
            });
          }
        }
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors: errors as CorrectionFormFieldErrors };
  }

  return {
    ok: true,
    payload: {
      targetSessionId,
      attendanceDate,
      requestType: state.requestType,
      proposedStartTimestamp,
      proposedEndTimestamp,
      reason: trimmedReason,
    },
    advisoryWarning,
  };
}

function isValidConfirmedRequest(raw: unknown): raw is {
  request: {
    requestId: string;
    status: CorrectionRequestStatus;
    attendanceDate: string;
    requestType: CorrectionRequestType;
  };
  idempotentReplay: boolean;
} {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  const req = obj.request as Record<string, unknown> | undefined;
  if (!req || typeof req !== "object") return false;
  return (
    typeof req.requestId === "string" &&
    req.requestId.length > 0 &&
    (req.status === "PENDING" || req.status === "APPROVED" || req.status === "REJECTED") &&
    typeof req.attendanceDate === "string" &&
    typeof req.requestType === "string"
  );
}

/**
 * Submits a validated correction request payload to `POST /api/corrections` using
 * verified CSRF (`X-Requested-With: hiraiya-web`) and idempotency (`x-idempotency-key`) headers.
 */
export async function submitCorrectionPayload(params: {
  payload: WebCreateCorrectionPayload;
  idempotencyKey: string;
  fetchImpl?: typeof fetch;
}): Promise<CorrectionSubmissionOutcome> {
  const fetchFn = params.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchFn("/api/corrections", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        [CORRECTION_CSRF_HEADER_NAME]: CORRECTION_CSRF_HEADER_VALUE,
        [CORRECTION_IDEMPOTENCY_HEADER_NAME]: params.idempotencyKey,
      },
      body: JSON.stringify(params.payload),
    });
  } catch {
    return {
      kind: "uncertain_network",
      message:
        "We could not confirm whether your request was received due to a network interruption. Your original submission key is preserved so you can safely retry without creating duplicates.",
    };
  }

  if (response.status === 401) {
    return {
      kind: "unauthorized",
      message: "Your session has expired. Please sign in again.",
    };
  }
  if (response.status === 403) {
    return {
      kind: "forbidden",
      message: "You do not have permission to submit this correction request.",
    };
  }
  if (response.status === 409) {
    return {
      kind: "idempotency_conflict",
      message:
        "This submission key was already used with different request details. Please review your request and submit again.",
    };
  }
  if (response.status === 429) {
    return {
      kind: "rate_limited",
      message: "Too many requests right now. Please wait a moment and try again.",
    };
  }
  if (response.status >= 500) {
    return {
      kind: "uncertain_network",
      message:
        "The attendance service returned a temporary error and could not confirm whether your request was saved. Your original submission key is preserved so you can safely retry.",
    };
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    if (response.ok) {
      return {
        kind: "uncertain_malformed_success",
        message:
          "The server returned a success status, but the response body was incomplete or unreadable. Your request may already have been saved—retry with the same submission key or refresh your history before starting a new request.",
      };
    }
    return {
      kind: "definitive_error",
      message: "The server returned an unreadable error response. Please review your request and try again.",
    };
  }

  if (response.status === 400) {
    const errMsg =
      typeof (json as { error?: { message?: unknown } })?.error?.message === "string"
        ? (json as { error: { message: string } }).error.message
        : "Please check your correction details and try again.";
    return {
      kind: "validation_error",
      message: errMsg,
    };
  }

  const envelope = json as { ok?: unknown; data?: unknown };
  if (response.ok) {
    if (envelope.ok === true && isValidConfirmedRequest(envelope.data)) {
      const confirmed: ConfirmedCorrectionSummary = {
        requestId: envelope.data.request.requestId,
        status: envelope.data.request.status,
        attendanceDate: envelope.data.request.attendanceDate,
        requestType: envelope.data.request.requestType,
        idempotentReplay: Boolean(envelope.data.idempotentReplay),
      };
      return confirmed.idempotentReplay || response.status === 200
        ? { kind: "replayed", request: confirmed }
        : { kind: "created", request: confirmed };
    }

    return {
      kind: "uncertain_malformed_success",
      message:
        "The server returned a success status, but the confirmation payload was incomplete. Your request may already have been saved—retry with the same submission key or refresh your history before starting a new request.",
    };
  }

  const fallbackErr =
    typeof (json as { error?: { message?: unknown } })?.error?.message === "string"
      ? (json as { error: { message: string } }).error.message
      : "Unable to submit your correction request. Please try again.";
  return {
    kind: "definitive_error",
    message: fallbackErr,
  };
}
