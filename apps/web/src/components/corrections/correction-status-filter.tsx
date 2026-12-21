"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type {
  CorrectionStatusFilter,
  InternCorrectionStatusCounts,
} from "@/lib/dashboard/intern-corrections";

export interface CorrectionStatusFilterBarProps {
  selectedStatus: CorrectionStatusFilter;
  counts: InternCorrectionStatusCounts;
}

const FILTER_OPTIONS: readonly {
  readonly value: CorrectionStatusFilter;
  readonly label: string;
  readonly countKey: keyof InternCorrectionStatusCounts;
  readonly href: string;
}[] = [
  { value: "ALL", label: "All Requests", countKey: "all", href: "/intern/corrections" },
  {
    value: "PENDING",
    label: "Pending",
    countKey: "pending",
    href: "/intern/corrections?status=PENDING",
  },
  {
    value: "APPROVED",
    label: "Approved",
    countKey: "approved",
    href: "/intern/corrections?status=APPROVED",
  },
  {
    value: "REJECTED",
    label: "Rejected",
    countKey: "rejected",
    href: "/intern/corrections?status=REJECTED",
  },
];

export function CorrectionStatusFilterBar({
  selectedStatus,
  counts,
}: CorrectionStatusFilterBarProps) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();

  const handleSelect = (href: string) => {
    startTransition(() => {
      router.push(href);
    });
  };

  return (
    <div
      role="group"
      aria-label="Filter correction requests by status"
      aria-busy={isPending || undefined}
      className="flex flex-col gap-3 rounded-lg border border-surface-border bg-surface-card p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex flex-wrap items-center gap-2">
        {FILTER_OPTIONS.map((opt) => {
          const active = selectedStatus === opt.value;
          return (
            <Button
              key={opt.value}
              type="button"
              variant={active ? "primary" : "outline"}
              size="sm"
              disabled={isPending}
              aria-pressed={active}
              onClick={() => handleSelect(opt.href)}
            >
              <span>{opt.label}</span>
              <span className="ml-1 rounded bg-black/10 px-1.5 py-0.5 text-[11px] tabular-nums">
                {counts[opt.countKey]}
              </span>
            </Button>
          );
        })}
      </div>

      <p className="text-xs text-ink-muted">
        {isPending ? "Updating filter..." : "Counts reflect all submitted requests"}
      </p>
    </div>
  );
}
