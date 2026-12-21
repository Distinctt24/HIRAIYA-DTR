import type { ComponentType, ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { cn } from "@/lib/utils";

export type AlertVariant = "info" | "success" | "warning" | "danger";

const VARIANT_STYLES: Record<
  AlertVariant,
  { container: string; icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }> }
> = {
  info: {
    container: "border-semantic-info-border bg-semantic-info-bg text-semantic-info",
    icon: Info,
  },
  success: {
    container: "border-semantic-success-border bg-semantic-success-bg text-semantic-success",
    icon: CheckCircle2,
  },
  warning: {
    container: "border-semantic-warning-border bg-semantic-warning-bg text-semantic-warning",
    icon: AlertTriangle,
  },
  danger: {
    container: "border-semantic-danger-border bg-semantic-danger-bg text-semantic-danger",
    icon: AlertCircle,
  },
};

export interface AlertBannerProps {
  variant?: AlertVariant;
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function AlertBanner({
  variant = "info",
  title,
  children,
  action,
  className,
}: AlertBannerProps) {
  const { container, icon: Icon } = VARIANT_STYLES[variant];
  const role = variant === "danger" || variant === "warning" ? "alert" : "status";

  return (
    <div
      role={role}
      className={cn(
        "flex items-start gap-3 rounded-lg border px-4 py-3 text-sm leading-relaxed",
        container,
        className,
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden={true} />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="font-semibold leading-snug">{title}</p>}
        <div className="text-[13px] leading-relaxed">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
