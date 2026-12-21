import Link from "next/link";
import {
  AlertTriangle,
  Award,
  Calendar,
  Clock,
  FileWarning,
  History,
  Info,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import {
  DEFAULT_ATTENDANCE_POLICY,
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
import { loadAdminDashboardData } from "@/lib/dashboard/admin-dashboard";

export const dynamic = "force-dynamic";

export default async function AdminOverviewPage() {
  const admin = await requirePageAccess({ allowedRoles: ["ADMIN"] });
  const result = await loadAdminDashboardData(admin);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title={`System Overview · ${admin.fullName}`}
        description={`Team ${admin.team} · Timezone: ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8) · Read-only operational dashboard`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/supervisor/audit">
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Audit History</span>
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/holidays">
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Holidays &amp; Policy</span>
              </Link>
            </Button>
            <Button asChild variant="primary" size="sm">
              <Link href="/admin/users">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Users &amp; Roles</span>
              </Link>
            </Button>
          </div>
        }
      />

      {!result.ok ? (
        <AlertBanner
          variant="danger"
          title={
            result.reason === "forbidden"
              ? "Administrator access denied"
              : "System overview temporarily unavailable"
          }
        >
          {result.errorMessage}
        </AlertBanner>
      ) : (
        <>
          {/* Governance & Role Separation Notice */}
          <Card className="bg-surface-secondary">
            <CardContent className="flex items-start gap-2.5 py-3.5 text-xs text-ink-secondary">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
              <p>
                <strong className="text-ink-primary">Read-Only Administrative Visibility:</strong>{" "}
                The Administrator role grants system-wide visibility, account management (
                <code>/admin/users</code>), and holiday calendar management (
                <code>/admin/holidays</code>) without automatically granting attendance editing
                authority.
              </p>
            </CardContent>
          </Card>

          {/* Account & Cohort Metrics */}
          <section aria-labelledby="admin-accounts-heading" className="space-y-3">
            <SectionHeader
              title="Account & Cohort Overview"
              description={`Authoritative breakdown across ${result.data.accounts.totalAccounts} registered account(s) separated by application role and status.`}
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Registered Interns"
                value={String(result.data.accounts.totalInterns)}
                supportingText={`${result.data.accounts.activeInterns} active · ${result.data.accounts.inactiveInterns} inactive`}
                icon={<Users className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Supervisor Assignment"
                value={`${result.data.accounts.internsWithSupervisor} / ${result.data.accounts.totalInterns}`}
                supportingText={
                  result.data.accounts.internsWithoutSupervisor > 0
                    ? `${result.data.accounts.internsWithoutSupervisor} intern(s) unassigned`
                    : "All interns assigned"
                }
                accent={result.data.accounts.internsWithoutSupervisor > 0}
                icon={<UserCheck className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Active Supervisors"
                value={String(result.data.accounts.activeSupervisors)}
                supportingText={`${result.data.accounts.totalSupervisors} total supervisor account(s)`}
                icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Administrators"
                value={String(result.data.accounts.activeAdmins)}
                supportingText={`${result.data.accounts.totalAdmins} total admin account(s)`}
                icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
              />
            </div>
          </section>

          {/* Cohort Internship Progress Overview */}
          <section aria-labelledby="admin-progress-heading" className="space-y-3">
            <SectionHeader
              title="Internship Progress Overview"
              description="Aggregated strictly from authoritative Internship Progress records without recalculating attendance credits."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Recorded Progress"
                value={`${result.data.progress.internsWithProgressRecord} / ${result.data.progress.totalInterns}`}
                supportingText={
                  result.data.progress.internsMissingProgressRecord > 0
                    ? `${result.data.progress.internsMissingProgressRecord} intern(s) without progress row`
                    : "All interns have progress rows"
                }
              />
              <MetricCard
                label="Requirement Completed"
                value={String(result.data.progress.internsCompletedRequirement)}
                supportingText={`${result.data.progress.internsWithRemainingHours} intern(s) with remaining hours`}
                icon={<Award className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Cohort Credited Hours"
                value={`${formatMinutesAsHours(result.data.progress.totalCreditedMinutes)} h`}
                supportingText={`${result.data.progress.totalCreditedMinutes.toLocaleString()} credited min`}
                accent
              />
              <MetricCard
                label="Cohort Remaining Hours"
                value={`${formatMinutesAsHours(result.data.progress.totalRemainingMinutes)} h`}
                supportingText={`${result.data.progress.totalRemainingMinutes.toLocaleString()} remaining min`}
              />
            </div>

            <Card>
              <CardContent className="space-y-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-ink-primary">
                    Weighted Cohort Completion (Recorded Progress Only)
                  </span>
                  <span className="font-semibold tabular-nums text-brand-slate">
                    {result.data.progress.weightedCompletionPercent !== null
                      ? `${result.data.progress.weightedCompletionPercent.toFixed(1)}%`
                      : "Unavailable (no required-hours denominator)"}
                  </span>
                </div>
                {result.data.progress.weightedCompletionPercent !== null && (
                  <ProgressBar
                    percent={result.data.progress.weightedCompletionPercent}
                    label="Weighted cohort internship completion"
                  />
                )}
                <p className="text-xs text-ink-muted">
                  Formula: sum of credited minutes bounded by each intern&apos;s required minutes
                  divided by sum of required minutes (
                  {formatMinutesAsHours(result.data.progress.totalRequiredMinutes)} h across{" "}
                  {result.data.progress.internsWithProgressRecord} recorded intern
                  {result.data.progress.internsWithProgressRecord === 1 ? "" : "s"}). Projected
                  completion dates remain provisional estimates.
                </p>
              </CardContent>
            </Card>
          </section>

          {/* Attendance & Operational Attention Overview */}
          <section aria-labelledby="admin-attention-heading" className="space-y-3">
            <SectionHeader
              title="Attendance & Operational Attention"
              description="Read-only operational indicators distinguishing unique interns from session and request counts."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Active Sessions"
                value={String(result.data.attention.activeSessionsCount)}
                supportingText={`${result.data.attention.internsWithActiveSessions} intern(s) currently timed in (uncredited)`}
                icon={<Clock className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Flagged Missing Outs"
                value={String(result.data.attention.flaggedSessionsCount)}
                supportingText={`${result.data.attention.internsWithFlaggedSessions} intern(s) with unresolved flags`}
                accent={result.data.attention.flaggedSessionsCount > 0}
                icon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Pending Non-Working Days"
                value={String(result.data.attention.pendingNonWorkingSessionsCount)}
                supportingText={`${result.data.attention.internsWithPendingNonWorking} intern(s) awaiting supervisor approval`}
                icon={<Clock className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Pending Corrections"
                value={String(result.data.attention.pendingCorrectionRequestsCount)}
                supportingText={`${result.data.attention.internsWithPendingCorrections} intern(s) with open requests`}
                accent={result.data.attention.pendingCorrectionRequestsCount > 0}
                icon={<FileWarning className="h-4 w-4" aria-hidden="true" />}
              />
            </div>

            {(result.data.accounts.activeInternsWithoutActiveSupervisor > 0 ||
              result.data.attention.internsMissingProgressCount > 0) && (
              <AlertBanner variant="warning" title="Cohort data completeness notices">
                <ul className="list-disc space-y-1 pl-4 text-xs">
                  {result.data.accounts.activeInternsWithoutActiveSupervisor > 0 && (
                    <li>
                      {result.data.accounts.activeInternsWithoutActiveSupervisor} active intern(s)
                      lack an active assigned supervisor.
                    </li>
                  )}
                  {result.data.attention.internsMissingProgressCount > 0 && (
                    <li>
                      {result.data.attention.internsMissingProgressCount} registered intern(s) do
                      not yet have a recorded Internship Progress row.
                    </li>
                  )}
                </ul>
              </AlertBanner>
            )}
          </section>

          {/* Team & Supervisor Coverage Overview */}
          <section aria-labelledby="admin-coverage-heading" className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <SectionHeader
                title="Team Cohort Breakdown"
                description="Intern distribution, assignment coverage, and open operational items by team."
              />
              {result.data.teams.length === 0 ? (
                <EmptyState
                  icon={<Users className="h-5 w-5" aria-hidden="true" />}
                  title="No intern teams recorded"
                  description="Registered intern cohorts grouped by team will appear here."
                />
              ) : (
                <TableContainer aria-label="Team cohort summary">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Team</TableHead>
                        <TableHead>Active / Total</TableHead>
                        <TableHead>Assigned</TableHead>
                        <TableHead>Flagged</TableHead>
                        <TableHead>Pending Corr.</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.data.teams.map((t) => (
                        <TableRow key={t.teamName}>
                          <TableCell className="font-medium text-ink-primary">
                            {t.teamName}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {t.activeInterns} / {t.totalInterns}
                          </TableCell>
                          <TableCell className="tabular-nums">{t.assignedInterns}</TableCell>
                          <TableCell className="tabular-nums">{t.flaggedSessionsCount}</TableCell>
                          <TableCell className="tabular-nums">
                            {t.pendingCorrectionRequestsCount}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </div>

            <div className="space-y-3">
              <SectionHeader
                title="Supervisor Coverage"
                description="Registered supervisor accounts and assigned intern workload."
              />
              {result.data.supervisors.length === 0 ? (
                <EmptyState
                  icon={<ShieldCheck className="h-5 w-5" aria-hidden="true" />}
                  title="No supervisor accounts registered"
                  description="Active and inactive supervisor assignments will appear here."
                />
              ) : (
                <TableContainer aria-label="Supervisor coverage summary">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Supervisor</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Assigned</TableHead>
                        <TableHead>Flagged</TableHead>
                        <TableHead>Pending Corr.</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.data.supervisors.map((s) => (
                        <TableRow key={s.supervisorId}>
                          <TableCell>
                            <div className="font-medium text-ink-primary">{s.fullName}</div>
                            <div className="font-mono text-[11px] text-ink-muted">
                              {s.supervisorId} · {s.team}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant={s.accountStatus === "ACTIVE" ? "info" : "neutral"}>
                              {s.accountStatus === "ACTIVE" ? "Active" : "Inactive"}
                            </Badge>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {s.activeAssignedInternCount} / {s.assignedInternCount}
                          </TableCell>
                          <TableCell className="tabular-nums">{s.flaggedSessionsCount}</TableCell>
                          <TableCell className="tabular-nums">
                            {s.pendingCorrectionRequestsCount}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </div>
          </section>

          {/* Recent Administrative Activity (Read-Only Audit Preview) */}
          <section aria-labelledby="admin-audit-heading" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionHeader
                title="Recent Attendance Adjustment Activity"
                description={`Showing up to 8 most recent entries out of ${result.data.totalAuditLogsCount} immutable audit record(s).`}
              />
              <Button asChild variant="outline" size="sm">
                <Link href="/supervisor/audit">
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Full Audit History</span>
                </Link>
              </Button>
            </div>

            {result.data.recentActivity.length === 0 ? (
              <EmptyState
                icon={<History className="h-5 w-5" aria-hidden="true" />}
                title="No attendance adjustments recorded yet"
                description="Approved corrections and audited supervisor adjustments will appear here."
              />
            ) : (
              <div className="space-y-2.5">
                {result.data.recentActivity.map((item) => (
                  <Card key={item.logId}>
                    <CardHeader className="pb-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <CardTitle className="text-sm">
                            {item.internName}{" "}
                            <span className="font-mono text-xs font-normal text-ink-muted">
                              ({item.internId})
                            </span>
                          </CardTitle>
                          <CardDescription className="tabular-nums">
                            {item.createdAtManila} (Asia/Manila) · Session:{" "}
                            <span className="font-mono">{item.sessionId}</span>
                          </CardDescription>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="info">{item.actionLabel}</Badge>
                          {item.relatedRequestId && (
                            <Badge variant="cream">Correction: {item.relatedRequestId}</Badge>
                          )}
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-1 text-xs text-ink-secondary">
                      <p className="break-words">
                        <strong className="text-ink-primary">Reason:</strong> {item.reason}
                      </p>
                      <p>
                        <strong className="text-ink-primary">Authorized Actor:</strong>{" "}
                        {item.actorName} (<span className="font-mono">{item.actorUserId}</span> ·{" "}
                        {item.actorRole})
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

            <Card className="bg-surface-secondary">
              <CardContent className="flex items-start gap-2.5 py-3.5 text-xs text-ink-secondary">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                <p>
                  Audit entries are append-only and read-only. Raw personal Discord identifiers,
                  emails, idempotency keys, and payload hashes are intentionally excluded from this
                  overview.
                </p>
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
