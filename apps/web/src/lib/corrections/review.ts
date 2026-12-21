import type {
  CorrectionRequestStatus,
  CorrectionRequestType,
  SessionStatus,
} from "@hiraiya/core";

export const REVIEW_CSRF_HEADER_NAME = "x-requested-with";
export const REVIEW_CSRF_HEADER_VALUE = "hiraiya-web";
export const REVIEW_IDEMPOTENCY_HEADER_NAME = "x-idempotency-key";

export const REVIEW_NOTES_MIN_LENGTH = 5;
export const REVIEW_NOTES_MAX_LENGTH = 500;

export type ReviewDecision = "APPROVED" | "REJECTED";

export type SupervisorQueueStatusFilter =
  | "ALL"
  | "PENDING"
  | "REVIEWED"
  | "APPROVED"
  | "REJECTED";

export interface SupervisorQueueTargetSession {
  readonly sessionId: string;
  readonly attendanceDate: string;
  readonly currentStartManila: string;
  readonly currentEndManila: string | null;
  readonly currentDurationDisplay: string;
  readonly currentStatus: SessionStatus;
  readonly currentSourceLabel: string;
  readonly currentRemarks: string;
}

export interface SupervisorCorrectionQueueItem {
  readonly requestId: string;
  readonly internId: string;
  readonly internFullName: string;
  readonly internTeam: string;
  readonly attendanceDate: string;
  readonly formattedAttendanceDate: string;
  readonly requestType: CorrectionRequestType;
  readonly requestTypeLabel: string;
  readonly status: CorrectionRequestStatus;
  readonly targetSessionId: string | null;
  readonly targetSession: SupervisorQueueTargetSession | null;
  readonly proposedStartTimestamp: string | null;
  readonly proposedEndTimestamp: string | null;
  readonly proposedStartDisplayManila: string | null;
  readonly proposedEndDisplayManila: string | null;
  readonly reason: string;
  readonly createdAt: string;
  readonly createdAtManila: string;
  readonly reviewedAt: string | null;
  readonly reviewedAtManila: string | null;
  readonly reviewedByLabel: string | null;
  readonly reviewNotes: string | null;
}

export interface SupervisorQueueFilters {
  readonly status: SupervisorQueueStatusFilter;
  readonly requestType: "ALL" | CorrectionRequestType;
  readonly search: string;
}

export const DEFAULT_SUPERVISOR_QUEUE_FILTERS: SupervisorQueueFilters = {
  status: "PENDING",
  requestType: "ALL",
  search: "",
};

/**
 * Pure, client-safe filtering over an already server-authorized assigned-intern correction queue.
 */
export function filterSupervisorCorrectionQueue(
  items: readonly SupervisorCorrectionQueueItem[],
  filters: SupervisorQueueFilters,
): readonly SupervisorCorrectionQueueItem[] {
  const query = filters.search.trim().toLowerCase();

  return items.filter((item) => {
    if (filters.status === "PENDING" && item.status !== "PENDING") return false;
    if (filters.status === "REVIEWED" && item.status === "PENDING") return false;
    if (filters.status === "APPROVED" && item.status !== "APPROVED") return false;
    if (filters.status === "REJECTED" && item.status !== "REJECTED") return false;

    if (filters.requestType !== "ALL" && item.requestType !== filters.requestType) {
      return false;
    }

    if (query) {
      const hay =
        `${item.internFullName} ${item.internTeam} ${item.attendanceDate} ${item.requestTypeLabel} ${item.reason}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }

    return true;
  });
}

export function validateReviewNotes(raw: string): { ok: true; trimmed: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length < REVIEW_NOTES_MIN_LENGTH) {
    return {
      ok: false,
      error: `Review notes must be at least ${REVIEW_NOTES_MIN_LENGTH} non-whitespace characters.`,
    };
  }
  if (trimmed.length > REVIEW_NOTES_MAX_LENGTH) {
    return {
      ok: false,
      error: `Review notes must not exceed ${REVIEW_NOTES_MAX_LENGTH} characters.`,
    };
  }
  return { ok: true, trimmed };
}

export function generateReviewIdempotencyKey(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return `web-rev:${globalThis.crypto.randomUUID()}`;
  }
  const fallback = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `web-rev:${fallback}`;
}

export interface ReviewSubmissionPayload {
  readonly decision: ReviewDecision;
  readonly reviewNotes: string;
}

export interface PendingReviewAttempt {
  readonly requestId: string;
  readonly payload: ReviewSubmissionPayload;
  readonly idempotencyKey: string;
}

export interface ConfirmedReviewSummary {
  readonly requestId: string;
  readonly status: ReviewDecision;
  readonly idempotentReplay: boolean;
  readonly reviewNotes: string;
}

export type ReviewSubmissionOutcome =
  | { readonly kind: "confirmed"; readonly result: ConfirmedReviewSummary }
  | { readonly kind: "validation_error"; readonly message: string }
  | { readonly kind: "unauthorized"; readonly message: string }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "conflict"; readonly message: string }
  | { readonly kind: "idempotency_conflict"; readonly message: string }
  | { readonly kind: "rate_limited"; readonly message: string }
  | { readonly kind: "uncertain_network"; readonly message: string }
  | { readonly kind: "uncertain_malformed_success"; readonly message: string }
  | { readonly kind: "definitive_error"; readonly message: string };

export type ReviewOperationUiState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "submitting";
      readonly activeAttempt: PendingReviewAttempt;
    }
  | {
      readonly phase: "confirmed_success";
      readonly result: ConfirmedReviewSummary;
    }
  | {
      readonly phase: "definitive_rejection";
      readonly requestId: string;
      readonly message: string;
    }
  | {
      readonly phase: "idempotency_conflict";
      readonly requestId: string;
      readonly message: string;
    }
  | {
      readonly phase: "uncertain_outcome";
      readonly reason: "network" | "malformed_success";
      readonly message: string;
      readonly pendingRetry: PendingReviewAttempt;
      readonly queueRefreshed: boolean;
      readonly discardAcknowledgmentOpen: boolean;
    };

export function createInitialReviewUiState(): ReviewOperationUiState {
  return { phase: "idle" };
}

export function canEditReviewForm(state: ReviewOperationUiState): boolean {
  return state.phase !== "submitting" && state.phase !== "uncertain_outcome";
}

export function transitionReviewStart(
  state: ReviewOperationUiState,
  attempt: PendingReviewAttempt,
): ReviewOperationUiState {
  if (state.phase === "submitting") return state;
  return {
    phase: "submitting",
    activeAttempt: attempt,
  };
}

export function transitionReviewOutcome(
  attempt: PendingReviewAttempt,
  outcome: ReviewSubmissionOutcome,
): ReviewOperationUiState {
  if (outcome.kind === "confirmed") {
    return {
      phase: "confirmed_success",
      result: outcome.result,
    };
  }
  if (outcome.kind === "uncertain_network") {
    return {
      phase: "uncertain_outcome",
      reason: "network",
      message: outcome.message,
      pendingRetry: attempt,
      queueRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  if (outcome.kind === "uncertain_malformed_success") {
    return {
      phase: "uncertain_outcome",
      reason: "malformed_success",
      message: outcome.message,
      pendingRetry: attempt,
      queueRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  if (outcome.kind === "idempotency_conflict") {
    return {
      phase: "idempotency_conflict",
      requestId: attempt.requestId,
      message: outcome.message,
    };
  }
  return {
    phase: "definitive_rejection",
    requestId: attempt.requestId,
    message: outcome.message,
  };
}

export function transitionReviewQueueRefreshed(
  state: ReviewOperationUiState,
): ReviewOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return {
    ...state,
    queueRefreshed: true,
  };
}

export function transitionReviewRequestDiscard(
  state: ReviewOperationUiState,
): ReviewOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return {
    ...state,
    discardAcknowledgmentOpen: true,
  };
}

export function transitionReviewCancelDiscard(
  state: ReviewOperationUiState,
): ReviewOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return {
    ...state,
    discardAcknowledgmentOpen: false,
  };
}

export function transitionReviewConfirmDiscard(
  state: ReviewOperationUiState,
): ReviewOperationUiState {
  if (state.phase !== "uncertain_outcome" || !state.discardAcknowledgmentOpen) {
    return state;
  }
  return { phase: "idle" };
}

function isValidConfirmedReviewEnvelope(
  raw: unknown,
  expectedRequestId: string,
): raw is {
  request: {
    requestId: string;
    status: ReviewDecision;
    reviewNotes: string | null;
  };
  idempotentReplay: boolean;
} {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  const req = obj.request as Record<string, unknown> | undefined;
  if (!req || typeof req !== "object") return false;
  return (
    req.requestId === expectedRequestId &&
    (req.status === "APPROVED" || req.status === "REJECTED")
  );
}

/**
 * Submits a validated supervisor review decision to `POST /api/corrections/[requestId]/review`
 * with verified CSRF (`X-Requested-With: hiraiya-web`) and persistent `x-idempotency-key`.
 */
export async function submitCorrectionReview(params: {
  requestId: string;
  payload: ReviewSubmissionPayload;
  idempotencyKey: string;
  fetchImpl?: typeof fetch;
}): Promise<ReviewSubmissionOutcome> {
  const fetchFn = params.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchFn(
      `/api/corrections/${encodeURIComponent(params.requestId)}/review`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          [REVIEW_CSRF_HEADER_NAME]: REVIEW_CSRF_HEADER_VALUE,
          [REVIEW_IDEMPOTENCY_HEADER_NAME]: params.idempotencyKey,
        },
        body: JSON.stringify(params.payload),
      },
    );
  } catch {
    return {
      kind: "uncertain_network",
      message:
        "Could not confirm whether your review decision was saved due to a network interruption. Your original decision and submission key are preserved for safe retry.",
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
      message: "You do not have permission to review this correction request.",
    };
  }
  if (response.status === 429) {
    return {
      kind: "rate_limited",
      message: "Too many review requests right now. Please wait a moment and try again.",
    };
  }
  if (response.status >= 500) {
    return {
      kind: "uncertain_network",
      message:
        "The attendance service returned a temporary error and could not confirm whether your review was saved. Your original decision and submission key are preserved.",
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
          "The server returned a success status, but the response body could not be parsed. Your review may already have been applied—retry with the same key or refresh the queue.",
      };
    }
    return {
      kind: "definitive_error",
      message: "Received an unreadable error response from the server.",
    };
  }

  const errObj = (json as { error?: { code?: unknown; message?: unknown } })?.error;
  const errMsg =
    typeof errObj?.message === "string"
      ? errObj.message
      : "Unable to complete this correction review.";

  if (response.status === 400) {
    return { kind: "validation_error", message: errMsg };
  }
  if (response.status === 409) {
    if (errObj?.code === "IDEMPOTENCY_CONFLICT") {
      return { kind: "idempotency_conflict", message: errMsg };
    }
    return { kind: "conflict", message: errMsg };
  }

  const envelope = json as { ok?: unknown; data?: unknown };
  if (response.ok) {
    if (
      envelope.ok === true &&
      isValidConfirmedReviewEnvelope(envelope.data, params.requestId)
    ) {
      return {
        kind: "confirmed",
        result: {
          requestId: envelope.data.request.requestId,
          status: envelope.data.request.status,
          idempotentReplay: Boolean(envelope.data.idempotentReplay),
          reviewNotes: envelope.data.request.reviewNotes ?? params.payload.reviewNotes,
        },
      };
    }

    return {
      kind: "uncertain_malformed_success",
      message:
        "The server returned a success status, but the confirmation payload was incomplete or mismatched. Your review may already have been saved—retry with the same key or refresh the queue.",
    };
  }

  return { kind: "definitive_error", message: errMsg };
}
