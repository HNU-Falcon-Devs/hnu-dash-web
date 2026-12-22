export function SectionLoading({label}:{label:string}) {
  return <main role="status" aria-live="polite" className="mx-auto min-h-screen max-w-6xl space-y-6 bg-background p-4 text-foreground sm:p-8">
    <p className="text-sm font-medium">{label}</p>
    <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
      <div className="h-8 w-2/3 max-w-xs rounded bg-dash-elevated"/>
      <div className="h-4 w-4/5 max-w-md rounded bg-dash-elevated"/>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)]">
        {[0,1].map(i=><div key={i} className="space-y-5 rounded-xl border border-dash-border bg-dash-surface p-5">
          <div className="h-5 w-1/2 rounded bg-dash-elevated"/>
          {[0,1,2].map(row=><div key={row} className="h-12 rounded-lg bg-dash-elevated"/>)}
        </div>)}
      </div>
    </div>
  </main>;
}
