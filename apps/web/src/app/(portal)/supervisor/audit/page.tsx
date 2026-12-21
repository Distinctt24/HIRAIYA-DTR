import Link from "next/link";
import { ArrowLeft, Info } from "lucide-react";
import { DEFAULT_ATTENDANCE_POLICY } from "@hiraiya/core";
import { SupervisorAuditViewer } from "@/components/supervisor/supervisor-audit-viewer";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requirePageAccess } from "@/lib/auth/page-guard";
import { loadSupervisorAuditHistoryData } from "@/lib/dashboard/supervisor-audit";

export const dynamic = "force-dynamic";

export default async function SupervisorAuditPage() {
  const actor = await requirePageAccess({ allowedRoles: ["SUPERVISOR", "ADMIN"] });
  const result = await loadSupervisorAuditHistoryData(actor);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="outline" size="sm">
          <Link href={actor.role === "ADMIN" ? "/admin" : "/supervisor"}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Dashboard</span>
          </Link>
        </Button>
        <Badge variant="neutral">Read-Only Append-Only Audit Trail</Badge>
      </div>

      <PageHeader
        eyebrow="Audit & Compliance"
        title="Attendance Adjustment History"
        description={`Immutable write-ahead adjustment records for authorized interns · Timezone: ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8)`}
      />

      {!result.ok ? (
        <AlertBanner
          variant="danger"
          title={
            result.reason === "forbidden"
              ? "Unauthorized audit log access"
              : "Audit history temporarily unavailable"
          }
        >
          {result.errorMessage}
        </AlertBanner>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
            <Badge variant="info">{result.data.scopeLabel}</Badge>
            <span>
              Total logged adjustments:{" "}
              <strong className="text-ink-primary">{result.data.totalLogs}</strong>
            </span>
          </div>

          <SupervisorAuditViewer
            logs={result.data.logs}
            assignedInterns={result.data.assignedInterns}
            availableMonths={result.data.availableMonths}
          />

          <Card className="bg-surface-secondary">
            <CardContent className="flex items-start gap-2.5 py-3.5 text-xs text-ink-secondary">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
              <p>
                Adjustment Logs are append-only and written ahead of attendance mutations for
                crash-safe idempotency and auditability. Audit entries cannot be edited or deleted.
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
