import type { AccountStatus, UserRole } from "@hiraiya/core";

export const ADMIN_USERS_CSRF_HEADER_NAME = "X-Requested-With";
export const ADMIN_USERS_CSRF_HEADER_VALUE = "hiraiya-web";

export const DISCORD_SNOWFLAKE_REGEX = /^\d{17,20}$/;
export const INTERNAL_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface AdminUserItem {
  readonly internId: string;
  readonly discordUserId: string;
  readonly fullName: string;
  readonly email: string | null;
  readonly school: string;
  readonly course: string;
  readonly team: string;
  readonly role: UserRole;
  readonly canEditAttendance: boolean;
  readonly supervisorId: string | null;
  readonly supervisorName: string;
  readonly requiredMinutes: number;
  readonly startDate: string;
  readonly status: AccountStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly updatedAtManila: string;
  readonly revision?: string;
}

export interface EligibleSupervisorOption {
  readonly internId: string;
  readonly fullName: string;
  readonly role: UserRole;
  readonly team: string;
}

export interface AdminUserUpsertPayload {
  readonly internId: string;
  readonly discordUserId: string;
  readonly fullName: string;
  readonly email?: string;
  readonly school: string;
  readonly course: string;
  readonly team: string;
  readonly role: UserRole;
  readonly canEditAttendance: boolean;
  readonly supervisorId?: string;
  readonly supervisorName?: string;
  readonly requiredMinutes: number;
  readonly startDate: string;
  readonly status: AccountStatus;
  readonly expectedRevision?: string;
  readonly expectedUpdatedAt?: string;
}

export interface AdminUserFilterState {
  readonly query: string;
  readonly role: "ALL" | UserRole;
  readonly status: "ALL" | AccountStatus;
  readonly team: string; // "ALL" or team name
  readonly assignment: "ALL" | "ASSIGNED" | "UNASSIGNED";
  readonly supervisorId: string; // "ALL" or supervisor internId
}

export const DEFAULT_ADMIN_USER_FILTERS: AdminUserFilterState = {
  query: "",
  role: "ALL",
  status: "ALL",
  team: "ALL",
  assignment: "ALL",
  supervisorId: "ALL",
};

export type AdminUserMutationMode = "create" | "edit";

export interface PendingAdminUserAttempt {
  readonly mode: AdminUserMutationMode;
  readonly targetInternId: string;
  readonly payload: AdminUserUpsertPayload;
}

export type AdminUserMutationOutcome =
  | {
      readonly kind: "confirmed";
      readonly mode: AdminUserMutationMode;
      readonly internId: string;
      readonly fullName: string;
      readonly role: UserRole;
      readonly status: AccountStatus;
    }
  | { readonly kind: "validation_error"; readonly message: string }
  | { readonly kind: "unauthorized"; readonly message: string }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "not_found"; readonly message: string }
  | { readonly kind: "conflict"; readonly message: string }
  | { readonly kind: "rate_limited"; readonly message: string }
  | { readonly kind: "uncertain_network"; readonly message: string }
  | { readonly kind: "uncertain_malformed_success"; readonly message: string };

export type AdminUserOperationUiState =
  | { readonly phase: "idle" }
  | { readonly phase: "submitting"; readonly activeAttempt: PendingAdminUserAttempt }
  | {
      readonly phase: "confirmed_success";
      readonly mode: AdminUserMutationMode;
      readonly internId: string;
      readonly fullName: string;
      readonly role: UserRole;
      readonly status: AccountStatus;
    }
  | { readonly phase: "definitive_rejection"; readonly message: string }
  | {
      readonly phase: "uncertain_outcome";
      readonly reason: "network" | "malformed_success";
      readonly message: string;
      readonly pendingAttempt: PendingAdminUserAttempt;
      readonly directoryRefreshed: boolean;
      readonly discardAcknowledgmentOpen: boolean;
    };

export function createInitialAdminUserUiState(): AdminUserOperationUiState {
  return { phase: "idle" };
}

export function canEditAdminUserForm(state: AdminUserOperationUiState): boolean {
  return state.phase !== "submitting" && state.phase !== "uncertain_outcome";
}

export function transitionAdminUserStart(
  state: AdminUserOperationUiState,
  attempt: PendingAdminUserAttempt,
): AdminUserOperationUiState {
  if (state.phase === "submitting") return state;
  return { phase: "submitting", activeAttempt: attempt };
}

export function transitionAdminUserOutcome(
  attempt: PendingAdminUserAttempt,
  outcome: AdminUserMutationOutcome,
): AdminUserOperationUiState {
  if (outcome.kind === "confirmed") {
    return {
      phase: "confirmed_success",
      mode: outcome.mode,
      internId: outcome.internId,
      fullName: outcome.fullName,
      role: outcome.role,
      status: outcome.status,
    };
  }
  if (outcome.kind === "uncertain_network") {
    return {
      phase: "uncertain_outcome",
      reason: "network",
      message: outcome.message,
      pendingAttempt: attempt,
      directoryRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  if (outcome.kind === "uncertain_malformed_success") {
    return {
      phase: "uncertain_outcome",
      reason: "malformed_success",
      message: outcome.message,
      pendingAttempt: attempt,
      directoryRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  return { phase: "definitive_rejection", message: outcome.message };
}

export function transitionAdminUserDirectoryRefreshed(
  state: AdminUserOperationUiState,
): AdminUserOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, directoryRefreshed: true };
}

export function transitionAdminUserRequestDiscard(
  state: AdminUserOperationUiState,
): AdminUserOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, discardAcknowledgmentOpen: true };
}

export function transitionAdminUserCancelDiscard(
  state: AdminUserOperationUiState,
): AdminUserOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, discardAcknowledgmentOpen: false };
}

export function transitionAdminUserConfirmDiscard(
  state: AdminUserOperationUiState,
): AdminUserOperationUiState {
  if (state.phase !== "uncertain_outcome" || !state.discardAcknowledgmentOpen) return state;
  return { phase: "idle" };
}

export function filterAdminUsers(
  users: readonly AdminUserItem[],
  filters: AdminUserFilterState,
): AdminUserItem[] {
  const q = filters.query.trim().toLowerCase();

  return users.filter((u) => {
    if (filters.role !== "ALL" && u.role !== filters.role) return false;
    if (filters.status !== "ALL" && u.status !== filters.status) return false;
    if (filters.team !== "ALL" && u.team !== filters.team) return false;
    if (filters.assignment === "ASSIGNED" && (!u.supervisorId || u.role !== "INTERN")) return false;
    if (filters.assignment === "UNASSIGNED" && (Boolean(u.supervisorId) || u.role !== "INTERN")) {
      return false;
    }
    if (filters.supervisorId !== "ALL" && u.supervisorId !== filters.supervisorId) return false;

    if (q.length > 0) {
      const hay = `${u.internId} ${u.fullName} ${u.team} ${u.supervisorName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface AdminUserFormDraft {
  readonly internId: string;
  readonly discordUserId: string;
  readonly fullName: string;
  readonly email: string;
  readonly school: string;
  readonly course: string;
  readonly team: string;
  readonly role: UserRole;
  readonly canEditAttendance: boolean;
  readonly supervisorId: string;
  readonly requiredHours: string;
  readonly startDate: string;
  readonly status: AccountStatus;
  readonly expectedRevision?: string;
  readonly expectedUpdatedAt?: string;
}

export function validateAdminUserDraft(
  draft: AdminUserFormDraft,
  mode: AdminUserMutationMode,
  existingDiscordId?: string,
): { ok: true; payload: AdminUserUpsertPayload } | { ok: false; error: string } {
  const internId = draft.internId.trim();
  if (!INTERNAL_ID_REGEX.test(internId)) {
    return {
      ok: false,
      error: "Internal ID must be 1–64 characters using letters, numbers, hyphens, or underscores.",
    };
  }

  const discordUserId = draft.discordUserId.trim();
  const discordChanged = mode === "create" || discordUserId !== (existingDiscordId ?? "");
  if (!discordUserId) {
    return { ok: false, error: "Discord User ID is required." };
  }
  if (discordChanged && !DISCORD_SNOWFLAKE_REGEX.test(discordUserId)) {
    return {
      ok: false,
      error: "Discord User ID must be a 17–20 digit numeric snowflake string.",
    };
  }

  const fullName = draft.fullName.trim();
  if (fullName.length < 2 || fullName.length > 120) {
    return { ok: false, error: "Full name must be between 2 and 120 characters." };
  }

  const email = draft.email.trim();
  if (email.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Enter a valid email address or leave blank." };
  }

  const school = draft.school.trim();
  if (school.length < 2 || school.length > 160) {
    return { ok: false, error: "School must be between 2 and 160 characters." };
  }

  const course = draft.course.trim();
  if (course.length < 2 || course.length > 160) {
    return { ok: false, error: "Course must be between 2 and 160 characters." };
  }

  const team = draft.team.trim();
  if (team.length < 1 || team.length > 80) {
    return { ok: false, error: "Team must be between 1 and 80 characters." };
  }

  const parsedHours = Number(draft.requiredHours);
  if (!Number.isFinite(parsedHours)) {
    return { ok: false, error: "Required hours must be a valid number." };
  }
  const requiredMinutes = Math.round(parsedHours * 60);
  if (requiredMinutes < 60 || requiredMinutes > 100000) {
    return {
      ok: false,
      error: "Required hours must correspond to 60–100,000 integer minutes (1–1,666 hours).",
    };
  }

  const startDate = draft.startDate.trim();
  if (!ISO_DATE_REGEX.test(startDate)) {
    return { ok: false, error: "Start date must use YYYY-MM-DD format." };
  }

  const supervisorId = draft.supervisorId.trim();
  if (supervisorId && supervisorId === internId) {
    return { ok: false, error: "An account cannot be assigned as its own supervisor." };
  }

  const payload: AdminUserUpsertPayload = {
    internId,
    discordUserId,
    fullName,
    ...(email ? { email } : {}),
    school,
    course,
    team,
    role: draft.role,
    canEditAttendance: draft.canEditAttendance,
    ...(supervisorId ? { supervisorId } : {}),
    requiredMinutes,
    startDate,
    status: draft.status,
  };

  return { ok: true, payload };
}

function isValidUserEnvelope(
  raw: unknown,
  expectedInternId: string,
): raw is {
  user: { internId: string; fullName: string; role: UserRole; status: AccountStatus };
} {
  if (!raw || typeof raw !== "object") return false;
  const user = (raw as Record<string, unknown>).user as Record<string, unknown> | undefined;
  if (!user || typeof user !== "object") return false;
  return (
    user.internId === expectedInternId &&
    typeof user.fullName === "string" &&
    (user.role === "INTERN" || user.role === "SUPERVISOR" || user.role === "ADMIN") &&
    (user.status === "ACTIVE" || user.status === "INACTIVE")
  );
}

/**
 * Submits a validated user create (`POST`) or edit (`PATCH`) to `/api/admin/users`.
 * Note: `/api/admin/users` does not use persistent idempotency keys; uncertain outcomes
 * therefore require directory refresh / reconciliation rather than blind automatic retry.
 */
export async function submitAdminUserMutation(params: {
  mode: AdminUserMutationMode;
  payload: AdminUserUpsertPayload;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<AdminUserMutationOutcome> {
  const fetchFn = params.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    [ADMIN_USERS_CSRF_HEADER_NAME]: ADMIN_USERS_CSRF_HEADER_VALUE,
  };
  if (params.idempotencyKey) {
    headers["x-idempotency-key"] = params.idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetchFn("/api/admin/users", {
      method: params.mode === "create" ? "POST" : "PATCH",
      credentials: "same-origin",
      headers,
      body: JSON.stringify(params.payload),
    });
  } catch {
    return {
      kind: "uncertain_network",
      message:
        "Could not confirm whether this account change was saved due to a network interruption. Refresh the directory before attempting any follow-up change.",
    };
  }

  if (response.status === 401) {
    return { kind: "unauthorized", message: "Your session has expired. Please sign in again." };
  }
  if (response.status === 403) {
    return {
      kind: "forbidden",
      message: "You do not have active Administrator permission to manage accounts.",
    };
  }
  if (response.status === 404) {
    return {
      kind: "not_found",
      message: "The target account could not be found. Refresh the directory to view current accounts.",
    };
  }
  if (response.status === 429) {
    return {
      kind: "rate_limited",
      message: "Too many administrative requests right now. Please wait a moment and try again.",
    };
  }
  if (response.status >= 500) {
    return {
      kind: "uncertain_network",
      message:
        "The service returned a temporary error and could not confirm whether this account change was saved. Refresh the directory to reconcile.",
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
          "The server returned an unreadable success response, so the account update may already have been saved. Refresh the directory to reconcile.",
      };
    }
    return {
      kind: "validation_error",
      message: "Account request could not be processed. Check the submitted fields.",
    };
  }

  const envelope = json as {
    ok?: boolean;
    data?: unknown;
    error?: { code?: string; message?: string };
  };

  if (response.ok) {
    if (envelope?.ok === true && isValidUserEnvelope(envelope.data, params.payload.internId)) {
      return {
        kind: "confirmed",
        mode: params.mode,
        internId: envelope.data.user.internId,
        fullName: envelope.data.user.fullName,
        role: envelope.data.user.role,
        status: envelope.data.user.status,
      };
    }
    return {
      kind: "uncertain_malformed_success",
      message:
        "The server returned an unexpected response shape after accepting the request. Refresh the directory to verify the saved account state.",
    };
  }

  const errMsg =
    typeof envelope?.error?.message === "string" && envelope.error.message.trim().length > 0
      ? envelope.error.message.trim()
      : "Unable to save account changes.";

  if (response.status === 409) {
    return { kind: "conflict", message: errMsg };
  }
  return { kind: "validation_error", message: errMsg };
}
