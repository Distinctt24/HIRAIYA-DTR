import type { SessionStatus } from "@hiraiya/core";

export const ADJUSTMENT_CSRF_HEADER_NAME = "X-Requested-With";
export const ADJUSTMENT_CSRF_HEADER_VALUE = "hiraiya-web";
export const ADJUSTMENT_IDEMPOTENCY_HEADER_NAME = "x-idempotency-key";

export const ADJUSTMENT_REASON_MIN = 10;
export const ADJUSTMENT_REASON_MAX = 500;
export const ADJUSTMENT_REMARKS_MAX = 500;

export type AdjustmentOperationKind =
  | "ADD_SESSION"
  | "EDIT_SESSION"
  | "RESOLVE_FLAGGED"
  | "APPROVE_NON_WORKING_DAY"
  | "REJECT_NON_WORKING_DAY"
  | "VOID_SESSION";

export type PatchAdjustmentActionType = Exclude<AdjustmentOperationKind, "ADD_SESSION">;

export interface AdjustableSessionContext {
  readonly sessionId: string;
  readonly attendanceDate: string;
  readonly startTimestamp: string;
  readonly endTimestamp: string | null;
  readonly startDisplayManila: string;
  readonly endDisplayManila: string | null;
  readonly durationDisplay: string;
  readonly status: SessionStatus;
  readonly sourceLabel: string;
  readonly remarks: string;
  readonly startWasAdjusted: boolean;
  readonly endWasAdjusted: boolean;
  readonly adjustedWithUnchangedTimestamps: boolean;
  readonly originalStartDisplayManila: string;
  readonly originalEndDisplayManila: string | null;
}

export interface AddSessionPayload {
  readonly internId: string;
  readonly attendanceDate: string;
  readonly startTimestamp: string;
  readonly endTimestamp: string;
  readonly remarks?: string;
  readonly reason: string;
}

export interface PatchSessionPayload {
  readonly internId: string;
  readonly actionType: PatchAdjustmentActionType;
  readonly attendanceDate?: string;
  readonly startTimestamp?: string;
  readonly endTimestamp?: string | null;
  readonly status?: SessionStatus;
  readonly remarks?: string;
  readonly reason: string;
}

export type PendingAdjustmentAttempt =
  | {
      readonly operationKey: "ADD_SESSION";
      readonly kind: "ADD_SESSION";
      readonly payload: AddSessionPayload;
      readonly idempotencyKey: string;
    }
  | {
      readonly operationKey: string; // sessionId — prevents cross-session retry
      readonly kind: PatchAdjustmentActionType;
      readonly sessionId: string;
      readonly payload: PatchSessionPayload;
      readonly idempotencyKey: string;
    };

export interface ConfirmedAdjustmentSummary {
  readonly operationKey: string;
  readonly kind: AdjustmentOperationKind;
  readonly sessionId: string;
  readonly status: SessionStatus;
  readonly logId: string;
  readonly idempotentReplay: boolean;
}

export type AdjustmentSubmissionOutcome =
  | { readonly kind: "confirmed"; readonly result: ConfirmedAdjustmentSummary }
  | { readonly kind: "validation_error"; readonly message: string }
  | { readonly kind: "unauthorized"; readonly message: string }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "not_found"; readonly message: string }
  | { readonly kind: "conflict"; readonly message: string }
  | { readonly kind: "idempotency_conflict"; readonly message: string }
  | { readonly kind: "rate_limited"; readonly message: string }
  | { readonly kind: "uncertain_network"; readonly message: string }
  | { readonly kind: "uncertain_malformed_success"; readonly message: string };

export type AdjustmentOperationUiState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "submitting";
      readonly activeAttempt: PendingAdjustmentAttempt;
    }
  | {
      readonly phase: "confirmed_success";
      readonly result: ConfirmedAdjustmentSummary;
    }
  | {
      readonly phase: "definitive_rejection";
      readonly operationKey: string;
      readonly message: string;
    }
  | {
      readonly phase: "idempotency_conflict";
      readonly operationKey: string;
      readonly message: string;
    }
  | {
      readonly phase: "uncertain_outcome";
      readonly reason: "network" | "malformed_success";
      readonly message: string;
      readonly pendingRetry: PendingAdjustmentAttempt;
      readonly recordRefreshed: boolean;
      readonly discardAcknowledgmentOpen: boolean;
    };

export function createInitialAdjustmentUiState(): AdjustmentOperationUiState {
  return { phase: "idle" };
}

export function canEditAdjustmentForm(
  state: AdjustmentOperationUiState,
  operationKey: string,
): boolean {
  if (state.phase === "submitting") return false;
  if (state.phase === "uncertain_outcome" && state.pendingRetry.operationKey === operationKey) {
    return false;
  }
  return true;
}

export function transitionAdjustmentStart(
  state: AdjustmentOperationUiState,
  attempt: PendingAdjustmentAttempt,
): AdjustmentOperationUiState {
  if (state.phase === "submitting") return state;
  return { phase: "submitting", activeAttempt: attempt };
}

export function transitionAdjustmentOutcome(
  attempt: PendingAdjustmentAttempt,
  outcome: AdjustmentSubmissionOutcome,
): AdjustmentOperationUiState {
  if (outcome.kind === "confirmed") {
    return { phase: "confirmed_success", result: outcome.result };
  }
  if (outcome.kind === "uncertain_network") {
    return {
      phase: "uncertain_outcome",
      reason: "network",
      message: outcome.message,
      pendingRetry: attempt,
      recordRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  if (outcome.kind === "uncertain_malformed_success") {
    return {
      phase: "uncertain_outcome",
      reason: "malformed_success",
      message: outcome.message,
      pendingRetry: attempt,
      recordRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  if (outcome.kind === "idempotency_conflict") {
    return {
      phase: "idempotency_conflict",
      operationKey: attempt.operationKey,
      message: outcome.message,
    };
  }
  return {
    phase: "definitive_rejection",
    operationKey: attempt.operationKey,
    message: outcome.message,
  };
}

export function transitionAdjustmentRecordRefreshed(
  state: AdjustmentOperationUiState,
): AdjustmentOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, recordRefreshed: true };
}

export function transitionAdjustmentRequestDiscard(
  state: AdjustmentOperationUiState,
): AdjustmentOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, discardAcknowledgmentOpen: true };
}

export function transitionAdjustmentCancelDiscard(
  state: AdjustmentOperationUiState,
): AdjustmentOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, discardAcknowledgmentOpen: false };
}

export function transitionAdjustmentConfirmDiscard(
  state: AdjustmentOperationUiState,
): AdjustmentOperationUiState {
  if (state.phase !== "uncertain_outcome" || !state.discardAcknowledgmentOpen) {
    return state;
  }
  return { phase: "idle" };
}

/**
 * Generates a unique, stable client-side idempotency key for a single adjustment attempt.
 */
export function generateAdjustmentIdempotencyKey(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return `web-adj:${globalThis.crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `web-adj:${Date.now().toString(36)}-${rand}`;
}

export function validateAdjustmentReason(
  raw: string,
): { ok: true; trimmed: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length < ADJUSTMENT_REASON_MIN) {
    return {
      ok: false,
      error: `Adjustment reason must be at least ${ADJUSTMENT_REASON_MIN} characters (${trimmed.length}/${ADJUSTMENT_REASON_MIN}).`,
    };
  }
  if (trimmed.length > ADJUSTMENT_REASON_MAX) {
    return {
      ok: false,
      error: `Adjustment reason cannot exceed ${ADJUSTMENT_REASON_MAX} characters (${trimmed.length}/${ADJUSTMENT_REASON_MAX}).`,
    };
  }
  return { ok: true, trimmed };
}

export function validateAdjustmentRemarks(
  raw: string,
): { ok: true; trimmed: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length > ADJUSTMENT_REMARKS_MAX) {
    return {
      ok: false,
      error: `Remarks cannot exceed ${ADJUSTMENT_REMARKS_MAX} characters (${trimmed.length}/${ADJUSTMENT_REMARKS_MAX}).`,
    };
  }
  return { ok: true, trimmed };
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK_HM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Builds an explicit Asia/Manila (+08:00) ISO-8601 timestamp from YYYY-MM-DD and HH:MM inputs.
 * Never depends on browser-local timezone offset.
 */
export function buildManilaIsoTimestamp(dateYmd: string, timeHm: string): string | null {
  const d = dateYmd.trim();
  const t = timeHm.trim();
  if (!ISO_DATE_PATTERN.test(d) || !CLOCK_HM_PATTERN.test(t)) {
    return null;
  }
  const iso = `${d}T${t}:00+08:00`;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  return iso;
}

/**
 * Extracts Asia/Manila YYYY-MM-DD and HH:MM strings from any ISO-8601 timestamp.
 * Completely independent of browser-local timezone.
 */
export function extractManilaDateAndTime(
  isoTimestamp: string,
): { dateYmd: string; timeHm: string } | null {
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(ms));

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const year = map.get("year");
  const month = map.get("month");
  const day = map.get("day");
  let hour = map.get("hour");
  const minute = map.get("minute");
  if (!year || !month || !day || !hour || !minute) return null;
  if (hour === "24") hour = "00";
  return {
    dateYmd: `${year}-${month}-${day}`,
    timeHm: `${hour}:${minute}`,
  };
}

/**
 * Returns the backend-supported patch actions permitted for a given session status.
 */
export function getAvailableActionsForSession(
  status: SessionStatus,
  hasEndTimestamp: boolean,
): PatchAdjustmentActionType[] {
  if (status === "VOIDED") return [];
  if (status === "REJECTED") return ["VOID_SESSION"];
  if (status === "FLAGGED_MISSING_OUT" || (status === "ACTIVE" && !hasEndTimestamp)) {
    return ["RESOLVE_FLAGGED", "VOID_SESSION"];
  }
  if (status === "PENDING_APPROVAL") {
    return ["APPROVE_NON_WORKING_DAY", "REJECT_NON_WORKING_DAY", "VOID_SESSION"];
  }
  return ["EDIT_SESSION", "VOID_SESSION"];
}

export function formatAdjustmentActionLabel(kind: AdjustmentOperationKind): string {
  switch (kind) {
    case "ADD_SESSION":
      return "Add Missing Session";
    case "EDIT_SESSION":
      return "Edit Session / Date / Remarks";
    case "RESOLVE_FLAGGED":
      return "Resolve Flagged / Missing Time Out";
    case "APPROVE_NON_WORKING_DAY":
      return "Approve Non-Working-Day Session";
    case "REJECT_NON_WORKING_DAY":
      return "Reject Non-Working-Day Session";
    case "VOID_SESSION":
      return "Void Attendance Session";
  }
}

function isValidAdjustmentEnvelope(
  raw: unknown,
  expectedSessionId: string | null,
): raw is {
  session: { sessionId: string; status: SessionStatus };
  auditLog: { logId: string };
  idempotentReplay: boolean;
} {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  const session = obj.session as Record<string, unknown> | undefined;
  const auditLog = obj.auditLog as Record<string, unknown> | undefined;
  if (!session || typeof session !== "object" || !auditLog || typeof auditLog !== "object") {
    return false;
  }
  if (typeof session.sessionId !== "string" || session.sessionId.length === 0) return false;
  if (expectedSessionId !== null && session.sessionId !== expectedSessionId) return false;
  if (typeof session.status !== "string" || session.status.length === 0) return false;
  if (typeof auditLog.logId !== "string" || auditLog.logId.length === 0) return false;
  return true;
}

async function executeAdjustmentRequest(params: {
  url: string;
  method: "POST" | "PATCH";
  operationKey: string;
  kind: AdjustmentOperationKind;
  expectedSessionId: string | null;
  payload: AddSessionPayload | PatchSessionPayload;
  idempotencyKey: string;
  fetchImpl?: typeof fetch;
}): Promise<AdjustmentSubmissionOutcome> {
  const fetchFn = params.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchFn(params.url, {
      method: params.method,
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        [ADJUSTMENT_CSRF_HEADER_NAME]: ADJUSTMENT_CSRF_HEADER_VALUE,
        [ADJUSTMENT_IDEMPOTENCY_HEADER_NAME]: params.idempotencyKey,
      },
      body: JSON.stringify(params.payload),
    });
  } catch {
    return {
      kind: "uncertain_network",
      message:
        "Could not confirm whether your attendance adjustment was saved due to a network interruption. Your original payload and idempotency key are preserved for safe retry.",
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
      message: "You do not have permission to adjust attendance records for this intern.",
    };
  }
  if (response.status === 404) {
    return {
      kind: "not_found",
      message: "The target attendance session could not be found. Refresh the page to view current records.",
    };
  }
  if (response.status === 429) {
    return {
      kind: "rate_limited",
      message: "Too many adjustment requests right now. Please wait a moment and try again.",
    };
  }
  if (response.status >= 500) {
    return {
      kind: "uncertain_network",
      message:
        "The attendance service returned a temporary error and could not confirm whether your adjustment was saved. Your original payload and idempotency key are preserved.",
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
          "The server returned an unreadable success response, so your adjustment may already have been saved. Refresh the record to verify or safely retry with the same submission key.",
      };
    }
    return {
      kind: "validation_error",
      message: "The adjustment request could not be processed. Please check your entries and try again.",
    };
  }

  const envelope = json as {
    ok?: boolean;
    data?: unknown;
    error?: { code?: string; message?: string };
  };

  if (response.ok) {
    if (envelope?.ok === true && isValidAdjustmentEnvelope(envelope.data, params.expectedSessionId)) {
      return {
        kind: "confirmed",
        result: {
          operationKey: params.operationKey,
          kind: params.kind,
          sessionId: envelope.data.session.sessionId,
          status: envelope.data.session.status,
          logId: envelope.data.auditLog.logId,
          idempotentReplay: Boolean(envelope.data.idempotentReplay),
        },
      };
    }
    return {
      kind: "uncertain_malformed_success",
      message:
        "The server returned an unexpected response format after accepting the request, so your adjustment may already have been saved. Refresh the record to verify or retry with the same submission key.",
    };
  }

  const errCode = envelope?.error?.code;
  const errMsg =
    typeof envelope?.error?.message === "string" && envelope.error.message.trim().length > 0
      ? envelope.error.message.trim()
      : "Unable to complete the attendance adjustment.";

  if (response.status === 409) {
    if (errCode === "IDEMPOTENCY_CONFLICT") {
      return { kind: "idempotency_conflict", message: errMsg };
    }
    return { kind: "conflict", message: errMsg };
  }

  return { kind: "validation_error", message: errMsg };
}

export async function submitAddSession(params: {
  payload: AddSessionPayload;
  idempotencyKey: string;
  fetchImpl?: typeof fetch;
}): Promise<AdjustmentSubmissionOutcome> {
  return executeAdjustmentRequest({
    url: "/api/attendance/sessions",
    method: "POST",
    operationKey: "ADD_SESSION",
    kind: "ADD_SESSION",
    expectedSessionId: null,
    payload: params.payload,
    idempotencyKey: params.idempotencyKey,
    fetchImpl: params.fetchImpl,
  });
}

export async function submitPatchSession(params: {
  sessionId: string;
  payload: PatchSessionPayload;
  idempotencyKey: string;
  fetchImpl?: typeof fetch;
}): Promise<AdjustmentSubmissionOutcome> {
  return executeAdjustmentRequest({
    url: `/api/attendance/sessions/${encodeURIComponent(params.sessionId)}`,
    method: "PATCH",
    operationKey: params.sessionId,
    kind: params.payload.actionType,
    expectedSessionId: params.sessionId,
    payload: params.payload,
    idempotencyKey: params.idempotencyKey,
    fetchImpl: params.fetchImpl,
  });
}
