import Link from "next/link";
import {
  ArrowLeft,
  CalendarDays,
  FileWarning,
  History,
  Info,
} from "lucide-react";
import {
  DEFAULT_ATTENDANCE_POLICY,
  formatMinutesAsHours,
} from "@hiraiya/core";
import { extractManilaDateAndTime } from "@/lib/attendance/adjustment";
import { LiveShiftTimerCard } from "@/components/shift/LiveShiftTimerCard";
import { AttendanceAdjustmentPanel } from "@/components/supervisor/attendance-adjustment-panel";
import { getAppRuntime } from "@/lib/auth";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { MetricCard } from "@/components/ui/metric-card";
import { PageHeader, SectionHeader } from "@/components/ui/page-header";
import { ProgressBar } from "@/components/ui/progress-bar";
import { CorrectionStatusBadge } from "@/components/ui/status-badge";
import { requirePageAccess } from "@/lib/auth/page-guard";
import { loadSupervisorInternDetailData } from "@/lib/dashboard/supervisor-dashboard";

export const dynamic = "force-dynamic";

export default async function SupervisorInternDetailPage({
  params,
}: {
  params: Promise<{ internId: string }>;
}) {
  const { internId } = await params;
  const supervisor = await requirePageAccess({
    allowedRoles: ["SUPERVISOR"],
    targetInternId: internId,
  });

  const result = await loadSupervisorInternDetailData(supervisor, internId);
  const serverNowIso = new Date().toISOString();
  let openShift = null;
  try {
    const runtime = getAppRuntime();
    if (runtime.shiftService) {
      openShift = await runtime.shiftService.getOpenShiftSnapshot(internId, serverNowIso);
    }
  } catch {
    // Gracefully omit on legacy 8-tab sheets
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="outline" size="sm">
          <Link href="/supervisor">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Assigned Interns</span>
          </Link>
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/supervisor/audit">
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span>View Audit History</span>
            </Link>
          </Button>
          <Badge variant="neutral">Audited Adjustments Enabled · Print in Phase 8E</Badge>
        </div>
      </div>

      {!result.ok ? (
        <AlertBanner
          variant="danger"
          title={
            result.reason === "forbidden"
              ? "Unauthorized intern record"
              : "Intern attendance data temporarily unavailable"
          }
        >
          {result.errorMessage}
        </AlertBanner>
      ) : (
        <>
          <PageHeader
            eyebrow="Assigned Intern Record"
            title={result.data.intern.fullName}
            description={`Team ${result.data.intern.team} · ${result.data.intern.school} (${result.data.intern.course}) · Start Date: ${result.data.intern.startDate} · ${DEFAULT_ATTENDANCE_POLICY.timezone}`}
            actions={
              <Badge variant={result.data.intern.accountStatus === "ACTIVE" ? "info" : "neutral"}>
                Account: {result.data.intern.accountStatus === "ACTIVE" ? "Active" : "Inactive"}
              </Badge>
            }
          />

          {openShift && (
            <LiveShiftTimerCard snapshot={openShift} serverGeneratedAtIso={serverNowIso} />
          )}

          {/* Progress KPIs */}
          <section aria-labelledby="sup-intern-progress" className="space-y-3">
            <SectionHeader
              title="Internship Hours Progress"
              description="Authoritative credited hours derived from completed and approved attendance summaries."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Required Hours"
                value={`${formatMinutesAsHours(result.data.progress.requiredMinutes)} h`}
                supportingText={`${result.data.progress.requiredMinutes.toLocaleString()} min`}
              />
              <MetricCard
                label="Credited Hours"
                value={`${formatMinutesAsHours(result.data.progress.creditedMinutes)} h`}
                supportingText={`${result.data.progress.creditedMinutes.toLocaleString()} min · ${result.data.progress.completedDaysCount} day(s)`}
                accent
              />
              <MetricCard
                label="Remaining Hours"
                value={`${formatMinutesAsHours(result.data.progress.remainingMinutes)} h`}
                supportingText={`${result.data.progress.remainingMinutes.toLocaleString()} min`}
              />
              <MetricCard
                label="Completion"
                value={`${result.data.progress.completionPercent.toFixed(1)}%`}
                supportingText={
                  result.data.progress.formattedProjectedDate
                    ? `Est. completion: ${result.data.progress.formattedProjectedDate}`
                    : "Projected date unavailable"
                }
              />
            </div>

            <Card>
              <CardContent className="space-y-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-ink-primary">Overall Completion Progress</span>
                  <Badge variant="cream">Provisional Estimate</Badge>
                </div>
                <ProgressBar
                  percent={result.data.progress.completionPercent}
                  label={`${result.data.intern.fullName} internship progress`}
                />
                <p className="text-xs text-ink-muted">
                  Daily policy: fixed 1-hour break deducted once per attendance date; maximum 8
                  credited hours/day; excess hours logged for audit without carry-over.
                </p>
              </CardContent>
            </Card>
          </section>

          {/* Unresolved Orphan Sessions (if any) */}
          {result.data.unresolvedOrphanSessions.length > 0 && (
            <AlertBanner variant="warning" title="Unresolved attendance sessions detected">
              This intern has {result.data.unresolvedOrphanSessions.length} active, flagged, or
              pending non-working-day session(s) not yet included in daily credited summaries.
            </AlertBanner>
          )}

          {/* Authoritative Daily Summaries + Audited Supervisor Adjustments */}
          <section aria-labelledby="sup-intern-history" className="space-y-3">
            <SectionHeader
              title="Attendance History & Audited Adjustments"
              description="Authoritative daily summaries, expandable session records, and audited supervisor adjustment controls."
            />

            <AttendanceAdjustmentPanel
              internId={result.data.intern.internId}
              internName={result.data.intern.fullName}
              defaultManilaDate={
                extractManilaDateAndTime(new Date().toISOString())?.dateYmd ?? "2026-12-21"
              }
              days={result.data.days}
              unresolvedOrphanSessions={result.data.unresolvedOrphanSessions}
            />

            {result.data.days.length === 0 && result.data.unresolvedOrphanSessions.length === 0 && (
              <EmptyState
                icon={<CalendarDays className="h-5 w-5" aria-hidden="true" />}
                title="No attendance summaries recorded yet"
                description="Completed and approved daily attendance summaries for this intern will appear here, or add a verified missing session above."
              />
            )}
          </section>

          {/* Read-Only Correction Requests Summary */}
          <section aria-labelledby="sup-intern-corrections" className="space-y-3">
            <SectionHeader
              title="Correction Requests (Read-Only)"
              description={`${result.data.correctionCounts.total} total · ${result.data.correctionCounts.pending} pending · ${result.data.correctionCounts.approved} approved · ${result.data.correctionCounts.rejected} rejected`}
            />

            {result.data.recentCorrections.length === 0 ? (
              <EmptyState
                icon={<FileWarning className="h-5 w-5" aria-hidden="true" />}
                title="No correction requests submitted"
                description="Correction requests submitted by this intern will appear here for supervisor visibility."
              />
            ) : (
              <div className="space-y-2.5">
                {result.data.recentCorrections.map((req) => (
                  <Card key={req.requestId}>
                    <CardHeader className="pb-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardTitle className="text-sm">{req.requestTypeLabel}</CardTitle>
                        <CorrectionStatusBadge status={req.status} />
                      </div>
                      <CardDescription className="tabular-nums">
                        Date: {req.formattedAttendanceDate} · Submitted: {req.createdAtManila}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-1.5 text-xs text-ink-secondary">
                      <p className="break-words">
                        <strong className="text-ink-primary">Reason:</strong> {req.reason}
                      </p>
                      {req.reviewNotes && (
                        <p className="break-words">
                          <strong className="text-ink-primary">Supervisor Notes:</strong>{" "}
                          {req.reviewNotes}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

            <Card className="bg-surface-secondary">
              <CardContent className="flex items-start gap-2.5 py-3.5 text-xs text-ink-secondary">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                <p>
                  Direct attendance adjustments write an append-only audit entry and recalculate
                  authoritative hours server-side. Correction approval/rejection is available in{" "}
                  <Link href="/supervisor/corrections" className="font-medium underline">
                    Correction Queue
                  </Link>
                  ; A4 Print DTR export arrives in Phase 8E.
                </p>
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
