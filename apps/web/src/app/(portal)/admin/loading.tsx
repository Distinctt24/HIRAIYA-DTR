import { Card, CardContent } from "@/components/ui/card";

export default function AdminOverviewLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading administrator overview">
      <div className="space-y-2">
        <div className="h-3 w-28 animate-pulse rounded bg-surface-border" />
        <div className="h-7 w-72 animate-pulse rounded bg-surface-border" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded bg-surface-border" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="space-y-2 py-4">
              <div className="h-3 w-24 animate-pulse rounded bg-surface-border" />
              <div className="h-7 w-20 animate-pulse rounded bg-surface-border" />
              <div className="h-3 w-36 animate-pulse rounded bg-surface-border" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="space-y-2 py-4">
              <div className="h-4 w-44 animate-pulse rounded bg-surface-border" />
              <div className="h-24 w-full animate-pulse rounded bg-surface-border" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
