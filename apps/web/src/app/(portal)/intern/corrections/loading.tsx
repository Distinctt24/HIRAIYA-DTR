import { MetricCardSkeleton, Skeleton, TableSkeleton } from "@/components/ui/skeleton";

export default function InternCorrectionsLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading correction history">
      <div className="space-y-2 border-b border-surface-border pb-4">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <MetricCardSkeleton />
        <MetricCardSkeleton />
        <MetricCardSkeleton />
      </div>

      <Skeleton className="h-16 w-full rounded-lg" />
      <TableSkeleton rows={4} />
    </div>
  );
}
