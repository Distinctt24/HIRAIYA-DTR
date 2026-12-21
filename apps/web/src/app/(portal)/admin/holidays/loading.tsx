import { Card, CardContent } from "@/components/ui/card";

export default function AdminHolidaysLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading holiday calendar">
      <div className="space-y-2">
        <div className="h-3 w-28 animate-pulse rounded bg-surface-border" />
        <div className="h-7 w-80 animate-pulse rounded bg-surface-border" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded bg-surface-border" />
      </div>
      <Card>
        <CardContent className="grid gap-3 py-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-10 animate-pulse rounded bg-surface-border" />
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-2.5 py-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-10 w-full animate-pulse rounded bg-surface-border" />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
