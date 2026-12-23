import type { ShiftDtrReportRow } from "@/lib/dtr/shift-reporting";

export interface DtrShiftRecordsSectionProps {
  readonly rows: readonly ShiftDtrReportRow[];
}

/**
 * Print-ready A4 Portrait flexible shift attendance table rendered on Monthly
 * and Consolidated DTR documents whenever Schema v2 `Shift Events` records exist.
 * Displays attribution date, actual overnight Time In/Out, active work, break,
 * excess break overage, paused duration, credited hours, excess work, and remarks.
 */
export function DtrShiftRecordsSection({ rows }: DtrShiftRecordsSectionProps) {
  if (rows.length === 0) return null;

  return (
    <section
      aria-label="Flexible Shift Attendance Records"
      className="mx-auto mt-6 max-w-[210mm] rounded-lg border border-surface-border bg-white p-6 shadow-sm print:mt-4 print:border-0 print:p-0 print:shadow-none"
    >
      <h2 className="text-xs font-bold uppercase tracking-wider text-brand-slate">
        Flexible Shift Attendance Breakdown (Second-Accurate · Asia/Manila)
      </h2>
      <p className="mt-1 text-[11px] text-ink-secondary">
        Standard shift target: 08:00:00 active work (28,800s) · Strict unpaid break allowance:
        01:00:00 (3,600s, zero grace). Overnight shifts attribute to their original Time In date.
      </p>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-left text-[10px]">
          <thead>
            <tr className="bg-[#354d5c] text-white">
              <th className="border border-slate-300 px-2 py-1.5">Attribution Date</th>
              <th className="border border-slate-300 px-2 py-1.5">Actual Time In</th>
              <th className="border border-slate-300 px-2 py-1.5">Actual Time Out</th>
              <th className="border border-slate-300 px-2 py-1.5">Active Work</th>
              <th className="border border-slate-300 px-2 py-1.5">Break</th>
              <th className="border border-slate-300 px-2 py-1.5">Excess Break</th>
              <th className="border border-slate-300 px-2 py-1.5">Paused</th>
              <th className="border border-slate-300 px-2 py-1.5">Credited</th>
              <th className="border border-slate-300 px-2 py-1.5">Excess Work</th>
              <th className="border border-slate-300 px-2 py-1.5">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.shiftId} className="border-b border-slate-200">
                <td className="border border-slate-200 px-2 py-1.5 font-semibold">
                  {r.attributionDate}
                </td>
                <td className="border border-slate-200 px-2 py-1.5">{r.timeInDisplayManila}</td>
                <td className="border border-slate-200 px-2 py-1.5">
                  {r.timeOutDisplayManila ?? "Open"}
                </td>
                <td className="border border-slate-200 px-2 py-1.5 font-mono">{r.activeWorkHms}</td>
                <td className="border border-slate-200 px-2 py-1.5 font-mono">{r.breakHms}</td>
                <td className="border border-slate-200 px-2 py-1.5 font-mono">
                  {r.excessBreakHms}
                </td>
                <td className="border border-slate-200 px-2 py-1.5 font-mono">{r.pausedHms}</td>
                <td className="border border-slate-200 px-2 py-1.5 font-semibold">
                  {(r.creditedMinutes / 60).toFixed(2)} h
                </td>
                <td className="border border-slate-200 px-2 py-1.5">
                  {(r.excessWorkMinutes / 60).toFixed(2)} h
                </td>
                <td className="border border-slate-200 px-2 py-1.5">{r.remarks || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
