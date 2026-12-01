export default function OrganizationEventsLoading() {
  return (
    <main role="status" aria-live="polite"
      className="flex min-h-screen items-center justify-center bg-background p-6">
      <p className="rounded-xl border border-dash-border bg-dash-surface px-6 py-5 text-sm text-foreground">
        Loading organization events…
      </p>
    </main>
  );
}
