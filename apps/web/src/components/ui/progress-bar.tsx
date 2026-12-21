import { cn } from "@/lib/utils";

export interface ProgressBarProps {
  /** Supplied completion percentage (0–100) from authoritative backend progress. */
  percent: number;
  label: string;
  valueText?: string;
  className?: string;
}

/**
 * Pure presentation progress bar. Clamps visual width to [0, 100] without
 * recalculating official internship progress.
 */
export function ProgressBar({ percent, label, valueText, className }: ProgressBarProps) {
  const clamped = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-ink-primary">{label}</span>
        <span className="font-semibold text-ink-secondary tabular-nums">
          {valueText ?? `${clamped.toFixed(1)}%`}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Number(clamped.toFixed(1))}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2.5 w-full overflow-hidden rounded-full bg-surface-divider"
      >
        <div
          className="h-full rounded-full bg-brand-orange transition-[width] duration-150 ease-out"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}
