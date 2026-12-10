export default function OrganizationsLoading() {
  return (
    <main role="status" aria-live="polite" className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="rounded-xl border border-dash-border bg-dash-surface px-6 py-5 text-sm text-foreground">
        Loading organizations…
      </div>
    </main>
  );
}
