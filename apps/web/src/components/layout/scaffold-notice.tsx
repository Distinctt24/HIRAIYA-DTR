import { Badge } from "@/components/ui/badge";

interface ScaffoldNoticeProps {
  phaseLabel?: string;
  message: string;
}

export function ScaffoldNotice({
  phaseLabel = "Phase 6 Scaffold",
  message,
}: ScaffoldNoticeProps) {
  return (
    <div
      role="status"
      className="no-print flex flex-wrap items-center gap-2 rounded-lg border border-surface-border bg-brand-cream-subtle px-4 py-2.5 text-xs text-ink-muted"
    >
      <Badge variant="info">{phaseLabel}</Badge>
      <span>{message}</span>
    </div>
  );
}
