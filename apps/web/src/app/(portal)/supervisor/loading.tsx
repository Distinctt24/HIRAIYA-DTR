import { Skeleton } from "@/components/ui/skeleton";

export default function SupervisorDashboardLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading supervisor dashboard">
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-80" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-lg border border-surface-border bg-surface-card p-5 space-y-3"
          >
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-3 w-44" />
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-surface-border bg-surface-card p-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Skeleton key={idx} className="h-9 w-full" />
          ))}
        </div>
        <Skeleton className="h-48 w-full" />
      </div>
    </div>
  );
}
