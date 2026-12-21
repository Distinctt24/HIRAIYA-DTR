import { isValidIsoDate, type HolidayEntry } from "@hiraiya/core";

export type HolidayType = HolidayEntry["type"];

export const ADMIN_HOLIDAYS_CSRF_HEADER_NAME = "X-Requested-With";
export const ADMIN_HOLIDAYS_CSRF_HEADER_VALUE = "hiraiya-web";

export const HOLIDAY_NAME_MAX = 120;
export const HOLIDAY_NOTES_MAX = 300;
export const HOLIDAY_MAX_ENTRIES = 100;

export interface AdminHolidayItem {
  readonly holidayDate: string; // YYYY-MM-DD (date-only, Asia/Manila)
  readonly name: string;
  readonly type: HolidayType; // "OFF" | "WORKING"
  readonly notes: string;
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
  readonly updatedAtManila: string | null;
}

export interface HolidaySaveEntryPayload {
  readonly holidayDate: string;
  readonly name: string;
  readonly type: HolidayType;
  readonly notes?: string;
}

export interface AdminHolidayFilterState {
  readonly query: string;
  readonly year: string; // "ALL" or YYYY
  readonly month: string; // "ALL" or MM ("01"-"12")
  readonly type: "ALL" | HolidayType;
}

export const DEFAULT_ADMIN_HOLIDAY_FILTERS: AdminHolidayFilterState = {
  query: "",
  year: "ALL",
  month: "ALL",
  type: "ALL",
};

export interface HolidayChangeSummary {
  readonly added: readonly AdminHolidayItem[];
  readonly modified: readonly { before: AdminHolidayItem; after: AdminHolidayItem }[];
  readonly removed: readonly AdminHolidayItem[];
  readonly unchangedCount: number;
  readonly hasChanges: boolean;
}

export type HolidaySaveOutcome =
  | { readonly kind: "confirmed"; readonly savedCount: number }
  | { readonly kind: "validation_error"; readonly message: string }
  | { readonly kind: "unauthorized"; readonly message: string }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "conflict"; readonly message: string }
  | { readonly kind: "rate_limited"; readonly message: string }
  | { readonly kind: "uncertain_network"; readonly message: string }
  | { readonly kind: "uncertain_malformed_success"; readonly message: string };

export type HolidayOperationUiState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "submitting";
      readonly submittedEntries: readonly HolidaySaveEntryPayload[];
    }
  | { readonly phase: "confirmed_success"; readonly savedCount: number }
  | { readonly phase: "definitive_rejection"; readonly message: string }
  | {
      readonly phase: "uncertain_outcome";
      readonly reason: "network" | "malformed_success";
      readonly message: string;
      readonly submittedEntries: readonly HolidaySaveEntryPayload[];
      readonly calendarRefreshed: boolean;
      readonly discardAcknowledgmentOpen: boolean;
    };

export function createInitialHolidayUiState(): HolidayOperationUiState {
  return { phase: "idle" };
}

export function canEditHolidayDraft(state: HolidayOperationUiState): boolean {
  return state.phase !== "submitting" && state.phase !== "uncertain_outcome";
}

export function transitionHolidayStart(
  state: HolidayOperationUiState,
  submittedEntries: readonly HolidaySaveEntryPayload[],
): HolidayOperationUiState {
  if (state.phase === "submitting") return state;
  return { phase: "submitting", submittedEntries };
}

export function transitionHolidayOutcome(
  submittedEntries: readonly HolidaySaveEntryPayload[],
  outcome: HolidaySaveOutcome,
): HolidayOperationUiState {
  if (outcome.kind === "confirmed") {
    return { phase: "confirmed_success", savedCount: outcome.savedCount };
  }
  if (outcome.kind === "uncertain_network") {
    return {
      phase: "uncertain_outcome",
      reason: "network",
      message: outcome.message,
      submittedEntries,
      calendarRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  if (outcome.kind === "uncertain_malformed_success") {
    return {
      phase: "uncertain_outcome",
      reason: "malformed_success",
      message: outcome.message,
      submittedEntries,
      calendarRefreshed: false,
      discardAcknowledgmentOpen: false,
    };
  }
  return { phase: "definitive_rejection", message: outcome.message };
}

export function transitionHolidayCalendarRefreshed(
  state: HolidayOperationUiState,
): HolidayOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, calendarRefreshed: true };
}

export function transitionHolidayRequestDiscard(
  state: HolidayOperationUiState,
): HolidayOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, discardAcknowledgmentOpen: true };
}

export function transitionHolidayCancelDiscard(
  state: HolidayOperationUiState,
): HolidayOperationUiState {
  if (state.phase !== "uncertain_outcome") return state;
  return { ...state, discardAcknowledgmentOpen: false };
}

export function transitionHolidayConfirmDiscard(
  state: HolidayOperationUiState,
): HolidayOperationUiState {
  if (state.phase !== "uncertain_outcome" || !state.discardAcknowledgmentOpen) return state;
  return { phase: "idle" };
}

export function filterAdminHolidays(
  holidays: readonly AdminHolidayItem[],
  filters: AdminHolidayFilterState,
): AdminHolidayItem[] {
  const q = filters.query.trim().toLowerCase();
  return holidays.filter((h) => {
    if (filters.year !== "ALL" && !h.holidayDate.startsWith(`${filters.year}-`)) return false;
    if (filters.month !== "ALL" && h.holidayDate.slice(5, 7) !== filters.month) return false;
    if (filters.type !== "ALL" && h.type !== filters.type) return false;
    if (q.length > 0) {
      const hay = `${h.holidayDate} ${h.name} ${h.notes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function computeHolidayChangeSummary(
  saved: readonly AdminHolidayItem[],
  draft: readonly AdminHolidayItem[],
): HolidayChangeSummary {
  const savedMap = new Map(saved.map((h) => [h.holidayDate, h]));
  const draftMap = new Map(draft.map((h) => [h.holidayDate, h]));

  const added: AdminHolidayItem[] = [];
  const modified: { before: AdminHolidayItem; after: AdminHolidayItem }[] = [];
  const removed: AdminHolidayItem[] = [];
  let unchangedCount = 0;

  for (const item of draft) {
    const prev = savedMap.get(item.holidayDate);
    if (!prev) {
      added.push(item);
    } else if (
      prev.name.trim() !== item.name.trim() ||
      prev.type !== item.type ||
      prev.notes.trim() !== item.notes.trim()
    ) {
      modified.push({ before: prev, after: item });
    } else {
      unchangedCount += 1;
    }
  }

  for (const prev of saved) {
    if (!draftMap.has(prev.holidayDate)) {
      removed.push(prev);
    }
  }

  return {
    added,
    modified,
    removed,
    unchangedCount,
    hasChanges: added.length > 0 || modified.length > 0 || removed.length > 0,
  };
}

export function validateHolidayDraftEntry(
  entry: { holidayDate: string; name: string; type: HolidayType; notes: string },
  existingDraft: readonly AdminHolidayItem[],
  editingOriginalDate: string | null,
): { ok: true; item: AdminHolidayItem } | { ok: false; error: string } {
  const date = entry.holidayDate.trim();
  if (!isValidIsoDate(date)) {
    return { ok: false, error: "Provide a valid calendar date in YYYY-MM-DD format." };
  }
  const duplicate = existingDraft.find(
    (h) => h.holidayDate === date && h.holidayDate !== editingOriginalDate,
  );
  if (duplicate) {
    return { ok: false, error: `A holiday already exists for ${date} (${duplicate.name}).` };
  }

  const name = entry.name.trim();
  if (name.length < 1 || name.length > HOLIDAY_NAME_MAX) {
    return {
      ok: false,
      error: `Holiday name must be between 1 and ${HOLIDAY_NAME_MAX} characters.`,
    };
  }

  if (entry.type !== "OFF" && entry.type !== "WORKING") {
    return { ok: false, error: "Holiday classification must be OFF or WORKING." };
  }

  const notes = entry.notes.trim();
  if (notes.length > HOLIDAY_NOTES_MAX) {
    return { ok: false, error: `Notes cannot exceed ${HOLIDAY_NOTES_MAX} characters.` };
  }

  if (editingOriginalDate === null && existingDraft.length >= HOLIDAY_MAX_ENTRIES) {
    return {
      ok: false,
      error: `Holiday calendar cannot exceed ${HOLIDAY_MAX_ENTRIES} entries.`,
    };
  }

  return {
    ok: true,
    item: {
      holidayDate: date,
      name,
      type: entry.type,
      notes,
      updatedBy: null,
      updatedAt: null,
      updatedAtManila: null,
    },
  };
}

export function toHolidaySavePayload(
  draft: readonly AdminHolidayItem[],
): HolidaySaveEntryPayload[] {
  return [...draft]
    .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate))
    .map((h) => ({
      holidayDate: h.holidayDate,
      name: h.name.trim(),
      type: h.type,
      ...(h.notes.trim() ? { notes: h.notes.trim() } : {}),
    }));
}

export function doesCalendarMatchSubmitted(
  authoritative: readonly AdminHolidayItem[],
  submitted: readonly HolidaySaveEntryPayload[],
): boolean {
  if (authoritative.length !== submitted.length) return false;
  const authSorted = [...authoritative].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
  const subSorted = [...submitted].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
  for (let i = 0; i < authSorted.length; i++) {
    const a = authSorted[i]!;
    const s = subSorted[i]!;
    if (
      a.holidayDate !== s.holidayDate ||
      a.name.trim() !== s.name.trim() ||
      a.type !== s.type ||
      a.notes.trim() !== (s.notes ?? "").trim()
    ) {
      return false;
    }
  }
  return true;
}

export async function submitSaveHolidays(params: {
  holidays: readonly HolidaySaveEntryPayload[];
  expectedCalendarVersion?: string;
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<HolidaySaveOutcome> {
  const fetchFn = params.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    [ADMIN_HOLIDAYS_CSRF_HEADER_NAME]: ADMIN_HOLIDAYS_CSRF_HEADER_VALUE,
  };
  if (params.idempotencyKey) {
    headers["x-idempotency-key"] = params.idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetchFn("/api/admin/holidays", {
      method: "PUT",
      credentials: "same-origin",
      headers,
      body: JSON.stringify({
        holidays: params.holidays,
        ...(params.expectedCalendarVersion
          ? { expectedCalendarVersion: params.expectedCalendarVersion }
          : {}),
      }),
    });
  } catch {
    return {
      kind: "uncertain_network",
      message:
        "Could not confirm whether the holiday calendar was saved due to a network interruption. Refresh the calendar to reconcile before making additional changes.",
    };
  }

  if (response.status === 401) {
    return { kind: "unauthorized", message: "Your session has expired. Please sign in again." };
  }
  if (response.status === 403) {
    return {
      kind: "forbidden",
      message: "Active Administrator permission is required to save the holiday calendar.",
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
        "The service returned a temporary error and could not confirm whether the holiday calendar was saved. Refresh the calendar to reconcile.",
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
          "The server returned an unreadable success response, so your calendar save may already have persisted. Refresh the calendar to verify.",
      };
    }
    return {
      kind: "validation_error",
      message: "Holiday calendar save failed validation. Check your entries and try again.",
    };
  }

  const envelope = json as {
    ok?: boolean;
    data?: { holidays?: unknown[] };
    error?: { message?: string };
  };

  if (response.ok) {
    if (envelope?.ok === true && Array.isArray(envelope.data?.holidays)) {
      return { kind: "confirmed", savedCount: envelope.data.holidays.length };
    }
    return {
      kind: "uncertain_malformed_success",
      message:
        "The server returned an unexpected response format after accepting the save. Refresh the calendar to reconcile.",
    };
  }

  const errMsg =
    typeof envelope?.error?.message === "string" && envelope.error.message.trim().length > 0
      ? envelope.error.message.trim()
      : "Unable to save the holiday calendar.";

  if (response.status === 409) {
    return { kind: "conflict", message: errMsg };
  }
  return { kind: "validation_error", message: errMsg };
}
