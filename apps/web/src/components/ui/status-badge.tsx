import type { ComponentType } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Clock3,
  Hourglass,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import type { CorrectionRequestStatus, SessionStatus } from "@hiraiya/core";
import { Badge, type BadgeProps } from "./badge";

export interface StatusPresentation {
  readonly label: string;
  readonly description: string;
  readonly variant: NonNullable<BadgeProps["variant"]>;
  readonly icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
}

export const ATTENDANCE_STATUS_CONFIG: Record<SessionStatus, StatusPresentation> = {
  ACTIVE: {
    label: "Active Session",
    description: "Currently clocked in; not yet credited.",
    variant: "info",
    icon: Clock,
  },
  COMPLETED: {
    label: "Completed",
    description: "Valid completed session included in daily rendered total.",
    variant: "success",
    icon: CheckCircle2,
  },
  ADJUSTED: {
    label: "Adjusted",
    description: "Supervisor-adjusted or approved session included in daily total.",
    variant: "info",
    icon: SlidersHorizontal,
  },
  PENDING_APPROVAL: {
    label: "Pending Approval",
    description: "Weekend or holiday session awaiting supervisor approval (0 credit until approved).",
    variant: "warning",
    icon: Hourglass,
  },
  FLAGGED_MISSING_OUT: {
    label: "Flagged (Missing Out)",
    description: "Open session exceeded threshold and requires supervisor resolution.",
    variant: "danger",
    icon: AlertTriangle,
  },
  REJECTED: {
    label: "Rejected",
    description: "Non-working day attendance rejected by supervisor (0 credit).",
    variant: "danger",
    icon: XCircle,
  },
  VOIDED: {
    label: "Voided",
    description: "Voided by supervisor and excluded from attendance totals.",
    variant: "neutral",
    icon: Ban,
  },
};

export const CORRECTION_STATUS_CONFIG: Record<CorrectionRequestStatus, StatusPresentation> = {
  PENDING: {
    label: "Pending Review",
    description: "Submitted and awaiting assigned supervisor review.",
    variant: "warning",
    icon: Clock3,
  },
  APPROVED: {
    label: "Approved",
    description: "Approved by supervisor and applied to attendance records.",
    variant: "success",
    icon: CheckCircle2,
  },
  REJECTED: {
    label: "Rejected",
    description: "Rejected by supervisor; original attendance record unchanged.",
    variant: "danger",
    icon: XCircle,
  },
};

export function AttendanceStatusBadge({
  status,
  showTooltip = true,
  className,
}: {
  status: SessionStatus;
  showTooltip?: boolean;
  className?: string;
}) {
  const cfg = ATTENDANCE_STATUS_CONFIG[status];
  const Icon = cfg.icon;
  return (
    <Badge
      variant={cfg.variant}
      title={showTooltip ? cfg.description : undefined}
      className={className}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
      <span>{cfg.label}</span>
    </Badge>
  );
}

export function CorrectionStatusBadge({
  status,
  showTooltip = true,
  className,
}: {
  status: CorrectionRequestStatus;
  showTooltip?: boolean;
  className?: string;
}) {
  const cfg = CORRECTION_STATUS_CONFIG[status];
  const Icon = cfg.icon;
  return (
    <Badge
      variant={cfg.variant}
      title={showTooltip ? cfg.description : undefined}
      className={className}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
      <span>{cfg.label}</span>
    </Badge>
  );
}
