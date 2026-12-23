import Link from "next/link";
import {
  ChevronDown,
  ClipboardCheck,
  Clock,
  Info,
  Layers,
  LayoutDashboard,
  Printer,
} from "lucide-react";
import {
  DEFAULT_ATTENDANCE_POLICY,
  formatMinutesAsDuration,
  formatMinutesAsHours,
} from "@hiraiya/core";
import { DtrPeriodFilter } from "@/components/dtr/dtr-period-filter";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { MetricCard } from "@/components/ui/metric-card";
import { PageHeader, SectionHeader } from "@/components/ui/page-header";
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
import { requirePageAccess } from "@/lib/auth/page-guard";
import {
  formatMonthKeyLabel,
  loadInternDtrData,
  type DtrSessionItem,
} from "@/lib/dashboard/intern-dtr";
import { formatManilaIsoDate } from "@/lib/dashboard/intern-dashboard";

export const dynamic = "force-dynamic";

function SessionDetailCard({ session, index }: { session: DtrSessionItem; index: number }) {
  return (
    <div className="rounded-md border border-surface-border bg-surface-primary p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-divider pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink-primary">Session {index + 1}</span>
          <AttendanceStatusBadge status={session.status} />
          <Badge variant="cream">{session.sourceLabel}</Badge>
        </div>
        <span className="font-semibold text-ink-primary tabular-nums">
          Rendered: {session.durationDisplay}
        </span>
      </div>

      <dl className="mt-2.5 grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Time In (Asia/Manila)
          </dt>
          <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
            <span>{session.startDisplayManila}</span>
            {session.startWasAdjusted && (
              <span className="ml-1.5 rounded bg-semantic-info-bg px-1.5 py-0.5 text-[10px] font-semibold text-semantic-info">
                Adjusted
              </span>
            )}
          </dd>
          {session.startWasAdjusted && (
            <dd className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              Original: {session.originalStartDisplayManila}
            </dd>
          )}
        </div>

        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Time Out (Asia/Manila)
          </dt>
          <dd className="mt-0.5 font-medium text-ink-primary tabular-nums">
            {session.endDisplayManila ? (
              <>
                <span>{session.endDisplayManila}</span>
                {session.endWasAdjusted && (
                  <span className="ml-1.5 rounded bg-semantic-info-bg px-1.5 py-0.5 text-[10px] font-semibold text-semantic-info">
                    Adjusted
                  </span>
                )}
              </>
            ) : (
              <span className="text-ink-muted">No Time Out recorded</span>
            )}
          </dd>
          {session.endWasAdjusted && session.originalEndDisplayManila && (
            <dd className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              Original: {session.originalEndDisplayManila}
            </dd>
          )}
        </div>

        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Timestamp Audit
          </dt>
          <dd className="mt-0.5 text-ink-secondary">
            {session.startWasAdjusted || session.endWasAdjusted
              ? "Timestamp adjusted by supervisor (original preserved)"
              : session.adjustedWithUnchangedTimestamps
                ? "Adjusted record — original timestamps unchanged"
                : "Original recorded timestamps"}
          </dd>
        </div>
      </dl>

      {session.remarks && (
        <div className="mt-2.5 rounded bg-surface-secondary px-3 py-2 text-xs leading-relaxed text-ink-secondary">
          <span className="font-semibold text-ink-primary">Remarks: </span>
          <span className="break-words">{session.remarks}</span>
        </div>
      )}
    </div>
  );
}

export default async function InternDtrPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[]; view?: string | string[] }>;
}) {
  const actor = await requirePageAccess({ allowedRoles: ["INTERN"] });
  const params = await searchParams;
  const result = await loadInternDtrData({
    actor,
    month: params.month,
    view: params.view,
  });

  if (!result.ok) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Personal DTR"
          title="Attendance History & Daily Time Record"
          description={`Read-only personal attendance history for ${actor.fullName} · ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8)`}
        />
        <AlertBanner variant="danger" title="Attendance History Unavailable">
          {result.errorMessage}
        </AlertBanner>
      </div>
    );
  }

  const {
    identity,
    filter,
    currentManilaMonthKey,
    availableMonths,
    periodTotals,
    cumulativeProgress,
    days,
    unresolvedOrphanSessions,
    totalAllTimeSummariesCount,
  } = result.data;

  const selectedMonthValue = filter.monthKey ?? currentManilaMonthKey;
  const monthOptions = availableMonths.map((mk) => ({
    value: mk,
    label: `${formatMonthKeyLabel(mk)} (${mk})`,
  }));

  const periodTitle =
    filter.mode === "all"
      ? "All Recorded Attendance History"
      : formatMonthKeyLabel(selectedMonthValue);

  return (
    <div className="space-y-6">
      {/* 1. Page Heading */}
      <PageHeader
        eyebrow="Personal DTR"
        title="Personal Daily Time Record"
        description={`Read-only attendance history for ${identity.fullName} · Team ${identity.team} · Supervisor: ${identity.supervisorName}`}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/intern">
                <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                <span>Dashboard</span>
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/intern/corrections">
                <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                <span>Corrections</span>
              </Link>
            </Button>
            <Button asChild variant="primary" size="sm">
              <Link
                href={
                  filter.mode === "all"
                    ? `/dtr/${encodeURIComponent(identity.internId)}/print?mode=consolidated`
                    : `/dtr/${encodeURIComponent(identity.internId)}/print?mode=monthly&month=${encodeURIComponent(selectedMonthValue)}`
                }
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Print / Export DTR</span>
              </Link>
            </Button>
          </>
        }
      />

      {/* 2. Month & All-Records Filtering Controls */}
      <DtrPeriodFilter
        mode={filter.mode}
        selectedMonth={selectedMonthValue}
        monthOptions={monthOptions}
      />

      {filter.invalidFilterNotice && (
        <AlertBanner variant="warning" title="Filter Adjusted">
          {filter.invalidFilterNotice}
        </AlertBanner>
      )}

      {/* 3. Selected-Period Attendance Totals */}
      <section aria-labelledby="period-totals-heading" className="space-y-3">
        <SectionHeader
          title={periodTotals.label}
          description={
            cumulativeProgress
              ? `Selected-period aggregates below are distinct from your cumulative internship progress (${formatMinutesAsHours(cumulativeProgress.totalCreditedMinutes)} / ${formatMinutesAsHours(cumulativeProgress.requiredMinutes)} h credited overall).`
              : "Authoritative aggregates for the selected attendance period."
          }
        />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Period Credited"
            value={formatMinutesAsDuration(periodTotals.totalCreditedMinutes)}
            supportingText={`${formatMinutesAsHours(periodTotals.totalCreditedMinutes)} h across ${periodTotals.daysCount} ${periodTotals.daysCount === 1 ? "day" : "days"}`}
            accent
          />
          <MetricCard
            label="Period Rendered"
            value={formatMinutesAsDuration(periodTotals.totalRenderedMinutes)}
            supportingText={`${periodTotals.completedSessionCount} completed ${periodTotals.completedSessionCount === 1 ? "session" : "sessions"}`}
          />
          <MetricCard
            label="Break Deductions"
            value={formatMinutesAsDuration(periodTotals.totalBreakDeductionMinutes)}
            supportingText="Fixed 1h daily deduction per attendance date"
          />
          <MetricCard
            label="Excess Rendered"
            value={
              periodTotals.totalExcessMinutes > 0
                ? formatMinutesAsDuration(periodTotals.totalExcessMinutes)
                : "0m"
            }
            supportingText="Logged for auditing; not carried forward"
          />
        </div>
      </section>

      {/* Unresolved Sessions Without Daily Summary (if any) */}
      {unresolvedOrphanSessions.length > 0 && (
        <section aria-labelledby="unresolved-sessions-heading" className="space-y-3">
          <AlertBanner variant="warning" title="Unresolved Attendance Sessions">
            The following session{unresolvedOrphanSessions.length > 1 ? "s do" : " does"} not yet
            have a completed Daily Summary and {unresolvedOrphanSessions.length > 1 ? "are" : "is"}{" "}
            not credited.
          </AlertBanner>
          <div className="space-y-2.5">
            {unresolvedOrphanSessions.map((session, idx) => (
              <div key={session.sessionId} className="space-y-1">
                <p className="text-xs font-semibold text-ink-secondary tabular-nums">
                  Attendance Date: {formatManilaIsoDate(session.attendanceDate)}
                </p>
                <SessionDetailCard session={session} index={idx} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4 & 5. Daily Attendance History + Expandable Session Details */}
      <section aria-labelledby="daily-history-heading" className="space-y-3">
        <SectionHeader
          title={`Daily Attendance History — ${periodTitle}`}
          description="Daily totals reflect authoritative backend aggregation (1h daily break deduction once per day, 8h daily credit cap). Expand any date below to inspect individual sessions."
        />

        {days.length === 0 ? (
          <EmptyState
            title={
              filter.mode === "month"
                ? `No attendance records for ${formatMonthKeyLabel(selectedMonthValue)}`
                : "No attendance records found"
            }
            description={
              filter.mode === "month" && totalAllTimeSummariesCount > 0
                ? "No completed daily summaries exist in this calendar month. Switch to All Records or choose another month to review your recorded history."
                : "Your completed daily attendance summaries will appear here after recording Time In and Time Out through Tokimori on Discord."
            }
            action={
              filter.mode === "month" && totalAllTimeSummariesCount > 0 ? (
                <Button asChild variant="outline" size="sm">
                  <Link href="/intern/dtr?view=all">
                    <Layers className="h-4 w-4" aria-hidden="true" />
                    <span>View All Records ({totalAllTimeSummariesCount})</span>
                  </Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            {/* Semantic Daily Summary Table */}
            <TableContainer aria-label={`Daily attendance summaries for ${periodTitle}`}>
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
                  {days.map(({ summary, formattedDate }) => (
                    <TableRow key={summary.summaryId}>
                      <TableCell className="whitespace-nowrap font-semibold tabular-nums">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{formattedDate}</span>
                          {summary.isWeekend && <Badge variant="neutral">Weekend</Badge>}
                          {summary.isHoliday && <Badge variant="warning">Holiday</Badge>}
                          {summary.pendingSessionCount > 0 && (
                            <Badge variant="warning">{summary.pendingSessionCount} Pending</Badge>
                          )}
                          {summary.flaggedSessionCount > 0 && (
                            <Badge variant="danger">{summary.flaggedSessionCount} Flagged</Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {summary.completedSessionCount}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {formatMinutesAsDuration(summary.totalRenderedMinutes)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {formatMinutesAsDuration(summary.breakDeductionMinutes)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-semibold text-ink-primary tabular-nums">
                        {formatMinutesAsDuration(summary.creditedMinutes)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums text-ink-muted">
                        {summary.excessMinutes > 0
                          ? formatMinutesAsDuration(summary.excessMinutes)
                          : "—"}
                      </TableCell>
                      <TableCell className="max-w-sm break-words text-xs leading-relaxed text-ink-secondary">
                        {summary.dailyRemarks || "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            {/* Accessible Expandable Per-Day Session Disclosures */}
            <div className="space-y-2.5">
              <h3 className="text-sm font-semibold text-ink-primary">
                Session Breakdown by Date
              </h3>
              {days.map(({ summary, formattedDate, sessions }) => (
                <details
                  key={`details-${summary.summaryId}`}
                  className="group rounded-lg border border-surface-border bg-surface-card shadow-xs"
                >
                  <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink-primary hover:bg-surface-secondary">
                    <div className="flex flex-wrap items-center gap-2">
                      <Clock className="h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                      <span className="tabular-nums">{formattedDate}</span>
                      <Badge variant="neutral">
                        {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
                      </Badge>
                      <span className="text-xs font-normal text-ink-muted tabular-nums">
                        Credited: {formatMinutesAsDuration(summary.creditedMinutes)}
                      </span>
                    </div>
                    <ChevronDown
                      className="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-150 group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>

                  <div className="space-y-2.5 border-t border-surface-divider bg-surface-secondary p-4">
                    {sessions.length === 0 ? (
                      <p className="text-xs text-ink-muted">
                        No individual session records linked to this date.
                      </p>
                    ) : (
                      sessions.map((session, idx) => (
                        <SessionDetailCard key={session.sessionId} session={session} index={idx} />
                      ))
                    )}
                  </div>
                </details>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 7. Timezone & Policy Transparency Footer */}
      <Card className="bg-surface-secondary">
        <CardHeader className="pb-2">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
            <CardTitle className="text-sm">Timezone &amp; DTR Calculation Reference</CardTitle>
          </div>
          <CardDescription className="text-xs">
            All attendance dates and session timestamps are displayed in{" "}
            <strong>Asia/Manila (UTC+8)</strong>. Daily credited hours are computed server-side
            from completed/adjusted sessions with a single fixed 1-hour daily break deduction and an
            8-hour daily credit cap. Use <strong>Print / Export DTR</strong> above to open the
            official A4 Portrait Monthly or Consolidated DTR view.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0" />
      </Card>
    </div>
  );
}
