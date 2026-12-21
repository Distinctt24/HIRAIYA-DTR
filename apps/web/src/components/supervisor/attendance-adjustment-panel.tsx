"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { DailySummary } from "@hiraiya/core";
import { formatMinutesAsDuration } from "@hiraiya/core";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AttendanceStatusBadge } from "@/components/ui/status-badge";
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
  ADJUSTMENT_REASON_MAX,
  ADJUSTMENT_REASON_MIN,
  ADJUSTMENT_REMARKS_MAX,
  buildManilaIsoTimestamp,
  canEditAdjustmentForm,
  createInitialAdjustmentUiState,
  extractManilaDateAndTime,
  formatAdjustmentActionLabel,
  generateAdjustmentIdempotencyKey,
  getAvailableActionsForSession,
  submitAddSession,
  submitPatchSession,
  transitionAdjustmentCancelDiscard,
  transitionAdjustmentConfirmDiscard,
  transitionAdjustmentOutcome,
  transitionAdjustmentRecordRefreshed,
  transitionAdjustmentRequestDiscard,
  transitionAdjustmentStart,
  validateAdjustmentReason,
  validateAdjustmentRemarks,
  type AdjustableSessionContext,
  type AdjustmentOperationUiState,
  type PatchAdjustmentActionType,
  type PatchSessionPayload,
  type PendingAdjustmentAttempt,
} from "@/lib/attendance/adjustment";

export interface SupervisorDayRow {
  readonly summary: DailySummary;
  readonly formattedDate: string;
  readonly sessions: readonly AdjustableSessionContext[];
}

export interface AttendanceAdjustmentPanelProps {
  readonly internId: string;
  readonly internName: string;
  readonly defaultManilaDate: string;
  readonly days: readonly SupervisorDayRow[];
  readonly unresolvedOrphanSessions: readonly AdjustableSessionContext[];
}

function getActionConsequenceText(action: PatchAdjustmentActionType): {
  warning: string;
  destructive: boolean;
} {
  switch (action) {
    case "EDIT_SESSION":
      return {
        warning:
          "Updates this session's date, timestamps, and/or remarks while preserving original recorded timestamps. Daily summaries and cumulative internship progress will be recalculated server-side.",
        destructive: false,
      };
    case "RESOLVE_FLAGGED":
      return {
        warning:
          "Records an audited Time Out for this open/flagged session, marks it ADJUSTED, unblocks future Discord Time In, and recalculates daily and cumulative credited hours.",
        destructive: false,
      };
    case "APPROVE_NON_WORKING_DAY":
      return {
        warning:
          "Approves this weekend/holiday session as ADJUSTED so its duration is included in the daily break/cap calculation and cumulative internship progress.",
        destructive: false,
      };
    case "REJECT_NON_WORKING_DAY":
      return {
        warning:
          "Rejects this weekend/holiday session (0 credited minutes). The historical record is preserved for audit and will not count toward internship hours.",
        destructive: true,
      };
    case "VOID_SESSION":
      return {
        warning:
          "Marks this session VOIDED (0 credited minutes) and removes it from daily summaries and cumulative hours. The historical record is preserved and cannot be deleted.",
        destructive: true,
      };
  }
}

export function AttendanceAdjustmentPanel({
  internId,
  internName,
  defaultManilaDate,
  days,
  unresolvedOrphanSessions,
}: AttendanceAdjustmentPanelProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);

  const [uiState, setUiState] = useState<AdjustmentOperationUiState>(
    createInitialAdjustmentUiState,
  );

  // Add Missing Session form state
  const [addOpen, setAddOpen] = useState(false);
  const [addDate, setAddDate] = useState(defaultManilaDate);
  const [addStartTime, setAddStartTime] = useState("09:00");
  const [addEndDate, setAddEndDate] = useState(defaultManilaDate);
  const [addEndTime, setAddEndTime] = useState("18:00");
  const [addRemarks, setAddRemarks] = useState("");
  const [addReason, setAddReason] = useState("");
  const [addConfirmStep, setAddConfirmStep] = useState(false);
  const [addFieldError, setAddFieldError] = useState<string | null>(null);

  // Per-session adjustment editor state (one active session editor at a time)
  const [editingSession, setEditingSession] = useState<AdjustableSessionContext | null>(null);
  const [selectedAction, setSelectedAction] = useState<PatchAdjustmentActionType>("EDIT_SESSION");
  const [editDate, setEditDate] = useState("");
  const [editStartDate, setEditStartDate] = useState("");
  const [editStartTime, setEditStartTime] = useState("");
  const [editEndDate, setEditEndDate] = useState("");
  const [editEndTime, setEditEndTime] = useState("");
  const [editRemarks, setEditRemarks] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editConfirmStep, setEditConfirmStep] = useState(false);
  const [editFieldError, setEditFieldError] = useState<string | null>(null);

  const isGlobalLocked = uiState.phase === "submitting" || uiState.phase === "uncertain_outcome";

  function openAddForm() {
    if (isGlobalLocked) return;
    setEditingSession(null);
    setAddOpen(true);
    setAddDate(defaultManilaDate);
    setAddStartTime("09:00");
    setAddEndDate(defaultManilaDate);
    setAddEndTime("18:00");
    setAddRemarks("");
    setAddReason("");
    setAddConfirmStep(false);
    setAddFieldError(null);
    if (uiState.phase !== "idle") setUiState(createInitialAdjustmentUiState());
  }

  function openSessionEditor(
    session: AdjustableSessionContext,
    initialAction?: PatchAdjustmentActionType,
  ) {
    if (isGlobalLocked) return;
    const available = getAvailableActionsForSession(session.status, session.endTimestamp !== null);
    if (available.length === 0) return;

    const chosen = initialAction && available.includes(initialAction) ? initialAction : available[0]!;
    const startParts = extractManilaDateAndTime(session.startTimestamp);
    const endParts = session.endTimestamp ? extractManilaDateAndTime(session.endTimestamp) : null;

    setAddOpen(false);
    setEditingSession(session);
    setSelectedAction(chosen);
    setEditDate(session.attendanceDate);
    setEditStartDate(startParts?.dateYmd ?? session.attendanceDate);
    setEditStartTime(startParts?.timeHm ?? "09:00");
    setEditEndDate(endParts?.dateYmd ?? session.attendanceDate);
    setEditEndTime(endParts?.timeHm ?? "18:00");
    setEditRemarks(session.remarks);
    setEditReason("");
    setEditConfirmStep(false);
    setEditFieldError(null);
    if (uiState.phase !== "idle") setUiState(createInitialAdjustmentUiState());
  }

  async function executeAttempt(attempt: PendingAdjustmentAttempt) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setUiState((prev) => transitionAdjustmentStart(prev, attempt));

    try {
      const outcome =
        attempt.kind === "ADD_SESSION"
          ? await submitAddSession({
              payload: attempt.payload,
              idempotencyKey: attempt.idempotencyKey,
            })
          : await submitPatchSession({
              sessionId: attempt.sessionId,
              payload: attempt.payload,
              idempotencyKey: attempt.idempotencyKey,
            });

      setUiState(transitionAdjustmentOutcome(attempt, outcome));

      if (outcome.kind === "confirmed") {
        setAddOpen(false);
        setAddConfirmStep(false);
        setEditingSession(null);
        setEditConfirmStep(false);
        router.refresh();
      }
    } finally {
      inFlightRef.current = false;
    }
  }

  function handleValidateAddForConfirm() {
    setAddFieldError(null);
    const startIso = buildManilaIsoTimestamp(addDate, addStartTime);
    const endIso = buildManilaIsoTimestamp(addEndDate, addEndTime);
    if (!startIso || !endIso) {
      setAddFieldError("Provide valid Asia/Manila start and end dates/times.");
      return;
    }
    if (Date.parse(endIso) <= Date.parse(startIso)) {
      setAddFieldError("End timestamp must be strictly after start timestamp.");
      return;
    }
    const remarksCheck = validateAdjustmentRemarks(addRemarks);
    if (!remarksCheck.ok) {
      setAddFieldError(remarksCheck.error);
      return;
    }
    const reasonCheck = validateAdjustmentReason(addReason);
    if (!reasonCheck.ok) {
      setAddFieldError(reasonCheck.error);
      return;
    }
    setAddConfirmStep(true);
  }

  async function handleConfirmAddSubmit() {
    const startIso = buildManilaIsoTimestamp(addDate, addStartTime);
    const endIso = buildManilaIsoTimestamp(addEndDate, addEndTime);
    const remarksCheck = validateAdjustmentRemarks(addRemarks);
    const reasonCheck = validateAdjustmentReason(addReason);
    if (!startIso || !endIso || !remarksCheck.ok || !reasonCheck.ok) {
      setAddConfirmStep(false);
      return;
    }
    await executeAttempt({
      operationKey: "ADD_SESSION",
      kind: "ADD_SESSION",
      payload: {
        internId,
        attendanceDate: addDate.trim(),
        startTimestamp: startIso,
        endTimestamp: endIso,
        remarks: remarksCheck.trimmed || undefined,
        reason: reasonCheck.trimmed,
      },
      idempotencyKey: generateAdjustmentIdempotencyKey(),
    });
  }

  function buildValidatedPatchPayload(): PatchSessionPayload | null {
    if (!editingSession) return null;
    const remarksCheck = validateAdjustmentRemarks(editRemarks);
    if (!remarksCheck.ok) {
      setEditFieldError(remarksCheck.error);
      return null;
    }
    const reasonCheck = validateAdjustmentReason(editReason);
    if (!reasonCheck.ok) {
      setEditFieldError(reasonCheck.error);
      return null;
    }

    if (selectedAction === "EDIT_SESSION") {
      const startIso = buildManilaIsoTimestamp(editStartDate, editStartTime);
      const endIso = buildManilaIsoTimestamp(editEndDate, editEndTime);
      if (!startIso || !endIso) {
        setEditFieldError("Provide valid Asia/Manila start and end dates/times.");
        return null;
      }
      if (Date.parse(endIso) <= Date.parse(startIso)) {
        setEditFieldError("End timestamp must be strictly after start timestamp.");
        return null;
      }
      return {
        internId,
        actionType: "EDIT_SESSION",
        attendanceDate: editDate.trim(),
        startTimestamp: startIso,
        endTimestamp: endIso,
        status: "ADJUSTED",
        remarks: remarksCheck.trimmed,
        reason: reasonCheck.trimmed,
      };
    }

    if (selectedAction === "RESOLVE_FLAGGED") {
      const endIso = buildManilaIsoTimestamp(editEndDate, editEndTime);
      if (!endIso) {
        setEditFieldError("Provide a valid Asia/Manila Time Out date and time.");
        return null;
      }
      if (Date.parse(endIso) <= Date.parse(editingSession.startTimestamp)) {
        setEditFieldError("Resolved Time Out must be strictly after the recorded Time In.");
        return null;
      }
      return {
        internId,
        actionType: "RESOLVE_FLAGGED",
        endTimestamp: endIso,
        status: "ADJUSTED",
        remarks: remarksCheck.trimmed,
        reason: reasonCheck.trimmed,
      };
    }

    if (selectedAction === "APPROVE_NON_WORKING_DAY") {
      return {
        internId,
        actionType: "APPROVE_NON_WORKING_DAY",
        status: "ADJUSTED",
        remarks: remarksCheck.trimmed,
        reason: reasonCheck.trimmed,
      };
    }

    if (selectedAction === "REJECT_NON_WORKING_DAY") {
      return {
        internId,
        actionType: "REJECT_NON_WORKING_DAY",
        status: "REJECTED",
        remarks: remarksCheck.trimmed,
        reason: reasonCheck.trimmed,
      };
    }

    return {
      internId,
      actionType: "VOID_SESSION",
      status: "VOIDED",
      remarks: remarksCheck.trimmed,
      reason: reasonCheck.trimmed,
    };
  }

  function handleValidatePatchForConfirm() {
    setEditFieldError(null);
    const payload = buildValidatedPatchPayload();
    if (!payload) return;
    setEditConfirmStep(true);
  }

  async function handleConfirmPatchSubmit() {
    if (!editingSession) return;
    const payload = buildValidatedPatchPayload();
    if (!payload) {
      setEditConfirmStep(false);
      return;
    }
    await executeAttempt({
      operationKey: editingSession.sessionId,
      kind: selectedAction,
      sessionId: editingSession.sessionId,
      payload,
      idempotencyKey: generateAdjustmentIdempotencyKey(),
    });
  }

  function renderSessionRow(s: AdjustableSessionContext) {
    const actions = getAvailableActionsForSession(s.status, s.endTimestamp !== null);
    const isBeingEdited = editingSession?.sessionId === s.sessionId;
    return (
      <div key={s.sessionId} className="space-y-2 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <span className="font-semibold tabular-nums text-ink-primary">
              {s.startDisplayManila} – {s.endDisplayManila ?? "Open"} ({s.durationDisplay})
            </span>
            <p className="font-mono text-[11px] text-ink-muted">
              {s.sessionId} · Date: {s.attendanceDate}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <AttendanceStatusBadge status={s.status} showTooltip={false} />
            <Badge variant="cream">{s.sourceLabel}</Badge>
            {actions.length > 0 && (
              <Button
                type="button"
                variant={isBeingEdited ? "primary" : "outline"}
                size="sm"
                disabled={isGlobalLocked}
                onClick={() => openSessionEditor(s)}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isBeingEdited ? "Adjusting…" : "Adjust Session"}</span>
              </Button>
            )}
          </div>
        </div>

        {(s.startWasAdjusted || s.endWasAdjusted) && (
          <p className="text-[11px] text-ink-muted tabular-nums">
            Original recorded: {s.originalStartDisplayManila} –{" "}
            {s.originalEndDisplayManila ?? "Open"}
          </p>
        )}
        {s.adjustedWithUnchangedTimestamps && (
          <p className="text-[11px] text-ink-muted">
            Adjusted record — original timestamps unchanged
          </p>
        )}
        {s.remarks && <p className="break-words text-ink-secondary">Remarks: {s.remarks}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Live Feedback & Uncertain-Outcome Recovery Banners */}
      <div aria-live="polite" className="space-y-3">
        {uiState.phase === "confirmed_success" && (
          <AlertBanner variant="success" title="Attendance adjustment saved and audited">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                {formatAdjustmentActionLabel(uiState.result.kind)} completed for session{" "}
                <span className="font-mono font-semibold">{uiState.result.sessionId}</span> (status:{" "}
                <strong>{uiState.result.status}</strong>, audit{" "}
                <span className="font-mono">{uiState.result.logId}</span>
                {uiState.result.idempotentReplay ? " — idempotent replay" : ""}). Authoritative
                summaries and progress have been refreshed.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUiState(createInitialAdjustmentUiState())}
              >
                Dismiss
              </Button>
            </div>
          </AlertBanner>
        )}

        {(uiState.phase === "definitive_rejection" || uiState.phase === "idempotency_conflict") && (
          <AlertBanner
            variant="danger"
            title={
              uiState.phase === "idempotency_conflict"
                ? "Adjustment idempotency conflict"
                : "Attendance adjustment rejected"
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>{uiState.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUiState(createInitialAdjustmentUiState())}
              >
                Dismiss
              </Button>
            </div>
          </AlertBanner>
        )}

        {uiState.phase === "uncertain_outcome" && (
          <AlertBanner
            variant="warning"
            title="Adjustment outcome unconfirmed — form locked for safe recovery"
          >
            <div className="space-y-3">
              <p>{uiState.message}</p>
              <p className="text-xs text-ink-secondary">
                Target operation:{" "}
                <strong>{formatAdjustmentActionLabel(uiState.pendingRetry.kind)}</strong> (
                <span className="font-mono">{uiState.pendingRetry.operationKey}</span>). The
                original payload and idempotency key are locked in memory so you cannot accidentally
                submit a duplicate under a new key.
              </p>
              {uiState.recordRefreshed && (
                <p className="text-xs font-medium text-brand-slate">
                  Record refreshed from server. Inspect the updated attendance table below before
                  retrying or discarding.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => void executeAttempt(uiState.pendingRetry)}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry Same Adjustment</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    router.refresh();
                    setUiState((prev) => transitionAdjustmentRecordRefreshed(prev));
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Refresh Record</span>
                </Button>
                {!uiState.discardAcknowledgmentOpen ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setUiState((prev) => transitionAdjustmentRequestDiscard(prev))}
                  >
                    Discard Unresolved Attempt
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-status-warning-border bg-surface-card px-3 py-1.5 text-xs">
                    <span className="font-medium text-ink-primary">
                      Confirm discard? The adjustment may already be saved.
                    </span>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => setUiState((prev) => transitionAdjustmentConfirmDiscard(prev))}
                    >
                      Confirm Discard
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setUiState((prev) => transitionAdjustmentCancelDiscard(prev))}
                    >
                      Keep Recovery Open
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </AlertBanner>
        )}
      </div>

      {/* Action Bar: Add Missing Session */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-secondary">
          All supervisor adjustments require a mandatory reason ({ADJUSTMENT_REASON_MIN}–
          {ADJUSTMENT_REASON_MAX} characters), write an immutable audit entry, and recalculate
          authoritative hours server-side.
        </p>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={isGlobalLocked}
          onClick={openAddForm}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Missing Session</span>
        </Button>
      </div>

      {/* Add Missing Session Controlled Form */}
      {addOpen && (
        <Card className="border-brand-slate/40">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">Add Missing Attendance Session</CardTitle>
                <CardDescription>
                  Intern: {internName} ({internId}) · Timezone: Asia/Manila (UTC+8)
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Close Add Missing Session form"
                disabled={!canEditAdjustmentForm(uiState, "ADD_SESSION")}
                onClick={() => {
                  setAddOpen(false);
                  setAddConfirmStep(false);
                }}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <FormField label="Attendance Date (Manila)" id="adj-add-date" required>
                <Input
                  id="adj-add-date"
                  type="date"
                  value={addDate}
                  disabled={addConfirmStep || !canEditAdjustmentForm(uiState, "ADD_SESSION")}
                  onChange={(e) => {
                    setAddDate(e.target.value);
                    setAddEndDate(e.target.value);
                  }}
                />
              </FormField>
              <FormField label="Time In (Asia/Manila)" id="adj-add-start" required>
                <Input
                  id="adj-add-start"
                  type="time"
                  value={addStartTime}
                  disabled={addConfirmStep || !canEditAdjustmentForm(uiState, "ADD_SESSION")}
                  onChange={(e) => setAddStartTime(e.target.value)}
                />
              </FormField>
              <FormField
                label="Time Out Date (supports overnight)"
                id="adj-add-end-date"
                required
              >
                <Input
                  id="adj-add-end-date"
                  type="date"
                  value={addEndDate}
                  disabled={addConfirmStep || !canEditAdjustmentForm(uiState, "ADD_SESSION")}
                  onChange={(e) => setAddEndDate(e.target.value)}
                />
              </FormField>
              <FormField label="Time Out (Asia/Manila)" id="adj-add-end" required>
                <Input
                  id="adj-add-end"
                  type="time"
                  value={addEndTime}
                  disabled={addConfirmStep || !canEditAdjustmentForm(uiState, "ADD_SESSION")}
                  onChange={(e) => setAddEndTime(e.target.value)}
                />
              </FormField>
            </div>

            <FormField
              label="Session Remarks (Optional)"
              id="adj-add-remarks"
              description={`Up to ${ADJUSTMENT_REMARKS_MAX} characters. Displayed on DTR remarks.`}
            >
              <Input
                id="adj-add-remarks"
                type="text"
                maxLength={ADJUSTMENT_REMARKS_MAX}
                value={addRemarks}
                disabled={addConfirmStep || !canEditAdjustmentForm(uiState, "ADD_SESSION")}
                onChange={(e) => setAddRemarks(e.target.value)}
                placeholder="e.g. Offline client work verified by supervisor"
              />
            </FormField>

            <FormField
              label="Mandatory Adjustment Reason"
              id="adj-add-reason"
              required
              description={`${addReason.trim().length} / ${ADJUSTMENT_REASON_MAX} characters (minimum ${ADJUSTMENT_REASON_MIN}). Permanently logged in Adjustment Logs.`}
            >
              <Textarea
                id="adj-add-reason"
                rows={3}
                maxLength={ADJUSTMENT_REASON_MAX}
                value={addReason}
                disabled={addConfirmStep || !canEditAdjustmentForm(uiState, "ADD_SESSION")}
                onChange={(e) => setAddReason(e.target.value)}
                placeholder="Explain why this missing attendance session is being added..."
              />
            </FormField>

            {addFieldError && (
              <p role="alert" className="text-xs font-medium text-status-danger-text">
                {addFieldError}
              </p>
            )}

            {!addConfirmStep ? (
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canEditAdjustmentForm(uiState, "ADD_SESSION")}
                  onClick={() => setAddOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!canEditAdjustmentForm(uiState, "ADD_SESSION")}
                  onClick={handleValidateAddForConfirm}
                >
                  Review & Confirm Addition
                </Button>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-brand-slate/30 bg-surface-secondary p-3.5 text-xs">
                <p className="font-semibold text-ink-primary">
                  Confirm New Session for {internName} ({internId})
                </p>
                <p className="tabular-nums text-ink-secondary">
                  Attendance Date: <strong>{addDate}</strong> · Window:{" "}
                  <strong>
                    {addDate} {addStartTime}
                  </strong>{" "}
                  →{" "}
                  <strong>
                    {addEndDate} {addEndTime}
                  </strong>{" "}
                  (Asia/Manila)
                </p>
                <p className="text-ink-secondary">
                  Consequence: Creates a new <strong>ADJUSTED</strong> session (
                  <code>SUPERVISOR_MANUAL</code>), writes an immutable audit log, and recalculates
                  daily summaries and cumulative internship progress on the server.
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uiState.phase === "submitting"}
                    onClick={() => setAddConfirmStep(false)}
                  >
                    Back to Edit
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={uiState.phase === "submitting"}
                    onClick={() => void handleConfirmAddSubmit()}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {uiState.phase === "submitting" ? "Saving Session…" : "Confirm & Save Session"}
                    </span>
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Selected Session Controlled Adjustment Form */}
      {editingSession && (
        <Card className="border-brand-orange/60">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">
                  Adjust Attendance Session ·{" "}
                  <span className="font-mono text-sm">{editingSession.sessionId}</span>
                </CardTitle>
                <CardDescription>
                  Intern: {internName} ({internId}) · Current: {editingSession.attendanceDate} (
                  {editingSession.startDisplayManila} – {editingSession.endDisplayManila ?? "Open"}) ·
                  Status: {editingSession.status}
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Close session adjustment form"
                disabled={!canEditAdjustmentForm(uiState, editingSession.sessionId)}
                onClick={() => {
                  setEditingSession(null);
                  setEditConfirmStep(false);
                }}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <FormField label="Adjustment Action" id="adj-patch-action" required>
              <Select
                id="adj-patch-action"
                value={selectedAction}
                disabled={
                  editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                }
                onChange={(e) => {
                  setSelectedAction(e.target.value as PatchAdjustmentActionType);
                  setEditFieldError(null);
                }}
              >
                {getAvailableActionsForSession(
                  editingSession.status,
                  editingSession.endTimestamp !== null,
                ).map((act) => (
                  <option key={act} value={act}>
                    {formatAdjustmentActionLabel(act)}
                  </option>
                ))}
              </Select>
            </FormField>

            {selectedAction === "EDIT_SESSION" && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <FormField label="Attendance Date" id="adj-edit-date" required>
                  <Input
                    id="adj-edit-date"
                    type="date"
                    value={editDate}
                    disabled={
                      editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                    }
                    onChange={(e) => setEditDate(e.target.value)}
                  />
                </FormField>
                <FormField label="Start Date (Manila)" id="adj-edit-start-date" required>
                  <Input
                    id="adj-edit-start-date"
                    type="date"
                    value={editStartDate}
                    disabled={
                      editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                    }
                    onChange={(e) => setEditStartDate(e.target.value)}
                  />
                </FormField>
                <FormField label="Time In (Manila)" id="adj-edit-start-time" required>
                  <Input
                    id="adj-edit-start-time"
                    type="time"
                    value={editStartTime}
                    disabled={
                      editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                    }
                    onChange={(e) => setEditStartTime(e.target.value)}
                  />
                </FormField>
                <FormField label="End Date (Manila)" id="adj-edit-end-date" required>
                  <Input
                    id="adj-edit-end-date"
                    type="date"
                    value={editEndDate}
                    disabled={
                      editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                    }
                    onChange={(e) => setEditEndDate(e.target.value)}
                  />
                </FormField>
                <FormField label="Time Out (Manila)" id="adj-edit-end-time" required>
                  <Input
                    id="adj-edit-end-time"
                    type="time"
                    value={editEndTime}
                    disabled={
                      editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                    }
                    onChange={(e) => setEditEndTime(e.target.value)}
                  />
                </FormField>
              </div>
            )}

            {selectedAction === "RESOLVE_FLAGGED" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Resolved Time Out Date (Manila)" id="adj-res-end-date" required>
                  <Input
                    id="adj-res-end-date"
                    type="date"
                    value={editEndDate}
                    disabled={
                      editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                    }
                    onChange={(e) => setEditEndDate(e.target.value)}
                  />
                </FormField>
                <FormField label="Resolved Time Out (Manila)" id="adj-res-end-time" required>
                  <Input
                    id="adj-res-end-time"
                    type="time"
                    value={editEndTime}
                    disabled={
                      editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                    }
                    onChange={(e) => setEditEndTime(e.target.value)}
                  />
                </FormField>
              </div>
            )}

            <FormField
              label="Updated Session Remarks (Optional)"
              id="adj-edit-remarks"
              description={`Up to ${ADJUSTMENT_REMARKS_MAX} characters.`}
            >
              <Input
                id="adj-edit-remarks"
                type="text"
                maxLength={ADJUSTMENT_REMARKS_MAX}
                value={editRemarks}
                disabled={
                  editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                }
                onChange={(e) => setEditRemarks(e.target.value)}
              />
            </FormField>

            <FormField
              label="Mandatory Adjustment Reason"
              id="adj-edit-reason"
              required
              description={`${editReason.trim().length} / ${ADJUSTMENT_REASON_MAX} characters (minimum ${ADJUSTMENT_REASON_MIN}). Permanently logged in Adjustment Logs.`}
            >
              <Textarea
                id="adj-edit-reason"
                rows={3}
                maxLength={ADJUSTMENT_REASON_MAX}
                value={editReason}
                disabled={
                  editConfirmStep || !canEditAdjustmentForm(uiState, editingSession.sessionId)
                }
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="State the authoritative reason for this attendance adjustment..."
              />
            </FormField>

            {editFieldError && (
              <p role="alert" className="text-xs font-medium text-status-danger-text">
                {editFieldError}
              </p>
            )}

            {(() => {
              const consequence = getActionConsequenceText(selectedAction);
              return (
                <div
                  className={`flex items-start gap-2 rounded-md border p-3 text-xs ${
                    consequence.destructive
                      ? "border-status-danger-border bg-status-danger-bg text-status-danger-text"
                      : "border-surface-border bg-surface-secondary text-ink-secondary"
                  }`}
                >
                  {consequence.destructive ? (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                  )}
                  <p>{consequence.warning}</p>
                </div>
              );
            })()}

            {!editConfirmStep ? (
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canEditAdjustmentForm(uiState, editingSession.sessionId)}
                  onClick={() => setEditingSession(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant={
                    selectedAction === "VOID_SESSION" || selectedAction === "REJECT_NON_WORKING_DAY"
                      ? "danger"
                      : "primary"
                  }
                  size="sm"
                  disabled={!canEditAdjustmentForm(uiState, editingSession.sessionId)}
                  onClick={handleValidatePatchForConfirm}
                >
                  Review & Confirm {formatAdjustmentActionLabel(selectedAction)}
                </Button>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-brand-slate/30 bg-surface-secondary p-3.5 text-xs">
                <p className="font-semibold text-ink-primary">
                  Confirm: {formatAdjustmentActionLabel(selectedAction)} on{" "}
                  <span className="font-mono">{editingSession.sessionId}</span>
                </p>
                <p className="text-ink-secondary">
                  Existing: {editingSession.attendanceDate} ({editingSession.startDisplayManila} –{" "}
                  {editingSession.endDisplayManila ?? "Open"}, {editingSession.status})
                </p>
                <p className="text-ink-secondary">
                  Reason: <em>{editReason.trim()}</em>
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uiState.phase === "submitting"}
                    onClick={() => setEditConfirmStep(false)}
                  >
                    Back to Edit
                  </Button>
                  <Button
                    type="button"
                    variant={
                      selectedAction === "VOID_SESSION" ||
                      selectedAction === "REJECT_NON_WORKING_DAY"
                        ? "danger"
                        : "primary"
                    }
                    size="sm"
                    disabled={uiState.phase === "submitting"}
                    onClick={() => void handleConfirmPatchSubmit()}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {uiState.phase === "submitting" ? "Applying Adjustment…" : "Confirm & Apply"}
                    </span>
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Unresolved Orphan Sessions with Direct Action Controls */}
      {unresolvedOrphanSessions.length > 0 && (
        <Card className="border-status-warning-border">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              Unresolved / Pending Sessions ({unresolvedOrphanSessions.length})
            </CardTitle>
            <CardDescription>
              Open, flagged missing-out, or pending non-working-day sessions requiring supervisor
              action before hours can be credited.
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-surface-divider text-xs">
            {unresolvedOrphanSessions.map((s) => renderSessionRow(s))}
          </CardContent>
        </Card>
      )}

      {/* Authoritative Daily Summary Table */}
      {days.length > 0 && (
        <div className="space-y-4">
          <TableContainer aria-label="Intern daily attendance summaries">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date (Asia/Manila)</TableHead>
                  <TableHead>Sessions</TableHead>
                  <TableHead>Rendered</TableHead>
                  <TableHead>Break</TableHead>
                  <TableHead>Credited</TableHead>
                  <TableHead>Excess</TableHead>
                  <TableHead>Remarks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {days.map((day) => (
                  <TableRow key={day.summary.summaryId}>
                    <TableCell className="font-medium whitespace-nowrap tabular-nums">
                      {day.formattedDate}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {day.summary.completedSessionCount}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatMinutesAsDuration(day.summary.totalRenderedMinutes)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatMinutesAsDuration(day.summary.breakDeductionMinutes)}
                    </TableCell>
                    <TableCell className="font-semibold tabular-nums">
                      {formatMinutesAsDuration(day.summary.creditedMinutes)}
                    </TableCell>
                    <TableCell className="tabular-nums text-ink-secondary">
                      {formatMinutesAsDuration(day.summary.excessMinutes)}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-ink-secondary">
                      {day.summary.dailyRemarks || "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          {/* Expandable Chronological Session Breakdown with Adjust Controls */}
          <div className="space-y-2.5">
            {days.map((day) => (
              <details
                key={`details-${day.summary.summaryId}`}
                className="group rounded-lg border border-surface-border bg-surface-card shadow-xs"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-slate">
                  <span className="tabular-nums">
                    {day.formattedDate} · {day.sessions.length} session
                    {day.sessions.length === 1 ? "" : "s"}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-ink-secondary">
                    <span>Inspect & Adjust Sessions</span>
                    <ChevronDown
                      className="h-4 w-4 transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </span>
                </summary>
                <div className="divide-y divide-surface-divider border-t border-surface-divider bg-surface-secondary px-4 py-2 text-xs">
                  {day.sessions.map((s) => renderSessionRow(s))}
                </div>
              </details>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
