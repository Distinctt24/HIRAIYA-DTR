"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormLabel } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";

export interface MonthOption {
  readonly value: string;
  readonly label: string;
}

export interface DtrPeriodFilterProps {
  mode: "month" | "all";
  selectedMonth: string;
  monthOptions: readonly MonthOption[];
}

export function buildDtrPeriodHref(mode: "month" | "all", monthKey: string): string {
  return mode === "all" ? "/intern/dtr?view=all" : `/intern/dtr?month=${encodeURIComponent(monthKey)}`;
}

export function DtrPeriodFilter({ mode, selectedMonth, monthOptions }: DtrPeriodFilterProps) {
  const router = useRouter();
  const [pendingTarget, setPendingTarget] = React.useState<string | null>(null);

  // Clear pending indicator whenever the server-rendered filter props update.
  React.useEffect(() => {
    setPendingTarget(null);
  }, [mode, selectedMonth]);

  const handleMonthChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const nextMonth = event.target.value;
    if (mode === "month" && nextMonth === selectedMonth) {
      return;
    }
    const targetHref = buildDtrPeriodHref("month", nextMonth);
    setPendingTarget(targetHref);
    router.push(targetHref);
  };

  const monthlyHref = buildDtrPeriodHref("month", selectedMonth);
  const allRecordsHref = buildDtrPeriodHref("all", selectedMonth);
  const isUpdating = pendingTarget !== null;

  return (
    <div
      aria-busy={isUpdating || undefined}
      className="flex flex-col gap-3 rounded-lg border border-surface-border bg-surface-card p-4 shadow-xs sm:flex-row sm:items-end sm:justify-between"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:gap-3">
        <div className="min-w-[200px] space-y-1.5">
          <FormLabel htmlFor="dtr-month-select">Calendar Month (Asia/Manila)</FormLabel>
          <Select
            id="dtr-month-select"
            value={selectedMonth}
            onChange={handleMonthChange}
          >
            {monthOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === "month" ? (
            <Button type="button" variant="primary" size="default" aria-pressed="true">
              <Calendar className="h-4 w-4" aria-hidden="true" />
              <span>Selected Month</span>
            </Button>
          ) : (
            <Button asChild variant="outline" size="default">
              <Link
                href={monthlyHref}
                onClick={() => setPendingTarget(monthlyHref)}
              >
                <Calendar className="h-4 w-4" aria-hidden="true" />
                <span>Selected Month</span>
              </Link>
            </Button>
          )}

          {mode === "all" ? (
            <Button type="button" variant="primary" size="default" aria-pressed="true">
              <Layers className="h-4 w-4" aria-hidden="true" />
              <span>All Records</span>
            </Button>
          ) : (
            <Button asChild variant="outline" size="default">
              <Link
                href={allRecordsHref}
                onClick={() => setPendingTarget(allRecordsHref)}
              >
                <Layers className="h-4 w-4" aria-hidden="true" />
                <span>All Records</span>
              </Link>
            </Button>
          )}
        </div>
      </div>

      <p className="text-xs text-ink-muted">
        {isUpdating ? "Updating attendance period..." : "Read-only personal record · UTC+8"}
      </p>
    </div>
  );
}
