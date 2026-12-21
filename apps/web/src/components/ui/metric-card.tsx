import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "./card";

export interface MetricCardProps {
  label: string;
  value: string;
  supportingText?: string;
  icon?: ReactNode;
  accent?: boolean;
  className?: string;
}

/**
 * Displays a single typed operational metric using tabular numerals.
 * Never performs independent attendance math — renders supplied backend values only.
 */
export function MetricCard({
  label,
  value,
  supportingText,
  icon,
  accent = false,
  className,
}: MetricCardProps) {
  return (
    <Card
      className={cn(
        accent && "border-t-[3px] border-t-brand-orange",
        className,
      )}
    >
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            {label}
          </p>
          {icon && (
            <span className="text-ink-muted" aria-hidden="true">
              {icon}
            </span>
          )}
        </div>
        <p className="mt-2 text-[22px] font-bold leading-tight tracking-tight text-ink-primary tabular-nums sm:text-2xl">
          {value}
        </p>
        {supportingText && (
          <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{supportingText}</p>
        )}
      </CardContent>
    </Card>
  );
}
