import { formatMinutesAsHours } from "@hiraiya/core";
import { HiraiyaEmblem, HiraiyaWordmark } from "@/components/brand/hiraiya-logo";
import type { AuthoritativeDtrReportModel } from "@/lib/dtr/reporting-model";
import {
  DtrAttendanceTableHeader,
  DtrCertificationSection,
  DtrPrintFooter,
  buildDtrDocumentDesignation,
  formatDtrHours,
  formatDtrSessionStatusLabel,
  formatDtrSourceLabel,
  renderDtrDayGroupRows,
} from "./dtr-shared";

export { formatDtrHours, formatDtrSessionStatusLabel, formatDtrSourceLabel };

export const buildMonthlyDtrDesignation = buildDtrDocumentDesignation;

export interface DtrMonthlyDocumentProps {
  readonly report: AuthoritativeDtrReportModel;
  /**
   * When true, renders a visible, printable non-production TEST / REVIEW COPY
   * designation so test printouts can never be mistaken for production records.
   */
  readonly isNonProductionEnvironment?: boolean;
}

/**
 * Official HIRAIYA Monthly A4 Portrait DTR Document.
 *
 * Pure Server Component driven strictly by `AuthoritativeDtrReportModel`:
 * - Uses official unmodified HIRAIYA SVG assets.
 * - Separates Monthly Credited Hours from Overall Internship Progress.
 * - Never recalculates credited hours from raw timestamps or fabricates zero on missing records.
 * - Renders day-level Break, Credited, and Excess totals once per date across multi-session days.
 */
export function DtrMonthlyDocument({
  report,
  isNonProductionEnvironment = true,
}: DtrMonthlyDocumentProps) {
  const designation = buildDtrDocumentDesignation({
    report,
    isNonProductionEnvironment,
  });

  const progressMissing =
    report.overallProgress.status === "MISSING_PROGRESS_RECORD" ||
    report.overallProgress.totalCreditedMinutes === null ||
    report.overallProgress.remainingMinutes === null;

  const progressHasConsistencyWarning =
    report.overallProgress.status === "CONSISTENCY_WARNING";

  return (
    <article
      className="dtr-print-sheet mx-auto w-full max-w-[210mm] overflow-x-hidden rounded-lg border border-surface-border bg-white p-4 text-ink-primary shadow-sm sm:p-7 print:overflow-visible print:p-0"
      aria-label={`Monthly Daily Time Record for ${report.profile.fullName} — ${report.period.periodLabel}`}
    >
      {/* Official Brand Header */}
      <header className="flex items-center justify-between gap-4 border-b-2 border-brand-orange pb-3">
        <div className="min-w-0">
          <HiraiyaWordmark variant="primary" className="w-40 print:w-36" />
          <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Team Takumi · Internship Attendance Management System
          </p>
        </div>
        <HiraiyaEmblem className="w-7 shrink-0 print:w-6" />
      </header>

      {/* Document Title & Period */}
      <div className="mt-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold tracking-wide text-brand-slate print:text-base">
            INTERNSHIP DAILY TIME RECORD
          </h1>
          <p className="mt-0.5 text-xs font-medium text-ink-secondary">
            {report.period.periodLabel} ({report.period.monthKey}) · Monthly A4 Portrait DTR ·{" "}
            {report.period.timezone}
          </p>
        </div>
        <div className="text-right text-[11px] text-ink-muted">
          <div>
            <span className="font-semibold text-brand-slate">Profile ID:</span>{" "}
            <span className="tabular-nums">{report.profile.internId}</span>
          </div>
          <div>
            <span className="font-semibold text-brand-slate">Generated:</span>{" "}
            <span className="tabular-nums">{report.period.generatedAtManila}</span>
          </div>
        </div>
      </div>

      {/* Printable Environment / Reconciliation Designation Banner */}
      {isNonProductionEnvironment ||
      designation.requiresReconciliation ||
      report.integrity.hasUnresolvedSessionsInPeriod ? (
        <section
          className="dtr-print-banner mt-3 rounded border border-brand-slate/40 bg-brand-cream-subtle px-3 py-2 text-xs text-ink-primary"
          aria-label="Document status and integrity notice"
        >
          <p className="font-bold tracking-wide text-brand-slate">{designation.primaryLabel}</p>
          {report.integrity.warnings.length > 0 ? (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-ink-primary">
              {report.integrity.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          {report.integrity.hasUnresolvedSessionsInPeriod ? (
            <p className="mt-1 text-[11px] text-ink-secondary">
              Note: Active, pending-approval, or flagged sessions within this month are excluded
              from credited totals until resolved or approved by a supervisor.
            </p>
          ) : null}
        </section>
      ) : null}

      {/* 01 / Intern Information */}
      <section className="mt-4" aria-labelledby="dtr-sec-info">
        <h2
          id="dtr-sec-info"
          className="border-b border-surface-border pb-1 text-xs font-bold uppercase tracking-wider text-brand-slate"
        >
          01 / Intern Information
        </h2>
        <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1.5 border border-surface-border bg-brand-cream-subtle p-3 text-xs sm:grid-cols-2 print:grid-cols-2 print:bg-white">
          <div className="break-words">
            <span className="font-semibold text-brand-slate">Full Name:</span>{" "}
            <span>{report.profile.fullName}</span>
          </div>
          <div className="break-words">
            <span className="font-semibold text-brand-slate">School / University:</span>{" "}
            <span>{report.profile.school}</span>
          </div>
          <div className="break-words">
            <span className="font-semibold text-brand-slate">Course:</span>{" "}
            <span>{report.profile.course}</span>
          </div>
          <div className="break-words">
            <span className="font-semibold text-brand-slate">Team:</span>{" "}
            <span>{report.profile.team}</span>
          </div>
          <div className="break-words">
            <span className="font-semibold text-brand-slate">Assigned Supervisor:</span>{" "}
            <span>
              {report.profile.supervisorName ?? "Unassigned (No Active Supervisor Assigned)"}
            </span>
          </div>
          <div>
            <span className="font-semibold text-brand-slate">Internship Start Date:</span>{" "}
            <span className="tabular-nums">{report.profile.startDate}</span>
          </div>
          <div>
            <span className="font-semibold text-brand-slate">Projected Completion (Estimate):</span>{" "}
            <span className="tabular-nums">
              {report.overallProgress.projectedCompletionDate
                ? `${report.overallProgress.projectedCompletionDate} (Estimate)`
                : "Unavailable (Estimate)"}
            </span>
          </div>
          <div>
            <span className="font-semibold text-brand-slate">Reporting Month:</span>{" "}
            <span>
              {report.period.periodLabel} ({report.period.monthKey})
            </span>
          </div>
        </div>
      </section>

      {/* 02 / Hours & Completion Summary */}
      <section className="mt-4" aria-labelledby="dtr-sec-summary">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-surface-border pb-1">
          <h2
            id="dtr-sec-summary"
            className="text-xs font-bold uppercase tracking-wider text-brand-slate"
          >
            02 / Hours &amp; Completion Summary
          </h2>
          <p className="text-[10px] text-ink-muted">{report.period.scopeDescription}</p>
        </div>

        <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 print:grid-cols-4">
          <div className="border border-surface-border p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Monthly Credited Hours
            </p>
            <p className="mt-1 text-sm font-bold text-brand-slate tabular-nums">
              {formatMinutesAsHours(report.periodTotals.totalCreditedMinutes)} hrs
            </p>
            <p className="mt-0.5 text-[10px] text-ink-muted">
              {report.periodTotals.workingDaysLogged} logged day(s) in {report.period.periodLabel}
            </p>
          </div>

          <div className="border border-surface-border p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Required Internship Hours
            </p>
            <p className="mt-1 text-sm font-bold text-brand-slate tabular-nums">
              {formatMinutesAsHours(report.overallProgress.requiredMinutes)} hrs
            </p>
            <p className="mt-0.5 text-[10px] text-ink-muted">Configured internship target</p>
          </div>

          <div className="border border-surface-border p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Overall Credited Hours
            </p>
            {progressMissing ? (
              <>
                <p className="mt-1 text-sm font-bold text-brand-slate">Unavailable</p>
                <p className="mt-0.5 text-[10px] text-ink-muted">Reconciliation required</p>
              </>
            ) : (
              <>
                <p className="mt-1 text-sm font-bold text-brand-slate tabular-nums">
                  {formatMinutesAsHours(report.overallProgress.totalCreditedMinutes ?? 0)} hrs
                </p>
                <p className="mt-0.5 text-[10px] text-ink-muted tabular-nums">
                  {report.overallProgress.completionPercent !== null
                    ? `${report.overallProgress.completionPercent.toFixed(1)}% of required`
                    : "Cumulative progress"}
                  {progressHasConsistencyWarning ? " · Check reconciliation" : ""}
                </p>
              </>
            )}
          </div>

          <div className="border border-surface-border p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Remaining Internship Hours
            </p>
            {progressMissing ? (
              <>
                <p className="mt-1 text-sm font-bold text-brand-slate">Unavailable</p>
                <p className="mt-0.5 text-[10px] text-ink-muted">Reconciliation required</p>
              </>
            ) : (
              <>
                <p className="mt-1 text-sm font-bold text-brand-slate tabular-nums">
                  {formatMinutesAsHours(report.overallProgress.remainingMinutes ?? 0)} hrs
                </p>
                <p className="mt-0.5 text-[10px] text-ink-muted">Overall remaining balance</p>
              </>
            )}
          </div>
        </div>
      </section>

      {/* 03 / Monthly Attendance Record */}
      <section className="mt-4" aria-labelledby="dtr-sec-attendance">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-surface-border pb-1">
          <h2
            id="dtr-sec-attendance"
            className="text-xs font-bold uppercase tracking-wider text-brand-slate"
          >
            03 / Monthly Attendance Record
          </h2>
          <p className="text-[10px] text-ink-muted">
            Day-level break, credited, and excess hours are aggregated once per date across all
            eligible sessions.
          </p>
        </div>

        <div className="dtr-table-scroll mt-2 overflow-x-auto">
          <table className="dtr-print-table w-full border-collapse text-[11px]">
            <DtrAttendanceTableHeader />

            {report.days.length === 0 ? (
              <tbody>
                <tr>
                  <td
                    colSpan={10}
                    className="border border-surface-border px-3 py-6 text-center text-xs text-ink-muted"
                  >
                    No recorded attendance sessions or daily summaries for{" "}
                    {report.period.periodLabel} ({report.period.monthKey}).
                  </td>
                </tr>
              </tbody>
            ) : (
              report.days.map((day) => renderDtrDayGroupRows(day))
            )}

            {/* Monthly Totals rendered once at the end of the table (not repeating tfoot) */}
            <tbody className="dtr-totals-group">
              <tr className="bg-brand-cream-subtle font-semibold text-brand-slate print:bg-white">
                <td colSpan={5} className="border border-surface-border px-2 py-1.5 text-left">
                  Monthly Totals ({report.period.periodLabel} ·{" "}
                  {report.periodTotals.workingDaysLogged} logged day(s))
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                  {formatDtrHours(report.periodTotals.totalRenderedMinutes)}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                  {formatDtrHours(report.periodTotals.totalBreakDeductionMinutes)}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right font-bold whitespace-nowrap tabular-nums">
                  {formatDtrHours(report.periodTotals.totalCreditedMinutes)}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                  {formatDtrHours(report.periodTotals.totalExcessMinutes)}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-left text-[10px] font-normal text-ink-muted">
                  Selected month only
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <DtrCertificationSection report={report} sectionNumber="04" />
      <DtrPrintFooter report={report} />
    </article>
  );
}
