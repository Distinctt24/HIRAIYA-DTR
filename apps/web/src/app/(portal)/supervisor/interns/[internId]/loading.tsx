import { Skeleton } from "@/components/ui/skeleton";

export default function SupervisorInternDetailLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading assigned intern record">
      <Skeleton className="h-8 w-44" />
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-lg border border-surface-border bg-surface-card p-5 space-y-2"
          >
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
      <Skeleton className="h-56 w-full" />
    </div>
  );
}
