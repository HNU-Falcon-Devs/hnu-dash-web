import { Upcoming } from "@/components/layout/workspace-view";
import { Icon } from "@/components/layout/icon";
import { readSchedule } from "@/lib/event-summaries";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { displayAccount, parseIdentity } from "@/lib/account-identity";
import { isUuid } from "@/app/organizations/[id]/validation";

export const dynamic = "force-dynamic";

type Organization = { id: string; name: string; slug: string };

const toolLinkClass =
  "dash-focus inline-flex min-h-10 items-center gap-2 rounded-lg border border-dash-control bg-dash-surface px-3.5 py-2 text-sm font-medium text-foreground no-underline hover:bg-dash-elevated";

export default async function EventsPage() {
  const auth = await getVerifiedSession();
  if (auth.status === "signed-out") redirect("/login");
  if (auth.status === "denied") redirect("/login?error=access_denied");
  if (auth.status !== "authenticated") {
    return <main role="alert" className="p-8 text-center">Events are unavailable. We could not verify your account.</main>;
  }

  let organizations: Organization[] = [];
  let error = false;
  let identity: ReturnType<typeof parseIdentity> = null;
  try {
    const result = await auth.client.from("organizations").select("id,name,slug").order("name", { ascending: true });
    error = Boolean(result.error) || !Array.isArray(result.data) || result.data.some(row => !isUuid(row.id) || typeof row.name !== "string" || typeof row.slug !== "string");
    if (!error) organizations = result.data as Organization[];
  } catch {
    error = true;
  }
  try {
    const projection = await auth.client.rpc("my_account_identity");
    if (!projection.error) identity = parseIdentity(projection.data, auth.actor, auth.email);
  } catch { /* Existing scoped links remain available if the projection is unavailable. */ }
  const account = identity && displayAccount(identity, new Map(organizations.map(o => [o.id, o.name])));
  const schedule = account && !error ? await readSchedule(auth.client, account.affiliations, "upcoming") : undefined;
  if (!await sameVerifiedSession(auth)) return <main role="alert" className="p-8 text-center">Events are unavailable. Account scope changed.</main>;
  const roles = new Map(identity?.organization_roles.map(role => [role.organization_id, role.role]));

  return (
    <AppShell identity={account} userEmail={auth.email} activePath="/events">
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="dash-title">Events</h1>
            <p className="mt-1 text-sm text-dash-muted">
              Upcoming organization schedules, event management desks, and recovery tools.
            </p>
          </div>
        </div>

        {account && !error && <Upcoming identity={account} schedule={schedule} />}

        <Card>
          <CardHeader>
            <CardTitle>Your organizations</CardTitle>
            <CardDescription>Open an organization to create drafts, configure checkpoints, prepare rosters, and run operations.</CardDescription>
          </CardHeader>
          <CardContent>
            {!identity && !error && (
              <p role="status" className="mb-3 rounded-lg bg-dash-elevated px-3.5 py-2.5 text-sm text-dash-muted">
                Account affiliations unavailable. Organization access and management actions are verified on the destination page.
              </p>
            )}
            {error ? (
              <p role="alert" className="rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-3.5 py-2.5 text-sm text-dash-error-fg">
                Could not load organizations. <Link href="/events" className="font-semibold underline underline-offset-2">Retry</Link>
              </p>
            ) : organizations.length === 0 ? (
              <p className="text-sm text-dash-muted">
                No organizations are available to your account. Ask your organizer to check your access.
              </p>
            ) : (
              <ul aria-label="Event organizations" className="divide-y divide-dash-border">
                {organizations.map(org => {
                  const role = roles.get(org.id);
                  return (
                    <li key={org.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/organizations/${org.id}/events`} className="dash-focus font-semibold text-dash-brand-text hover:underline underline-offset-2">
                            {org.name}
                          </Link>
                          {identity && (
                            <Badge variant={role === "leader" ? "primary" : "default"}>
                              {role === "leader" ? "Organization Head" : role === "staff" ? "Officer (Staff)" : "No active affiliation shown"}
                              {identity.platform_admin ? " · Platform administrator" : ""}
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-dash-muted">{org.slug}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/organizations/${org.id}/events`} className="dash-focus inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-dash-primary px-3 py-1.5 text-xs font-medium text-dash-on-primary no-underline hover:brightness-95 dark:hover:brightness-110">
                          Manage events
                          <Icon name="chevronRight" />
                        </Link>
                        <Link href={`/organizations/${org.id}`} className="dash-focus inline-flex min-h-9 items-center rounded-lg border border-dash-control bg-dash-surface px-3 py-1.5 text-xs font-medium text-foreground no-underline hover:bg-dash-elevated">
                          Organization details
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Operations &amp; recovery tools</CardTitle>
            <CardDescription>Resume interrupted review, lock, clearance, or audit operations safely.</CardDescription>
          </CardHeader>
          <CardContent>
            <nav aria-label="Event operations and recovery tools" className="flex flex-wrap gap-2.5">
              <Link className={toolLinkClass} href="/events/recovery">
                <Icon name="shield" />
                Recover a review or lock request
              </Link>
              <Link className={toolLinkClass} href="/events/clearance">
                <Icon name="checkCircle" />
                Clearance, settlement and request recovery
              </Link>
              {identity?.student && identity.organization_roles.some(r => r.role === "leader") && (
                <Link className={toolLinkClass} href="/events/audit">
                  <Icon name="calendar" />
                  Organization audit reporting
                </Link>
              )}
            </nav>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
