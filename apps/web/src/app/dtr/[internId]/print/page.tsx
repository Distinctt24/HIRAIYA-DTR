import Link from "next/link";
import type { InternProfile } from "@hiraiya/core";
import { HiraiyaEmblem, HiraiyaWordmark } from "@/components/brand/hiraiya-logo";
import { DtrConsolidatedDocument } from "@/components/dtr/dtr-consolidated-document";
import { DtrMonthlyDocument } from "@/components/dtr/dtr-monthly-document";
import { DtrPrintToolbar } from "@/components/dtr/dtr-print-toolbar";
import { DtrShiftRecordsSection } from "@/components/dtr/dtr-shift-records-section";
import { Button } from "@/components/ui/button";
import { getAppRuntime } from "@/lib/auth";
import { requirePageAccess } from "@/lib/auth/page-guard";
import { resolveDtrEnvironmentDesignation } from "@/lib/dtr/environment-designation";
import { loadAuthoritativeDtrReport } from "@/lib/dtr/load-dtr-report";
import { isValidDtrMonthKey } from "@/lib/dtr/reporting-model";
import { buildShiftDtrReportRows, type ShiftDtrReportRow } from "@/lib/dtr/shift-reporting";

export const dynamic = "force-dynamic";

function resolveBackNavigation(actor: InternProfile, targetInternId: string): {
  readonly href: string;
  readonly label: string;
} {
  if (actor.role === "INTERN") {
    return { href: "/intern/dtr", label: "Back to My DTR" };
  }
  if (actor.role === "SUPERVISOR") {
    return {
      href: `/supervisor/interns/${encodeURIComponent(targetInternId)}`,
      label: "Back to Intern Profile",
    };
  }
  return { href: "/admin/users", label: "Back to User Directory" };
}

function getCurrentManilaMonthKey(): string {
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
  return isValidDtrMonthKey(formatted) ? formatted : "2026-12";
}

export default async function DtrPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ internId: string }>;
  searchParams: Promise<{ mode?: string; month?: string }>;
}) {
  const { internId } = await params;
  const actor = await requirePageAccess({
    allowedRoles: ["INTERN", "SUPERVISOR", "ADMIN"],
    targetInternId: internId,
  });

  const query = await searchParams;
  const backNav = resolveBackNavigation(actor, internId);
  const rawMode = query.mode?.trim().toLowerCase();
  const envDesignation = resolveDtrEnvironmentDesignation();
  const fallbackMonth = getCurrentManilaMonthKey();

  let allShiftRows: ShiftDtrReportRow[] = [];
  try {
    const runtime = getAppRuntime();
    if (runtime.shiftService) {
      const snaps = await runtime.shiftService.listShiftSnapshots(
        internId,
        new Date().toISOString(),
      );
      allShiftRows = buildShiftDtrReportRows(snaps);
    }
  } catch {
    // Gracefully omit on legacy 8-tab sheets without Shift Events tab
  }

  // Reject unrecognized mode explicitly
  if (rawMode !== undefined && rawMode !== "" && rawMode !== "monthly" && rawMode !== "consolidated") {
    return (
      <main
        id="main-content"
        className="dtr-print-page min-h-screen bg-brand-cream p-3 sm:p-6 print:bg-white print:p-0"
      >
        <DtrPrintToolbar
          internId={internId}
          mode="monthly"
          selectedMonth={fallbackMonth}
          backHref={backNav.href}
          backLabel={backNav.label}
          canPrint={false}
        />

        <section
          role="alert"
          className="mx-auto max-w-[210mm] rounded-lg border border-surface-border bg-white p-8 shadow-sm"
        >
          <h1 className="text-lg font-bold text-brand-slate">Invalid DTR Report Mode</h1>
          <p className="mt-2 text-sm text-ink-secondary">
            The requested report mode is not supported. Choose Monthly or Consolidated DTR below.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild variant="primary" size="sm">
              <Link
                href={`/dtr/${encodeURIComponent(internId)}/print?mode=monthly&month=${encodeURIComponent(fallbackMonth)}`}
              >
                Open Current Month ({fallbackMonth})
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/dtr/${encodeURIComponent(internId)}/print?mode=consolidated`}>
                Open Consolidated DTR
              </Link>
            </Button>
          </div>
        </section>
      </main>
    );
  }

  // Consolidated Multi-Page DTR (Phase 8E.3)
  if (rawMode === "consolidated") {
    const result = await loadAuthoritativeDtrReport({
      actor,
      targetInternId: internId,
      mode: "consolidated",
    });

    if (!result.ok) {
      const heading =
        result.reason === "forbidden"
          ? "Access Restricted"
          : result.reason === "not_found"
            ? "Intern Record Not Found"
            : "Consolidated DTR Temporarily Unavailable";

      return (
        <main
          id="main-content"
          className="dtr-print-page min-h-screen bg-brand-cream p-3 sm:p-6 print:bg-white print:p-0"
        >
          <DtrPrintToolbar
            internId={internId}
            mode="consolidated"
            selectedMonth={fallbackMonth}
            backHref={backNav.href}
            backLabel={backNav.label}
            canPrint={false}
          />
          <section
            role="alert"
            className="mx-auto max-w-[210mm] rounded-lg border border-surface-border bg-white p-8 shadow-sm"
          >
            <header className="flex items-center justify-between border-b-2 border-brand-orange pb-3">
              <HiraiyaWordmark variant="primary" className="w-36" />
              <HiraiyaEmblem className="w-6" />
            </header>
            <div className="mt-5">
              <h1 className="text-lg font-bold text-brand-slate">{heading}</h1>
              <p className="mt-2 text-sm text-ink-secondary">{result.errorMessage}</p>
              <div className="mt-5">
                <Button asChild variant="secondary" size="sm">
                  <Link href={backNav.href}>{backNav.label}</Link>
                </Button>
              </div>
            </div>
          </section>
        </main>
      );
    }

    return (
      <main
        id="main-content"
        className="dtr-print-page min-h-screen bg-brand-cream p-3 sm:p-6 print:bg-white print:p-0"
      >
        <DtrPrintToolbar
          internId={result.data.profile.internId}
          internName={result.data.profile.fullName}
          mode="consolidated"
          selectedMonth={fallbackMonth}
          backHref={backNav.href}
          backLabel={backNav.label}
          canPrint={true}
        />

        <DtrConsolidatedDocument
          report={result.data}
          isNonProductionEnvironment={envDesignation.isTestOrReviewCopy}
        />

        <DtrShiftRecordsSection rows={allShiftRows} />
      </main>
    );
  }

  // Monthly A4 Portrait DTR (Phase 8E.2)
  const effectiveMonth = query.month === undefined ? fallbackMonth : query.month;
  const toolbarMonth = isValidDtrMonthKey(effectiveMonth) ? effectiveMonth.trim() : null;

  const result = await loadAuthoritativeDtrReport({
    actor,
    targetInternId: internId,
    mode: "monthly",
    monthKey: effectiveMonth,
  });

  if (!result.ok) {
    const heading =
      result.reason === "invalid_params"
        ? "Invalid Reporting Month"
        : result.reason === "forbidden"
          ? "Access Restricted"
          : result.reason === "not_found"
            ? "Intern Record Not Found"
            : "DTR Report Temporarily Unavailable";

    return (
      <main
        id="main-content"
        className="dtr-print-page min-h-screen bg-brand-cream p-3 sm:p-6 print:bg-white print:p-0"
      >
        <DtrPrintToolbar
          internId={internId}
          mode="monthly"
          selectedMonth={toolbarMonth}
          backHref={backNav.href}
          backLabel={backNav.label}
          canPrint={false}
        />

        <section
          role="alert"
          className="mx-auto max-w-[210mm] rounded-lg border border-surface-border bg-white p-8 shadow-sm"
        >
          <header className="flex items-center justify-between border-b-2 border-brand-orange pb-3">
            <HiraiyaWordmark variant="primary" className="w-36" />
            <HiraiyaEmblem className="w-6" />
          </header>

          <div className="mt-5">
            <h1 className="text-lg font-bold text-brand-slate">{heading}</h1>
            <p className="mt-2 text-sm text-ink-secondary">{result.errorMessage}</p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              {result.reason === "invalid_params" ? (
                <Button asChild variant="primary" size="sm">
                  <Link
                    href={`/dtr/${encodeURIComponent(internId)}/print?mode=monthly&month=${encodeURIComponent(fallbackMonth)}`}
                  >
                    Load Current Month ({fallbackMonth})
                  </Link>
                </Button>
              ) : null}
              <Button asChild variant="secondary" size="sm">
                <Link href={backNav.href}>{backNav.label}</Link>
              </Button>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main
      id="main-content"
      className="dtr-print-page min-h-screen bg-brand-cream p-3 sm:p-6 print:bg-white print:p-0"
    >
      <DtrPrintToolbar
        internId={result.data.profile.internId}
        internName={result.data.profile.fullName}
        mode="monthly"
        selectedMonth={result.data.period.monthKey}
        backHref={backNav.href}
        backLabel={backNav.label}
        canPrint={true}
      />

      <DtrMonthlyDocument
        report={result.data}
        isNonProductionEnvironment={envDesignation.isTestOrReviewCopy}
      />

      <DtrShiftRecordsSection
        rows={allShiftRows.filter((r) =>
          result.data.period.monthKey
            ? r.attributionDate.startsWith(result.data.period.monthKey)
            : true,
        )}
      />
    </main>
  );
}
