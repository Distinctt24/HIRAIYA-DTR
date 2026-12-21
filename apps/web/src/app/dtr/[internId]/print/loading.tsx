export default function DtrPrintLoading() {
  return (
    <main
      id="main-content"
      className="min-h-screen bg-brand-cream p-6"
      aria-busy="true"
      aria-label="Loading official Daily Time Record"
    >
      <div className="mx-auto mb-4 h-16 max-w-[210mm] animate-pulse rounded-lg border border-surface-border bg-white" />
      <div className="mx-auto max-w-[210mm] rounded-lg border border-surface-border bg-white p-8 shadow-sm">
        <div className="h-8 w-48 animate-pulse rounded bg-surface-subtle" />
        <div className="mt-6 grid grid-cols-2 gap-4">
          <div className="h-24 animate-pulse rounded bg-surface-subtle" />
          <div className="h-24 animate-pulse rounded bg-surface-subtle" />
        </div>
        <div className="mt-6 h-48 animate-pulse rounded bg-surface-subtle" />
      </div>
    </main>
  );
}
