import Link from "next/link";
import { ArrowLeft, Info, ShieldCheck } from "lucide-react";
import { DEFAULT_ATTENDANCE_POLICY } from "@hiraiya/core";
import { AdminHolidaysManager } from "@/components/admin/admin-holidays-manager";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader, SectionHeader } from "@/components/ui/page-header";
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
import { loadAdminHolidaysPageData } from "@/lib/dashboard/admin-holidays";

export const dynamic = "force-dynamic";

export default async function AdminHolidaysPage() {
  const admin = await requirePageAccess({ allowedRoles: ["ADMIN"] });
  const result = await loadAdminHolidaysPageData(admin);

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
        title="Holiday Calendar & Attendance Policy"
        description={`Manage non-working (OFF) and working (WORKING) holiday dates and review authoritative attendance policies · Timezone: ${DEFAULT_ATTENDANCE_POLICY.timezone} (UTC+8)`}
      />

      {!result.ok ? (
        <AlertBanner
          variant="danger"
          title={
            result.reason === "forbidden"
              ? "Administrator access denied"
              : "Holiday calendar temporarily unavailable"
          }
        >
          {result.errorMessage}
        </AlertBanner>
      ) : (
        <>
          <section aria-labelledby="admin-holidays-section" className="space-y-3">
            <SectionHeader
              title="Holiday Calendar"
              description="Dates marked OFF require supervisor approval before hours are credited and are excluded from Mon–Fri projected completion workdays."
            />
            <AdminHolidaysManager
              savedHolidays={result.data.holidays}
              calendarVersion={result.data.calendarVersion}
              availableYears={result.data.availableYears}
            />
          </section>

          {/* Read-Only Authoritative Attendance Policy Visibility (POL-01 through POL-11) */}
          <section aria-labelledby="admin-policy-section" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionHeader
                title="Attendance Policy Visibility (Read-Only)"
                description="Centralized values sourced directly from @hiraiya/core DEFAULT_ATTENDANCE_POLICY. Runtime editing is intentionally disabled."
              />
              <Badge variant="warning">
                Configuration Status:{" "}
                {result.data.policyConfigStatus === "PROVISIONAL_MVP"
                  ? "Provisional MVP"
                  : "Management Confirmed"}
              </Badge>
            </div>

            <TableContainer aria-label="Authoritative attendance business policies">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Policy ID</TableHead>
                    <TableHead>Policy Area</TableHead>
                    <TableHead>Configured Value</TableHead>
                    <TableHead>Governance Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.data.policies.map((pol) => (
                    <TableRow key={pol.id}>
                      <TableCell className="font-mono text-xs font-semibold text-ink-primary whitespace-nowrap">
                        {pol.id}
                      </TableCell>
                      <TableCell className="font-medium text-ink-primary">{pol.label}</TableCell>
                      <TableCell className="text-xs text-ink-secondary">
                        {pol.configuredValue}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge
                          variant={pol.approvalStatus === "CONFIRMED" ? "success" : "warning"}
                        >
                          {pol.approvalStatus === "CONFIRMED"
                            ? "Confirmed"
                            : "Provisional · Pending Sign-Off"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>

            <Card className="bg-surface-secondary">
              <CardContent className="space-y-2 py-3.5 text-xs text-ink-secondary">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                  <p>
                    Holiday calendar management does not grant attendance-editing authority.
                    Provisional MVP policies (<code>POL-06</code>–<code>POL-11</code>) and official
                    production holiday calendars require formal management confirmation prior to
                    production rollout.
                  </p>
                </div>
                <div className="flex items-start gap-2">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                  <p>
                    Dedicated historical holiday change auditing is not yet part of the seven-tab
                    MVP schema; attendance <code>Adjustment Logs</code> remain reserved strictly for
                    attendance mutations.
                  </p>
                </div>
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
