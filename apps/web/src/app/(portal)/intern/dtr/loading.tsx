import { MetricCardSkeleton, Skeleton, TableSkeleton } from "@/components/ui/skeleton";

export default function InternDtrLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading personal DTR">
      <div className="space-y-2 border-b border-surface-border pb-4">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>

      <Skeleton className="h-20 w-full rounded-lg" />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCardSkeleton />
        <MetricCardSkeleton />
        <MetricCardSkeleton />
        <MetricCardSkeleton />
      </div>

      <TableSkeleton rows={5} />
    </div>
  );
}
