import * as React from "react";
import { cn } from "@/lib/utils";

export interface FormLabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  required?: boolean;
}

export function FormLabel({ className, required, children, ...props }: FormLabelProps) {
  return (
    <label
      className={cn("block text-[13px] font-semibold leading-snug text-ink-primary", className)}
      {...props}
    >
      {children}
      {required && (
        <span className="ml-1 text-semantic-danger" aria-hidden="true">
          *
        </span>
      )}
    </label>
  );
}

export function FormError({
  id,
  message,
  className,
}: {
  id?: string;
  message?: string | null;
  className?: string;
}) {
  if (!message) return null;
  return (
    <p
      id={id}
      role="alert"
      className={cn("text-xs font-medium leading-relaxed text-semantic-danger", className)}
    >
      {message}
    </p>
  );
}

export interface FormFieldProps {
  id: string;
  label: string;
  required?: boolean;
  description?: string;
  error?: string | null;
  className?: string;
  children: React.ReactNode;
}

export function FormField({
  id,
  label,
  required,
  description,
  error,
  className,
  children,
}: FormFieldProps) {
  const descId = description ? `${id}-desc` : undefined;
  const errId = error ? `${id}-err` : undefined;

  return (
    <div className={cn("space-y-1.5", className)}>
      <FormLabel htmlFor={id} required={required}>
        {label}
      </FormLabel>
      {children}
      {description && !error && (
        <p id={descId} className="text-xs leading-relaxed text-ink-muted">
          {description}
        </p>
      )}
      <FormError id={errId} message={error} />
    </div>
  );
}
