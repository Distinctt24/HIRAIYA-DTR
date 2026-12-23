import Link from "next/link";
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  Hourglass,
  MessageSquare,
} from "lucide-react";
import {
  DEFAULT_ATTENDANCE_POLICY,
  formatMinutesAsDuration,
  formatMinutesAsHours,
} from "@hiraiya/core";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { MetricCard } from "@/components/ui/metric-card";
import { PageHeader, SectionHeader } from "@/components/ui/page-header";
import { ProgressBar } from "@/components/ui/progress-bar";
import { AttendanceStatusBadge, CorrectionStatusBadge } from "@/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { LiveShiftTimerCard } from "@/components/shift/LiveShiftTimerCard";
import { getAppRuntime } from "@/lib/auth";
import { getOptionalAuthenticatedUser, requirePageAccess } from "@/lib/auth/page-guard";
import {
  formatCorrectionTypeLabel,
  formatHoursAndMinutes,
  formatManilaIsoDate,
  loadInternDashboardData,
} from "@/lib/dashboard/intern-dashboard";

export const dynamic = "force-dynamic";

export default async function InternDashboardPage() {
  const actor = await requirePageAccess({ allowedRoles: ["INTERN"] });
  const authSession = await getOptionalAuthenticatedUser();
  const dashboardDisplayName =
    authSession.status === "authenticated" && authSession.displayName
      ? authSession.displayName
      : actor.fullName;
  const result = await loadInternDashboardData(actor);

  const greetingDescription = [
    `Team ${actor.team}`,
    actor.supervisorName ? `Supervisor: ${actor.supervisorName}` : null,
    `Timezone: ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8)`,
  ]
    .filter(Boolean)
    .join(" · ");

  if (!result.ok) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Intern Dashboard"
          title={`Welcome, ${dashboardDisplayName}`}
          description={greetingDescription}
        />
        <AlertBanner variant="danger" title="Attendance Information Unavailable">
          {result.errorMessage}
        </AlertBanner>
      </div>
    );
  }

  const { currentStatus, metrics, recentDailySummaries, recentCorrections } = result.data;
  const requiredFmt = formatHoursAndMinutes(metrics.requiredMinutes);
  const creditedFmt = formatHoursAndMinutes(metrics.creditedMinutes);
  const remainingFmt = formatHoursAndMinutes(metrics.remainingMinutes);

  const serverNowIso = new Date().toISOString();
  let openShift = null;
  try {
    const runtime = getAppRuntime();
    if (runtime.shiftService) {
      openShift = await runtime.shiftService.getOpenShiftSnapshot(actor.internId, serverNowIso);
    }
  } catch {
    // Gracefully omit flexible shift card on legacy 8-tab sheets without Shift Events tab
  }

  return (
    <div className="space-y-6">
      {/* 1. Page Heading & Personal Greeting */}
      <PageHeader
        eyebrow="Intern Dashboard"
        title={`Welcome, ${dashboardDisplayName}`}
        description={greetingDescription}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/intern/dtr">
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                <span>My DTR</span>
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/intern/corrections">
                <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                <span>Corrections</span>
              </Link>
            </Button>
          </>
        }
      />

      {openShift && (
        <LiveShiftTimerCard snapshot={openShift} serverGeneratedAtIso={serverNowIso} />
      )}

      {/* 2. Current Attendance Status & Discord Tokimori Guidance */}
      <section aria-labelledby="attendance-status-heading">
        <h2 id="attendance-status-heading" className="sr-only">
          Current Attendance Status
        </h2>
        {currentStatus.kind === "FLAGGED_MISSING_OUT" && (
          <AlertBanner variant="danger" title="Unresolved Flagged Attendance Session">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <AttendanceStatusBadge status="FLAGGED_MISSING_OUT" showTooltip={false} />
                <span className="tabular-nums text-xs font-medium">
                  Started {currentStatus.formattedStartManila} (Asia/Manila)
                </span>
              </div>
              <p>
                You have {currentStatus.flaggedCount} unresolved flagged session
                {currentStatus.flaggedCount > 1 ? "s" : ""} without a Time Out. Unresolved flagged
                sessions are not credited and must be resolved by your supervisor before recording
                a new Time In.
              </p>
            </div>
          </AlertBanner>
        )}

        {currentStatus.kind === "ACTIVE" && (
          <AlertBanner variant="info" title="Active Attendance Session">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <AttendanceStatusBadge status="ACTIVE" showTooltip={false} />
                <Badge variant="neutral">Provisional — Not Yet Credited</Badge>
              </div>
              <p>
                Timed in at{" "}
                <span className="font-semibold tabular-nums">
                  {currentStatus.formattedStartManila}
                </span>{" "}
                (Asia/Manila). Click <strong>Time Out</strong> in the HIRAIYA Discord attendance
                panel (Tokimori · 時守) when you finish your session.
              </p>
            </div>
          </AlertBanner>
        )}

        {currentStatus.kind === "PENDING_APPROVAL" && (
          <AlertBanner variant="warning" title="Non-Working Day Attendance Pending Approval">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <AttendanceStatusBadge status="PENDING_APPROVAL" showTooltip={false} />
                <span className="text-xs font-medium tabular-nums">
                  Latest: {formatManilaIsoDate(currentStatus.latestDate)}
                </span>
              </div>
              <p>
                You have {currentStatus.pendingCount} weekend or holiday attendance session
                {currentStatus.pendingCount > 1 ? "s" : ""} awaiting supervisor approval before hours
                are credited.
              </p>
            </div>
          </AlertBanner>
        )}

        {currentStatus.kind === "NO_ACTIVE_SESSION" && (
          <Card className="border-l-4 border-l-brand-slate">
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="neutral">No Active Session</Badge>
                  <span className="text-xs text-ink-muted">Attendance via Discord (Tokimori)</span>
                </div>
                <p className="text-[13px] leading-relaxed text-ink-secondary">
                  Record your daily <strong>Time In</strong> and <strong>Time Out</strong> through
                  the official HIRAIYA Discord attendance panel powered by <strong>Tokimori (時守)</strong>.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-ink-muted">
                <MessageSquare className="h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                <span>Read-only web overview</span>
              </div>
            </CardContent>
          </Card>
        )}
      </section>

      {/* 3. Internship Hour Metrics */}
      <section aria-labelledby="hours-metrics-heading" className="space-y-3">
        <SectionHeader
          title="Internship Hours Overview"
          description="Authoritative credited hours tracked toward your internship requirement."
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <MetricCard
            label="Required Hours"
            value={requiredFmt.primary}
            supportingText={requiredFmt.secondary}
            icon={<Clock className="h-4 w-4" />}
          />
          <MetricCard
            label="Credited Hours"
            value={creditedFmt.primary}
            supportingText={`${creditedFmt.secondary} · ${metrics.completedDaysCount} completed ${metrics.completedDaysCount === 1 ? "day" : "days"}`}
            icon={<CheckCircle2 className="h-4 w-4" />}
            accent
          />
          <MetricCard
            label="Remaining Hours"
            value={remainingFmt.primary}
            supportingText={remainingFmt.secondary}
            icon={<Hourglass className="h-4 w-4" />}
          />
        </div>
      </section>

      {/* 4. Internship Progress & Projected Completion */}
      <section aria-labelledby="progress-heading">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle id="progress-heading">Internship Progress</CardTitle>
              {metrics.isCompleted ? (
                <Badge variant="success">Requirement Completed</Badge>
              ) : (
                <Badge variant="cream">Provisional Estimate</Badge>
              )}
            </div>
            <CardDescription>
              Progress reflects authoritative credited minutes after daily break deduction and the
              8-hour daily credit cap.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ProgressBar
              percent={metrics.completionPercent}
              label="Overall Internship Completion"
              valueText={`${metrics.completionPercent.toFixed(1)}% (${formatMinutesAsHours(metrics.creditedMinutes)} / ${formatMinutesAsHours(metrics.requiredMinutes)} h)`}
            />

            <div className="flex flex-col gap-2 rounded-md border border-surface-divider bg-surface-secondary px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-primary">
                <CalendarClock className="h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                <span>Projected Completion Date (Estimate)</span>
              </div>
              <div className="text-sm font-bold text-ink-primary tabular-nums">
                {metrics.isCompleted
                  ? "Completed"
                  : metrics.projectedCompletionDate
                    ? formatManilaIsoDate(metrics.projectedCompletionDate)
                    : "Not yet available"}
              </div>
            </div>
            <p className="text-xs leading-relaxed text-ink-muted">
              Projected completion is dynamically estimated from remaining credited hours and
              upcoming Monday–Friday non-holiday workdays (Asia/Manila). It is an estimate only and
              is not guaranteed.
            </p>
          </CardContent>
        </Card>
      </section>

      {/* 5. Recent Attendance History */}
      <section aria-labelledby="recent-attendance-heading" className="space-y-3">
        <SectionHeader
          title="Recent Attendance"
          description={
            result.data.totalDailySummariesCount > 0
              ? `Showing the ${recentDailySummaries.length} most recent of ${result.data.totalDailySummariesCount} recorded attendance ${result.data.totalDailySummariesCount === 1 ? "day" : "days"}.`
              : "Your daily attendance summaries appear here once you complete a session."
          }
          actions={
            <Button asChild variant="outline" size="sm">
              <Link href="/intern/dtr">
                <span>View Full DTR</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          }
        />

        {recentDailySummaries.length === 0 ? (
          <EmptyState
            title="No completed attendance records yet"
            description="Once you complete your first Time In and Time Out through Tokimori on Discord, your authoritative daily summary will appear here."
          />
        ) : (
          <TableContainer aria-label="Recent attendance daily summaries">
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
                {recentDailySummaries.map((day) => (
                  <TableRow key={day.summaryId}>
                    <TableCell className="whitespace-nowrap font-semibold tabular-nums">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{formatManilaIsoDate(day.attendanceDate)}</span>
                        {day.isWeekend && <Badge variant="neutral">Weekend</Badge>}
                        {day.isHoliday && <Badge variant="warning">Holiday</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">{day.completedSessionCount}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatMinutesAsDuration(day.totalRenderedMinutes)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatMinutesAsDuration(day.breakDeductionMinutes)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-semibold text-ink-primary tabular-nums">
                      {formatMinutesAsDuration(day.creditedMinutes)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums text-ink-muted">
                      {day.excessMinutes > 0 ? formatMinutesAsDuration(day.excessMinutes) : "—"}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-ink-secondary" title={day.dailyRemarks || undefined}>
                      {day.dailyRemarks || "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </section>

      {/* 6. Recent Correction Requests */}
      <section aria-labelledby="recent-corrections-heading" className="space-y-3">
        <SectionHeader
          title="Recent Correction Requests"
          description={
            result.data.totalCorrectionsCount > 0
              ? `Showing the ${recentCorrections.length} most recent of ${result.data.totalCorrectionsCount} submitted ${result.data.totalCorrectionsCount === 1 ? "request" : "requests"}.`
              : "Correction requests submitted through Discord or the portal appear here."
          }
          actions={
            <Button asChild variant="outline" size="sm">
              <Link href="/intern/corrections">
                <span>View All Corrections</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          }
        />

        {recentCorrections.length === 0 ? (
          <EmptyState
            compact
            title="No correction requests submitted"
            description="If you ever miss a Time Out or need an attendance remark updated, you can submit a correction request for supervisor review."
          />
        ) : (
          <TableContainer aria-label="Recent correction requests">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Attendance Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reason / Review Notes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentCorrections.map((req) => (
                  <TableRow key={req.requestId}>
                    <TableCell className="whitespace-nowrap font-semibold tabular-nums">
                      {formatManilaIsoDate(req.attendanceDate)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatCorrectionTypeLabel(req.requestType)}
                    </TableCell>
                    <TableCell>
                      <CorrectionStatusBadge status={req.status} />
                    </TableCell>
                    <TableCell className="max-w-md text-xs leading-relaxed text-ink-secondary">
                      <p className="line-clamp-2">{req.reason}</p>
                      {req.reviewNotes && (
                        <p className="mt-1 line-clamp-1 text-ink-muted">
                          <span className="font-semibold">Supervisor note:</span> {req.reviewNotes}
                        </p>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </section>
    </div>
  );
}
