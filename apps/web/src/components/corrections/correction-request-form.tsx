"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw, RotateCcw, Send, Trash2, X } from "lucide-react";
import type { CorrectionRequestType } from "@hiraiya/core";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { AttendanceStatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import {
  CORRECTION_TYPE_OPTIONS,
  REASON_MAX_LENGTH,
  REASON_MIN_LENGTH,
  canEditSubmissionForm,
  createInitialSubmissionUiState,
  filterEligibleSessionsForType,
  generateCorrectionIdempotencyKey,
  submitCorrectionPayload,
  transitionCancelDiscard,
  transitionConfirmDiscard,
  transitionHistoryRefreshed,
  transitionRequestDiscard,
  transitionSubmissionOutcome,
  transitionSubmissionStart,
  validateAndBuildCorrectionPayload,
  type CorrectionFormFieldErrors,
  type CorrectionFormState,
  type CorrectionSubmissionUiState,
  type PendingCorrectionRetry,
  type SelectableCorrectionSession,
} from "@/lib/corrections/submission";
import type { CorrectionStatusFilter } from "@/lib/dashboard/intern-corrections";

export interface CorrectionRequestFormProps {
  defaultAttendanceDate: string;
  selectableSessions: readonly SelectableCorrectionSession[];
  activeStatusFilter: CorrectionStatusFilter;
}

function createInitialFormState(defaultDate: string): CorrectionFormState {
  return {
    attendanceDate: defaultDate,
    requestType: "EDIT_TIME",
    targetSessionId: "",
    proposedStartTime: "",
    proposedEndDate: defaultDate,
    proposedEndTime: "",
    reason: "",
  };
}

export function CorrectionRequestForm({
  defaultAttendanceDate,
  selectableSessions,
  activeStatusFilter,
}: CorrectionRequestFormProps) {
  const router = useRouter();
  const toggleBtnRef = React.useRef<HTMLButtonElement>(null);
  const statusRegionRef = React.useRef<HTMLDivElement>(null);
  const inFlightRef = React.useRef(false);

  const [open, setOpen] = React.useState(false);
  const [formState, setFormState] = React.useState<CorrectionFormState>(() =>
    createInitialFormState(defaultAttendanceDate),
  );
  const [fieldErrors, setFieldErrors] = React.useState<CorrectionFormFieldErrors>({});
  const [advisoryWarning, setAdvisoryWarning] = React.useState<string | null>(null);
  const [submissionState, setSubmissionState] = React.useState<CorrectionSubmissionUiState>(() =>
    createInitialSubmissionUiState(),
  );

  const isSubmitting = submissionState.phase === "submitting";
  const isUncertain = submissionState.phase === "uncertain_outcome";
  const isFieldsLocked = !canEditSubmissionForm(submissionState);

  const eligibleSessions = React.useMemo(
    () =>
      filterEligibleSessionsForType(
        selectableSessions,
        formState.attendanceDate,
        formState.requestType,
      ),
    [selectableSessions, formState.attendanceDate, formState.requestType],
  );

  const selectedSession = React.useMemo(
    () => eligibleSessions.find((s) => s.sessionId === formState.targetSessionId) ?? null,
    [eligibleSessions, formState.targetSessionId],
  );

  const selectedTypeMeta =
    CORRECTION_TYPE_OPTIONS.find((opt) => opt.value === formState.requestType) ??
    CORRECTION_TYPE_OPTIONS[0]!;

  const updateField = <K extends keyof CorrectionFormState>(
    key: K,
    value: CorrectionFormState[K],
  ) => {
    if (!canEditSubmissionForm(submissionState)) return;
    setFormState((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => ({ ...prev, [key]: undefined, form: undefined }));
    if (
      submissionState.phase === "definitive_rejection" ||
      submissionState.phase === "idempotency_conflict"
    ) {
      setSubmissionState(createInitialSubmissionUiState());
    }
  };

  const handleDateChange = (nextDate: string) => {
    if (!canEditSubmissionForm(submissionState)) return;
    setFormState((prev) => {
      const nextEligible = filterEligibleSessionsForType(
        selectableSessions,
        nextDate,
        prev.requestType,
      );
      const keepSession = nextEligible.some((s) => s.sessionId === prev.targetSessionId);
      return {
        ...prev,
        attendanceDate: nextDate,
        targetSessionId: keepSession ? prev.targetSessionId : "",
        proposedEndDate: nextDate,
      };
    });
    setFieldErrors({});
    if (
      submissionState.phase === "definitive_rejection" ||
      submissionState.phase === "idempotency_conflict"
    ) {
      setSubmissionState(createInitialSubmissionUiState());
    }
  };

  const handleTypeChange = (nextType: CorrectionRequestType) => {
    if (!canEditSubmissionForm(submissionState)) return;
    setFormState((prev) => {
      const nextEligible = filterEligibleSessionsForType(
        selectableSessions,
        prev.attendanceDate,
        nextType,
      );
      const keepSession =
        nextType !== "ADD_MISSING_SESSION" &&
        nextEligible.some((s) => s.sessionId === prev.targetSessionId);

      return {
        ...prev,
        requestType: nextType,
        targetSessionId: keepSession ? prev.targetSessionId : "",
        proposedStartTime:
          nextType === "REMARK_UPDATE" || nextType === "RESOLVE_MISSING_OUT"
            ? ""
            : prev.proposedStartTime,
        proposedEndDate: prev.attendanceDate,
        proposedEndTime: nextType === "REMARK_UPDATE" ? "" : prev.proposedEndTime,
      };
    });
    setFieldErrors({});
    setAdvisoryWarning(null);
    if (
      submissionState.phase === "definitive_rejection" ||
      submissionState.phase === "idempotency_conflict"
    ) {
      setSubmissionState(createInitialSubmissionUiState());
    }
  };

  const executeAttempt = async (attempt: PendingCorrectionRetry) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmissionState((prev) => transitionSubmissionStart(prev, attempt));

    try {
      const outcome = await submitCorrectionPayload({
        payload: attempt.payload,
        idempotencyKey: attempt.idempotencyKey,
      });

      if (outcome.kind === "unauthorized") {
        window.location.assign("/login?error=session_expired");
        return;
      }

      const nextState = transitionSubmissionOutcome(attempt, outcome);
      setSubmissionState(nextState);

      if (nextState.phase === "confirmed_success") {
        setFormState(createInitialFormState(defaultAttendanceDate));
        setFieldErrors({});
        setAdvisoryWarning(null);
        setOpen(false);
        router.refresh();
        requestAnimationFrame(() => toggleBtnRef.current?.focus());
        return;
      }

      if (outcome.kind === "uncertain_malformed_success") {
        // Refresh history conservatively without clearing uncertain recovery state
        router.refresh();
      }

      requestAnimationFrame(() => statusRegionRef.current?.focus());
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlightRef.current || isUncertain) return;

    const validation = validateAndBuildCorrectionPayload({
      state: formState,
      allSessions: selectableSessions,
    });

    if (!validation.ok) {
      setFieldErrors(validation.errors);
      setAdvisoryWarning(null);
      requestAnimationFrame(() => statusRegionRef.current?.focus());
      return;
    }

    setFieldErrors({});
    setAdvisoryWarning(validation.advisoryWarning);

    const attempt: PendingCorrectionRetry = {
      payload: validation.payload,
      idempotencyKey: generateCorrectionIdempotencyKey(),
    };
    await executeAttempt(attempt);
  };

  const handleRetrySameSubmission = async () => {
    if (submissionState.phase !== "uncertain_outcome" || inFlightRef.current) return;
    await executeAttempt(submissionState.pendingRetry);
  };

  const handleRefreshHistory = () => {
    if (isSubmitting) return;
    router.refresh();
    setSubmissionState((prev) => transitionHistoryRefreshed(prev));
  };

  const handleRequestDiscard = () => {
    if (isSubmitting) return;
    setSubmissionState((prev) => transitionRequestDiscard(prev));
  };

  const handleCancelDiscard = () => {
    setSubmissionState((prev) => transitionCancelDiscard(prev));
  };

  const handleConfirmDiscardAndUnlock = () => {
    setSubmissionState((prev) => transitionConfirmDiscard(prev));
    setFieldErrors({});
  };

  const handleCloseForm = () => {
    if (isSubmitting) return;
    if (submissionState.phase === "uncertain_outcome") {
      if (!submissionState.discardAcknowledgmentOpen) {
        setSubmissionState((prev) => transitionRequestDiscard(prev));
        return;
      }
      setSubmissionState(createInitialSubmissionUiState());
    } else if (submissionState.phase !== "confirmed_success") {
      setSubmissionState(createInitialSubmissionUiState());
    }
    setOpen(false);
    setFieldErrors({});
    setAdvisoryWarning(null);
    setFormState(createInitialFormState(defaultAttendanceDate));
    requestAnimationFrame(() => toggleBtnRef.current?.focus());
  };

  const showSessionSelector = formState.requestType !== "ADD_MISSING_SESSION";
  const showProposedStart =
    formState.requestType === "EDIT_TIME" || formState.requestType === "ADD_MISSING_SESSION";
  const showProposedEnd = formState.requestType !== "REMARK_UPDATE";
  const reasonTrimmedLen = formState.reason.trim().length;

  return (
    <div className="space-y-4">
      {submissionState.phase === "confirmed_success" && (
        <AlertBanner
          variant="success"
          title={
            submissionState.request.idempotentReplay
              ? "Correction request already received (Pending Supervisor Review)"
              : "Correction request submitted (Pending Supervisor Review)"
          }
          action={
            activeStatusFilter === "APPROVED" || activeStatusFilter === "REJECTED" ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/intern/corrections?status=PENDING">View Pending Requests</Link>
              </Button>
            ) : undefined
          }
        >
          Request{" "}
          <span className="font-mono font-semibold">{submissionState.request.requestId}</span> for{" "}
          <span className="tabular-nums font-semibold">
            {submissionState.request.attendanceDate}
          </span>{" "}
          is queued as <strong>PENDING</strong>. Your attendance records remain unchanged until
          approved by your assigned supervisor.
        </AlertBanner>
      )}

      {!open ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-surface-border bg-surface-card p-4 shadow-xs">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-ink-primary">
              Need an attendance adjustment?
            </p>
            <p className="text-xs text-ink-secondary">
              Submit a correction request for your assigned supervisor to review. Submitting does
              not directly modify attendance.
            </p>
          </div>
          <Button
            ref={toggleBtnRef}
            type="button"
            variant="accent"
            size="default"
            onClick={() => {
              if (submissionState.phase === "confirmed_success") {
                setSubmissionState(createInitialSubmissionUiState());
              }
              setOpen(true);
            }}
            aria-expanded={open}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New Request</span>
          </Button>
        </div>
      ) : (
        <Card className="border-t-4 border-t-brand-orange">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <CardTitle>New Attendance Correction Request</CardTitle>
                <CardDescription>
                  All times use <strong>Asia/Manila (UTC+8)</strong>. Requests remain{" "}
                  <strong>PENDING</strong> until reviewed by your assigned supervisor.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close correction request form"
                onClick={handleCloseForm}
                disabled={isSubmitting}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              <div ref={statusRegionRef} tabIndex={-1} className="space-y-3 focus:outline-none">
                {fieldErrors.form && (
                  <AlertBanner variant="danger" title="Check your correction details">
                    {fieldErrors.form}
                  </AlertBanner>
                )}

                {submissionState.phase === "definitive_rejection" && (
                  <AlertBanner variant="danger" title="Unable to submit request">
                    {submissionState.message}
                  </AlertBanner>
                )}

                {submissionState.phase === "idempotency_conflict" && (
                  <AlertBanner variant="danger" title="Submission key conflict">
                    {submissionState.message}
                  </AlertBanner>
                )}

                {submissionState.phase === "uncertain_outcome" && (
                  <AlertBanner
                    variant="warning"
                    title={
                      submissionState.reason === "malformed_success"
                        ? "Server response incomplete — persistence uncertain"
                        : "Submission outcome uncertain"
                    }
                  >
                    <div className="space-y-3">
                      <p>{submissionState.message}</p>
                      <p className="text-xs text-ink-secondary">
                        Form fields are locked to protect your original submission key from
                        accidental duplicate requests. Recovery state is kept in memory only;
                        closing or reloading this page clears it.
                      </p>

                      {submissionState.historyRefreshed && (
                        <p className="rounded border border-surface-border bg-surface-card px-2.5 py-1.5 text-xs text-ink-primary">
                          Request history refreshed. Refreshing alone does not automatically clear
                          this warning—verify your history list below, then retry safely or discard
                          this recovery state.
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          loading={isSubmitting}
                          loadingText="Retrying..."
                          onClick={handleRetrySameSubmission}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Retry Same Submission</span>
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isSubmitting}
                          onClick={handleRefreshHistory}
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Refresh Request History</span>
                        </Button>

                        {!submissionState.discardAcknowledgmentOpen && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isSubmitting}
                            onClick={handleRequestDiscard}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Discard &amp; Start New Request</span>
                          </Button>
                        )}
                      </div>

                      {submissionState.discardAcknowledgmentOpen && (
                        <div className="rounded-md border border-status-danger-border bg-surface-card p-3 text-xs space-y-2">
                          <p className="font-semibold text-ink-primary">
                            Confirm discarding unconfirmed submission?
                          </p>
                          <p className="text-ink-secondary">
                            Your previous request may already have been saved by the server.
                            Discarding this recovery state clears the original submission key and
                            unlocks the form for a new request, which could create a duplicate if
                            the earlier attempt succeeded.
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              onClick={handleConfirmDiscardAndUnlock}
                            >
                              Confirm Discard &amp; Unlock Form
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={handleCancelDiscard}
                            >
                              Keep Recovery Options
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </AlertBanner>
                )}

                {advisoryWarning && (
                  <AlertBanner variant="warning" title="Overlap advisory">
                    {advisoryWarning}
                  </AlertBanner>
                )}
              </div>

              {/* Row 1: Attendance Date & Correction Type */}
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id="corr-attendance-date"
                  label="Attendance Date (Asia/Manila)"
                  required
                  description="Calendar date of the attendance session (YYYY-MM-DD)."
                  error={fieldErrors.attendanceDate}
                >
                  <Input
                    id="corr-attendance-date"
                    type="date"
                    value={formState.attendanceDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    invalid={Boolean(fieldErrors.attendanceDate)}
                    disabled={isFieldsLocked}
                    required
                  />
                </FormField>

                <FormField
                  id="corr-request-type"
                  label="Correction Type"
                  required
                  description={selectedTypeMeta.description}
                  error={fieldErrors.requestType}
                >
                  <Select
                    id="corr-request-type"
                    value={formState.requestType}
                    onChange={(e) => handleTypeChange(e.target.value as CorrectionRequestType)}
                    invalid={Boolean(fieldErrors.requestType)}
                    disabled={isFieldsLocked}
                  >
                    {CORRECTION_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>

              {/* Row 2: Authorized Target Session Selector (when applicable) */}
              {showSessionSelector && (
                <FormField
                  id="corr-target-session"
                  label="Target Attendance Session"
                  required
                  description={
                    eligibleSessions.length === 0
                      ? "No eligible sessions found on the selected attendance date."
                      : "Choose the recorded session this request applies to."
                  }
                  error={fieldErrors.targetSessionId}
                >
                  <Select
                    id="corr-target-session"
                    value={formState.targetSessionId}
                    onChange={(e) => updateField("targetSessionId", e.target.value)}
                    invalid={Boolean(fieldErrors.targetSessionId)}
                    disabled={isFieldsLocked || eligibleSessions.length === 0}
                  >
                    <option value="">
                      {eligibleSessions.length === 0
                        ? "No eligible sessions on this date"
                        : "Select an attendance session..."}
                    </option>
                    {eligibleSessions.map((s) => (
                      <option key={s.sessionId} value={s.sessionId}>
                        {s.startDisplayManila} – {s.endDisplayManila ?? "Open"} · {s.sourceLabel} ·{" "}
                        {s.status}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}

              {/* Current Session Details Summary */}
              {showSessionSelector && selectedSession && (
                <div className="rounded-md border border-surface-border bg-surface-secondary p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-divider pb-2">
                    <span className="font-semibold text-ink-primary">
                      Current Recorded Session (Read-Only)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <AttendanceStatusBadge status={selectedSession.status} showTooltip={false} />
                      <Badge variant="cream">{selectedSession.sourceLabel}</Badge>
                    </div>
                  </div>
                  <dl className="mt-2.5 grid gap-2 sm:grid-cols-3">
                    <div>
                      <dt className="text-[11px] font-semibold text-ink-muted">Current Time In</dt>
                      <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
                        {selectedSession.startDisplayManila}
                      </dd>
                      {selectedSession.startWasAdjusted && (
                        <dd className="text-[11px] text-ink-muted tabular-nums">
                          Original: {selectedSession.originalStartDisplayManila}
                        </dd>
                      )}
                    </div>
                    <div>
                      <dt className="text-[11px] font-semibold text-ink-muted">Current Time Out</dt>
                      <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
                        {selectedSession.endDisplayManila ?? "No Time Out recorded"}
                      </dd>
                      {selectedSession.endWasAdjusted && selectedSession.originalEndDisplayManila && (
                        <dd className="text-[11px] text-ink-muted tabular-nums">
                          Original: {selectedSession.originalEndDisplayManila}
                        </dd>
                      )}
                    </div>
                    <div>
                      <dt className="text-[11px] font-semibold text-ink-muted">Existing Remarks</dt>
                      <dd className="mt-0.5 break-words text-ink-secondary">
                        {selectedSession.remarks || "—"}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}

              {/* Row 3: Proposed Timestamps (Asia/Manila) */}
              {(showProposedStart || showProposedEnd) && (
                <div className="grid gap-4 sm:grid-cols-3">
                  {showProposedStart && (
                    <FormField
                      id="corr-proposed-start"
                      label="Proposed Time In (UTC+8)"
                      required={formState.requestType === "ADD_MISSING_SESSION"}
                      description={
                        formState.requestType === "EDIT_TIME"
                          ? "Leave blank to keep current Time In."
                          : "24h / local clock interpreted in Asia/Manila."
                      }
                      error={fieldErrors.proposedStartTime}
                    >
                      <Input
                        id="corr-proposed-start"
                        type="time"
                        value={formState.proposedStartTime}
                        onChange={(e) => updateField("proposedStartTime", e.target.value)}
                        invalid={Boolean(fieldErrors.proposedStartTime)}
                        disabled={isFieldsLocked}
                      />
                    </FormField>
                  )}

                  {showProposedEnd && (
                    <>
                      <FormField
                        id="corr-proposed-end-date"
                        label="Proposed End Date"
                        required={
                          formState.requestType === "ADD_MISSING_SESSION" ||
                          formState.requestType === "RESOLVE_MISSING_OUT"
                        }
                        description="Change to next day for overnight shifts."
                        error={fieldErrors.proposedEndDate}
                      >
                        <Input
                          id="corr-proposed-end-date"
                          type="date"
                          value={formState.proposedEndDate}
                          onChange={(e) => updateField("proposedEndDate", e.target.value)}
                          invalid={Boolean(fieldErrors.proposedEndDate)}
                          disabled={isFieldsLocked}
                        />
                      </FormField>

                      <FormField
                        id="corr-proposed-end"
                        label="Proposed Time Out (UTC+8)"
                        required={
                          formState.requestType === "ADD_MISSING_SESSION" ||
                          formState.requestType === "RESOLVE_MISSING_OUT"
                        }
                        description={
                          formState.requestType === "EDIT_TIME"
                            ? "Leave blank to keep current Time Out."
                            : "Must be later than Time In."
                        }
                        error={fieldErrors.proposedEndTime}
                      >
                        <Input
                          id="corr-proposed-end"
                          type="time"
                          value={formState.proposedEndTime}
                          onChange={(e) => updateField("proposedEndTime", e.target.value)}
                          invalid={Boolean(fieldErrors.proposedEndTime)}
                          disabled={isFieldsLocked}
                        />
                      </FormField>
                    </>
                  )}
                </div>
              )}

              {/* Row 4: Mandatory Correction Reason */}
              <FormField
                id="corr-reason"
                label="Reason for Correction"
                required
                description={
                  formState.requestType === "REMARK_UPDATE"
                    ? `Describe the remark update requested (${REASON_MIN_LENGTH}–${REASON_MAX_LENGTH} characters). Your supervisor determines the final approved remark.`
                    : `Explain clearly why this attendance correction is needed (${REASON_MIN_LENGTH}–${REASON_MAX_LENGTH} characters).`
                }
                error={fieldErrors.reason}
              >
                <Textarea
                  id="corr-reason"
                  rows={4}
                  value={formState.reason}
                  onChange={(e) => updateField("reason", e.target.value)}
                  invalid={Boolean(fieldErrors.reason)}
                  disabled={isFieldsLocked}
                  placeholder="Provide factual context for your assigned supervisor..."
                  aria-describedby="corr-reason-counter"
                />
                <p
                  id="corr-reason-counter"
                  className="mt-1 text-right text-[11px] text-ink-muted tabular-nums"
                >
                  {reasonTrimmedLen} / {REASON_MAX_LENGTH} characters (trimmed)
                </p>
              </FormField>

              {/* Actions */}
              <div className="flex flex-col-reverse gap-2.5 border-t border-surface-divider pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-ink-muted">
                  Submitting queues a <strong>PENDING</strong> request for supervisor review.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleCloseForm}
                    disabled={isSubmitting}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="accent"
                    loading={isSubmitting}
                    loadingText="Submitting Request..."
                    disabled={isFieldsLocked}
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>Submit Request</span>
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
