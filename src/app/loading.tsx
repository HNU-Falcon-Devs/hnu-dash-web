export default function Loading() {
  return (
    <main
      role="status"
      aria-live="polite"
      className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground"
    >
      <div className="flex items-center gap-3 rounded-xl border border-dash-border bg-dash-surface px-6 py-5">
        <span aria-hidden="true" className="h-5 w-5 motion-safe:animate-spin rounded-full border-2 border-dash-primary border-t-transparent" />
        <p className="text-sm font-medium">Checking your HNU DASH session…</p>
      </div>
    </main>
  );
}
