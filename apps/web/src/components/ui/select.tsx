import * as React from "react";
import { cn } from "@/lib/utils";

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, invalid, children, ...props }, ref) => {
    return (
      <select
        ref={ref}
        aria-invalid={invalid || props["aria-invalid"] || undefined}
        className={cn(
          "flex h-10 min-h-[40px] w-full rounded-md border bg-surface-primary px-3 py-2 text-sm text-ink-primary transition-colors",
          "hover:border-surface-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-slate focus-visible:ring-offset-1",
          "disabled:cursor-not-allowed disabled:bg-action-disabled-bg disabled:text-action-disabled-fg",
          invalid
            ? "border-semantic-danger focus-visible:ring-semantic-danger"
            : "border-surface-border",
          className,
        )}
        {...props}
      >
        {children}
      </select>
    );
  },
);
Select.displayName = "Select";
