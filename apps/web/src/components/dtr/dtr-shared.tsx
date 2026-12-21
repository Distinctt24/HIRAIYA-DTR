import { formatMinutesAsHours, type SessionSource, type SessionStatus } from "@hiraiya/core";
import { HiraiyaEmblem } from "@/components/brand/hiraiya-logo";
import type {
  AuthoritativeDtrReportModel,
  DtrReportDayGroup,
  DtrReportSessionRow,
} from "@/lib/dtr/reporting-model";

const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  ACTIVE: "Active (Open)",
  COMPLETED: "Completed",
  ADJUSTED: "Adjusted",
  FLAGGED_MISSING_OUT: "Flagged — Missing Out",
  PENDING_APPROVAL: "Pending Approval",
  REJECTED: "Rejected",
  VOIDED: "Voided",
};

const SESSION_SOURCE_LABELS: Record<SessionSource, string> = {
  DISCORD: "Discord",
  SUPERVISOR_MANUAL: "Supervisor Adjustment",
  CORRECTION_APPROVAL: "Correction Approval",
};

export function formatDtrSessionStatusLabel(status: SessionStatus): string {
  return SESSION_STATUS_LABELS[status] ?? status;
}

export function formatDtrSourceLabel(source: SessionSource): string {
  return SESSION_SOURCE_LABELS[source] ?? source;
}

export function formatDtrHours(minutes: number): string {
  return `${formatMinutesAsHours(minutes)} h`;
}

export function buildDtrDocumentDesignation(params: {
  readonly report: AuthoritativeDtrReportModel;
  readonly isNonProductionEnvironment: boolean;
}): {
  readonly primaryLabel: string;
  readonly requiresReconciliation: boolean;
} {
  const requiresReconciliation = params.report.integrity.status !== "VERIFIED_CONSISTENT";
  const reportKind =
    params.report.period.mode === "consolidated"
      ? "OFFICIAL CONSOLIDATED DTR"
      : "OFFICIAL MONTHLY DTR";

  if (params.isNonProductionEnvironment && requiresReconciliation) {
    return {
      primaryLabel: "TEST / REVIEW COPY · DRAFT — RECONCILIATION REQUIRED",
      requiresReconciliation: true,
    };
  }
  if (requiresReconciliation) {
    return {
      primaryLabel: "DRAFT — RECONCILIATION REQUIRED",
      requiresReconciliation: true,
    };
  }
  if (params.isNonProductionEnvironment) {
    return {
      primaryLabel: "TEST / REVIEW COPY — NON-PRODUCTION ENVIRONMENT",
      requiresReconciliation: false,
    };
  }
  return {
    primaryLabel: `${reportKind} — PENDING VERIFICATION`,
    requiresReconciliation: false,
  };
}

export function buildSessionRemarksSummary(session: DtrReportSessionRow): string {
  const parts: string[] = [];
  if (session.remarks.trim().length > 0) {
    parts.push(session.remarks.trim());
  }
  if (session.wasAdjusted) {
    const origOut = session.originalEndDisplayManila ?? "—";
    const origRange = `${session.originalStartDisplayManila}–${origOut}`;
    const currOut = session.endDisplayManila ?? "—";
    const currRange = `${session.startDisplayManila}–${currOut}`;
    if (origRange !== currRange) {
      parts.push(`Original: ${origRange}`);
    }
  }
  if (!session.countsTowardCredit) {
    parts.push("Not credited");
  }
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export function DtrAttendanceTableHeader() {
  return (
    <thead>
      <tr className="bg-brand-slate text-white">
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-left">
          Date (Asia/Manila)
        </th>
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-left">
          Time In
        </th>
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-left">
          Time Out
        </th>
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-right">
          Session
        </th>
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-left">
          Status
        </th>
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-right">
          Rendered
        </th>
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-right">
          Break
        </th>
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-right">
          Credited
        </th>
        <th scope="col" className="border border-brand-slate px-1.5 py-1.5 text-right">
          Excess
        </th>
        <th scope="col" className="dtr-col-remarks border border-brand-slate px-1.5 py-1.5 text-left">
          Remarks
        </th>
      </tr>
    </thead>
  );
}

/**
 * Renders one attendance date group inside its own <tbody>.
 * - Day-level Rendered, Break, Credited, and Excess cells use rowSpan on the first
 *   session row ONLY so daily breaks and credits are never duplicated per session.
 * - Groups with <= 6 sessions apply `.dtr-day-group` (`break-inside: avoid`); unusually
 *   large daily groups omit tbody-level break-inside so pagination never clips rows.
 */
export function renderDtrDayGroupRows(day: DtrReportDayGroup) {
  const sessions = day.sessions;
  const rowCount = Math.max(1, sessions.length);
  const tbodyClass = rowCount <= 6 ? "dtr-day-group" : "dtr-day-group-large";

  const summary = day.summary;
  const dayRenderedText = summary
    ? formatDtrHours(summary.totalRenderedMinutes)
    : day.hasMissingSummary
      ? "Missing"
      : "—";
  const dayBreakText = summary
    ? formatDtrHours(summary.breakDeductionMinutes)
    : day.hasMissingSummary
      ? "Missing"
      : "—";
  const dayCreditedText = summary
    ? formatDtrHours(summary.creditedMinutes)
    : day.hasMissingSummary
      ? "Missing Summary"
      : "—";
  const dayExcessText = summary
    ? summary.excessMinutes > 0
      ? formatDtrHours(summary.excessMinutes)
      : "0.00 h"
    : "—";

  const holidayLabel = day.holidayContext
    ? `${day.holidayContext.type === "OFF" ? "Holiday (Non-working)" : "Working Special"}: ${day.holidayContext.name}`
    : null;

  if (sessions.length === 0) {
    return (
      <tbody key={day.attendanceDate} className={tbodyClass}>
        <tr>
          <td className="border border-surface-border px-1.5 py-1.5 align-top font-medium text-brand-slate tabular-nums">
            <div>{day.formattedDateManila}</div>
            <div className="text-[10px] font-normal text-ink-muted">{day.attendanceDate}</div>
            {holidayLabel ? (
              <div className="mt-0.5 text-[10px] font-normal text-ink-muted">{holidayLabel}</div>
            ) : null}
          </td>
          <td className="border border-surface-border px-1.5 py-1.5 text-ink-muted" colSpan={4}>
            Summary record present without linked session rows
          </td>
          <td className="border border-surface-border px-1.5 py-1.5 text-right whitespace-nowrap tabular-nums">
            {dayRenderedText}
          </td>
          <td className="border border-surface-border px-1.5 py-1.5 text-right whitespace-nowrap tabular-nums">
            {dayBreakText}
          </td>
          <td className="border border-surface-border px-1.5 py-1.5 text-right font-semibold text-brand-slate whitespace-nowrap tabular-nums">
            {dayCreditedText}
          </td>
          <td className="border border-surface-border px-1.5 py-1.5 text-right whitespace-nowrap tabular-nums">
            {dayExcessText}
          </td>
          <td className="dtr-col-remarks border border-surface-border px-1.5 py-1.5 break-words text-ink-secondary">
            {summary?.dailyRemarks || "—"}
          </td>
        </tr>
      </tbody>
    );
  }

  return (
    <tbody key={day.attendanceDate} className={tbodyClass}>
      {sessions.map((session, index) => {
        const isFirst = index === 0;
        return (
          <tr key={session.sessionId}>
            {isFirst ? (
              <td
                rowSpan={rowCount}
                className="border border-surface-border px-1.5 py-1.5 align-top font-medium text-brand-slate tabular-nums"
              >
                <div>{day.formattedDateManila}</div>
                <div className="text-[10px] font-normal text-ink-muted">{day.attendanceDate}</div>
                {sessions.length > 1 ? (
                  <div className="mt-0.5 text-[10px] font-normal text-ink-muted">
                    {sessions.length} sessions
                  </div>
                ) : null}
                {holidayLabel ? (
                  <div className="mt-0.5 text-[10px] font-normal text-ink-muted">
                    {holidayLabel}
                  </div>
                ) : null}
              </td>
            ) : null}

            <td className="border border-surface-border px-1.5 py-1.5 align-top whitespace-nowrap tabular-nums">
              {session.startDisplayManila}
            </td>
            <td className="border border-surface-border px-1.5 py-1.5 align-top whitespace-nowrap tabular-nums">
              {session.endDisplayManila ?? "—"}
            </td>
            <td className="border border-surface-border px-1.5 py-1.5 text-right align-top whitespace-nowrap tabular-nums">
              {session.durationMinutes !== null ? formatDtrHours(session.durationMinutes) : "—"}
            </td>
            <td className="border border-surface-border px-1.5 py-1.5 align-top">
              <div className="font-medium text-ink-primary whitespace-nowrap">
                {formatDtrSessionStatusLabel(session.status)}
              </div>
              <div className="text-[10px] leading-tight text-ink-muted">
                {formatDtrSourceLabel(session.source)}
              </div>
            </td>

            {isFirst ? (
              <>
                <td
                  rowSpan={rowCount}
                  className="border border-surface-border px-1.5 py-1.5 text-right align-top whitespace-nowrap tabular-nums"
                >
                  {dayRenderedText}
                </td>
                <td
                  rowSpan={rowCount}
                  className="border border-surface-border px-1.5 py-1.5 text-right align-top whitespace-nowrap tabular-nums"
                >
                  {dayBreakText}
                </td>
                <td
                  rowSpan={rowCount}
                  className="border border-surface-border px-1.5 py-1.5 text-right align-top font-semibold text-brand-slate whitespace-nowrap tabular-nums"
                >
                  {dayCreditedText}
                </td>
                <td
                  rowSpan={rowCount}
                  className="border border-surface-border px-1.5 py-1.5 text-right align-top whitespace-nowrap tabular-nums"
                >
                  {dayExcessText}
                </td>
              </>
            ) : null}

            <td className="dtr-col-remarks border border-surface-border px-1.5 py-1.5 align-top break-words text-ink-secondary">
              {buildSessionRemarksSummary(session)}
            </td>
          </tr>
        );
      })}
    </tbody>
  );
}

export function DtrCertificationSection({
  report,
  sectionNumber,
}: {
  readonly report: AuthoritativeDtrReportModel;
  readonly sectionNumber: string;
}) {
  return (
    <section
      className="dtr-cert-block dtr-signature-block mt-5 text-xs"
      aria-labelledby="dtr-sec-certification"
    >
      <h2
        id="dtr-sec-certification"
        className="border-b border-surface-border pb-1 text-xs font-bold uppercase tracking-wider text-brand-slate"
      >
        {sectionNumber} / Certification &amp; Signatories
      </h2>

      <p className="mt-2 text-ink-primary">{report.certification.statement}</p>
      <p className="mt-1 text-[11px] text-ink-muted">
        Verification Status: Unsigned copy — requires physical or authorized intern and supervisor
        verification.
      </p>

      <div className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-2 print:mt-8 print:grid-cols-2 print:gap-10">
        <div className="border-t border-brand-slate pt-2 text-center">
          <p className="font-bold text-brand-slate">{report.certification.internSignatoryName}</p>
          <p className="text-[11px] text-ink-muted">Intern Signature over Printed Name</p>
          <p className="mt-1 text-[11px] text-ink-muted">Date: ________________________</p>
        </div>

        <div className="border-t border-brand-slate pt-2 text-center">
          <p className="font-bold text-brand-slate">
            {report.certification.supervisorSignatoryName ?? "Unassigned Supervisor"}
          </p>
          <p className="text-[11px] text-ink-muted">Supervisor Signature over Printed Name</p>
          <p className="mt-1 text-[11px] text-ink-muted">Date: ________________________</p>
          {report.certification.supervisorAssignmentMissing ? (
            <p className="mt-1 text-[10px] text-ink-muted">
              No active supervisor is currently assigned to this intern profile.
            </p>
          ) : null}
        </div>
      </div>

      <p className="mt-3 text-[10px] text-ink-muted">
        {report.certification.assignmentHistoricalCaveat}
      </p>
    </section>
  );
}

export function DtrPrintFooter({ report }: { readonly report: AuthoritativeDtrReportModel }) {
  return (
    <footer className="dtr-print-footer mt-5 border-t border-brand-orange pt-2 text-[10px] text-ink-muted">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <HiraiyaEmblem className="w-4 shrink-0" />
          <span>
            HIRAIYA · Team Takumi · Confidential — Internal Use Only · Fixed{" "}
            {Math.round(report.policyContext.fixedDailyBreakMinutes / 60)}-hour daily break
            deduction · {Math.round(report.policyContext.maxDailyCreditedMinutes / 60)}-hour daily
            credit cap ({report.policyContext.policyStatus})
          </span>
        </div>
        <span className="font-medium text-brand-slate">A4 Portrait Official Format</span>
      </div>
      <p className="mt-1 text-[9.5px] text-ink-muted">
        {report.integrity.snapshotCaveat} Shared holiday entries are displayed for informational
        context only and do not alter recorded attendance totals.
      </p>
    </footer>
  );
}
