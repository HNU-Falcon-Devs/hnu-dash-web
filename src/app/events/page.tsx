import { Upcoming } from "@/components/layout/workspace-view";
import { readSchedule } from "@/lib/event-summaries";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { displayAccount, parseIdentity } from "@/lib/account-identity";
import { isUuid } from "@/app/organizations/[id]/validation";

export const dynamic = "force-dynamic";

type Organization = { id: string; name: string; slug: string };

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
    error = Boolean(result.error) || !Array.isArray(result.data) || result.data.some(row=>!isUuid(row.id)||typeof row.name!=="string"||typeof row.slug!=="string");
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
  const roles = new Map(identity?.organization_roles.map(role=>[role.organization_id,role.role]));

  return (
    <AppShell identity={account} userEmail={auth.email} activePath="/events">
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="dash-title">Events</h1>
        {account && !error && <Upcoming identity={account} schedule={schedule} />}
        <div className="flex flex-wrap gap-4 text-sm"><Link className="underline text-dash-secondary" href="/events/recovery">Recover a review or lock request</Link><Link className="underline text-dash-secondary" href="/events/clearance">Clearance, settlement and request recovery</Link>{identity?.student&&identity.organization_roles.some(r=>r.role==="leader")&&<Link className="underline text-dash-secondary" href="/events/audit">Organization audit reporting</Link>}</div>
        <Card>
          <CardHeader><CardTitle>Your organizations</CardTitle></CardHeader>
          <CardContent>
            {!identity&&!error&&<p role="status" className="mb-3 text-sm text-dash-muted">Account affiliations unavailable. Organization access and management actions are verified on the destination page.</p>}
            {error ? (
              <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
                Could not load organizations. <Link href="/events" className="underline">Retry</Link>
              </p>
            ) : organizations.length === 0 ? (
              <p className="text-sm text-slate-600 dark:text-slate-400">
                No organizations are available to your account. Ask your organizer to check your access.
              </p>
            ) : (
              <ul aria-label="Event organizations" className="divide-y divide-slate-200 dark:divide-slate-800">
                {organizations.map(org => (
                  <li key={org.id} className="py-4 first:pt-0 last:pb-0">
                    <Link href={`/organizations/${org.id}/events`}
                      className="font-semibold text-dash-brand-text underline">{org.name}</Link>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{org.slug}</p>
                    {identity&&<p className="mt-1 text-sm text-dash-muted">{roles.get(org.id)==="leader"?"Organization Head":roles.get(org.id)==="staff"?"Officer (Staff)":"No active affiliation shown"}{identity.platform_admin?" · Platform administrator":""}</p>}
                    <Link href={`/organizations/${org.id}`} className="inline-block text-sm text-dash-secondary underline">Organization details</Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
