import Link from 'next/link';

export function WorkspaceView() {
  return (
    <div id="dashboard" className="mx-auto max-w-[55rem] space-y-6 lg:py-6">
      <div>
        <h2 className="text-[1.75rem] font-bold leading-tight tracking-tight text-foreground sm:text-[2rem]">Attendance workspace</h2>
        <p className="mt-2 text-sm leading-6 text-dash-muted sm:text-base">Work within your organization&apos;s permitted scope.</p>
      </div>
      <p className="flex items-start gap-3 rounded-lg bg-dash-warning-bg p-4 text-sm leading-5 text-dash-warning-fg">
        <svg className="size-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z M12 9v5 M12 17h.01" /></svg>
        <span>Synthetic evaluation only. Not approved for institutional attendance.</span>
      </p>
      <div className="divide-y divide-dash-border rounded-[10px] border border-dash-border bg-dash-surface px-4 sm:px-6">
        <section aria-labelledby="workspace-events" className="flex flex-col gap-4 py-6 min-[72rem]:flex-row min-[72rem]:items-center min-[72rem]:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <span className="hidden size-11 shrink-0 items-center justify-center rounded-lg bg-dash-brand-soft text-dash-brand-text sm:flex" aria-hidden="true">
              <svg className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18 M8 3v4 M16 3v4" /></svg>
            </span>
            <div className="min-w-0">
              <h3 id="workspace-events" className="text-xl font-semibold leading-7">Events</h3>
              <p className="mt-2 max-w-[46ch] text-sm leading-6 text-dash-muted">Choose an organization to view its events and available management actions.</p>
            </div>
          </div>
          <Link href="/events" className="dash-focus inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-dash-control bg-dash-primary px-4 py-2 text-sm font-semibold text-dash-on-primary hover:underline underline-offset-4 min-[72rem]:self-center">
            Open events <span aria-hidden="true">→</span>
          </Link>
        </section>
        <section aria-labelledby="workspace-organizations" className="flex flex-col gap-4 py-6 min-[72rem]:flex-row min-[72rem]:items-center min-[72rem]:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <span className="hidden size-11 shrink-0 items-center justify-center rounded-lg bg-dash-elevated text-dash-muted sm:flex" aria-hidden="true">
              <svg className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 7h.01 M15 7h.01 M9 11h.01 M15 11h.01 M10 21v-5h4v5" /></svg>
            </span>
            <div className="min-w-0">
              <h3 id="workspace-organizations" className="text-lg font-semibold leading-7">Organizations</h3>
              <p className="mt-2 text-sm leading-6 text-dash-muted">Browse organizations visible to your account and available membership details.</p>
            </div>
          </div>
          <Link href="/organizations" className="dash-focus inline-flex min-h-11 shrink-0 items-center gap-2 self-start rounded-lg py-2 text-sm font-semibold text-dash-secondary underline underline-offset-4 min-[72rem]:self-center">
            Open organizations <span aria-hidden="true">→</span>
          </Link>
        </section>
      </div>
    </div>
  );
}
