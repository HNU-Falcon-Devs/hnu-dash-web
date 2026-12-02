import Link from 'next/link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const destinations = [
  { title: 'Events', description: 'Choose an organization to view its events and available management actions.', href: '/events', action: 'Open events' },
  { title: 'Organizations', description: 'Browse organizations visible to your account and available membership details.', href: '/organizations', action: 'Open organizations' },
];

export function WorkspaceView() {
  return (
    <div id="dashboard" className="mx-auto max-w-6xl space-y-6">
      <section className="rounded-xl border border-dash-border border-l-4 border-l-dash-primary bg-dash-surface p-5 sm:p-8">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-dash-brand-text">Attendance management</p>
        <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Your workspace</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-dash-muted">Choose where to start. Available actions depend on your organization and verified permissions.</p>
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        {destinations.map(destination => (
          <Card key={destination.href}>
            <CardHeader><CardTitle>{destination.title}</CardTitle><CardDescription>{destination.description}</CardDescription></CardHeader>
            <CardContent>
              <Link href={destination.href} className="dash-focus inline-flex min-h-10 items-center rounded-md px-2 text-sm font-semibold text-dash-secondary underline underline-offset-4">{destination.action}</Link>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
