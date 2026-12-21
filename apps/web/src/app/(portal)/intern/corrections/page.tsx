import Link from "next/link";
import {
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileSpreadsheet,
  Info,
  LayoutDashboard,
  XCircle,
} from "lucide-react";
import { DEFAULT_ATTENDANCE_POLICY } from "@hiraiya/core";
import { CorrectionRequestForm } from "@/components/corrections/correction-request-form";
import { CorrectionStatusFilterBar } from "@/components/corrections/correction-status-filter";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { MetricCard } from "@/components/ui/metric-card";
import { PageHeader, SectionHeader } from "@/components/ui/page-header";
import { AttendanceStatusBadge, CorrectionStatusBadge } from "@/components/ui/status-badge";
import { requirePageAccess } from "@/lib/auth/page-guard";
import {
  loadInternCorrectionsData,
  type InternCorrectionItem,
} from "@/lib/dashboard/intern-corrections";

export const dynamic = "force-dynamic";

function CorrectionDetailPanel({ item }: { item: InternCorrectionItem }) {
  return (
    <div className="space-y-3 border-t border-surface-divider bg-surface-secondary p-4 text-xs">
      <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Correction Type
          </dt>
          <dd className="mt-0.5 font-semibold text-ink-primary">{item.requestTypeLabel}</dd>
        </div>

        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Attendance Date (Asia/Manila)
          </dt>
          <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
            {item.formattedAttendanceDate}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Submitted At (Asia/Manila)
          </dt>
          <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
            {item.createdAtManila}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Proposed Start
          </dt>
          <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
            {item.proposedStartDisplayManila ?? "Not specified"}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Proposed End
          </dt>
          <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
            {item.proposedEndDisplayManila ?? "Not specified"}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Target Session Reference
          </dt>
          <dd className="mt-0.5 text-ink-secondary">
            {item.targetSessionId ? (
              item.referencedSession ? (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink-primary tabular-nums">
                      {item.referencedSession.startDisplayManila} –{" "}
                      {item.referencedSession.endDisplayManila ?? "Open"}
                    </span>
                    <AttendanceStatusBadge
                      status={item.referencedSession.status}
                      showTooltip={false}
                    />
                  </div>
                  <p className="text-[11px] text-ink-muted">
                    {item.referencedSession.sourceLabel} · Rendered:{" "}
                    {item.referencedSession.durationDisplay}
                  </p>
                </div>
              ) : (
                <span className="tabular-nums text-ink-muted">
                  {item.targetSessionId} (session details unavailable)
                </span>
              )
            ) : (
              <span className="text-ink-muted">New / missing session (no target ID)</span>
            )}
          </dd>
        </div>
      </dl>

      <div className="rounded-md border border-surface-border bg-surface-primary p-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
          Intern Request Reason
        </p>
        <p className="mt-1 break-words text-[13px] leading-relaxed text-ink-primary">
          {item.reason}
        </p>
      </div>

      {/* Supervisor Review Section */}
      <div className="rounded-md border border-surface-border bg-surface-primary p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Supervisor Review
          </p>
          <CorrectionStatusBadge status={item.status} showTooltip={false} />
        </div>

        {item.status === "PENDING" ? (
          <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
            This request is pending review by your assigned supervisor. Attendance records remain
            unchanged until a supervisor approves the request.
          </p>
        ) : (
          <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-semibold text-ink-muted">Reviewed By</dt>
              <dd className="mt-0.5 font-medium text-ink-primary">
                {item.reviewerDisplayLabel ?? "Supervisor"}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold text-ink-muted">Reviewed At (Asia/Manila)</dt>
              <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
                {item.reviewedAtManila ?? "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[11px] font-semibold text-ink-muted">Supervisor Review Notes</dt>
              <dd className="mt-0.5 break-words text-[13px] leading-relaxed text-ink-secondary">
                {item.reviewNotes || "No review notes provided."}
              </dd>
            </div>
          </dl>
        )}
      </div>
    </div>
  );
}

export default async function InternCorrectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const actor = await requirePageAccess({ allowedRoles: ["INTERN"] });
  const params = await searchParams;
  const result = await loadInternCorrectionsData({
    actor,
    status: params.status,
  });

  if (!result.ok) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Intern Portal"
          title="Attendance Correction Requests"
          description={`Read-only correction request history for ${actor.fullName} · ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8)`}
        />
        <AlertBanner variant="danger" title="Correction History Unavailable">
          {result.errorMessage}
        </AlertBanner>
      </div>
    );
  }

  const { identity, defaultAttendanceDate, filter, counts, requests, selectableSessions } =
    result.data;

  return (
    <div className="space-y-6">
      {/* 1. Page Heading */}
      <PageHeader
        eyebrow="Intern Portal"
        title="Attendance Correction Requests"
        description={`Correction history for ${identity.fullName} · Team ${identity.team} · Assigned Supervisor: ${identity.supervisorName || "Unassigned"}`}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/intern">
                <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                <span>Dashboard</span>
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/intern/dtr">
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                <span>My DTR</span>
              </Link>
            </Button>
          </>
        }
      />

      {/* 2. Correction Status Overview (All Submitted Requests) */}
      <section aria-labelledby="correction-counts-heading" className="space-y-3">
        <SectionHeader
          title="Request Status Summary"
          description={`Totals across all ${counts.all} correction ${counts.all === 1 ? "request" : "requests"} submitted under your profile.`}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard
            label="Pending Review"
            value={String(counts.pending)}
            supportingText="Awaiting assigned supervisor decision"
            icon={<Clock3 className="h-4 w-4" />}
            accent={counts.pending > 0}
          />
          <MetricCard
            label="Approved"
            value={String(counts.approved)}
            supportingText="Approved by supervisor"
            icon={<CheckCircle2 className="h-4 w-4" />}
          />
          <MetricCard
            label="Rejected"
            value={String(counts.rejected)}
            supportingText="Reviewed without attendance change"
            icon={<XCircle className="h-4 w-4" />}
          />
        </div>
      </section>

      {/* New Correction Request Inline Form */}
      <CorrectionRequestForm
        defaultAttendanceDate={defaultAttendanceDate}
        selectableSessions={selectableSessions}
        activeStatusFilter={filter.status}
      />

      {/* 3. Status Filtering Controls */}
      <CorrectionStatusFilterBar selectedStatus={filter.status} counts={counts} />

      {filter.invalidFilterNotice && (
        <AlertBanner variant="warning" title="Filter Adjusted">
          {filter.invalidFilterNotice}
        </AlertBanner>
      )}

      {/* 4 & 5. Correction Request History + Expandable Request Details */}
      <section aria-labelledby="correction-history-heading" className="space-y-3">
        <SectionHeader
          title={
            filter.status === "ALL"
              ? "All Correction Requests"
              : `${filter.status.charAt(0) + filter.status.slice(1).toLowerCase()} Correction Requests`
          }
          description="Ordered newest-first by submission time (Asia/Manila). Expand any request to inspect proposed timestamps, reasons, and supervisor review notes."
        />

        {requests.length === 0 ? (
          <EmptyState
            title={
              counts.all === 0
                ? "No correction requests submitted yet"
                : `No ${filter.status.toLowerCase()} correction requests`
            }
            description={
              counts.all === 0
                ? "When you submit a correction request via JOEY on Discord (or the upcoming web form in Phase 8B.3b), it will appear here."
                : "None of your submitted correction requests currently match this status filter."
            }
            action={
              filter.status !== "ALL" && counts.all > 0 ? (
                <Button asChild variant="outline" size="sm">
                  <Link href="/intern/corrections">Show All Requests ({counts.all})</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {requests.map((item) => (
              <details
                key={item.requestId}
                className="group overflow-hidden rounded-lg border border-surface-border bg-surface-card shadow-xs"
              >
                <summary className="flex min-h-[52px] cursor-pointer list-none flex-col gap-2 px-4 py-3.5 hover:bg-surface-secondary sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink-primary">
                        {item.requestTypeLabel}
                      </span>
                      <CorrectionStatusBadge status={item.status} />
                      <Badge variant="cream" className="tabular-nums">
                        {item.formattedAttendanceDate}
                      </Badge>
                    </div>
                    <p className="text-xs text-ink-muted tabular-nums">
                      Submitted {item.createdAtManila}
                      {item.reviewedAtManila
                        ? ` · Reviewed ${item.reviewedAtManila}${item.reviewerDisplayLabel ? ` by ${item.reviewerDisplayLabel}` : ""}`
                        : " · Pending supervisor review"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-ink-secondary">
                    <span>Details</span>
                    <ChevronDown
                      className="h-4 w-4 text-ink-muted transition-transform duration-150 group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </div>
                </summary>

                <CorrectionDetailPanel item={item} />
              </details>
            ))}
          </div>
        )}
      </section>

      {/* 7. Correction Approval Workflow Explanation */}
      <Card className="bg-surface-secondary">
        <CardHeader className="pb-2">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
            <CardTitle className="text-sm">How Attendance Correction Review Works</CardTitle>
          </div>
          <CardDescription className="text-xs leading-relaxed">
            Submitting a correction request does not directly modify your attendance records. Your
            assigned supervisor reviews each pending request and records an approval or rejection
            with notes. Approved requests apply an audited attendance adjustment; rejected requests
            leave the original attendance record unchanged.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0" />
      </Card>
    </div>
  );
}
