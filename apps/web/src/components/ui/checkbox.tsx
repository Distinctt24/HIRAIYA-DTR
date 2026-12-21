import * as React from "react";
import { cn } from "@/lib/utils";

export interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: string;
  description?: string;
  invalid?: boolean;
}

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, label, description, invalid, id, ...props }, ref) => {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;

    return (
      <div className={cn("flex items-start gap-2.5", className)}>
        <input
          ref={ref}
          id={inputId}
          type="checkbox"
          aria-invalid={invalid || props["aria-invalid"] || undefined}
          className={cn(
            "mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border border-surface-border-strong text-brand-slate accent-brand-slate",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-slate focus-visible:ring-offset-2",
            "disabled:cursor-not-allowed disabled:opacity-50",
            invalid && "border-semantic-danger",
          )}
          {...props}
        />
        {(label || description) && (
          <div className="space-y-0.5">
            {label && (
              <label
                htmlFor={inputId}
                className="block cursor-pointer text-[13px] font-semibold leading-snug text-ink-primary"
              >
                {label}
              </label>
            )}
            {description && (
              <p className="text-xs leading-relaxed text-ink-muted">{description}</p>
            )}
          </div>
        )}
      </div>
    );
  },
);
Checkbox.displayName = "Checkbox";
