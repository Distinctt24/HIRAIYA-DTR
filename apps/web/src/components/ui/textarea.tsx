import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, invalid, rows = 4, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        rows={rows}
        aria-invalid={invalid || props["aria-invalid"] || undefined}
        className={cn(
          "flex min-h-[96px] w-full rounded-md border bg-surface-primary px-3 py-2 text-sm leading-relaxed text-ink-primary placeholder:text-ink-muted transition-colors",
          "hover:border-surface-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-slate focus-visible:ring-offset-1",
          "disabled:cursor-not-allowed disabled:bg-action-disabled-bg disabled:text-action-disabled-fg",
          invalid
            ? "border-semantic-danger focus-visible:ring-semantic-danger"
            : "border-surface-border",
          className,
        )}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";
