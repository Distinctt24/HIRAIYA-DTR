"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Edit3,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DEFAULT_ADMIN_HOLIDAY_FILTERS,
  HOLIDAY_NAME_MAX,
  HOLIDAY_NOTES_MAX,
  canEditHolidayDraft,
  computeHolidayChangeSummary,
  createInitialHolidayUiState,
  doesCalendarMatchSubmitted,
  filterAdminHolidays,
  submitSaveHolidays,
  toHolidaySavePayload,
  transitionHolidayCalendarRefreshed,
  transitionHolidayCancelDiscard,
  transitionHolidayConfirmDiscard,
  transitionHolidayOutcome,
  transitionHolidayRequestDiscard,
  transitionHolidayStart,
  validateHolidayDraftEntry,
  type AdminHolidayFilterState,
  type AdminHolidayItem,
  type HolidayOperationUiState,
  type HolidayType,
} from "@/lib/admin/holidays";

export interface AdminHolidaysManagerProps {
  readonly savedHolidays: readonly AdminHolidayItem[];
  readonly calendarVersion: string;
  readonly availableYears: readonly string[];
}

const MONTH_OPTIONS = [
  { value: "ALL", label: "All Months" },
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

export function AdminHolidaysManager({
  savedHolidays,
  calendarVersion,
  availableYears,
}: AdminHolidaysManagerProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);

  // Full calendar draft is strictly decoupled from active filters so filtering can NEVER delete records
  const [draftHolidays, setDraftHolidays] = useState<AdminHolidayItem[]>(() => [...savedHolidays]);
  const [filters, setFilters] = useState<AdminHolidayFilterState>(DEFAULT_ADMIN_HOLIDAY_FILTERS);
  const [uiState, setUiState] = useState<HolidayOperationUiState>(createInitialHolidayUiState);

  // Inline Add / Edit entry form
  const [entryFormOpen, setEntryFormOpen] = useState(false);
  const [editingOriginalDate, setEditingOriginalDate] = useState<string | null>(null);
  const [entryDate, setEntryDate] = useState("");
  const [entryName, setEntryName] = useState("");
  const [entryType, setEntryType] = useState<HolidayType>("OFF");
  const [entryNotes, setEntryNotes] = useState("");
  const [entryError, setEntryError] = useState<string | null>(null);

  // Save confirmation drawer
  const [saveConfirmOpen, setSaveConfirmOpen] = useState(false);

  const isLocked = !canEditHolidayDraft(uiState);
  const changeSummary = useMemo(
    () => computeHolidayChangeSummary(savedHolidays, draftHolidays),
    [savedHolidays, draftHolidays],
  );
  const filteredDraft = useMemo(
    () => filterAdminHolidays(draftHolidays, filters),
    [draftHolidays, filters],
  );

  const dynamicYears = useMemo(() => {
    const s = new Set(availableYears);
    for (const h of draftHolidays) s.add(h.holidayDate.slice(0, 4));
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [availableYears, draftHolidays]);

  const hasActiveFilters =
    filters.query.trim().length > 0 ||
    filters.year !== "ALL" ||
    filters.month !== "ALL" ||
    filters.type !== "ALL";

  function openAddEntry() {
    if (isLocked) return;
    setEntryFormOpen(true);
    setEditingOriginalDate(null);
    setEntryDate("");
    setEntryName("");
    setEntryType("OFF");
    setEntryNotes("");
    setEntryError(null);
    setSaveConfirmOpen(false);
  }

  function openEditEntry(item: AdminHolidayItem) {
    if (isLocked) return;
    setEntryFormOpen(true);
    setEditingOriginalDate(item.holidayDate);
    setEntryDate(item.holidayDate);
    setEntryName(item.name);
    setEntryType(item.type);
    setEntryNotes(item.notes);
    setEntryError(null);
    setSaveConfirmOpen(false);
  }

  function handleApplyEntryToDraft() {
    setEntryError(null);
    const validated = validateHolidayDraftEntry(
      { holidayDate: entryDate, name: entryName, type: entryType, notes: entryNotes },
      draftHolidays,
      editingOriginalDate,
    );
    if (!validated.ok) {
      setEntryError(validated.error);
      return;
    }

    setDraftHolidays((prev) => {
      const next = prev.filter((h) => h.holidayDate !== editingOriginalDate);
      const existingSaved = savedHolidays.find(
        (s) => s.holidayDate === validated.item.holidayDate,
      );
      next.push({
        ...validated.item,
        updatedBy: existingSaved?.updatedBy ?? null,
        updatedAt: existingSaved?.updatedAt ?? null,
        updatedAtManila: existingSaved?.updatedAtManila ?? null,
      });
      return next.sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
    });
    setEntryFormOpen(false);
    setEditingOriginalDate(null);
  }

  function handleRemoveFromDraft(holidayDate: string) {
    if (isLocked) return;
    setDraftHolidays((prev) => prev.filter((h) => h.holidayDate !== holidayDate));
    setSaveConfirmOpen(false);
  }

  function handleResetDraft() {
    if (isLocked) return;
    setDraftHolidays([...savedHolidays]);
    setEntryFormOpen(false);
    setSaveConfirmOpen(false);
    setEntryError(null);
  }

  async function handleConfirmSaveCalendar() {
    if (inFlightRef.current || !changeSummary.hasChanges) return;
    const payload = toHolidaySavePayload(draftHolidays);
    inFlightRef.current = true;
    setUiState((prev) => transitionHolidayStart(prev, payload));

    try {
      const outcome = await submitSaveHolidays({
        holidays: payload,
        expectedCalendarVersion: calendarVersion,
        idempotencyKey:
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? `adm-hol-${crypto.randomUUID()}`
            : undefined,
      });
      setUiState(transitionHolidayOutcome(payload, outcome));
      if (outcome.kind === "confirmed") {
        setSaveConfirmOpen(false);
        router.refresh();
      }
    } finally {
      inFlightRef.current = false;
    }
  }

  const isWipingEntireCalendar = savedHolidays.length > 0 && draftHolidays.length === 0;

  return (
    <div className="space-y-5">
      {/* Live Feedback & Uncertain-Outcome Reconciliation */}
      <div aria-live="polite" className="space-y-3">
        {uiState.phase === "confirmed_success" && (
          <AlertBanner variant="success" title="Holiday calendar saved">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                Saved <strong>{uiState.savedCount}</strong> holiday record(s) to authoritative
                storage. Existing unchanged holiday metadata was preserved.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUiState(createInitialHolidayUiState())}
              >
                Dismiss
              </Button>
            </div>
          </AlertBanner>
        )}

        {uiState.phase === "definitive_rejection" && (
          <AlertBanner variant="danger" title="Holiday calendar save rejected">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>{uiState.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUiState(createInitialHolidayUiState())}
              >
                Dismiss
              </Button>
            </div>
          </AlertBanner>
        )}

        {uiState.phase === "uncertain_outcome" && (
          <AlertBanner
            variant="warning"
            title="Holiday calendar save unconfirmed — reconcile before retrying"
          >
            <div className="space-y-3">
              <p>{uiState.message}</p>
              <p className="text-xs text-ink-secondary">
                Because <code>PUT /api/admin/holidays</code> replaces the full calendar without a
                persistent idempotency key, automatic retry is disabled. Refresh the calendar to
                check whether the authoritative dataset matches your submitted draft (
                {uiState.submittedEntries.length} entries).
              </p>
              {uiState.calendarRefreshed && (
                <p className="text-xs font-medium text-brand-slate">
                  Authoritative calendar refreshed:{" "}
                  {doesCalendarMatchSubmitted(savedHolidays, uiState.submittedEntries)
                    ? "Matches your submitted draft — changes are saved."
                    : "Does not match your submitted draft yet."}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    router.refresh();
                    setUiState((prev) => transitionHolidayCalendarRefreshed(prev));
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Refresh Calendar</span>
                </Button>
                {!uiState.discardAcknowledgmentOpen ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setUiState((prev) => transitionHolidayRequestDiscard(prev))}
                  >
                    Discard Unresolved Notice
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-status-warning-border bg-surface-card px-3 py-1.5 text-xs">
                    <span className="font-medium text-ink-primary">
                      Confirm you have reconciled the refreshed calendar?
                    </span>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => setUiState((prev) => transitionHolidayConfirmDiscard(prev))}
                    >
                      Confirm Discard
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setUiState((prev) => transitionHolidayCancelDiscard(prev))}
                    >
                      Keep Open
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </AlertBanner>
        )}
      </div>

      {/* Draft Status & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
          <Badge variant={changeSummary.hasChanges ? "warning" : "info"}>
            {changeSummary.hasChanges ? "Unsaved Draft Changes" : "Saved Calendar"}
          </Badge>
          <span>
            Authoritative: <strong className="text-ink-primary">{savedHolidays.length}</strong> ·
            Draft: <strong className="text-ink-primary">{draftHolidays.length}</strong>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={isLocked} onClick={openAddEntry}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Holiday to Draft</span>
          </Button>
          {changeSummary.hasChanges && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isLocked}
                onClick={handleResetDraft}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset Draft</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={isLocked}
                onClick={() => {
                  setEntryFormOpen(false);
                  setSaveConfirmOpen(true);
                }}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Review &amp; Save Calendar</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Inline Add / Edit Holiday Entry Form (Mutates local draft ONLY) */}
      {entryFormOpen && (
        <Card className="border-brand-slate/40">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">
                  {editingOriginalDate
                    ? `Edit Draft Holiday · ${editingOriginalDate}`
                    : "Add Holiday to Draft"}
                </CardTitle>
                <CardDescription>
                  Changes apply to your local draft only until you confirm and save the calendar.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Close holiday entry form"
                onClick={() => setEntryFormOpen(false)}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <FormField
                id="hol-entry-date"
                label="Holiday Date (Asia/Manila)"
                required
                description="Date-only YYYY-MM-DD."
              >
                <Input
                  id="hol-entry-date"
                  type="date"
                  value={entryDate}
                  disabled={isLocked}
                  onChange={(e) => setEntryDate(e.target.value)}
                />
              </FormField>

              <FormField id="hol-entry-name" label="Holiday Name" required className="lg:col-span-2">
                <Input
                  id="hol-entry-name"
                  type="text"
                  maxLength={HOLIDAY_NAME_MAX}
                  value={entryName}
                  disabled={isLocked}
                  onChange={(e) => setEntryName(e.target.value)}
                  placeholder="e.g. Independence Day"
                />
              </FormField>

              <FormField id="hol-entry-type" label="Classification" required>
                <Select
                  id="hol-entry-type"
                  value={entryType}
                  disabled={isLocked}
                  onChange={(e) => setEntryType(e.target.value as HolidayType)}
                >
                  <option value="OFF">OFF — Non-Working Holiday</option>
                  <option value="WORKING">WORKING — Special Working Day</option>
                </Select>
              </FormField>
            </div>

            <FormField
              id="hol-entry-notes"
              label="Notes (Optional)"
              description={`Up to ${HOLIDAY_NOTES_MAX} characters.`}
            >
              <Input
                id="hol-entry-notes"
                type="text"
                maxLength={HOLIDAY_NOTES_MAX}
                value={entryNotes}
                disabled={isLocked}
                onChange={(e) => setEntryNotes(e.target.value)}
                placeholder="Proclamation reference or operational note"
              />
            </FormField>

            {entryError && (
              <p role="alert" className="text-xs font-medium text-status-danger-text">
                {entryError}
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEntryFormOpen(false)}>
                Cancel
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={handleApplyEntryToDraft}>
                Apply to Draft
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Save Confirmation Panel with Full Change Summary */}
      {saveConfirmOpen && changeSummary.hasChanges && (
        <Card className="border-brand-orange/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Confirm Full Holiday Calendar Save</CardTitle>
            <CardDescription>
              <code>PUT /api/admin/holidays</code> replaces the stored holiday table with your
              complete draft ({draftHolidays.length} total entries, including records outside your
              current filter).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="grid gap-2 sm:grid-cols-4 rounded-md border border-surface-border bg-surface-secondary p-3 tabular-nums">
              <div>
                <span className="text-ink-muted">Added:</span>{" "}
                <strong className="text-ink-primary">{changeSummary.added.length}</strong>
              </div>
              <div>
                <span className="text-ink-muted">Modified:</span>{" "}
                <strong className="text-ink-primary">{changeSummary.modified.length}</strong>
              </div>
              <div>
                <span className="text-ink-muted">Removed:</span>{" "}
                <strong className="text-status-danger-text">{changeSummary.removed.length}</strong>
              </div>
              <div>
                <span className="text-ink-muted">Unchanged:</span>{" "}
                <strong className="text-ink-primary">{changeSummary.unchangedCount}</strong>
              </div>
            </div>

            {isWipingEntireCalendar && (
              <div className="flex items-start gap-2 rounded-md border border-status-danger-border bg-status-danger-bg p-3 text-status-danger-text">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p>
                  <strong>Warning:</strong> Your draft contains 0 holidays. Confirming will clear
                  all {savedHolidays.length} existing holiday records.
                </p>
              </div>
            )}

            <div className="flex items-start gap-2 rounded-md border border-surface-border bg-surface-secondary p-3 text-ink-secondary">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
              <p>
                Saving the holiday calendar does not immediately recalculate past Daily Summaries.
                However, any subsequent attendance recalculation for an intern reads the updated
                holiday list under POL-08 — adding an <code>OFF</code> holiday on a past date can
                retroactively reduce unapproved <code>COMPLETED</code> credit on that date during a
                later recalculation.
              </p>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uiState.phase === "submitting"}
                onClick={() => setSaveConfirmOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={isWipingEntireCalendar ? "danger" : "primary"}
                size="sm"
                disabled={uiState.phase === "submitting"}
                onClick={() => void handleConfirmSaveCalendar()}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {uiState.phase === "submitting" ? "Saving Calendar…" : "Confirm & Save Calendar"}
                </span>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* In-Memory Filter Bar */}
      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <FormField id="hol-filter-q" label="Search Holiday">
              <Input
                id="hol-filter-q"
                type="search"
                value={filters.query}
                onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
                placeholder="Name, date, or notes…"
              />
            </FormField>

            <FormField id="hol-filter-year" label="Year">
              <Select
                id="hol-filter-year"
                value={filters.year}
                onChange={(e) => setFilters((f) => ({ ...f, year: e.target.value }))}
              >
                <option value="ALL">All Years</option>
                {dynamicYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField id="hol-filter-month" label="Month">
              <Select
                id="hol-filter-month"
                value={filters.month}
                onChange={(e) => setFilters((f) => ({ ...f, month: e.target.value }))}
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField id="hol-filter-type" label="Classification">
              <Select
                id="hol-filter-type"
                value={filters.type}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    type: e.target.value as AdminHolidayFilterState["type"],
                  }))
                }
              >
                <option value="ALL">All Classifications</option>
                <option value="OFF">OFF (Non-Working)</option>
                <option value="WORKING">WORKING (Working Holiday)</option>
              </Select>
            </FormField>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
            <span>
              Showing <strong className="text-ink-primary">{filteredDraft.length}</strong> of{" "}
              <strong className="text-ink-primary">{draftHolidays.length}</strong> holiday(s) in
              draft
            </span>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFilters(DEFAULT_ADMIN_HOLIDAY_FILTERS)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset Filters</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Responsive Holiday Directory Table */}
      {filteredDraft.length === 0 ? (
        <EmptyState
          icon={<Calendar className="h-5 w-5" aria-hidden="true" />}
          title={draftHolidays.length === 0 ? "No holidays in calendar" : "No matching holidays"}
          description={
            draftHolidays.length === 0
              ? "Add a holiday entry to the draft above to configure non-working or working dates."
              : "Adjust or reset your filters to inspect other holiday dates."
          }
        />
      ) : (
        <TableContainer aria-label="Configured holiday calendar">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date (Manila)</TableHead>
                <TableHead>Holiday Name</TableHead>
                <TableHead>Classification</TableHead>
                <TableHead>Notes</TableHead>
                <TableHead>Last Updated</TableHead>
                <TableHead className="text-right">Draft Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredDraft.map((h) => (
                <TableRow key={h.holidayDate}>
                  <TableCell className="font-medium whitespace-nowrap tabular-nums">
                    {h.holidayDate}
                  </TableCell>
                  <TableCell className="font-medium text-ink-primary">{h.name}</TableCell>
                  <TableCell>
                    <Badge variant={h.type === "OFF" ? "warning" : "info"}>
                      {h.type === "OFF" ? "OFF · Non-Working" : "WORKING · Working"}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-xs break-words text-xs text-ink-secondary">
                    {h.notes || "—"}
                  </TableCell>
                  <TableCell className="text-[11px] tabular-nums text-ink-muted whitespace-nowrap">
                    {h.updatedAtManila
                      ? `${h.updatedAtManila}${h.updatedBy ? ` · ${h.updatedBy}` : ""}`
                      : "Unsaved draft"}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isLocked}
                        onClick={() => openEditEntry(h)}
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isLocked}
                        aria-label={`Remove ${h.name} (${h.holidayDate}) from draft`}
                        onClick={() => handleRemoveFromDraft(h.holidayDate)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-status-danger-text" aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </div>
  );
}
