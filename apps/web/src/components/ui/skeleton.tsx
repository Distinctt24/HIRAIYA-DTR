import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded bg-surface-divider", className)}
    />
  );
}

export function MetricCardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading metric"
      className="rounded-lg border border-surface-border bg-surface-card p-5 shadow-xs"
    >
      <Skeleton className="h-3.5 w-24" />
      <Skeleton className="mt-3 h-7 w-28" />
      <Skeleton className="mt-2 h-3 w-36" />
    </div>
  );
}

export function TableSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading table data"
      className="space-y-2 rounded-lg border border-surface-border bg-surface-card p-4"
    >
      <Skeleton className="h-8 w-full" />
      {Array.from({ length: rows }).map((_, idx) => (
        <Skeleton key={idx} className="h-10 w-full" />
      ))}
    </div>
  );
}
