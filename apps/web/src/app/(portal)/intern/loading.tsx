import { MetricCardSkeleton, Skeleton, TableSkeleton } from "@/components/ui/skeleton";

export default function InternDashboardLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading intern dashboard">
      <div className="space-y-2 border-b border-surface-border pb-4">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>

      <Skeleton className="h-24 w-full rounded-lg" />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <MetricCardSkeleton />
        <MetricCardSkeleton />
        <MetricCardSkeleton />
      </div>

      <Skeleton className="h-28 w-full rounded-lg" />

      <TableSkeleton rows={4} />
    </div>
  );
}
