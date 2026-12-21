import Link from "next/link";
import { ArrowLeft, Info } from "lucide-react";
import { DEFAULT_ATTENDANCE_POLICY } from "@hiraiya/core";
import { AdminUsersManager } from "@/components/admin/admin-users-manager";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { extractManilaDateAndTime } from "@/lib/attendance/adjustment";
import { requirePageAccess } from "@/lib/auth/page-guard";
import { loadAdminUsersPageData } from "@/lib/dashboard/admin-users";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const admin = await requirePageAccess({ allowedRoles: ["ADMIN"] });
  const result = await loadAdminUsersPageData(admin);
  const defaultStartDate =
    extractManilaDateAndTime(new Date().toISOString())?.dateYmd ?? "2026-12-21";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="outline" size="sm">
          <Link href="/admin">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to System Overview</span>
          </Link>
        </Button>
      </div>

      <PageHeader
        eyebrow="Administration"
        title="Users, Roles & Supervisor Assignments"
        description={`Manage application accounts, roles, supervisor assignments, and account status · Timezone: ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8)`}
      />

      {!result.ok ? (
        <AlertBanner
          variant="danger"
          title={
            result.reason === "forbidden"
              ? "Administrator access denied"
              : "User directory temporarily unavailable"
          }
        >
          {result.errorMessage}
        </AlertBanner>
      ) : (
        <>
          <AdminUsersManager
            currentAdminId={result.data.currentAdminId}
            users={result.data.users}
            eligibleSupervisors={result.data.eligibleSupervisors}
            availableTeams={result.data.availableTeams}
            defaultStartDate={defaultStartDate}
          />

          <Card className="bg-surface-secondary">
            <CardContent className="flex items-start gap-2.5 py-3.5 text-xs text-ink-secondary">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
              <p>
                Account changes are persisted directly to the authoritative <code>Interns</code>{" "}
                tab under single-writer locking. Dedicated administrative change-audit logging is
                not yet part of the seven-tab MVP schema and is tracked as a pre-production
                enhancement; attendance <code>Adjustment Logs</code> remain strictly reserved for
                attendance mutations.
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
