"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import type { CorrectionRequestType } from "@hiraiya/core";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { AttendanceStatusBadge, CorrectionStatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_SUPERVISOR_QUEUE_FILTERS,
  REVIEW_NOTES_MAX_LENGTH,
  REVIEW_NOTES_MIN_LENGTH,
  canEditReviewForm,
  createInitialReviewUiState,
  filterSupervisorCorrectionQueue,
  generateReviewIdempotencyKey,
  submitCorrectionReview,
  transitionReviewCancelDiscard,
  transitionReviewConfirmDiscard,
  transitionReviewOutcome,
  transitionReviewQueueRefreshed,
  transitionReviewRequestDiscard,
  transitionReviewStart,
  validateReviewNotes,
  type PendingReviewAttempt,
  type ReviewDecision,
  type ReviewOperationUiState,
  type SupervisorCorrectionQueueItem,
  type SupervisorQueueFilters,
  type SupervisorQueueStatusFilter,
} from "@/lib/corrections/review";

export interface CorrectionReviewQueueProps {
  items: readonly SupervisorCorrectionQueueItem[];
  canEditAttendance: boolean;
}

function ComparisonPanel({ item }: { item: SupervisorCorrectionQueueItem }) {
  const needsTarget = item.requestType !== "ADD_MISSING_SESSION";
  const missingTarget = needsTarget && !item.targetSession;

  return (
    <div className="rounded-md border border-surface-border bg-surface-secondary p-3.5 text-xs space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-divider pb-2">
        <span className="font-semibold text-ink-primary">
          Current vs. Proposed Attendance Comparison (Asia/Manila)
        </span>
        {item.targetSession && (
          <div className="flex flex-wrap items-center gap-1.5">
            <AttendanceStatusBadge status={item.targetSession.currentStatus} showTooltip={false} />
            <Badge variant="cream">{item.targetSession.currentSourceLabel}</Badge>
          </div>
        )}
      </div>

      {item.requestType === "ADD_MISSING_SESSION" ? (
        <dl className="grid gap-2.5 sm:grid-cols-3">
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Existing Session</dt>
            <dd className="mt-0.5 text-ink-secondary">None expected (new session request)</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Proposed Time In</dt>
            <dd className="mt-0.5 font-semibold text-ink-primary tabular-nums">
              {item.proposedStartDisplayManila ?? "Not specified"}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Proposed Time Out</dt>
            <dd className="mt-0.5 font-semibold text-ink-primary tabular-nums">
              {item.proposedEndDisplayManila ?? "Not specified"}
            </dd>
          </div>
        </dl>
      ) : missingTarget ? (
        <div className="flex items-start gap-2 rounded border border-status-warning-border bg-surface-card p-2.5 text-ink-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning-text" aria-hidden="true" />
          <p>
            Referenced attendance session is unavailable or could not be found in this intern&apos;s
            authoritative records. Approval is disabled to prevent inconsistent mutations; you may
            still reject this request if appropriate.
          </p>
        </div>
      ) : item.requestType === "REMARK_UPDATE" ? (
        <dl className="grid gap-2.5 sm:grid-cols-3">
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Current Recorded Shift</dt>
            <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
              {item.targetSession!.currentStartManila} –{" "}
              {item.targetSession!.currentEndManila ?? "Open"} (
              {item.targetSession!.currentDurationDisplay})
            </dd>
            <dd className="text-[11px] text-ink-muted">
              Timestamps are not proposed for modification.
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Existing Session Remarks</dt>
            <dd className="mt-0.5 break-words text-ink-secondary">
              {item.targetSession!.currentRemarks || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Approval Behavior</dt>
            <dd className="mt-0.5 text-ink-secondary">
              Approving sets the session&apos;s remark to your entered supervisor review notes while
              preserving original timestamps.
            </dd>
          </div>
        </dl>
      ) : item.requestType === "RESOLVE_MISSING_OUT" ? (
        <dl className="grid gap-2.5 sm:grid-cols-3">
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Authoritative Time In</dt>
            <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
              {item.targetSession!.currentStartManila}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Current Time Out</dt>
            <dd className="mt-0.5 font-medium text-status-danger-text">
              {item.targetSession!.currentEndManila ?? "Missing Time Out (Open)"}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Proposed Time Out</dt>
            <dd className="mt-0.5 font-semibold text-ink-primary tabular-nums">
              {item.proposedEndDisplayManila ?? "Not specified"}
            </dd>
          </div>
        </dl>
      ) : (
        /* EDIT_TIME */
        <dl className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Current Time In</dt>
            <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
              {item.targetSession!.currentStartManila}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Proposed Time In</dt>
            <dd className="mt-0.5 font-semibold text-ink-primary tabular-nums">
              {item.proposedStartDisplayManila ?? "Unchanged"}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Current Time Out</dt>
            <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
              {item.targetSession!.currentEndManila ?? "Open"}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold text-ink-muted">Proposed Time Out</dt>
            <dd className="mt-0.5 font-semibold text-ink-primary tabular-nums">
              {item.proposedEndDisplayManila ?? "Unchanged"}
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
}

export function CorrectionReviewQueue({
  items,
  canEditAttendance,
}: CorrectionReviewQueueProps) {
  const router = useRouter();
  const inFlightRef = React.useRef(false);
  const statusRegionRef = React.useRef<HTMLDivElement>(null);

  const [filters, setFilters] = React.useState<SupervisorQueueFilters>(
    DEFAULT_SUPERVISOR_QUEUE_FILTERS,
  );
  const [activeEditor, setActiveEditor] = React.useState<{
    requestId: string;
    decision: ReviewDecision;
  } | null>(null);
  const [reviewNotes, setReviewNotes] = React.useState("");
  const [notesError, setNotesError] = React.useState<string | null>(null);
  const [reviewState, setReviewState] = React.useState<ReviewOperationUiState>(() =>
    createInitialReviewUiState(),
  );

  const filtered = React.useMemo(
    () => filterSupervisorCorrectionQueue(items, filters),
    [items, filters],
  );

  const isSubmitting = reviewState.phase === "submitting";
  const isUncertain = reviewState.phase === "uncertain_outcome";
  const isLocked = !canEditReviewForm(reviewState);

  const hasCustomFilters =
    filters.status !== "PENDING" ||
    filters.requestType !== "ALL" ||
    filters.search.trim().length > 0;

  const openEditor = (requestId: string, decision: ReviewDecision) => {
    if (isLocked) return;
    setActiveEditor({ requestId, decision });
    setReviewNotes("");
    setNotesError(null);
    if (reviewState.phase !== "idle") {
      setReviewState(createInitialReviewUiState());
    }
  };

  const closeEditor = () => {
    if (isSubmitting) return;
    if (reviewState.phase === "uncertain_outcome") {
      if (!reviewState.discardAcknowledgmentOpen) {
        setReviewState((prev) => transitionReviewRequestDiscard(prev));
        return;
      }
      setReviewState(createInitialReviewUiState());
    } else if (reviewState.phase !== "confirmed_success") {
      setReviewState(createInitialReviewUiState());
    }
    setActiveEditor(null);
    setReviewNotes("");
    setNotesError(null);
  };

  const executeAttempt = async (attempt: PendingReviewAttempt) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setReviewState((prev) => transitionReviewStart(prev, attempt));

    try {
      const outcome = await submitCorrectionReview({
        requestId: attempt.requestId,
        payload: attempt.payload,
        idempotencyKey: attempt.idempotencyKey,
      });

      if (outcome.kind === "unauthorized") {
        window.location.assign("/login?error=session_expired");
        return;
      }

      const nextState = transitionReviewOutcome(attempt, outcome);
      setReviewState(nextState);

      if (nextState.phase === "confirmed_success") {
        setActiveEditor(null);
        setReviewNotes("");
        setNotesError(null);
        router.refresh();
        requestAnimationFrame(() => statusRegionRef.current?.focus());
        return;
      }

      if (outcome.kind === "uncertain_malformed_success") {
        router.refresh();
      }

      requestAnimationFrame(() => statusRegionRef.current?.focus());
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleConfirmDecision = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeEditor || inFlightRef.current || isUncertain) return;

    const validation = validateReviewNotes(reviewNotes);
    if (!validation.ok) {
      setNotesError(validation.error);
      return;
    }

    setNotesError(null);
    const attempt: PendingReviewAttempt = {
      requestId: activeEditor.requestId,
      payload: {
        decision: activeEditor.decision,
        reviewNotes: validation.trimmed,
      },
      idempotencyKey: generateReviewIdempotencyKey(),
    };
    await executeAttempt(attempt);
  };

  const handleRetrySameReview = async () => {
    if (reviewState.phase !== "uncertain_outcome" || inFlightRef.current) return;
    await executeAttempt(reviewState.pendingRetry);
  };

  const handleRefreshQueue = () => {
    if (isSubmitting) return;
    router.refresh();
    setReviewState((prev) => transitionReviewQueueRefreshed(prev));
  };

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<ClipboardCheck className="h-5 w-5" aria-hidden="true" />}
        title="No correction requests in your queue"
        description="Assigned interns have not submitted any attendance correction requests yet."
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Status / Confirmation / Error Region */}
      <div ref={statusRegionRef} tabIndex={-1} className="space-y-3 focus:outline-none">
        {!canEditAttendance && (
          <AlertBanner variant="info" title="Read-only review visibility">
            Your supervisor account does not currently hold attendance editing authority
            (`can_edit_attendance = FALSE`). You can inspect assigned requests, but Approve and
            Reject actions are disabled.
          </AlertBanner>
        )}

        {reviewState.phase === "confirmed_success" && (
          <AlertBanner
            variant="success"
            title={
              reviewState.result.status === "APPROVED"
                ? "Correction request approved"
                : "Correction request rejected"
            }
          >
            Request{" "}
            <span className="font-mono font-semibold">{reviewState.result.requestId}</span> is now{" "}
            <strong>{reviewState.result.status}</strong>
            {reviewState.result.idempotentReplay ? " (confirmed idempotent replay)" : ""}. Queue
            counts and authoritative records have been refreshed.
          </AlertBanner>
        )}

        {reviewState.phase === "definitive_rejection" && (
          <AlertBanner variant="danger" title="Unable to complete review">
            {reviewState.message}
          </AlertBanner>
        )}

        {reviewState.phase === "idempotency_conflict" && (
          <AlertBanner variant="danger" title="Review submission key conflict">
            {reviewState.message}
          </AlertBanner>
        )}

        {reviewState.phase === "uncertain_outcome" && (
          <AlertBanner
            variant="warning"
            title={
              reviewState.reason === "malformed_success"
                ? "Review response incomplete — persistence uncertain"
                : "Review outcome uncertain"
            }
          >
            <div className="space-y-3">
              <p>{reviewState.message}</p>
              <p className="text-xs text-ink-secondary">
                Decision: <strong>{reviewState.pendingRetry.payload.decision}</strong> on{" "}
                <span className="font-mono">{reviewState.pendingRetry.requestId}</span>. Review
                inputs are locked to prevent accidental duplicate reviews or switching decisions.
                Recovery state is kept in memory only; closing or reloading this page clears it.
              </p>

              {reviewState.queueRefreshed && (
                <p className="rounded border border-surface-border bg-surface-card px-2.5 py-1.5 text-xs text-ink-primary">
                  Review queue refreshed. Refreshing alone does not automatically confirm whether
                  this browser operation succeeded—verify the queue below, then retry safely or
                  discard this recovery state.
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={isSubmitting}
                  loadingText="Retrying..."
                  onClick={handleRetrySameReview}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry Same Review</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={handleRefreshQueue}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Refresh Review Queue</span>
                </Button>

                {!reviewState.discardAcknowledgmentOpen && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isSubmitting}
                    onClick={() => setReviewState((prev) => transitionReviewRequestDiscard(prev))}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Discard Recovery State</span>
                  </Button>
                )}
              </div>

              {reviewState.discardAcknowledgmentOpen && (
                <div className="space-y-2 rounded-md border border-status-danger-border bg-surface-card p-3 text-xs">
                  <p className="font-semibold text-ink-primary">
                    Confirm discarding unresolved review recovery state?
                  </p>
                  <p className="text-ink-secondary">
                    Your previous review decision may already have been applied by the server.
                    Discarding clears the original submission key and unlocks the form.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        setReviewState((prev) => transitionReviewConfirmDiscard(prev));
                        setActiveEditor(null);
                      }}
                    >
                      Confirm Discard &amp; Unlock
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setReviewState((prev) => transitionReviewCancelDiscard(prev))}
                    >
                      Keep Recovery Options
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </AlertBanner>
        )}
      </div>

      {/* Filter Bar */}
      <div className="rounded-lg border border-surface-border bg-surface-card p-4 shadow-xs">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label
              htmlFor="sup-queue-status"
              className="block text-xs font-semibold text-ink-secondary"
            >
              Queue Status
            </label>
            <Select
              id="sup-queue-status"
              value={filters.status}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  status: e.target.value as SupervisorQueueStatusFilter,
                }))
              }
            >
              <option value="PENDING">Pending Review</option>
              <option value="REVIEWED">All Reviewed (Approved &amp; Rejected)</option>
              <option value="APPROVED">Approved Only</option>
              <option value="REJECTED">Rejected Only</option>
              <option value="ALL">All Requests</option>
            </Select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="sup-queue-type"
              className="block text-xs font-semibold text-ink-secondary"
            >
              Correction Type
            </label>
            <Select
              id="sup-queue-type"
              value={filters.requestType}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  requestType: e.target.value as "ALL" | CorrectionRequestType,
                }))
              }
            >
              <option value="ALL">All Correction Types</option>
              <option value="EDIT_TIME">Edit Attendance Time</option>
              <option value="ADD_MISSING_SESSION">Add Missing Session</option>
              <option value="RESOLVE_MISSING_OUT">Resolve Missing Time-Out</option>
              <option value="REMARK_UPDATE">Update Attendance Remarks</option>
            </Select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="sup-queue-search"
              className="block text-xs font-semibold text-ink-secondary"
            >
              Search Requests
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <Input
                id="sup-queue-search"
                type="search"
                value={filters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                placeholder="Intern name, date, or reason..."
                className="pl-8"
              />
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-surface-divider pt-3 text-xs text-ink-secondary">
          <p className="tabular-nums">
            Showing <strong className="text-ink-primary">{filtered.length}</strong> of{" "}
            <strong className="text-ink-primary">{items.length}</strong> assigned request
            {items.length === 1 ? "" : "s"}
          </p>
          {hasCustomFilters && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setFilters(DEFAULT_SUPERVISOR_QUEUE_FILTERS)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Filters</span>
            </Button>
          )}
        </div>
      </div>

      {/* Queue List */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" aria-hidden="true" />}
          title="No correction requests match your filters"
          description="Try switching the status filter to All Requests or clearing your search query."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setFilters({ ...DEFAULT_SUPERVISOR_QUEUE_FILTERS, status: "ALL" })
              }
            >
              Show All Requests
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {filtered.map((item) => {
            const isEditingThis = activeEditor?.requestId === item.requestId;
            const needsTarget = item.requestType !== "ADD_MISSING_SESSION";
            const approveBlockedMissingTarget = needsTarget && !item.targetSession;

            return (
              <Card key={item.requestId}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-base">{item.internFullName}</CardTitle>
                        <Badge variant="cream">Team {item.internTeam}</Badge>
                        <CorrectionStatusBadge status={item.status} />
                      </div>
                      <CardDescription className="tabular-nums">
                        {item.requestTypeLabel} · Attendance Date: {item.formattedAttendanceDate} ·
                        Submitted: {item.createdAtManila}
                      </CardDescription>
                    </div>

                    <Button asChild variant="outline" size="sm">
                      <Link href={`/supervisor/interns/${item.internId}`}>
                        <span>Inspect Intern Record</span>
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  <ComparisonPanel item={item} />

                  <div className="space-y-1.5 text-xs">
                    <p className="font-semibold uppercase tracking-wider text-[11px] text-ink-muted">
                      Intern&apos;s Submitted Reason
                    </p>
                    <p className="break-words text-sm text-ink-primary">{item.reason}</p>
                  </div>

                  {item.status !== "PENDING" && (
                    <div className="rounded-md border border-surface-border bg-surface-secondary p-3 text-xs space-y-1">
                      <p className="font-semibold text-ink-primary">
                        Supervisor Review Decision ({item.status})
                      </p>
                      <p className="break-words text-ink-secondary">
                        Notes: {item.reviewNotes || "—"}
                      </p>
                      {item.reviewedAtManila && (
                        <p className="text-[11px] text-ink-muted tabular-nums">
                          Reviewed: {item.reviewedAtManila}
                          {item.reviewedByLabel ? ` · Reviewer ID: ${item.reviewedByLabel}` : ""}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Pending Review Actions */}
                  {item.status === "PENDING" && canEditAttendance && !isEditingThis && (
                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-surface-divider pt-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isLocked}
                        onClick={() => openEditor(item.requestId, "REJECTED")}
                      >
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                        <span>Reject Request</span>
                      </Button>
                      <Button
                        type="button"
                        variant="accent"
                        size="sm"
                        disabled={isLocked || approveBlockedMissingTarget}
                        onClick={() => openEditor(item.requestId, "APPROVED")}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Approve Request</span>
                      </Button>
                    </div>
                  )}

                  {/* Controlled Review Confirmation Form */}
                  {item.status === "PENDING" && isEditingThis && activeEditor && (
                    <form
                      onSubmit={handleConfirmDecision}
                      noValidate
                      className="space-y-3 rounded-md border-2 border-brand-slate bg-surface-secondary p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-ink-primary">
                          {activeEditor.decision === "APPROVED"
                            ? "Confirm Correction Approval"
                            : "Confirm Correction Rejection"}
                        </p>
                        <Badge
                          variant={activeEditor.decision === "APPROVED" ? "success" : "danger"}
                        >
                          Decision: {activeEditor.decision}
                        </Badge>
                      </div>

                      <p className="text-xs text-ink-secondary">
                        {activeEditor.decision === "APPROVED"
                          ? "Approving applies this correction to authoritative attendance records, writes an immutable adjustment audit log, and recalculates daily summaries and internship progress."
                          : "Rejecting closes this request as REJECTED without modifying existing attendance sessions, credited hours, or adjustment logs."}
                      </p>

                      <FormField
                        id={`review-notes-${item.requestId}`}
                        label="Mandatory Supervisor Review Notes"
                        required
                        description={`Provide factual audit notes (${REVIEW_NOTES_MIN_LENGTH}–${REVIEW_NOTES_MAX_LENGTH} characters).`}
                        error={notesError ?? undefined}
                      >
                        <Textarea
                          id={`review-notes-${item.requestId}`}
                          rows={3}
                          value={reviewNotes}
                          onChange={(e) => {
                            if (isLocked) return;
                            setReviewNotes(e.target.value);
                            setNotesError(null);
                          }}
                          invalid={Boolean(notesError)}
                          disabled={isLocked}
                          placeholder="Record the basis for your approval or rejection..."
                        />
                        <p className="mt-1 text-right text-[11px] text-ink-muted tabular-nums">
                          {reviewNotes.trim().length} / {REVIEW_NOTES_MAX_LENGTH} characters
                          (trimmed)
                        </p>
                      </FormField>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isSubmitting}
                          onClick={closeEditor}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant={activeEditor.decision === "APPROVED" ? "accent" : "danger"}
                          size="sm"
                          loading={isSubmitting}
                          loadingText={
                            activeEditor.decision === "APPROVED"
                              ? "Approving..."
                              : "Rejecting..."
                          }
                          disabled={isLocked}
                        >
                          <span>
                            {activeEditor.decision === "APPROVED"
                              ? "Confirm Approval"
                              : "Confirm Rejection"}
                          </span>
                        </Button>
                      </div>
                    </form>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
