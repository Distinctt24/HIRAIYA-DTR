import type { ShiftDtrReportRow } from "@/lib/dtr/shift-reporting";

export interface DtrShiftRecordsSectionProps {
  readonly rows: readonly ShiftDtrReportRow[];
}

/**
 * Print-ready A4 Portrait flexible shift attendance breakdown rendered on Monthly
 * and Consolidated DTR documents whenever Schema v2/v2.1 `Shift Events` records exist.
 * Preserves compact A4 column proportions by pairing Official & Actual timestamps
 * and showing structured LB/B1/B2 break consumption, excess break exceptions,
 * pause duration, credited hours, excess work, and overnight attribution remarks.
 */
export function DtrShiftRecordsSection({ rows }: DtrShiftRecordsSectionProps) {
  if (rows.length === 0) return null;

  return (
    <section
      aria-label="Flexible Shift Attendance Records"
      className="mx-auto mt-6 max-w-[210mm] rounded-lg border border-surface-border bg-white p-6 shadow-sm print:mt-4 print:border-0 print:p-0 print:shadow-none"
    >
      <h2 className="text-xs font-bold uppercase tracking-wider text-brand-slate">
        Flexible Shift Breakdown (Tokimori · Asia/Manila)
      </h2>
      <p className="mt-1 text-[10.5px] text-ink-secondary">
        Target: 08:00:00 active work from official rounded Time In (15th min inclusive).
        Structured breaks: LB 30m · B1 15m · B2 15m (60m total, zero grace). Actual break &amp;
        pause time replaces fixed 1h deduction for v2 shifts; legacy records retain original policy.
      </p>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-left text-[9.5px]">
          <thead>
            <tr className="bg-[#354d5c] text-white">
              <th className="border border-slate-300 px-1.5 py-1.5">Date</th>
              <th className="border border-slate-300 px-1.5 py-1.5">Time In (Official / Actual)</th>
              <th className="border border-slate-300 px-1.5 py-1.5">Time Out (Official / Actual)</th>
              <th className="border border-slate-300 px-1.5 py-1.5">Active Work</th>
              <th className="border border-slate-300 px-1.5 py-1.5">Breaks (LB / B1 / B2)</th>
              <th className="border border-slate-300 px-1.5 py-1.5">Excess Break</th>
              <th className="border border-slate-300 px-1.5 py-1.5">Paused</th>
              <th className="border border-slate-300 px-1.5 py-1.5">Credited / Excess</th>
              <th className="border border-slate-300 px-1.5 py-1.5">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.shiftId} className="border-b border-slate-200 align-top">
                <td className="border border-slate-200 px-1.5 py-1.5 font-semibold whitespace-nowrap">
                  {r.attributionDate}
                </td>
                <td className="border border-slate-200 px-1.5 py-1.5">
                  <div className="font-semibold">{r.officialTimeInDisplayManila}</div>
                  <div className="text-[8.5px] text-slate-500">Act: {r.timeInDisplayManila}</div>
                </td>
                <td className="border border-slate-200 px-1.5 py-1.5">
                  {r.officialTimeOutDisplayManila ? (
                    <>
                      <div className="font-semibold">
                        {r.officialTimeOutDisplayManila}
                        {r.isOvernight ? " (Next Day)" : ""}
                      </div>
                      <div className="text-[8.5px] text-slate-500">
                        Act: {r.timeOutDisplayManila}
                      </div>
                    </>
                  ) : (
                    <span>Open</span>
                  )}
                </td>
                <td className="border border-slate-200 px-1.5 py-1.5 font-mono whitespace-nowrap">
                  {r.activeWorkHms}
                </td>
                <td className="border border-slate-200 px-1.5 py-1.5 font-mono">
                  <div>{r.breakHms}</div>
                  <div className="text-[8.5px] text-slate-500">
                    LB {r.lbConsumedMmSs} · B1 {r.b1ConsumedMmSs} · B2 {r.b2ConsumedMmSs}
                  </div>
                </td>
                <td className="border border-slate-200 px-1.5 py-1.5 font-mono whitespace-nowrap">
                  {r.excessBreakHms}
                </td>
                <td className="border border-slate-200 px-1.5 py-1.5 font-mono whitespace-nowrap">
                  {r.pausedHms}
                </td>
                <td className="border border-slate-200 px-1.5 py-1.5 whitespace-nowrap">
                  <div className="font-semibold">{(r.creditedMinutes / 60).toFixed(2)} h</div>
                  {r.excessWorkMinutes > 0 && (
                    <div className="text-[8.5px] text-slate-500">
                      +{(r.excessWorkMinutes / 60).toFixed(2)} h exc
                    </div>
                  )}
                </td>
                <td className="border border-slate-200 px-1.5 py-1.5">{r.remarks || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
