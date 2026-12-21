import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold tracking-wide whitespace-nowrap",
  {
    variants: {
      variant: {
        neutral: "border-semantic-neutral-border bg-semantic-neutral-bg text-semantic-neutral",
        cream: "border-surface-border bg-brand-cream text-brand-slate",
        slate: "border-brand-slate bg-brand-slate text-white",
        success: "border-semantic-success-border bg-semantic-success-bg text-semantic-success",
        warning: "border-semantic-warning-border bg-semantic-warning-bg text-semantic-warning",
        danger: "border-semantic-danger-border bg-semantic-danger-bg text-semantic-danger",
        info: "border-semantic-info-border bg-semantic-info-bg text-semantic-info",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
