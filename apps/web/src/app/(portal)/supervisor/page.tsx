import Link from "next/link";
import {
  AlertTriangle,
  Award,
  Clock,
  FileWarning,
  History,
  Users,
} from "lucide-react";
import { DEFAULT_ATTENDANCE_POLICY } from "@hiraiya/core";
import { AssignedInternDirectory } from "@/components/supervisor/assigned-intern-directory";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MetricCard } from "@/components/ui/metric-card";
import { PageHeader, SectionHeader } from "@/components/ui/page-header";
import { requirePageAccess } from "@/lib/auth/page-guard";
import { loadSupervisorDashboardData } from "@/lib/dashboard/supervisor-dashboard";

export const dynamic = "force-dynamic";

export default async function SupervisorDashboardPage() {
  const supervisor = await requirePageAccess({ allowedRoles: ["SUPERVISOR"] });
  const result = await loadSupervisorDashboardData(supervisor);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Supervisor Portal"
        title={`Welcome, ${supervisor.fullName}`}
        description={`Team ${supervisor.team} · Timezone: ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8) · Assigned intern cohort`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/supervisor/corrections">
                <FileWarning className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Correction Queue</span>
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/supervisor/audit">
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Audit History</span>
              </Link>
            </Button>
          </div>
        }
      />

      {!result.ok ? (
        <AlertBanner variant="danger" title="Assigned intern records temporarily unavailable">
          {result.errorMessage}
        </AlertBanner>
      ) : (
        <>
          {/* Overview Metrics — explicitly distinguishing interns, sessions, and correction requests */}
          <section aria-labelledby="sup-metrics-heading" className="space-y-3">
            <SectionHeader
              title="Assigned Cohort Overview"
              description="Authoritative counts strictly scoped to interns assigned to your supervisor account."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <MetricCard
                label="Assigned Interns"
                value={String(result.data.metrics.totalAssignedInterns)}
                supportingText={`${result.data.metrics.activeAssignedInterns} active account${result.data.metrics.activeAssignedInterns === 1 ? "" : "s"}`}
                icon={<Users className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Currently Timed In"
                value={String(result.data.metrics.currentlyTimedInInterns)}
                supportingText="Interns with an active open attendance session"
                accent={result.data.metrics.currentlyTimedInInterns > 0}
                icon={<Clock className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Requirement Completed"
                value={String(result.data.metrics.completedRequirementInterns)}
                supportingText="Assigned interns at 100% credited hours"
                icon={<Award className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Flagged Sessions"
                value={String(result.data.metrics.flaggedSessionsCount)}
                supportingText={`${result.data.metrics.internsWithFlaggedSessions} intern${result.data.metrics.internsWithFlaggedSessions === 1 ? "" : "s"} with Missing Time Out`}
                icon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Pending Non-Working Days"
                value={String(result.data.metrics.pendingNonWorkingSessionsCount)}
                supportingText="Weekend / holiday sessions awaiting approval"
                icon={<Clock className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Pending Correction Requests"
                value={String(result.data.metrics.pendingCorrectionRequestsCount)}
                supportingText="Intern-submitted correction requests awaiting review"
                icon={<FileWarning className="h-4 w-4" aria-hidden="true" />}
              />
            </div>
          </section>

          {/* Read-only Attention Summary Banner */}
          {(result.data.metrics.flaggedSessionsCount > 0 ||
            result.data.metrics.pendingNonWorkingSessionsCount > 0 ||
            result.data.metrics.pendingCorrectionRequestsCount > 0) && (
            <Card className="border-l-4 border-l-brand-orange">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4 text-xs text-ink-secondary">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-ink-primary">
                    Items Requiring Supervisor Attention
                  </p>
                  <p>
                    {result.data.metrics.flaggedSessionsCount} flagged session(s) ·{" "}
                    {result.data.metrics.pendingNonWorkingSessionsCount} pending non-working-day
                    session(s) · {result.data.metrics.pendingCorrectionRequestsCount} pending
                    correction request(s). Open an assigned intern record for audited adjustments or
                    review pending submissions in the Correction Queue.
                  </p>
                </div>
                <Button asChild variant="primary" size="sm">
                  <Link href="/supervisor/corrections">Review Correction Queue</Link>
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Assigned Intern Directory */}
          <section aria-labelledby="sup-directory-heading" className="space-y-3">
            <SectionHeader
              title="Assigned Intern Directory"
              description="Search and filter your assigned interns, then open any intern's attendance record to inspect summaries or apply audited adjustments."
            />
            <AssignedInternDirectory
              interns={result.data.interns}
              availableTeams={result.data.availableTeams}
            />
          </section>
        </>
      )}
    </div>
  );
}
