"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Calendar, FileText, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface DtrPrintToolbarProps {
  readonly internId: string;
  readonly internName?: string;
  readonly mode: "monthly" | "consolidated";
  readonly selectedMonth: string | null;
  readonly backHref: string;
  readonly backLabel: string;
  readonly canPrint: boolean;
}

/**
 * Minimal screen-only toolbar for the official HIRAIYA DTR print route.
 * Hidden completely in @media print via `.no-print`.
 * Never imports server modules, auth helpers, or Google Sheets transports.
 */
export function DtrPrintToolbar({
  internId,
  internName,
  mode,
  selectedMonth,
  backHref,
  backLabel,
  canPrint,
}: DtrPrintToolbarProps) {
  const router = useRouter();
  const [monthInput, setMonthInput] = useState(selectedMonth ?? "");

  const encodedInternId = encodeURIComponent(internId);
  const monthlyHref = monthInput
    ? `/dtr/${encodedInternId}/print?mode=monthly&month=${encodeURIComponent(monthInput)}`
    : `/dtr/${encodedInternId}/print?mode=monthly`;
  const consolidatedHref = `/dtr/${encodedInternId}/print?mode=consolidated`;

  function handleMonthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = monthInput.trim();
    if (!trimmed) return;
    router.push(
      `/dtr/${encodedInternId}/print?mode=monthly&month=${encodeURIComponent(trimmed)}`,
    );
  }

  function handlePrint() {
    if (typeof window !== "undefined") {
      window.print();
    }
  }

  return (
    <div
      className="no-print mx-auto mb-4 max-w-[210mm] rounded-lg border border-surface-border bg-white p-4 shadow-sm"
      role="region"
      aria-label="DTR print controls"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="secondary" size="sm">
            <Link href={backHref}>
              <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {backLabel}
            </Link>
          </Button>
          {internName ? (
            <span className="text-xs font-medium text-ink-muted">
              Viewing DTR for <strong className="text-brand-slate">{internName}</strong>
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            asChild
            variant={mode === "monthly" ? "secondary" : "outline"}
            size="sm"
          >
            <Link href={monthlyHref}>
              <Calendar className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Monthly A4 DTR
            </Link>
          </Button>
          <Button
            asChild
            variant={mode === "consolidated" ? "secondary" : "outline"}
            size="sm"
          >
            <Link href={consolidatedHref}>
              <FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Consolidated DTR
            </Link>
          </Button>
          {canPrint ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handlePrint}
            >
              <Printer className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Print / Save as PDF
            </Button>
          ) : null}
        </div>
      </div>

      {mode === "monthly" ? (
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-surface-border pt-3">
          <form
            onSubmit={handleMonthSubmit}
            className="flex flex-wrap items-end gap-2"
            aria-label="Select DTR reporting month"
          >
            <div>
              <label
                htmlFor="dtr-month-picker"
                className="block text-xs font-semibold text-brand-slate"
              >
                Reporting Month (Asia/Manila)
              </label>
              <input
                id="dtr-month-picker"
                name="month"
                type="month"
                value={monthInput}
                onChange={(e) => setMonthInput(e.target.value)}
                className="mt-1 h-9 rounded-md border border-surface-border bg-white px-2.5 text-sm text-ink-primary focus:border-brand-slate focus:outline-none focus:ring-2 focus:ring-brand-orange"
              />
            </div>
            <Button type="submit" variant="outline" size="sm">
              Load Month
            </Button>
          </form>

          <p className="text-xs text-ink-muted">
            Select <strong>A4 Portrait</strong> in your browser print dialog. Navigation controls
            are automatically hidden when printing.
          </p>
        </div>
      ) : canPrint ? (
        <div className="mt-3 border-t border-surface-border pt-2.5">
          <p className="text-xs text-ink-muted">
            Consolidated DTR spans multiple A4 Portrait pages naturally with repeating table headers.
            Navigation controls are hidden automatically when printing.
          </p>
        </div>
      ) : null}
    </div>
  );
}
