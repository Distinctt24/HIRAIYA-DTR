import Link from "next/link";
import { ArrowLeft, CheckCircle2, ClipboardList, Clock, XCircle } from "lucide-react";
import { DEFAULT_ATTENDANCE_POLICY } from "@hiraiya/core";
import { CorrectionReviewQueue } from "@/components/supervisor/correction-review-queue";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Button } from "@/components/ui/button";
import { MetricCard } from "@/components/ui/metric-card";
import { PageHeader, SectionHeader } from "@/components/ui/page-header";
import { requirePageAccess } from "@/lib/auth/page-guard";
import { loadSupervisorCorrectionQueueData } from "@/lib/dashboard/supervisor-corrections";

export const dynamic = "force-dynamic";

export default async function SupervisorCorrectionsPage() {
  const supervisor = await requirePageAccess({ allowedRoles: ["SUPERVISOR"] });
  const result = await loadSupervisorCorrectionQueueData(supervisor);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Supervisor Portal"
        title="Correction Review Queue"
        description={`Assigned interns under ${supervisor.fullName} · Timezone: ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8)`}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/supervisor">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Dashboard</span>
            </Link>
          </Button>
        }
      />

      {!result.ok ? (
        <AlertBanner variant="danger" title="Correction review queue temporarily unavailable">
          {result.errorMessage}
        </AlertBanner>
      ) : (
        <>
          <section aria-labelledby="sup-queue-metrics" className="space-y-3">
            <SectionHeader
              title="Queue Summary"
              description="Authoritative correction request counts scoped strictly to your currently assigned interns."
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Total Requests"
                value={String(result.data.counts.total)}
                supportingText={`Across ${result.data.counts.affectedInternsCount} assigned intern${result.data.counts.affectedInternsCount === 1 ? "" : "s"}`}
                icon={<ClipboardList className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Pending Review"
                value={String(result.data.counts.pending)}
                supportingText="Requests awaiting supervisor decision"
                accent={result.data.counts.pending > 0}
                icon={<Clock className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Approved"
                value={String(result.data.counts.approved)}
                supportingText="Applied with immutable audit logs"
                icon={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
              />
              <MetricCard
                label="Rejected"
                value={String(result.data.counts.rejected)}
                supportingText="Closed without attendance changes"
                icon={<XCircle className="h-4 w-4" aria-hidden="true" />}
              />
            </div>
          </section>

          <section aria-labelledby="sup-queue-list" className="space-y-3">
            <SectionHeader
              title="Assigned Correction Requests"
              description="Compare current recorded attendance against intern proposals before recording an audited Approve or Reject decision."
            />
            <CorrectionReviewQueue
              items={result.data.items}
              canEditAttendance={result.data.supervisor.canEditAttendance}
            />
          </section>
        </>
      )}
    </div>
  );
}
