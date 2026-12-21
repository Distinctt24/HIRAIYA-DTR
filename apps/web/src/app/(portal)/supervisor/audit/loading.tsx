import { Card, CardContent } from "@/components/ui/card";

export default function SupervisorAuditLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading supervisor audit history">
      <div className="space-y-2">
        <div className="h-3 w-32 animate-pulse rounded bg-surface-border" />
        <div className="h-7 w-72 animate-pulse rounded bg-surface-border" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded bg-surface-border" />
      </div>
      <Card>
        <CardContent className="grid gap-3 py-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded bg-surface-border" />
          ))}
        </CardContent>
      </Card>
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="space-y-2 py-4">
              <div className="h-4 w-56 animate-pulse rounded bg-surface-border" />
              <div className="h-3 w-80 max-w-full animate-pulse rounded bg-surface-border" />
              <div className="h-3 w-64 max-w-full animate-pulse rounded bg-surface-border" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
