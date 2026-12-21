import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Spinner } from "./spinner";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-slate focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary disabled:pointer-events-none disabled:bg-action-disabled-bg disabled:text-action-disabled-fg disabled:border-surface-border",
  {
    variants: {
      variant: {
        /**
         * Approved Option 1 Focal CTA: Official Future Orange (#F47721) + Dark Slate Ink (#1E2C35)
         * Verified WCAG 2.2 AA contrast: 5.12:1 normal, >= 4.6:1 hover/active.
         * Use intentionally — at most once per composition.
         */
        accent:
          "bg-brand-orange text-ink-on-accent hover:bg-brand-orange-hover active:bg-brand-orange-active",
        /** Grounded Deep Slate primary operational action (8.87:1 contrast). */
        primary:
          "bg-brand-slate text-white hover:bg-brand-slate-hover active:bg-brand-slate-active",
        secondary:
          "border border-surface-border bg-brand-cream text-brand-slate hover:bg-brand-cream-subtle active:bg-surface-divider",
        outline:
          "border border-surface-border bg-surface-card text-brand-slate hover:bg-surface-secondary active:bg-brand-cream",
        ghost: "text-brand-slate hover:bg-surface-secondary active:bg-brand-cream",
        danger: "bg-semantic-danger text-white hover:bg-semantic-danger-hover active:opacity-95",
        destructive:
          "bg-semantic-danger text-white hover:bg-semantic-danger-hover active:opacity-95",
      },
      size: {
        default: "h-10 min-h-[40px] px-4 py-2",
        sm: "h-9 min-h-[36px] rounded-md px-3 text-xs",
        lg: "h-11 min-h-[44px] rounded-md px-6 text-sm",
        icon: "h-10 w-10 min-h-[40px] min-w-[40px] p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
  loadingText?: string;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      loading = false,
      loadingText,
      disabled,
      children,
      type,
      ...props
    },
    ref,
  ) => {
    if (asChild) {
      return (
        <Slot className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props}>
          {children}
        </Slot>
      );
    }

    return (
      <button
        type={type ?? "button"}
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {loading ? (
          <>
            <Spinner size="sm" label={loadingText ?? "Loading"} />
            <span>{loadingText ?? children}</span>
          </>
        ) : (
          children
        )}
      </button>
    );
  },
);
Button.displayName = "Button";
