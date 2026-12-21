import { formatMinutesAsHours } from "@hiraiya/core";
import { HiraiyaEmblem, HiraiyaWordmark } from "@/components/brand/hiraiya-logo";
import type { AuthoritativeDtrReportModel } from "@/lib/dtr/reporting-model";
import {
  DtrAttendanceTableHeader,
  DtrCertificationSection,
  DtrPrintFooter,
  buildDtrDocumentDesignation,
  formatDtrHours,
  renderDtrDayGroupRows,
} from "./dtr-shared";

export interface DtrConsolidatedDocumentProps {
  readonly report: AuthoritativeDtrReportModel;
  /**
   * When true, renders a visible, printable non-production TEST / REVIEW COPY
   * designation so test printouts can never be mistaken for production records.
   */
  readonly isNonProductionEnvironment?: boolean;
}

export function formatConsolidatedDateRange(report: AuthoritativeDtrReportModel): string {
  if (report.days.length === 0) {
    return "No recorded attendance dates";
  }
  const first = report.days[0]?.attendanceDate;
  const last = report.days[report.days.length - 1]?.attendanceDate;
  if (!first || !last) {
    return "No recorded attendance dates";
  }
  return first === last ? first : `${first} to ${last}`;
}

/**
 * Official HIRAIYA Consolidated Internship DTR (Multi-Page A4 Portrait).
 *
 * Pure Server Component driven strictly by `AuthoritativeDtrReportModel`:
 * - Chronological month-by-month sections (`report.monthlySections`), each with its own
 *   independent Monthly Subtotal (never repeating the consolidated total inside a month).
 * - Single Consolidated Internship Totals summary block (`report.periodTotals`) appearing once.
 * - Preserves attendance beyond planned calendar end dates without hardcoded date cutoffs.
 * - Clearly separates current Overall Internship Progress from historical monthly subtotals.
 */
export function DtrConsolidatedDocument({
  report,
  isNonProductionEnvironment = true,
}: DtrConsolidatedDocumentProps) {
  const designation = buildDtrDocumentDesignation({
    report,
    isNonProductionEnvironment,
  });

  const recordedRange = formatConsolidatedDateRange(report);

  const progressMissing =
    report.overallProgress.status === "MISSING_PROGRESS_RECORD" ||
    report.overallProgress.totalCreditedMinutes === null ||
    report.overallProgress.remainingMinutes === null;

  const progressHasConsistencyWarning =
    report.overallProgress.status === "CONSISTENCY_WARNING";

  return (
    <article
      className="dtr-print-sheet mx-auto w-full max-w-[210mm] overflow-x-hidden rounded-lg border border-surface-border bg-white p-4 text-ink-primary shadow-sm sm:p-7 print:overflow-visible print:p-0"
      aria-label={`Consolidated Daily Time Record for ${report.profile.fullName}`}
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

      {/* Document Title & Consolidated Scope */}
      <div className="mt-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold tracking-wide text-brand-slate print:text-base">
            INTERNSHIP DAILY TIME RECORD — CONSOLIDATED
          </h1>
          <p className="mt-0.5 text-xs font-medium text-ink-secondary">
            Full Recorded Internship Attendance History · {report.monthlySections.length} Month
            Section(s) · {report.period.timezone}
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
              Note: Active, pending-approval, or flagged sessions are excluded from credited totals
              until resolved or approved by a supervisor.
            </p>
          ) : null}
        </section>
      ) : null}

      {/* 01 / Intern Information */}
      <section className="mt-4" aria-labelledby="dtr-cons-info">
        <h2
          id="dtr-cons-info"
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
            <span className="font-semibold text-brand-slate">Recorded Reporting Date Range:</span>{" "}
            <span className="tabular-nums">{recordedRange}</span>
          </div>
          <div>
            <span className="font-semibold text-brand-slate">Projected Completion (Estimate):</span>{" "}
            <span className="tabular-nums">
              {report.overallProgress.projectedCompletionDate
                ? `${report.overallProgress.projectedCompletionDate} (Estimate)`
                : "Unavailable (Estimate)"}
            </span>
          </div>
        </div>
      </section>

      {/* 02 / Overall Internship Progress Summary */}
      <section className="mt-4" aria-labelledby="dtr-cons-progress">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-surface-border pb-1">
          <h2
            id="dtr-cons-progress"
            className="text-xs font-bold uppercase tracking-wider text-brand-slate"
          >
            02 / Overall Internship Progress
          </h2>
          <p className="text-[10px] text-ink-muted">
            Current cumulative progress record (separate from individual monthly subtotals below).
          </p>
        </div>

        <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 print:grid-cols-4">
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
                  {progressHasConsistencyWarning
                    ? "Differs from daily summaries"
                    : "Persisted progress record"}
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
                <p className="mt-0.5 text-[10px] text-ink-muted">Remaining balance</p>
              </>
            )}
          </div>

          <div className="border border-surface-border p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Overall Completion
            </p>
            {progressMissing || report.overallProgress.completionPercent === null ? (
              <>
                <p className="mt-1 text-sm font-bold text-brand-slate">Unavailable</p>
                <p className="mt-0.5 text-[10px] text-ink-muted">Reconciliation required</p>
              </>
            ) : (
              <>
                <p className="mt-1 text-sm font-bold text-brand-slate tabular-nums">
                  {report.overallProgress.completionPercent.toFixed(1)}%
                </p>
                <p className="mt-0.5 text-[10px] text-ink-muted tabular-nums">
                  {report.periodTotals.workingDaysLogged} logged day(s) recorded
                </p>
              </>
            )}
          </div>
        </div>
      </section>

      {/* 03 / Chronological Month-by-Month Attendance Sections */}
      <section className="mt-4" aria-labelledby="dtr-cons-months">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-surface-border pb-1">
          <h2
            id="dtr-cons-months"
            className="text-xs font-bold uppercase tracking-wider text-brand-slate"
          >
            03 / Chronological Attendance History by Month
          </h2>
          <p className="text-[10px] text-ink-muted">
            Day-level breaks and credits appear once per date; each month displays its own monthly
            subtotal.
          </p>
        </div>

        {report.monthlySections.length === 0 ? (
          <div className="mt-3 rounded border border-surface-border p-6 text-center text-xs text-ink-muted">
            No recorded attendance sessions or daily summaries exist for this intern yet.
          </div>
        ) : (
          report.monthlySections.map((section) => (
            <section
              key={section.monthKey}
              className="dtr-month-section mt-4"
              aria-labelledby={`dtr-month-${section.monthKey}`}
            >
              <div className="dtr-month-heading flex flex-wrap items-baseline justify-between gap-2 pb-1">
                <h3
                  id={`dtr-month-${section.monthKey}`}
                  className="text-xs font-bold text-brand-slate"
                >
                  {section.monthLabel} ({section.monthKey})
                </h3>
                <span className="text-[10px] text-ink-muted tabular-nums">
                  {section.totals.workingDaysLogged} logged day(s) ·{" "}
                  {section.totals.completedSessionCount} credited session(s)
                </span>
              </div>

              <div className="dtr-table-scroll overflow-x-auto">
                <table className="dtr-print-table w-full border-collapse text-[11px]">
                  <DtrAttendanceTableHeader />
                  {section.days.map((day) => renderDtrDayGroupRows(day))}

                  {/* Per-Month Subtotal (strictly scoped to this month ONLY) */}
                  <tbody className="dtr-totals-group">
                    <tr className="bg-brand-cream-subtle font-semibold text-brand-slate print:bg-white">
                      <td
                        colSpan={5}
                        className="border border-surface-border px-2 py-1.5 text-left"
                      >
                        Monthly Subtotal — {section.monthLabel} ({section.totals.workingDaysLogged}{" "}
                        logged day(s))
                      </td>
                      <td className="border border-surface-border px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                        {formatDtrHours(section.totals.totalRenderedMinutes)}
                      </td>
                      <td className="border border-surface-border px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                        {formatDtrHours(section.totals.totalBreakDeductionMinutes)}
                      </td>
                      <td className="border border-surface-border px-2 py-1.5 text-right font-bold whitespace-nowrap tabular-nums">
                        {formatDtrHours(section.totals.totalCreditedMinutes)}
                      </td>
                      <td className="border border-surface-border px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                        {formatDtrHours(section.totals.totalExcessMinutes)}
                      </td>
                      <td className="border border-surface-border px-2 py-1.5 text-left text-[10px] font-normal text-ink-muted">
                        {section.monthKey} subtotal only
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          ))
        )}
      </section>

      {/* 04 / Consolidated Attendance Totals (appears ONCE across the entire document) */}
      <section
        className="dtr-consolidated-totals mt-5"
        aria-labelledby="dtr-cons-totals"
      >
        <h2
          id="dtr-cons-totals"
          className="border-b border-surface-border pb-1 text-xs font-bold uppercase tracking-wider text-brand-slate"
        >
          04 / Consolidated Attendance Totals
        </h2>
        <div className="dtr-table-scroll mt-2 overflow-x-auto">
          <table className="dtr-print-table w-full border-collapse text-xs">
            <thead>
              <tr className="bg-brand-slate text-white">
                <th scope="col" className="border border-brand-slate px-2 py-1.5 text-left">
                  Consolidated Scope
                </th>
                <th scope="col" className="border border-brand-slate px-2 py-1.5 text-right">
                  Logged Days
                </th>
                <th scope="col" className="border border-brand-slate px-2 py-1.5 text-right">
                  Credited Sessions
                </th>
                <th scope="col" className="border border-brand-slate px-2 py-1.5 text-right">
                  Total Rendered
                </th>
                <th scope="col" className="border border-brand-slate px-2 py-1.5 text-right">
                  Total Break
                </th>
                <th scope="col" className="border border-brand-slate px-2 py-1.5 text-right">
                  Consolidated Credited
                </th>
                <th scope="col" className="border border-brand-slate px-2 py-1.5 text-right">
                  Total Excess
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-brand-cream-subtle font-semibold text-brand-slate print:bg-white">
                <td className="border border-surface-border px-2 py-1.5">
                  All Recorded Attendance ({recordedRange})
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right tabular-nums">
                  {report.periodTotals.workingDaysLogged}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right tabular-nums">
                  {report.periodTotals.completedSessionCount}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right tabular-nums">
                  {formatDtrHours(report.periodTotals.totalRenderedMinutes)}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right tabular-nums">
                  {formatDtrHours(report.periodTotals.totalBreakDeductionMinutes)}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right font-bold tabular-nums">
                  {formatDtrHours(report.periodTotals.totalCreditedMinutes)}
                </td>
                <td className="border border-surface-border px-2 py-1.5 text-right tabular-nums">
                  {formatDtrHours(report.periodTotals.totalExcessMinutes)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <DtrCertificationSection report={report} sectionNumber="05" />
      <DtrPrintFooter report={report} />
    </article>
  );
}
